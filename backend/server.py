"""InviteChat — Phase 1 backend.

Single-file FastAPI app implementing:
 - JWT auth via httpOnly cookies
 - Idempotent admin seed (Hero / wppq2001..) and seeded `Main` channel
 - Invite-code based account creation (admin-only generation, single-use)
 - Real-time chat via WebSocket at /api/ws (cookie or ?token= query param)
 - REST: /api/auth/{login,logout,me,redeem}, /api/invites,
         /api/channels, /api/channels/{id}/messages
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import logging
import os
import random
import re
import secrets
import string
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

import bcrypt
import jwt
from dotenv import load_dotenv
from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.responses import Response as FastAPIResponse
from motor.motor_asyncio import AsyncIOMotorClient
from PIL import Image, ImageFile, ImageSequence
from pydantic import BaseModel, Field, field_validator
from starlette.middleware.cors import CORSMiddleware

try:
    from mongomock_motor import AsyncMongoMockClient
except ImportError:  # pragma: no cover - only hit when optional dev dependency is absent
    AsyncMongoMockClient = None

# Hard guard against decompression-bomb PNG/JPEG. We resize on the server so we
# never need to decode anything larger than this even before resizing.
Image.MAX_IMAGE_PIXELS = 64_000_000  # ~64 megapixels
ImageFile.LOAD_TRUNCATED_IMAGES = False

# --------------------------------------------------------------------------- #
# Setup
# --------------------------------------------------------------------------- #

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("invitechat")

mongo_url = os.environ.get("MONGO_URL")
db_name = os.environ.get("DB_NAME", "familytrials_dev")
if mongo_url:
    client = AsyncIOMotorClient(mongo_url)
else:
    if AsyncMongoMockClient is None:
        raise RuntimeError(
            "MONGO_URL is not set and mongomock-motor is not installed. "
            "Install backend requirements or set MONGO_URL in backend/.env."
        )
    logger.warning("MONGO_URL not set; using in-memory MongoDB for local dev.")
    client = AsyncMongoMockClient()
db = client[db_name]

JWT_SECRET = os.environ.get("JWT_SECRET", "invitechat-dev-secret-change-in-prod-32chars")
JWT_ALGO = "HS256"
JWT_EXP_HOURS = 24 * 7  # one week
COOKIE_NAME = "access_token"
COOKIE_SECURE = (
    os.environ.get("COOKIE_SECURE", "true" if mongo_url else "false").lower()
    == "true"
)

# Avatar palette — frontend mirrors this list exactly.
AVATAR_COLORS = [
    "indigo", "rose", "emerald", "amber", "sky",
    "violet", "pink", "orange", "lime", "cyan",
    "fuchsia", "teal",
]

app = FastAPI(
    title="InviteChat API",
    version="1.0.0",
    openapi_url="/api/openapi.json",
    docs_url="/api/docs",
    redoc_url="/api/redoc",
)
api_router = APIRouter(prefix="/api")


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=12)).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def avatar_color_for(username: str) -> str:
    digest = hashlib.sha256(username.lower().encode("utf-8")).digest()
    idx = digest[0] % len(AVATAR_COLORS)
    return AVATAR_COLORS[idx]


def avatar_letter_for(username: str) -> str:
    return (username.strip()[:1] or "?").upper()


def generate_tag() -> str:
    return f"{random.randint(0, 9999):04d}"


def generate_invite_code() -> str:
    alphabet = string.ascii_uppercase + string.digits
    # avoid easily-confused chars
    alphabet = alphabet.replace("O", "").replace("0", "").replace("I", "").replace("1", "")
    return "".join(secrets.choice(alphabet) for _ in range(8))


def encode_jwt(user_id: str) -> str:
    payload = {
        "sub": user_id,
        "iat": now_utc(),
        "exp": now_utc() + timedelta(hours=JWT_EXP_HOURS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


def decode_jwt(token: str) -> Optional[str]:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
        return payload.get("sub")
    except jwt.PyJWTError:
        return None


def set_auth_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=JWT_EXP_HOURS * 3600,
        path="/",
    )


def clear_auth_cookie(response: Response) -> None:
    response.delete_cookie(key=COOKIE_NAME, path="/")


def public_user(user: dict) -> dict:
    return {
        "id": user["id"],
        "username": user["username"],
        "tag": user["tag"],
        "role": user["role"],
        "avatar_color": user["avatar_color"],
        "avatar_letter": user["avatar_letter"],
        "avatar_url": user.get("avatar_url"),
        "bio": user.get("bio"),
        "status": user.get("status", "online"),
        "is_muted": user.get("is_muted", False),
    }


def mention_view(user: dict) -> dict:
    """Slim shape for the @-mention popover — only the fields the UI actually
    renders. Keeps `/users/mentionable` payloads small even at 200 entries."""
    return {
        "id": user["id"],
        "username": user["username"],
        "tag": user["tag"],
        "avatar_color": user["avatar_color"],
        "avatar_letter": user["avatar_letter"],
        "avatar_url": user.get("avatar_url"),
    }


# matches @username tokens in message bodies (alphanumeric + . _, length 2-24)
MENTION_RE = re.compile(r"@([A-Za-z0-9][A-Za-z0-9_.\-]{1,23})")
# permitted external avatar URL pattern (or data:image/... up to 4 KB caller-side)
EXTERNAL_AVATAR_URL_RE = re.compile(
    r"^(https?://|data:image/(png|jpe?g|gif|webp);)",
    re.IGNORECASE,
)
MAX_AVATAR_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_MESSAGE_MEDIA_BYTES = 12 * 1024 * 1024  # 12 MB
MAX_GIF_DIM = 512
MAX_GIF_FRAMES = 200  # avatar GIFs above this are rejected to bound CPU/disk
RASTER_AVATAR_DIM = 256


# --------------------------------------------------------------------------- #
# Pydantic models
# --------------------------------------------------------------------------- #


class LoginIn(BaseModel):
    username: str
    password: str

    @field_validator("username")
    @classmethod
    def strip_username(cls, v: str) -> str:
        return v.strip()


class RedeemIn(BaseModel):
    code: str
    username: str
    password: str

    @field_validator("username")
    @classmethod
    def validate_username(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 2 or len(v) > 24:
            raise ValueError("username must be 2-24 chars")
        # Must start with an alphanumeric character to keep it consistent
        # with `MENTION_RE` and avoid pathological tokens like `.alex` or
        # `_alex` that look like punctuation rather than usernames.
        if not v[0].isalnum():
            raise ValueError("username must start with a letter or digit")
        if not all(c.isalnum() or c in "._-" for c in v):
            raise ValueError("username can only contain letters, digits, . _ -")
        return v

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if len(v) < 6:
            raise ValueError("password must be at least 6 chars")
        return v


class MessageAttachment(BaseModel):
    url: str
    content_type: str
    filename: Optional[str] = None
    size: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None

    @field_validator("url")
    @classmethod
    def _url(cls, v: str) -> str:
        # Native FT internal-uploads.
        if v.startswith("/api/message-media/"):
            return v
        # Discord-mirror sources: Discord CDNs and known third-party media
        # hosts that Discord proxies (Tenor, Giphy, Imgur). All HTTPS.
        _ALLOWED_PREFIXES = (
            "https://media.discordapp.net/",
            "https://cdn.discordapp.com/",
            "https://images-ext-1.discordapp.net/",
            "https://images-ext-2.discordapp.net/",
            "https://media.tenor.com/",
            "https://c.tenor.com/",
            "https://media.giphy.com/",
            "https://media0.giphy.com/",
            "https://media1.giphy.com/",
            "https://media2.giphy.com/",
            "https://media3.giphy.com/",
            "https://media4.giphy.com/",
            "https://i.imgur.com/",
        )
        if any(v.startswith(p) for p in _ALLOWED_PREFIXES):
            return v
        raise ValueError(
            "attachment must come from /api/message-media or an allowed external CDN"
        )

    @field_validator("content_type")
    @classmethod
    def _content_type(cls, v: str) -> str:
        if v not in {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"}:
            raise ValueError("bad attachment content type")
        return v


class MessageReplyPreview(BaseModel):
    id: str
    user_id: str
    username_snapshot: str
    text: str
    attachment: Optional[MessageAttachment] = None
    # ---- Discord-mirror extensions (PR-1 reply preview, additive) ----
    # Present only on mirrored messages — natives keep these as None.
    # `discord_user_id` lets the FE re-label the parent's author live when a
    # ghost is renamed (instead of being stuck on the snapshot).
    # `attachment_thumb_url` is a tiny preview when the parent had an image
    # attachment that we don't want to fully reconstruct as a structured
    # MessageAttachment for the quote.
    discord_message_id: Optional[str] = None
    discord_user_id: Optional[str] = None
    attachment_thumb_url: Optional[str] = None


class MessageIn(BaseModel):
    text: str = Field(default="", max_length=2000)
    # Phase-3: admin-only — post as another user. Ignored for non-admins
    # (server returns 403 if a non-admin sends a non-null value).
    impersonate_user_id: Optional[str] = None
    attachment: Optional[MessageAttachment] = None
    reply_to_id: Optional[str] = None


class UserOut(BaseModel):
    id: str
    username: str
    tag: str
    role: str
    avatar_color: str
    avatar_letter: str
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    status: str = "online"
    is_muted: bool = False


class ChannelOut(BaseModel):
    id: str
    name: str
    is_readonly: bool


class MessageOut(BaseModel):
    id: str
    channel_id: str
    user_id: str
    username_snapshot: str
    avatar_color_snapshot: str
    avatar_letter_snapshot: str
    avatar_url_snapshot: Optional[str] = None
    text: str
    created_at: str
    mentioned_user_ids: list[str] = Field(default_factory=list)
    attachment: Optional[MessageAttachment] = None
    reply_to_id: Optional[str] = None
    reply_to: Optional[MessageReplyPreview] = None
    # ---- Discord-mirror extensions (additive; native FT messages omit) ----
    is_mirror: Optional[bool] = None
    discord_message_id: Optional[str] = None
    discord_user_id: Optional[str] = None
    discord_channel_id: Optional[str] = None
    discord_guild_id: Optional[str] = None
    mentions: Optional[list[dict]] = None        # [{discord_user_id, ghost_id}]
    attachments_extra: Optional[list[dict]] = None
    mention_ghosts: Optional[dict] = None        # hydrated at read/broadcast
    deleted: Optional[bool] = None
    edited_at: Optional[str] = None


class InviteOut(BaseModel):
    code: str
    created_at: str


class UserCreate(BaseModel):
    username: str
    password: str
    tag: Optional[str] = None
    role: str = "member"

    @field_validator("username")
    @classmethod
    def _user(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 2 or len(v) > 24:
            raise ValueError("username must be 2-24 chars")
        if not all(c.isalnum() or c in "._-" for c in v):
            raise ValueError("username can only contain letters, digits, . _ -")
        return v

    @field_validator("password")
    @classmethod
    def _pw(cls, v: str) -> str:
        if len(v) < 6:
            raise ValueError("password must be at least 6 chars")
        return v

    @field_validator("role")
    @classmethod
    def _role(cls, v: str) -> str:
        if v not in ("admin", "member"):
            raise ValueError("role must be admin or member")
        return v


class UserPatch(BaseModel):
    """Optional fields for self-edit or admin-edit. The server filters/validates
    each field based on whether the caller is admin or self."""

    username: Optional[str] = None
    password: Optional[str] = None
    tag: Optional[str] = None
    avatar_color: Optional[str] = None
    avatar_letter: Optional[str] = None
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    status: Optional[str] = None
    role: Optional[str] = None
    is_banned: Optional[bool] = None
    is_muted: Optional[bool] = None


class BatchPatch(BaseModel):
    user_ids: list[str]
    patch: UserPatch


class ChannelCreate(BaseModel):
    name: str
    is_readonly: bool = False

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 1 or len(v) > 64:
            raise ValueError("name must be 1-64 chars")
        # reject control chars only — emoji, unicode letters, spaces are allowed
        if any(ord(c) < 0x20 for c in v):
            raise ValueError("name cannot contain control characters")
        return v


class ChannelPatch(BaseModel):
    name: Optional[str] = None
    is_readonly: Optional[bool] = None


# --------- Phase 3 — settings, ghosts, type-as-user ----------------------- #


class SettingsPatch(BaseModel):
    online_count_override: Optional[int] = None
    total_members_count_override: Optional[int] = None
    # Explicit clear flags so clients can null an override without sending null
    # (which would normally be ignored by exclude_unset).
    clear_online: Optional[bool] = None
    clear_total: Optional[bool] = None


class GhostCreate(BaseModel):
    username: str
    tag: Optional[str] = None
    avatar_color: Optional[str] = None
    avatar_letter: Optional[str] = None
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    status: str = "online"
    ghost_visible_online: bool = True


class GhostPatch(BaseModel):
    username: Optional[str] = None
    tag: Optional[str] = None
    avatar_color: Optional[str] = None
    avatar_letter: Optional[str] = None
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    status: Optional[str] = None
    ghost_visible_online: Optional[bool] = None


class GhostBulkCreate(BaseModel):
    count: Optional[int] = None
    usernames: Optional[list[str]] = None
    visible_online: bool = True


# --------------------------------------------------------------------------- #
# Auth dependencies
# --------------------------------------------------------------------------- #


async def get_current_user(
    access_token: Optional[str] = Cookie(default=None, alias=COOKIE_NAME),
) -> dict:
    if not access_token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    user_id = decode_jwt(access_token)
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    user = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if user.get("is_banned"):
        raise HTTPException(status_code=403, detail="Your account has been banned.")
    return user


async def require_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin only")
    return current_user


# Field-access policy: only admins can change role/ban/mute. Self-edit allowed
# for username/password/tag/avatar/status. Hero is protected from ban/demote/remove.
STATUS_CHOICES = {"online", "idle", "dnd", "invisible"}
ADMIN_ONLY_FIELDS = {"role", "is_banned", "is_muted"}
HERO_USERNAME = "Hero"


def hero_guard(user_doc: dict, action: str) -> None:
    if user_doc.get("username") == HERO_USERNAME:
        raise HTTPException(status_code=403, detail=f"Hero cannot be {action}.")


# --------------------------------------------------------------------------- #
# WebSocket connection manager
# --------------------------------------------------------------------------- #


# ---------- Phase 3: ghosts, settings, ephemeral fillers ----------- #

GHOST_USERNAME_ADJECTIVES = [
    "silent", "crimson", "amber", "azure", "verdant", "frosty", "bold",
    "swift", "lonely", "drifting", "cobalt", "humble", "willful",
    "midnight", "silver", "gentle", "wild", "noble", "twilight", "feral",
    "scarlet", "pale", "stormy", "rusted", "muted", "wandering", "quiet",
    "restless", "shy", "weary",
]
GHOST_USERNAME_NOUNS = [
    "owl", "lake", "wolf", "fern", "sparrow", "river", "cinder", "moth",
    "ember", "stone", "pine", "harbor", "fox", "hawk", "willow", "marble",
    "horizon", "dusk", "vale", "iris", "raven", "shore", "thorn", "frost",
    "drum", "bramble", "echo", "isle", "plume", "vine",
]
EPHEMERAL_GHOST_SEED = "invitechat-ephemeral-ghost-v1"
SETTINGS_DOC_ID = "global"


def _settings_defaults() -> dict:
    return {
        "id": SETTINGS_DOC_ID,
        "online_count_override": None,
        "total_members_count_override": None,
    }


async def get_settings() -> dict:
    doc = await db.app_settings.find_one({"id": SETTINGS_DOC_ID}, {"_id": 0})
    if not doc:
        doc = _settings_defaults()
        await db.app_settings.insert_one(doc.copy())
    return doc


def _stable_seed(*parts: str) -> int:
    h = hashlib.sha256("|".join(parts).encode("utf-8")).digest()
    return int.from_bytes(h[:8], "big", signed=False)


def public_ghost(g: dict) -> dict:
    """Public shape of a persistent ghost — same keys as a real online user
    plus the `is_ghost` flag (used by admin UI to decorate; non-admin clients
    treat ghosts identically to real users)."""
    return {
        "id": g["id"],
        "username": g["username"],
        "tag": g["tag"],
        "role": "member",
        "avatar_color": g["avatar_color"],
        "avatar_letter": g["avatar_letter"],
        "avatar_url": g.get("avatar_url"),
        "bio": g.get("bio"),
        "status": g.get("status", "online"),
        "is_muted": False,
        "is_ghost": True,
        "ghost_visible_online": bool(g.get("ghost_visible_online", True)),
    }


# Discord status → FT status bucket.
_DISCORD_STATUS_MAP = {
    "online": "online",
    "idle": "idle",
    "dnd": "dnd",
    "do_not_disturb": "dnd",
    "offline": "offline",
    "invisible": "offline",
    "streaming": "online",
}


def _discord_to_ft_status(s: Optional[str]) -> str:
    if not s:
        return "online"
    return _DISCORD_STATUS_MAP.get(str(s).lower(), "online")


def public_mirror_ghost(g: dict) -> dict:
    """Public shape of a Discord-mirror ghost as a roster entry.

    Same keys as `public_ghost` so the FT roster + user-popover render it
    identically. id is prefixed `mirror:` to disambiguate from FT users.
    """
    label = (
        g.get("nickname_override") or g.get("display_name") or g.get("username") or "user"
    )
    discord_user_id = g.get("discord_user_id") or ""
    # Deterministic avatar color from discord_user_id so the same Discord
    # user always gets the same FT-roster color.
    color = avatar_color_for(discord_user_id or label)
    letter = avatar_letter_for(label)
    return {
        "id": f"mirror:{g['id']}",
        "username": label,
        "tag": discord_user_id[-4:] if discord_user_id else "0000",
        "role": "member",
        "avatar_color": color,
        "avatar_letter": letter,
        "avatar_url": g.get("avatar_url"),
        "bio": g.get("bio"),
        "status": _discord_to_ft_status(g.get("last_status")),
        "is_muted": False,
        "is_ghost": True,
        "is_mirror_ghost": True,
        "discord_user_id": discord_user_id,
        "ghost_visible_online": True,
    }


async def list_mirror_ghosts_public() -> list[dict]:
    """Every Discord-mirror ghost, mapped into the FT roster shape so they
    appear in the chat sidebar alongside FT users."""
    cursor = db.mirror_ghosts.find({}, {"_id": 0}).sort("imported_at", 1)
    rows = await cursor.to_list(2000)
    return [public_mirror_ghost(g) for g in rows]


async def _resolve_impersonate_target(imp_id: str) -> Optional[dict]:
    """Resolve `impersonate_user_id` → a user-shaped dict suitable for
    `_store_and_broadcast_message`. Recognises `mirror:<uuid>` prefix as a
    reference to a Discord-mirror ghost in `db.mirror_ghosts`. The result
    has the same field shape as a `db.users` doc (id / username /
    avatar_* / role / is_ghost) so downstream code is unchanged."""
    if imp_id.startswith("mirror:"):
        ghost_uuid = imp_id[len("mirror:"):]
        g = await db.mirror_ghosts.find_one({"id": ghost_uuid}, {"_id": 0})
        if not g:
            return None
        label = (
            g.get("nickname_override")
            or g.get("display_name")
            or g.get("username")
            or "user"
        )
        discord_user_id = g.get("discord_user_id") or ""
        return {
            "id": f"mirror:{ghost_uuid}",
            "username": label,
            "tag": (discord_user_id[-4:] if discord_user_id else "0000"),
            "role": "member",
            "avatar_color": avatar_color_for(discord_user_id or label),
            "avatar_letter": avatar_letter_for(label),
            "avatar_url": g.get("avatar_url"),
            "is_ghost": True,
            "is_mirror_ghost": True,
        }
    return await db.users.find_one({"id": imp_id}, {"_id": 0})


def _ephemeral_ghost(idx: int) -> dict:
    """Deterministic, non-persisted filler ghost. Same global seed for every
    client so everyone agrees on the visible roster. The id is a UUID-shaped
    string derived from the seed so members can't pattern-match a ghost
    namespace; the `is_ephemeral` flag is admin-internal only and gets
    stripped by `_serialize_snapshot_for` before it reaches non-admin
    clients."""
    seed = _stable_seed(EPHEMERAL_GHOST_SEED, str(idx))
    rng = random.Random(seed)
    adj = rng.choice(GHOST_USERNAME_ADJECTIVES)
    noun = rng.choice(GHOST_USERNAME_NOUNS)
    suffix = rng.randrange(0, 1000)
    username = f"{adj}_{noun}_{suffix:03d}"
    color = AVATAR_COLORS[rng.randrange(len(AVATAR_COLORS))]
    # Build a UUID-shaped id from the same seed (deterministic, opaque to
    # clients). Format 8-4-4-4-12 hex digits.
    digest = hashlib.sha256(
        f"{EPHEMERAL_GHOST_SEED}|id|{idx}".encode("utf-8")
    ).hexdigest()
    fake_id = f"{digest[0:8]}-{digest[8:12]}-{digest[12:16]}-{digest[16:20]}-{digest[20:32]}"
    return {
        "id": fake_id,
        "username": username,
        "tag": f"{rng.randrange(1, 9999):04d}",
        "role": "member",
        "avatar_color": color,
        "avatar_letter": username[:1].upper(),
        "avatar_url": None,
        "bio": None,
        "status": rng.choice(["online", "online", "online", "idle", "dnd"]),
        "is_muted": False,
        "is_ghost": True,
        "is_ephemeral": True,
    }


async def list_visible_ghosts() -> list[dict]:
    cursor = db.users.find(
        {"is_ghost": True, "ghost_visible_online": True},
        {"_id": 0, "password_hash": 0},
    ).sort("created_at", 1)
    return await cursor.to_list(2000)


async def compute_presence_snapshot() -> dict:
    """Internal/admin-shape snapshot. The single source of truth used by the
    WS hello, /api/settings/public, and rebroadcast on any change.
    `_serialize_snapshot_for(snap, is_admin)` strips this down for non-admin
    recipients before it leaves the server."""
    settings = await get_settings()
    real_online = manager.online_users()
    visible_ghosts_raw = await list_visible_ghosts()
    visible_ghosts = [public_ghost(g) for g in visible_ghosts_raw]
    # Discord-mirror ghosts: full mirror_ghosts table mapped into the
    # roster-entry shape so they appear in the chat sidebar identically
    # to native FT users + persistent ghosts.
    mirror_ghosts = await list_mirror_ghosts_public()

    real_users_total = await db.users.count_documents(
        {"is_ghost": {"$ne": True}, "is_banned": {"$ne": True}}
    )
    persistent_ghost_total = await db.users.count_documents({"is_ghost": True})

    online_real_count = sum(
        1 for u in real_online if u.get("status") != "invisible"
    )
    online_visible_real = online_real_count + len(visible_ghosts)

    online_override = settings.get("online_count_override")
    total_override = settings.get("total_members_count_override")
    online_count = (
        online_override if online_override is not None else online_visible_real
    )
    total_members_count = (
        total_override
        if total_override is not None
        else (real_users_total + persistent_ghost_total)
    )

    filler_n = max(0, online_count - online_visible_real)
    fillers = [_ephemeral_ghost(i) for i in range(filler_n)]

    # Pre-merge a roster ordered identically to what the frontend would build,
    # so non-admin clients can render straight from `online` without having
    # to know about the visible_ghosts/ephemeral_fillers split (those keys
    # are stripped in the non-admin serialization).
    real_ids = {u["id"] for u in real_online}
    real_rows = []
    for u in real_online:
        # Non-ephemeral, non-ghost real-user row. Does not carry any flag
        # that a non-admin viewer could use to distinguish it from a fake.
        real_rows.append({
            "id": u["id"],
            "username": u["username"],
            "tag": u.get("tag"),
            "role": u.get("role", "member"),
            "avatar_color": u.get("avatar_color"),
            "avatar_letter": u.get("avatar_letter"),
            "avatar_url": u.get("avatar_url"),
            "status": u.get("status", "online"),
        })
    ghost_rows = [g for g in visible_ghosts if g["id"] not in real_ids]
    online_full = real_rows + ghost_rows + mirror_ghosts + fillers
    if isinstance(online_count, int) and online_count >= 0 and len(online_full) > online_count:
        online_full = online_full[:online_count]

    return {
        "online_count": online_count,
        "online_count_real": online_visible_real,
        "real_online_count": online_real_count,
        "total_members_count": total_members_count,
        "total_members_count_real": real_users_total + persistent_ghost_total,
        "online_count_override": online_override,
        "total_members_count_override": total_override,
        "visible_ghosts": visible_ghosts,
        "mirror_ghosts": mirror_ghosts,
        "ephemeral_fillers": fillers,
        "online": online_full,
    }


# Roster-entry keys that a non-admin client must never see — they would let a
# member trivially distinguish a fake user from a real one.
_PUBLIC_ROSTER_KEYS = {
    "id",
    "username",
    "tag",
    "role",
    "avatar_color",
    "avatar_letter",
    "avatar_url",
    "status",
    "bio",
}


def _public_roster_entry(entry: dict) -> dict:
    return {k: entry.get(k) for k in _PUBLIC_ROSTER_KEYS}


def _serialize_snapshot_for(snap: dict, is_admin: bool) -> dict:
    """Return the audience-appropriate view of a presence snapshot.

    - Admin: full payload (override/real telemetry + decorated roster with
      `is_ghost`/`is_ephemeral` flags so the admin UI can decorate ghosts).
    - Non-admin: only the public-facing shape — `online_count`,
      `total_members_count`, and `online` with stripped roster entries.
      Crucially: NO `*_override`, NO `*_real`, NO `is_ghost`, NO
      `is_ephemeral`, NO `visible_ghosts`/`ephemeral_fillers` keys."""
    if is_admin:
        return snap
    return {
        "online_count": snap["online_count"],
        "total_members_count": snap["total_members_count"],
        "online": [_public_roster_entry(e) for e in snap.get("online", [])],
    }


async def broadcast_presence_snapshot() -> None:
    """Push the latest snapshot to every connected client, with each
    recipient getting the audience-appropriate shape."""
    snap = await compute_presence_snapshot()
    admin_payload = {
        "type": "settings_update",
        "snapshot": _serialize_snapshot_for(snap, is_admin=True),
    }
    member_payload = {
        "type": "settings_update",
        "snapshot": _serialize_snapshot_for(snap, is_admin=False),
    }
    await manager.broadcast_split(admin_payload, member_payload)


class ConnectionManager:
    def __init__(self) -> None:
        # user_id -> set of WebSocket connections (multi-tab support)
        self._sockets: dict[str, set[WebSocket]] = {}
        # user_id -> public profile dict (for fast presence broadcast)
        self._users: dict[str, dict] = {}
        self._lock = asyncio.Lock()

    async def connect(self, ws: WebSocket, user: dict) -> bool:
        """Register a new socket. Returns True if user just came online."""
        async with self._lock:
            uid = user["id"]
            became_online = uid not in self._sockets
            self._sockets.setdefault(uid, set()).add(ws)
            self._users[uid] = public_user(user)
            return became_online

    async def disconnect(self, ws: WebSocket, user_id: str) -> bool:
        """Remove socket. Returns True if user has fully gone offline."""
        async with self._lock:
            sockets = self._sockets.get(user_id)
            if not sockets:
                return False
            sockets.discard(ws)
            if sockets:
                return False
            self._sockets.pop(user_id, None)
            self._users.pop(user_id, None)
            return True

    def online_users(self) -> list[dict]:
        return list(self._users.values())

    async def _safe_send(
        self, ws: WebSocket, payload: dict, *, label: str = "broadcast",
    ) -> bool:
        """Per-socket send wrapped in a 2s timeout. A wedged TCP buffer or a
        stale half-closed peer must not stall the asyncio loop or abort
        sibling deliveries. Returns True on success, False on any failure
        (timeout, disconnect, runtime error, reset). Caller is responsible
        for evicting failed sockets from the pool."""
        try:
            await asyncio.wait_for(ws.send_json(payload), timeout=2.0)
            return True
        except (
            asyncio.TimeoutError,
            WebSocketDisconnect,
            RuntimeError,
            ConnectionResetError,
        ) as e:
            logger.info(
                "%s: dropping stale socket reason=%s", label, type(e).__name__,
            )
            return False

    async def broadcast(self, payload: dict) -> None:
        dead: list[tuple[str, WebSocket]] = []
        # snapshot to avoid mutation during iteration
        for uid, sockets in list(self._sockets.items()):
            for ws in list(sockets):
                if not await self._safe_send(ws, payload, label="broadcast"):
                    dead.append((uid, ws))
        for uid, ws in dead:
            await self.disconnect(ws, uid)

    async def broadcast_split(
        self, admin_payload: dict, member_payload: dict
    ) -> None:
        """Send `admin_payload` to admin connections and `member_payload`
        to everyone else. Audience-aware delivery for snapshots that carry
        admin-only telemetry."""
        dead: list[tuple[str, WebSocket]] = []
        for uid, sockets in list(self._sockets.items()):
            user = self._users.get(uid) or {}
            payload = admin_payload if user.get("role") == "admin" else member_payload
            for ws in list(sockets):
                if not await self._safe_send(ws, payload, label="broadcast_split"):
                    dead.append((uid, ws))
        for uid, ws in dead:
            await self.disconnect(ws, uid)

    async def broadcast_admin_only(self, payload: dict) -> None:
        """Send `payload` only to connections whose user has role=admin."""
        dead: list[tuple[str, WebSocket]] = []
        for uid, sockets in list(self._sockets.items()):
            user = self._users.get(uid) or {}
            if user.get("role") != "admin":
                continue
            for ws in list(sockets):
                if not await self._safe_send(ws, payload, label="broadcast_admin_only"):
                    dead.append((uid, ws))
        for uid, ws in dead:
            await self.disconnect(ws, uid)

    async def kick_user(self, user_id: str) -> None:
        """Force-close every socket for the given user. Used after ban / remove."""
        async with self._lock:
            sockets = list(self._sockets.get(user_id, set()))
        for ws in sockets:
            try:
                await ws.close(code=status.WS_1008_POLICY_VIOLATION)
            except Exception:
                pass
        # The WS handler's `finally` block calls disconnect() and broadcasts presence_leave.

    async def send_to_user(self, user_id: str, payload: dict) -> None:
        """Send a payload only to the specified user's sockets (any tabs)."""
        async with self._lock:
            sockets = list(self._sockets.get(user_id, set()))
        dead: list[WebSocket] = []
        for ws in sockets:
            if not await self._safe_send(ws, payload, label="send_to_user"):
                dead.append(ws)
        for ws in dead:
            await self.disconnect(ws, user_id)


manager = ConnectionManager()


# --------------------------------------------------------------------------- #
# Routes — auth
# --------------------------------------------------------------------------- #


@api_router.get("/")
async def root():
    return {"app": "InviteChat", "phase": 2}


@api_router.post("/auth/login", response_model=UserOut)
async def login(payload: LoginIn, response: Response):
    user = await db.users.find_one({"username": payload.username}, {"_id": 0})
    # Ghosts have no password and no auth path. Treat as "user not found" so
    # the existence of a ghost can't be probed via the login endpoint.
    if not user or user.get("is_ghost") or not user.get("password_hash"):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    if not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    if user.get("is_banned"):
        raise HTTPException(status_code=403, detail="Your account has been banned.")

    token = encode_jwt(user["id"])
    set_auth_cookie(response, token)
    return UserOut(**public_user(user))


@api_router.post("/auth/redeem", response_model=UserOut)
async def redeem(payload: RedeemIn, response: Response):
    code_doc = await db.invite_codes.find_one({"code": payload.code.strip().upper()}, {"_id": 0})
    if not code_doc:
        raise HTTPException(status_code=404, detail="Invite code not found")
    if code_doc.get("redeemed_by"):
        raise HTTPException(status_code=400, detail="Invite code already used")
    if code_doc.get("revoked"):
        raise HTTPException(status_code=400, detail="Invite code has been revoked")

    existing = await db.users.find_one({"username": payload.username}, {"_id": 0})
    if existing:
        raise HTTPException(status_code=409, detail="Username already taken")

    user_id = str(uuid.uuid4())
    user_doc = {
        "id": user_id,
        "username": payload.username,
        "password_hash": hash_password(payload.password),
        "role": "member",
        "tag": generate_tag(),
        "avatar_color": avatar_color_for(payload.username),
        "avatar_letter": avatar_letter_for(payload.username),
        "status": "online",
        "is_banned": False,
        "is_muted": False,
        "created_at": now_utc().isoformat(),
    }
    await db.users.insert_one(user_doc)

    await db.invite_codes.update_one(
        {"code": code_doc["code"]},
        {"$set": {"redeemed_by": user_id, "redeemed_at": now_utc().isoformat()}},
    )

    token = encode_jwt(user_id)
    set_auth_cookie(response, token)
    return UserOut(**public_user(user_doc))


@api_router.post("/auth/logout")
async def logout(response: Response):
    clear_auth_cookie(response)
    return {"ok": True}


@api_router.get("/auth/me", response_model=UserOut)
async def me(current_user: dict = Depends(get_current_user)):
    return UserOut(**public_user(current_user))


# --------------------------------------------------------------------------- #
# Routes — invites (admin)
# --------------------------------------------------------------------------- #


@api_router.post("/invites", response_model=InviteOut)
async def create_invite(_: dict = Depends(require_admin)):
    # try a few times to avoid collision (extremely unlikely)
    for _try in range(5):
        code = generate_invite_code()
        existing = await db.invite_codes.find_one({"code": code}, {"_id": 0})
        if existing:
            continue
        doc = {
            "id": str(uuid.uuid4()),
            "code": code,
            "created_by": _["id"],
            "redeemed_by": None,
            "redeemed_at": None,
            "created_at": now_utc().isoformat(),
        }
        await db.invite_codes.insert_one(doc)
        return InviteOut(code=code, created_at=doc["created_at"])
    raise HTTPException(status_code=500, detail="Could not generate unique invite code")


# --------------------------------------------------------------------------- #
# Routes — channels & messages
# --------------------------------------------------------------------------- #


@api_router.get("/channels", response_model=list[ChannelOut])
async def list_channels(_: dict = Depends(get_current_user)):
    rows = await db.channels.find({}, {"_id": 0}).sort("created_at", 1).to_list(100)
    return [ChannelOut(id=r["id"], name=r["name"], is_readonly=r.get("is_readonly", False)) for r in rows]


@api_router.get("/channels/{channel_id}/messages", response_model=list[MessageOut])
async def channel_messages(channel_id: str, _: dict = Depends(get_current_user)):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    rows = (
        await db.messages.find({"channel_id": channel_id}, {"_id": 0})
        .sort("created_at", -1)
        .to_list(50)
    )
    rows.reverse()
    await _hydrate_reply_previews(rows)
    # Mirror: live-hydrate `mention_ghosts` so renamed ghosts re-label every
    # mention placeholder + reply-quote on next fetch. No-op for native rows.
    try:
        from mirror.pipeline import hydrate_mirror_messages  # local import — mirror is wired at bottom of file
        await hydrate_mirror_messages(db, rows)
    except Exception:
        logger.exception("mirror hydrate skipped")
    return [MessageOut(**r) for r in rows]


@api_router.get("/channels/{channel_id}/messages/search", response_model=list[MessageOut])
async def search_channel_messages(
    channel_id: str,
    q: str = Query(..., min_length=1, max_length=80),
    limit: int = Query(default=20, ge=1, le=50),
    _: dict = Depends(get_current_user),
):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")

    term = q.strip()
    if not term:
        raise HTTPException(status_code=400, detail="Search cannot be empty")

    pattern = re.escape(term)
    rows = (
        await db.messages.find(
            {
                "channel_id": channel_id,
                "$or": [
                    {"text": {"$regex": pattern, "$options": "i"}},
                    {"username_snapshot": {"$regex": pattern, "$options": "i"}},
                ],
            },
            {"_id": 0},
        )
        .sort("created_at", -1)
        .to_list(limit)
    )
    await _hydrate_reply_previews(rows)
    try:
        from mirror.pipeline import hydrate_mirror_messages
        await hydrate_mirror_messages(db, rows)
    except Exception:
        logger.exception("mirror hydrate skipped")
    return [MessageOut(**r) for r in rows]


def _reply_preview(row: dict) -> dict:
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "username_snapshot": row["username_snapshot"],
        "text": row.get("text") or "",
        "attachment": row.get("attachment"),
    }


async def _hydrate_reply_previews(rows: list[dict]) -> None:
    reply_ids = {
        row.get("reply_to_id")
        for row in rows
        if row.get("reply_to_id") and not row.get("reply_to")
    }
    reply_ids.discard(None)
    if not reply_ids:
        return
    previews: dict[str, dict] = {}
    async for row in db.messages.find(
        {"id": {"$in": list(reply_ids)}},
        {
            "_id": 0,
            "id": 1,
            "user_id": 1,
            "username_snapshot": 1,
            "text": 1,
            "attachment": 1,
        },
    ):
        previews[row["id"]] = _reply_preview(row)
    for row in rows:
        reply_id = row.get("reply_to_id")
        if reply_id and reply_id in previews:
            row["reply_to"] = previews[reply_id]


async def _store_and_broadcast_message(
    channel: dict,
    user: dict,
    text: str,
    impersonated_by: Optional[dict] = None,
    attachment: Optional[dict[str, Any]] = None,
    reply_to: Optional[dict] = None,
) -> dict:
    msg_id = str(uuid.uuid4())
    # parse @mentions and resolve to existing users (case-insensitive)
    mention_names = set(MENTION_RE.findall(text))
    mentioned_user_ids: list[str] = []
    if mention_names:
        regex_or = [re.escape(n) for n in mention_names]
        pattern = "^(" + "|".join(regex_or) + ")$"
        async for u in db.users.find(
            {"username": {"$regex": pattern, "$options": "i"}},
            {"_id": 0, "id": 1},
        ):
            if u["id"] != user["id"]:
                mentioned_user_ids.append(u["id"])

    msg = {
        "id": msg_id,
        "channel_id": channel["id"],
        "user_id": user["id"],
        "username_snapshot": user["username"],
        "avatar_color_snapshot": user["avatar_color"],
        "avatar_letter_snapshot": user["avatar_letter"],
        "avatar_url_snapshot": user.get("avatar_url"),
        "text": text,
        "created_at": now_utc().isoformat(),
        "mentioned_user_ids": mentioned_user_ids,
    }
    if attachment:
        msg["attachment"] = attachment
    if reply_to:
        msg["reply_to_id"] = reply_to["id"]
        msg["reply_to"] = _reply_preview(reply_to)
    # Audit trail — only stored on the document; never broadcast to clients.
    persisted = msg.copy()
    persisted.pop("reply_to", None)
    if impersonated_by:
        persisted["impersonated_by_user_id"] = impersonated_by["id"]
    await db.messages.insert_one(persisted)
    await manager.broadcast({"type": "message", "message": msg})

    for uid in mentioned_user_ids:
        notif = {
            "id": str(uuid.uuid4()),
            "user_id": uid,
            "from_user_id": user["id"],
            "from_username": user["username"],
            "from_avatar_color": user["avatar_color"],
            "from_avatar_letter": user["avatar_letter"],
            "from_avatar_url": user.get("avatar_url"),
            "channel_id": channel["id"],
            "channel_name": channel["name"],
            "message_id": msg_id,
            "preview": text[:140],
            "read": False,
            "created_at": now_utc().isoformat(),
        }
        await db.notifications.insert_one(notif.copy())
        await manager.send_to_user(uid, {"type": "mention", "notification": notif})
    return msg


@api_router.post("/channels/{channel_id}/messages", response_model=MessageOut)
async def post_message(
    channel_id: str,
    payload: MessageIn,
    impersonate_user_id: Optional[str] = Query(default=None),
    current_user: dict = Depends(get_current_user),
):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")

    # Body field takes precedence (the documented Phase-3 surface). The query
    # param remains for back-compat.
    impersonate_id = payload.impersonate_user_id or impersonate_user_id
    is_admin = current_user.get("role") == "admin"
    author = current_user
    impersonated_by: Optional[dict] = None
    if impersonate_id:
        if not is_admin:
            raise HTTPException(
                status_code=403, detail="Only admins can post as another user."
            )
        target = await _resolve_impersonate_target(impersonate_id)
        if not target:
            raise HTTPException(status_code=400, detail="Target user not found.")
        if target.get("is_banned"):
            raise HTTPException(
                status_code=400, detail="Target user is banned."
            )
        author = target
        impersonated_by = current_user

    if not is_admin:
        if current_user.get("is_muted"):
            raise HTTPException(status_code=403, detail="You are muted in this server.")
        if channel.get("is_readonly"):
            raise HTTPException(status_code=403, detail="This channel is read-only.")

    text = payload.text.strip()
    attachment = payload.attachment.model_dump() if payload.attachment else None
    if not text and not attachment:
        raise HTTPException(status_code=400, detail="Message cannot be empty")

    reply_to = None
    if payload.reply_to_id:
        reply_to = await db.messages.find_one(
            {"id": payload.reply_to_id, "channel_id": channel_id}, {"_id": 0}
        )
        if not reply_to:
            raise HTTPException(status_code=400, detail="Reply target not found.")

    msg = await _store_and_broadcast_message(
        channel,
        author,
        text,
        impersonated_by=impersonated_by,
        attachment=attachment,
        reply_to=reply_to,
    )
    return MessageOut(**msg)


# --------------------------------------------------------------------------- #
# Routes — admin: users, channels, invites
# --------------------------------------------------------------------------- #


def _user_full(u: dict, online_ids: set[str]) -> dict:
    return {
        "id": u["id"],
        "username": u["username"],
        "tag": u["tag"],
        "role": u["role"],
        "avatar_color": u["avatar_color"],
        "avatar_letter": u["avatar_letter"],
        "avatar_url": u.get("avatar_url"),
        "bio": u.get("bio"),
        "status": u.get("status", "online"),
        "is_banned": bool(u.get("is_banned", False)),
        "is_muted": bool(u.get("is_muted", False)),
        "created_at": u.get("created_at", ""),
        "online": u["id"] in online_ids,
    }


@api_router.get("/users")
async def list_users(
    q: Optional[str] = Query(default=None),
    banned: Optional[bool] = Query(default=None),
    muted: Optional[bool] = Query(default=None),
    online: Optional[bool] = Query(default=None),
    include_ghosts: bool = Query(default=False),
    _: dict = Depends(require_admin),
):
    query: dict = {}
    if not include_ghosts:
        # Ghosts have their own admin tab — don't pollute the Users list.
        query["is_ghost"] = {"$ne": True}
    if banned is not None:
        query["is_banned"] = banned
    if muted is not None:
        query["is_muted"] = muted
    if q:
        query["username"] = {"$regex": q, "$options": "i"}
    rows = (
        await db.users.find(query, {"_id": 0, "password_hash": 0})
        .sort("created_at", -1)
        .to_list(2000)
    )
    online_ids = {u["id"] for u in manager.online_users()}
    out = [_user_full(r, online_ids) for r in rows]
    if online is not None:
        out = [u for u in out if u["online"] == online]
    return out


@api_router.post("/users")
async def admin_create_user(payload: UserCreate, _: dict = Depends(require_admin)):
    existing = await db.users.find_one({"username": payload.username}, {"_id": 0})
    if existing:
        raise HTTPException(status_code=409, detail="Username already taken")
    user_id = str(uuid.uuid4())
    user_doc = {
        "id": user_id,
        "username": payload.username,
        "password_hash": hash_password(payload.password),
        "role": payload.role,
        "tag": (payload.tag or generate_tag())[:8],
        "avatar_color": avatar_color_for(payload.username),
        "avatar_letter": avatar_letter_for(payload.username),
        "status": "online",
        "is_banned": False,
        "is_muted": False,
        "created_at": now_utc().isoformat(),
    }
    await db.users.insert_one(user_doc)
    await manager.broadcast({"type": "user_created", "user": public_user(user_doc)})
    return _user_full(user_doc, set())


def _validate_patch_for_actor(target: dict, patch: dict, actor: dict) -> dict:
    """Filter & validate patch fields based on who the actor is.
    Self can edit visual/identity fields; admin can edit everything except
    Hero-protected demote/ban which is enforced separately."""
    is_admin = actor.get("role") == "admin"
    is_self = actor["id"] == target["id"]
    if not (is_admin or is_self):
        raise HTTPException(status_code=403, detail="Cannot edit this user")

    # `avatar_url` is the only field where an explicit None means "clear the
    # current avatar back to the colored letter fallback". For every other
    # field, None means "client did not intend to set this" and we drop it.
    out: dict = {}
    for k, v in patch.items():
        if v is None and k != "avatar_url":
            continue
        if k in ADMIN_ONLY_FIELDS and not is_admin:
            continue  # silently drop forbidden fields for self-edit
        out[k] = v

    if "status" in out and out["status"] not in STATUS_CHOICES:
        raise HTTPException(
            status_code=400, detail=f"status must be one of {sorted(STATUS_CHOICES)}"
        )
    if "role" in out and out["role"] not in ("admin", "member"):
        raise HTTPException(status_code=400, detail="role must be admin or member")
    if "username" in out:
        u = (out["username"] or "").strip()
        if len(u) < 2 or len(u) > 24:
            raise HTTPException(status_code=400, detail="username must be 2-24 chars")
        if not all(c.isalnum() or c in "._-" for c in u):
            raise HTTPException(
                status_code=400,
                detail="username can only contain letters, digits, . _ -",
            )
        out["username"] = u
    if "password" in out and len(out["password"]) < 6:
        raise HTTPException(status_code=400, detail="password must be at least 6 chars")
    if "avatar_letter" in out:
        out["avatar_letter"] = (out["avatar_letter"] or "?").strip()[:1].upper() or "?"
    if "tag" in out:
        out["tag"] = (out["tag"] or "").strip()[:8]
    if "bio" in out:
        bio = (out["bio"] or "").strip()
        if len(bio) > 280:
            raise HTTPException(status_code=400, detail="bio must be <= 280 chars")
        out["bio"] = bio or None
    if "avatar_url" in out:
        url = (out["avatar_url"] or "").strip()
        if not url:
            out["avatar_url"] = None
        else:
            # Allow generous size for data:image base64 URLs (typical 256x256
            # PNG is ~80-150 KB encoded). Plain http(s) URLs cap at 4 KB.
            is_data = url.lower().startswith("data:image/")
            limit = 200_000 if is_data else 4096
            if len(url) > limit:
                raise HTTPException(status_code=400, detail="avatar_url too long")
            if not EXTERNAL_AVATAR_URL_RE.match(url):
                raise HTTPException(
                    status_code=400,
                    detail="avatar_url must be http(s):// or data:image/...",
                )
            out["avatar_url"] = url
    return out


async def _apply_patch(target: dict, patch_clean: dict) -> dict:
    """Apply validated patch to a user, broadcast WS events for visible changes."""
    # Hero protection
    if target.get("username") == HERO_USERNAME:
        if patch_clean.get("is_banned") is True:
            hero_guard(target, "banned")
        if patch_clean.get("is_muted") is True:
            hero_guard(target, "muted")
        if patch_clean.get("role") == "member":
            hero_guard(target, "demoted")

    # username uniqueness
    if (
        "username" in patch_clean
        and patch_clean["username"] != target["username"]
    ):
        clash = await db.users.find_one(
            {"username": patch_clean["username"]}, {"_id": 0}
        )
        if clash:
            raise HTTPException(status_code=409, detail="Username already taken")

    update: dict = {}
    for k, v in patch_clean.items():
        if k == "password":
            update["password_hash"] = hash_password(v)
        else:
            update[k] = v

    if not update:
        return target
    await db.users.update_one({"id": target["id"]}, {"$set": update})
    fresh = await db.users.find_one({"id": target["id"]}, {"_id": 0})

    # Keep the connection-manager cache in sync so subsequent
    # `manager.online_users()` calls (used by `compute_presence_snapshot`)
    # reflect the new status/avatar/role/etc. for any connected sockets of
    # the target user. Offline targets aren't in `_users` so this is a no-op.
    if fresh["id"] in manager._users:  # noqa: SLF001 — same-module cache write
        manager._users[fresh["id"]] = public_user(fresh)

    if "is_banned" in update and update["is_banned"]:
        await manager.broadcast({"type": "user_banned", "user_id": fresh["id"]})
        await manager.kick_user(fresh["id"])
    if "is_muted" in update:
        await manager.broadcast(
            {
                "type": "user_muted",
                "user_id": fresh["id"],
                "is_muted": fresh.get("is_muted", False),
            }
        )
    if "status" in update:
        await manager.broadcast(
            {
                "type": "presence_update",
                "user_id": fresh["id"],
                "status": fresh.get("status", "online"),
            }
        )
    if any(
        k in update
        for k in (
            "username",
            "tag",
            "avatar_color",
            "avatar_letter",
            "avatar_url",
            "bio",
            "role",
        )
    ):
        await manager.broadcast({"type": "profile_update", "user": public_user(fresh)})
    # Any change that could affect the audience-aware visible roster
    # (status / role / avatar fields / ban) needs a fresh snapshot so the
    # server-merged `online` array picks up the new values. The snapshot is
    # cheap to recompute and is the single source of truth that all clients
    # render from.
    if any(
        k in update
        for k in (
            "status",
            "role",
            "username",
            "tag",
            "avatar_color",
            "avatar_letter",
            "avatar_url",
            "is_banned",
        )
    ):
        await broadcast_presence_snapshot()
    return fresh


@api_router.patch("/users/{user_id}")
async def patch_user(
    user_id: str,
    patch: UserPatch,
    current_user: dict = Depends(get_current_user),
):
    target = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    clean = _validate_patch_for_actor(
        target, patch.model_dump(exclude_unset=True), current_user
    )
    fresh = await _apply_patch(target, clean)
    online_ids = {u["id"] for u in manager.online_users()}
    return _user_full(fresh, online_ids)


@api_router.delete("/users/{user_id}")
async def delete_user(user_id: str, _: dict = Depends(require_admin)):
    target = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    hero_guard(target, "removed")
    await db.users.delete_one({"id": user_id})
    await manager.broadcast({"type": "user_removed", "user_id": user_id})
    await manager.kick_user(user_id)
    return {"ok": True}


@api_router.post("/users/batch")
async def batch_users(
    body: BatchPatch, current_user: dict = Depends(require_admin)
):
    if not body.user_ids:
        return {"updated": 0, "skipped": 0, "results": []}
    patch_dict = body.patch.model_dump(exclude_unset=True)
    results: list[dict] = []
    skipped = 0
    online_ids = {u["id"] for u in manager.online_users()}
    for uid in body.user_ids:
        target = await db.users.find_one({"id": uid}, {"_id": 0})
        if not target:
            skipped += 1
            continue
        try:
            clean = _validate_patch_for_actor(target, patch_dict, current_user)
            fresh = await _apply_patch(target, clean)
            results.append(_user_full(fresh, online_ids))
        except HTTPException:
            # skip individual failures (e.g. Hero protection); keep batch resilient
            skipped += 1
            continue
    return {"updated": len(results), "skipped": skipped, "results": results}


# --- channels admin ---


@api_router.post("/channels")
async def create_channel(
    payload: ChannelCreate, _: dict = Depends(require_admin)
):
    existing = await db.channels.find_one({"name": payload.name}, {"_id": 0})
    if existing:
        raise HTTPException(status_code=409, detail="Channel name already exists")
    doc = {
        "id": str(uuid.uuid4()),
        "name": payload.name,
        "is_readonly": payload.is_readonly,
        "created_at": now_utc().isoformat(),
    }
    await db.channels.insert_one(doc)
    out = {"id": doc["id"], "name": doc["name"], "is_readonly": doc["is_readonly"]}
    await manager.broadcast({"type": "channel_created", "channel": out})
    return out


@api_router.patch("/channels/{channel_id}")
async def patch_channel(
    channel_id: str,
    payload: ChannelPatch,
    _: dict = Depends(require_admin),
):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    upd: dict = {}
    if payload.name is not None and payload.name != channel["name"]:
        if channel["name"] == "Main":
            raise HTTPException(status_code=400, detail="Cannot rename Main")
        new_name = payload.name.strip()
        if not (1 <= len(new_name) <= 64) or any(ord(c) < 0x20 for c in new_name):
            raise HTTPException(status_code=400, detail="Invalid channel name")
        clash = await db.channels.find_one({"name": new_name}, {"_id": 0})
        if clash:
            raise HTTPException(status_code=409, detail="Channel name already exists")
        upd["name"] = new_name
    if payload.is_readonly is not None:
        upd["is_readonly"] = bool(payload.is_readonly)
    if not upd:
        return {
            "id": channel["id"],
            "name": channel["name"],
            "is_readonly": channel.get("is_readonly", False),
        }
    await db.channels.update_one({"id": channel_id}, {"$set": upd})
    fresh = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    out = {
        "id": fresh["id"],
        "name": fresh["name"],
        "is_readonly": fresh.get("is_readonly", False),
    }
    await manager.broadcast({"type": "channel_updated", "channel": out})
    return out


@api_router.delete("/channels/{channel_id}")
async def delete_channel(
    channel_id: str, _: dict = Depends(require_admin)
):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    if channel["name"] == "Main":
        raise HTTPException(status_code=400, detail="Main cannot be deleted")
    await db.channels.delete_one({"id": channel_id})
    await db.messages.delete_many({"channel_id": channel_id})
    await manager.broadcast({"type": "channel_deleted", "channel_id": channel_id})
    return {"ok": True}


@api_router.post("/channels/{channel_id}/clear")
async def clear_channel(
    channel_id: str, _: dict = Depends(require_admin)
):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    res = await db.messages.delete_many({"channel_id": channel_id})
    await manager.broadcast({"type": "channel_cleared", "channel_id": channel_id})
    return {"ok": True, "deleted": res.deleted_count}


# --- invites admin ---


@api_router.get("/invites")
async def list_invites(_: dict = Depends(require_admin)):
    rows = (
        await db.invite_codes.find({}, {"_id": 0})
        .sort("created_at", -1)
        .to_list(500)
    )
    user_ids: set[str] = set()
    for r in rows:
        if r.get("created_by"):
            user_ids.add(r["created_by"])
        if r.get("redeemed_by"):
            user_ids.add(r["redeemed_by"])
    usernames: dict[str, str] = {}
    if user_ids:
        async for u in db.users.find(
            {"id": {"$in": list(user_ids)}}, {"_id": 0, "id": 1, "username": 1}
        ):
            usernames[u["id"]] = u["username"]
    out = []
    for r in rows:
        out.append(
            {
                "code": r["code"],
                "created_by": r.get("created_by"),
                "created_by_username": usernames.get(r.get("created_by", "")),
                "redeemed_by": r.get("redeemed_by"),
                "redeemed_by_username": usernames.get(r.get("redeemed_by", ""))
                if r.get("redeemed_by")
                else None,
                "redeemed_at": r.get("redeemed_at"),
                "revoked": bool(r.get("revoked", False)),
                "created_at": r.get("created_at", ""),
            }
        )
    return out


@api_router.post("/invites/{code}/revoke")
async def revoke_invite(code: str, _: dict = Depends(require_admin)):
    code = code.strip().upper()
    inv = await db.invite_codes.find_one({"code": code}, {"_id": 0})
    if not inv:
        raise HTTPException(status_code=404, detail="Invite not found")
    if inv.get("redeemed_by"):
        raise HTTPException(status_code=400, detail="Invite already used")
    await db.invite_codes.update_one({"code": code}, {"$set": {"revoked": True}})
    return {"ok": True}


# --------------------------------------------------------------------------- #
# Avatars — upload + serve
# --------------------------------------------------------------------------- #


def _process_image_bytes(data: bytes, content_type: str) -> tuple[bytes, str]:
    """Return processed (bytes, content_type). Raises HTTPException on bad input."""
    img = Image.open(io.BytesIO(data))
    fmt = (img.format or "").upper()
    is_gif = fmt == "GIF" and getattr(img, "is_animated", False)

    if is_gif:
        if img.size[0] > MAX_GIF_DIM or img.size[1] > MAX_GIF_DIM:
            raise HTTPException(
                status_code=413,
                detail=f"animated GIF too large (max {MAX_GIF_DIM}x{MAX_GIF_DIM})",
            )
        # Bound CPU/disk: reject GIFs with pathological frame counts.
        n_frames = getattr(img, "n_frames", 1)
        if n_frames > MAX_GIF_FRAMES:
            raise HTTPException(
                status_code=413,
                detail=f"animated GIF has too many frames (max {MAX_GIF_FRAMES})",
            )
        # GIF: keep as-is (Pillow can re-save preserving frames)
        out = io.BytesIO()
        img.save(out, format="GIF", save_all=True, optimize=True, disposal=2)
        return out.getvalue(), "image/gif"

    # static raster — center-crop to square then resize to 256x256, save as webp
    img = img.convert("RGBA") if img.mode in ("P", "LA", "RGBA") else img.convert("RGB")
    w, h = img.size
    side = min(w, h)
    left = (w - side) // 2
    top = (h - side) // 2
    img = img.crop((left, top, left + side, top + side))
    img = img.resize((RASTER_AVATAR_DIM, RASTER_AVATAR_DIM), Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=88, method=6)
    return out.getvalue(), "image/webp"


@api_router.post("/users/me/avatar", response_model=UserOut)
async def upload_avatar(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    allowed = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"}
    if (file.content_type or "").lower() not in allowed:
        raise HTTPException(
            status_code=415,
            detail="Only PNG, JPEG, WEBP, or GIF images are accepted.",
        )
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty upload")
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Image too large (max {MAX_AVATAR_BYTES // (1024 * 1024)} MB).",
        )
    try:
        processed, ctype = _process_image_bytes(data, file.content_type or "")
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not decode image: {exc}")

    digest = hashlib.sha256(processed).hexdigest()[:16]
    await db.avatar_blobs.update_one(
        {"user_id": current_user["id"]},
        {
            "$set": {
                "user_id": current_user["id"],
                "data": processed,
                "content_type": ctype,
                "digest": digest,
                "updated_at": now_utc().isoformat(),
            }
        },
        upsert=True,
    )
    avatar_url = f"/api/avatars/{current_user['id']}?v={digest}"
    await db.users.update_one(
        {"id": current_user["id"]}, {"$set": {"avatar_url": avatar_url}}
    )
    fresh = await db.users.find_one({"id": current_user["id"]}, {"_id": 0})
    await manager.broadcast({"type": "profile_update", "user": public_user(fresh)})
    return UserOut(**public_user(fresh))


@app.get("/api/avatars/{user_id}")
async def serve_avatar(user_id: str):
    blob = await db.avatar_blobs.find_one({"user_id": user_id}, {"_id": 0})
    if not blob:
        raise HTTPException(status_code=404, detail="Not found")
    return FastAPIResponse(
        content=blob["data"],
        media_type=blob.get("content_type", "image/webp"),
        headers={"Cache-Control": "public, max-age=86400"},
    )


def _validate_message_media(data: bytes, content_type: str) -> dict:
    allowed = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"}
    ctype = (content_type or "").lower()
    if ctype not in allowed:
        raise HTTPException(
            status_code=415,
            detail="Only PNG, JPEG, WEBP, or GIF images are accepted.",
        )
    if not data:
        raise HTTPException(status_code=400, detail="Empty upload")
    if len(data) > MAX_MESSAGE_MEDIA_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Image too large (max {MAX_MESSAGE_MEDIA_BYTES // (1024 * 1024)} MB).",
        )
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()
        width, height = img.size
        frames = getattr(img, "n_frames", 1)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not decode image: {exc}")
    if ctype == "image/gif" and frames > MAX_GIF_FRAMES:
        raise HTTPException(
            status_code=413,
            detail=f"animated GIF has too many frames (max {MAX_GIF_FRAMES})",
        )
    return {"width": width, "height": height, "content_type": ctype}


@api_router.post("/message-media", response_model=MessageAttachment)
async def upload_message_media(
    file: UploadFile = File(...),
    _: dict = Depends(get_current_user),
):
    data = await file.read()
    meta = _validate_message_media(data, file.content_type or "")
    media_id = str(uuid.uuid4())
    digest = hashlib.sha256(data).hexdigest()[:16]
    filename = (file.filename or "image").strip()[:120] or "image"
    doc = {
        "id": media_id,
        "data": data,
        "content_type": meta["content_type"],
        "filename": filename,
        "size": len(data),
        "width": meta["width"],
        "height": meta["height"],
        "digest": digest,
        "created_at": now_utc().isoformat(),
    }
    await db.message_blobs.insert_one(doc)
    return MessageAttachment(
        url=f"/api/message-media/{media_id}?v={digest}",
        content_type=meta["content_type"],
        filename=filename,
        size=len(data),
        width=meta["width"],
        height=meta["height"],
    )


@app.get("/api/message-media/{media_id}")
async def serve_message_media(media_id: str):
    blob = await db.message_blobs.find_one({"id": media_id}, {"_id": 0})
    if not blob:
        raise HTTPException(status_code=404, detail="Not found")
    return FastAPIResponse(
        content=blob["data"],
        media_type=blob.get("content_type", "application/octet-stream"),
        headers={"Cache-Control": "public, max-age=86400"},
    )


@api_router.post("/users/{user_id}/avatar")
async def admin_upload_avatar(
    user_id: str,
    file: UploadFile = File(...),
    _: dict = Depends(require_admin),
):
    """Admin can upload a profile picture for any user (real or ghost). Same
    validation pipeline as `/users/me/avatar`. Broadcasts `profile_update` so
    the live-avatar pipeline updates everyone's view within ~2s."""
    target = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    allowed = {"image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"}
    if (file.content_type or "").lower() not in allowed:
        raise HTTPException(
            status_code=415,
            detail="Only PNG, JPEG, WEBP, or GIF images are accepted.",
        )
    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty upload")
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Image too large (max {MAX_AVATAR_BYTES // (1024 * 1024)} MB).",
        )
    try:
        processed, ctype = _process_image_bytes(data, file.content_type or "")
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail=f"Could not decode image: {exc}")

    digest = hashlib.sha256(processed).hexdigest()[:16]
    await db.avatar_blobs.update_one(
        {"user_id": user_id},
        {
            "$set": {
                "user_id": user_id,
                "data": processed,
                "content_type": ctype,
                "digest": digest,
                "updated_at": now_utc().isoformat(),
            }
        },
        upsert=True,
    )
    avatar_url = f"/api/avatars/{user_id}?v={digest}"
    await db.users.update_one({"id": user_id}, {"$set": {"avatar_url": avatar_url}})
    fresh = await db.users.find_one({"id": user_id}, {"_id": 0})
    await manager.broadcast({"type": "profile_update", "user": public_user(fresh)})
    await broadcast_presence_snapshot()
    out = {**fresh}
    out.pop("_id", None)
    out.pop("password_hash", None)
    return out


# --------------------------------------------------------------------------- #
# Phase 4 — admin audit log: impersonated messages
# --------------------------------------------------------------------------- #


@api_router.get("/admin/audit/impersonations")
async def audit_impersonations(
    sender_id: Optional[str] = Query(default=None),
    posted_as_id: Optional[str] = Query(default=None),
    channel_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    since: Optional[str] = Query(default=None),
    until: Optional[str] = Query(default=None),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=50, ge=1, le=200),
    _: dict = Depends(require_admin),
):
    """Admin-only feed of every message posted via `impersonate_user_id`.
    Each row carries the real sender (admin) and the posted-as identity
    fully resolved so the UI can render avatars without follow-up calls."""
    query: dict = {"impersonated_by_user_id": {"$ne": None}}
    if sender_id:
        query["impersonated_by_user_id"] = sender_id
    if posted_as_id:
        query["user_id"] = posted_as_id
    if channel_id:
        query["channel_id"] = channel_id
    if q:
        query["text"] = {"$regex": re.escape(q), "$options": "i"}
    date_clause: dict = {}
    if since:
        date_clause["$gte"] = since
    if until:
        date_clause["$lte"] = until
    if date_clause:
        query["created_at"] = date_clause

    total = await db.messages.count_documents(query)
    skip = (page - 1) * page_size
    rows = (
        await db.messages.find(query, {"_id": 0})
        .sort("created_at", -1)
        .skip(skip)
        .limit(page_size)
        .to_list(page_size)
    )

    # Resolve sender + posted-as user info in one batch each — keep response
    # self-contained so the UI doesn't have to follow up per row.
    sender_ids = {r.get("impersonated_by_user_id") for r in rows if r.get("impersonated_by_user_id")}
    target_ids = {r.get("user_id") for r in rows if r.get("user_id")}
    channel_ids = {r.get("channel_id") for r in rows if r.get("channel_id")}

    senders: dict = {}
    if sender_ids:
        async for u in db.users.find(
            {"id": {"$in": list(sender_ids)}}, {"_id": 0, "password_hash": 0}
        ):
            senders[u["id"]] = public_user(u)
    targets: dict = {}
    if target_ids:
        async for u in db.users.find(
            {"id": {"$in": list(target_ids)}}, {"_id": 0, "password_hash": 0}
        ):
            d = public_user(u)
            d["is_ghost"] = bool(u.get("is_ghost"))
            targets[u["id"]] = d
    channels: dict = {}
    if channel_ids:
        async for c in db.channels.find(
            {"id": {"$in": list(channel_ids)}}, {"_id": 0}
        ):
            channels[c["id"]] = {"id": c["id"], "name": c["name"]}

    items = []
    for r in rows:
        items.append(
            {
                "id": r.get("id"),
                "created_at": r.get("created_at"),
                "channel": channels.get(r.get("channel_id"))
                or {"id": r.get("channel_id"), "name": "(removed)"},
                "channel_id": r.get("channel_id"),
                "sender": senders.get(r.get("impersonated_by_user_id"))
                or {"id": r.get("impersonated_by_user_id"), "username": "(deleted admin)"},
                "posted_as": targets.get(r.get("user_id"))
                or {
                    "id": r.get("user_id"),
                    "username": r.get("username_snapshot") or "(deleted user)",
                    "tag": "",
                    "avatar_color": r.get("avatar_color_snapshot"),
                    "avatar_letter": r.get("avatar_letter_snapshot"),
                    "avatar_url": r.get("avatar_url_snapshot"),
                    "is_ghost": False,
                },
                "text": r.get("text", ""),
            }
        )
    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": items,
    }


# --------------------------------------------------------------------------- #
# Bulk user create (admin)
# --------------------------------------------------------------------------- #


class BulkUserItem(BaseModel):
    username: str
    password: str
    avatar_url: Optional[str] = None
    bio: Optional[str] = None


class BulkUsersIn(BaseModel):
    users: list[BulkUserItem]


@api_router.get("/users/mentionable")
async def mentionable_users(
    channel_id: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=""),
    limit: int = Query(default=8, ge=1, le=500),
    current_user: dict = Depends(get_current_user),
):
    """Suggestions for the @-mention popover in the message composer.

    Returns recent posters in the given channel first (most-recent first,
    deduplicated), then alphabetical fill from the rest of the user table.
    `q` is a case-insensitive prefix filter on username."""
    qn = (q or "").strip().lower()

    recent_authors: list[str] = []
    seen_ids: set[str] = set()
    if channel_id:
        async for m in (
            db.messages.find(
                {"channel_id": channel_id}, {"_id": 0, "user_id": 1}
            )
            .sort("created_at", -1)
            .limit(200)
        ):
            uid = m.get("user_id")
            if uid and uid not in seen_ids:
                seen_ids.add(uid)
                recent_authors.append(uid)

    out: list[dict] = []
    out_ids: set[str] = set()

    if recent_authors:
        rows = await db.users.find(
            {"id": {"$in": recent_authors}}, {"_id": 0, "password_hash": 0}
        ).to_list(len(recent_authors))
        by_id = {u["id"]: u for u in rows}
        for uid in recent_authors:
            u = by_id.get(uid)
            if not u:
                continue
            if qn and not u["username"].lower().startswith(qn):
                continue
            out.append(mention_view(u))
            out_ids.add(u["id"])
            if len(out) >= limit:
                break

    if len(out) < limit:
        query: dict = {}
        if qn:
            query["username"] = {"$regex": f"^{re.escape(qn)}", "$options": "i"}
        async for u in (
            db.users.find(query, {"_id": 0, "password_hash": 0})
            .sort("username", 1)
            .limit(limit + 30)
        ):
            if u["id"] in out_ids:
                continue
            out.append(mention_view(u))
            out_ids.add(u["id"])
            if len(out) >= limit:
                break

    return out[:limit]


@api_router.post("/users/bulk")
async def bulk_create_users(
    body: BulkUsersIn, _: dict = Depends(require_admin)
):
    created: list[dict] = []
    errors: list[dict] = []
    if not body.users:
        return {"created": [], "errors": []}
    if len(body.users) > 200:
        raise HTTPException(status_code=400, detail="Bulk batch limited to 200 rows")

    # cache existing usernames once
    existing = set()
    async for u in db.users.find({}, {"_id": 0, "username": 1}):
        existing.add(u["username"].lower())

    # also catch duplicates within the same batch
    seen: set[str] = set()

    for idx, item in enumerate(body.users):
        uname_raw = (item.username or "").strip()
        if (
            len(uname_raw) < 2
            or len(uname_raw) > 24
            or not all(c.isalnum() or c in "._-" for c in uname_raw)
        ):
            errors.append(
                {"index": idx, "username": uname_raw, "reason": "invalid username"}
            )
            continue
        if uname_raw.lower() in existing or uname_raw.lower() in seen:
            errors.append(
                {"index": idx, "username": uname_raw, "reason": "duplicate"}
            )
            continue
        if not item.password or len(item.password) < 6:
            errors.append(
                {"index": idx, "username": uname_raw, "reason": "password too short"}
            )
            continue
        avatar_url = (item.avatar_url or "").strip() or None
        if avatar_url:
            if len(avatar_url) > 4096 or not EXTERNAL_AVATAR_URL_RE.match(avatar_url):
                errors.append(
                    {"index": idx, "username": uname_raw, "reason": "bad avatar_url"}
                )
                continue
        bio = (item.bio or "").strip() or None
        if bio and len(bio) > 280:
            errors.append(
                {"index": idx, "username": uname_raw, "reason": "bio > 280 chars"}
            )
            continue
        user_doc = {
            "id": str(uuid.uuid4()),
            "username": uname_raw,
            "password_hash": hash_password(item.password),
            "role": "member",
            "tag": generate_tag(),
            "avatar_color": avatar_color_for(uname_raw),
            "avatar_letter": avatar_letter_for(uname_raw),
            "avatar_url": avatar_url,
            "bio": bio,
            "status": "online",
            "is_banned": False,
            "is_muted": False,
            "created_at": now_utc().isoformat(),
        }
        try:
            await db.users.insert_one(user_doc)
        except Exception as exc:  # noqa: BLE001
            errors.append(
                {"index": idx, "username": uname_raw, "reason": f"db error: {exc}"}
            )
            continue
        seen.add(uname_raw.lower())
        await manager.broadcast({"type": "user_created", "user": public_user(user_doc)})
        created.append(_user_full(user_doc, set()))

    return {"created": created, "errors": errors}


# --------------------------------------------------------------------------- #
# Notifications (mentions)
# --------------------------------------------------------------------------- #


@api_router.get("/notifications")
async def list_notifications(
    unread: Optional[bool] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    current_user: dict = Depends(get_current_user),
):
    query: dict = {"user_id": current_user["id"]}
    if unread is True:
        query["read"] = False
    rows = (
        await db.notifications.find(query, {"_id": 0})
        .sort("created_at", -1)
        .to_list(limit)
    )
    unread_count = await db.notifications.count_documents(
        {"user_id": current_user["id"], "read": False}
    )
    return {"items": rows, "unread_count": unread_count}


@api_router.post("/notifications/{notif_id}/read")
async def mark_notif_read(
    notif_id: str, current_user: dict = Depends(get_current_user)
):
    res = await db.notifications.update_one(
        {"id": notif_id, "user_id": current_user["id"]},
        {"$set": {"read": True}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"ok": True}


@api_router.post("/notifications/read-all")
async def mark_all_notifs_read(current_user: dict = Depends(get_current_user)):
    res = await db.notifications.update_many(
        {"user_id": current_user["id"], "read": False},
        {"$set": {"read": True}},
    )
    return {"ok": True, "updated": res.modified_count}


# --------------------------------------------------------------------------- #
# WebSocket endpoint
# --------------------------------------------------------------------------- #


async def _resolve_ws_user(websocket: WebSocket, token_q: Optional[str]) -> Optional[dict]:
    # Diagnostic log at upgrade entry: surfaces SameSite / cross-origin /
    # missing-cookie issues immediately. cookies key list (NEVER the
    # value) + has-query-token + origin is enough to triage.
    cookie_keys = list(websocket.cookies.keys())
    origin = websocket.headers.get("origin")
    logger.info(
        "WS upgrade attempt: cookies=%s query_token=%s origin=%s",
        cookie_keys, bool(token_q), origin,
    )
    token = token_q
    if not token:
        # browsers send cookies on the WS upgrade for same-origin requests
        token = websocket.cookies.get(COOKIE_NAME)
    if not token:
        logger.info(
            "WS upgrade REJECTED: no token (cookie %r missing, query absent)",
            COOKIE_NAME,
        )
        return None
    user_id = decode_jwt(token)
    if not user_id:
        logger.info("WS upgrade REJECTED: jwt decode failed")
        return None
    user = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not user:
        logger.info("WS upgrade REJECTED: user not found id=%s", user_id)
        return None
    if user.get("is_banned"):
        logger.info("WS upgrade REJECTED: banned %s", user.get("username"))
        return None
    if user.get("is_ghost"):
        logger.info("WS upgrade REJECTED: is_ghost %s", user.get("username"))
        return None
    logger.info("WS upgrade OK: user=%s id=%s", user.get("username"), user_id)
    return user


@app.websocket("/api/ws")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = Query(default=None)):
    user = await _resolve_ws_user(websocket, token)
    if not user:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await websocket.accept()
    became_online = await manager.connect(websocket, user)

    # initial state for this client — includes the Phase-3 presence snapshot
    # (visible-online roster: real online + visible ghosts + ephemeral fillers).
    snapshot = await compute_presence_snapshot()
    await websocket.send_json({
        "type": "hello",
        "user": public_user(user),
        "online": manager.online_users(),
        "snapshot": _serialize_snapshot_for(
            snapshot, is_admin=user.get("role") == "admin"
        ),
    })

    if became_online:
        await manager.broadcast({"type": "presence_join", "user": public_user(user)})
        await broadcast_presence_snapshot()

    try:
        while True:
            data = await websocket.receive_json()
            mtype = data.get("type")
            if mtype == "ping":
                await websocket.send_json({"type": "pong"})
                continue
            if mtype == "send":
                channel_id = data.get("channel_id")
                text = (data.get("text") or "").strip()
                imp_id = data.get("impersonate_user_id")
                attachment = data.get("attachment") if isinstance(data.get("attachment"), dict) else None
                reply_to_id = data.get("reply_to_id")
                if attachment:
                    try:
                        attachment = MessageAttachment(**attachment).model_dump()
                    except Exception:
                        await websocket.send_json(
                            {"type": "error", "message": "Invalid attachment."}
                        )
                        continue
                if len(text) > 2000 or (not text and not attachment):
                    continue
                # refresh user on each send to honor mute toggles
                fresh = await db.users.find_one({"id": user["id"]}, {"_id": 0})
                if not fresh or fresh.get("is_banned"):
                    await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                    return
                # resolve target channel (default to Main if not specified)
                channel = None
                if channel_id:
                    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
                if not channel:
                    channel = await db.channels.find_one({"name": "Main"}, {"_id": 0})
                if not channel:
                    continue

                is_admin = fresh.get("role") == "admin"
                # Admin-only impersonation. Non-admins attempting it get an error.
                author = fresh
                impersonated_by: Optional[dict] = None
                if imp_id:
                    if not is_admin:
                        await websocket.send_json(
                            {"type": "error", "message": "Only admins can post as another user."}
                        )
                        continue
                    target = await _resolve_impersonate_target(imp_id)
                    if not target:
                        await websocket.send_json(
                            {"type": "error", "message": "Target user not found."}
                        )
                        continue
                    if target.get("is_banned"):
                        await websocket.send_json(
                            {"type": "error", "message": "Target user is banned."}
                        )
                        continue
                    author = target
                    impersonated_by = fresh

                if not is_admin:
                    if fresh.get("is_muted"):
                        await websocket.send_json({"type": "error", "message": "You are muted."})
                        continue
                    if channel.get("is_readonly"):
                        await websocket.send_json({"type": "error", "message": "This channel is read-only."})
                        continue
                reply_to = None
                if reply_to_id:
                    reply_to = await db.messages.find_one(
                        {"id": reply_to_id, "channel_id": channel["id"]}, {"_id": 0}
                    )
                    if not reply_to:
                        await websocket.send_json(
                            {"type": "error", "message": "Reply target not found."}
                        )
                        continue
                await _store_and_broadcast_message(
                    channel,
                    author,
                    text,
                    impersonated_by=impersonated_by,
                    attachment=attachment,
                    reply_to=reply_to,
                )
    except WebSocketDisconnect:
        pass
    except Exception as exc:  # noqa: BLE001
        logger.warning("ws error for %s: %s", user.get("username"), exc)
    finally:
        gone = await manager.disconnect(websocket, user["id"])
        if gone:
            await manager.broadcast({"type": "presence_leave", "user_id": user["id"]})
            await broadcast_presence_snapshot()


# --------------------------------------------------------------------------- #
# Phase 3 — settings, ghosts, type-as-user
# --------------------------------------------------------------------------- #


@api_router.get("/settings/public")
async def settings_public(current_user: dict = Depends(get_current_user)):
    snap = await compute_presence_snapshot()
    return _serialize_snapshot_for(snap, is_admin=current_user.get("role") == "admin")


@api_router.patch("/settings")
async def settings_patch(body: SettingsPatch, _: dict = Depends(require_admin)):
    update: dict = {}
    fields_set = body.model_fields_set
    # Explicit `null` in the body must clear the override; Pydantic
    # `exclude_unset` distinguishes "field absent from body" (not in
    # `model_fields_set`) from "field explicitly set to None".
    if body.clear_online or (
        "online_count_override" in fields_set and body.online_count_override is None
    ):
        update["online_count_override"] = None
    elif body.online_count_override is not None:
        if body.online_count_override < 0 or body.online_count_override > 1_000_000_000:
            raise HTTPException(
                status_code=400,
                detail="online_count_override out of range (must be 0–1,000,000,000)",
            )
        update["online_count_override"] = int(body.online_count_override)
    if body.clear_total or (
        "total_members_count_override" in fields_set
        and body.total_members_count_override is None
    ):
        update["total_members_count_override"] = None
    elif body.total_members_count_override is not None:
        if body.total_members_count_override < 0 or body.total_members_count_override > 1_000_000_000:
            raise HTTPException(
                status_code=400,
                detail="total_members_count_override out of range (must be 0–1,000,000,000)",
            )
        update["total_members_count_override"] = int(body.total_members_count_override)
    await get_settings()  # ensure singleton exists
    if update:
        await db.app_settings.update_one(
            {"id": SETTINGS_DOC_ID}, {"$set": update}, upsert=True
        )
    snap = await compute_presence_snapshot()
    # Audience-aware broadcast: admins receive the full telemetry payload,
    # everyone else gets only the public-facing shape.
    await manager.broadcast_split(
        {"type": "settings_update", "snapshot": _serialize_snapshot_for(snap, True)},
        {"type": "settings_update", "snapshot": _serialize_snapshot_for(snap, False)},
    )
    # The HTTP caller is the admin who made the change, so return the full
    # admin-shape snapshot here.
    return _serialize_snapshot_for(snap, True)


# ---------- Ghosts ---------- #


def _ghost_username_ok(u: str) -> bool:
    if not (2 <= len(u) <= 24):
        return False
    if not u[0].isalnum():
        return False
    return all(c.isalnum() or c in "._-" for c in u)


def _random_ghost_username(taken: set[str]) -> str:
    rng = random.Random()
    for _ in range(50):
        adj = rng.choice(GHOST_USERNAME_ADJECTIVES)
        noun = rng.choice(GHOST_USERNAME_NOUNS)
        sfx = rng.randrange(0, 1000)
        u = f"{adj}_{noun}_{sfx:03d}"
        if u.lower() not in taken:
            return u
    return f"ghost_{secrets.token_hex(3)}"


def _build_ghost_doc(item: dict) -> dict:
    uname = (item.get("username") or "").strip()
    color = item.get("avatar_color") or avatar_color_for(uname)
    if color not in AVATAR_COLORS:
        color = avatar_color_for(uname)
    letter = ((item.get("avatar_letter") or avatar_letter_for(uname)) or "?")[:1].upper() or "?"
    status = item.get("status") or "online"
    if status not in STATUS_CHOICES:
        status = "online"
    avatar_url = (item.get("avatar_url") or "").strip() or None
    if avatar_url and (len(avatar_url) > 4096 or not EXTERNAL_AVATAR_URL_RE.match(avatar_url)):
        raise HTTPException(status_code=400, detail="bad avatar_url")
    bio = (item.get("bio") or "").strip() or None
    if bio and len(bio) > 280:
        raise HTTPException(status_code=400, detail="bio too long")
    return {
        "id": str(uuid.uuid4()),
        "username": uname,
        "password_hash": None,
        "role": "member",
        "tag": ((item.get("tag") or generate_tag()) or "")[:8],
        "avatar_color": color,
        "avatar_letter": letter,
        "avatar_url": avatar_url,
        "bio": bio,
        "status": status,
        "is_banned": False,
        "is_muted": False,
        "is_ghost": True,
        "ghost_visible_online": bool(item.get("ghost_visible_online", True)),
        "created_at": now_utc().isoformat(),
    }


def _ghost_out(g: dict) -> dict:
    out = {**g}
    out.pop("_id", None)
    out.pop("password_hash", None)
    out["is_ghost"] = True
    out["ghost_visible_online"] = bool(g.get("ghost_visible_online", True))
    return out


@api_router.get("/ghosts")
async def list_ghosts(_: dict = Depends(require_admin)):
    rows = (
        await db.users.find({"is_ghost": True}, {"_id": 0, "password_hash": 0})
        .sort("created_at", -1)
        .to_list(2000)
    )
    return [_ghost_out(r) for r in rows]


@api_router.post("/ghosts")
async def create_ghost(body: GhostCreate, _: dict = Depends(require_admin)):
    uname = (body.username or "").strip()
    if not _ghost_username_ok(uname):
        raise HTTPException(status_code=400, detail="invalid username")
    existing = await db.users.find_one({"username": uname}, {"_id": 0})
    if existing:
        raise HTTPException(status_code=409, detail="Username already taken")
    doc = _build_ghost_doc(body.model_dump())
    await db.users.insert_one(doc)
    out = _ghost_out(doc)
    # `ghost_*` events expose the ghost concept itself — admin-only by design.
    # Non-admin clients learn about ghosts implicitly through the audience-
    # serialized `settings_update` snapshot, where ghost rows are
    # indistinguishable from real users.
    await manager.broadcast_admin_only({"type": "ghost_created", "ghost": out})
    await broadcast_presence_snapshot()
    return out


@api_router.post("/ghosts/bulk")
async def bulk_create_ghosts(body: GhostBulkCreate, _: dict = Depends(require_admin)):
    target_n = body.count if body.count is not None else (len(body.usernames or []))
    if target_n is None or target_n <= 0:
        raise HTTPException(status_code=400, detail="count or usernames required")
    if target_n > 200:
        raise HTTPException(status_code=400, detail="bulk batch limited to 200")
    taken: set[str] = set()
    async for u in db.users.find({}, {"_id": 0, "username": 1}):
        taken.add(u["username"].lower())
    docs: list[dict] = []
    errors: list[dict] = []
    if body.usernames:
        for uname in body.usernames:
            uname = (uname or "").strip()
            if not _ghost_username_ok(uname):
                errors.append({"username": uname, "reason": "invalid"})
                continue
            if uname.lower() in taken:
                errors.append({"username": uname, "reason": "duplicate"})
                continue
            taken.add(uname.lower())
            docs.append(
                _build_ghost_doc(
                    {"username": uname, "ghost_visible_online": body.visible_online}
                )
            )
    else:
        for _i in range(target_n):
            uname = _random_ghost_username(taken)
            taken.add(uname.lower())
            docs.append(
                _build_ghost_doc(
                    {"username": uname, "ghost_visible_online": body.visible_online}
                )
            )
    if docs:
        await db.users.insert_many([{**d} for d in docs])
        for d in docs:
            await manager.broadcast_admin_only(
                {"type": "ghost_created", "ghost": _ghost_out(d)}
            )
        await broadcast_presence_snapshot()
    return {"created": [_ghost_out(d) for d in docs], "errors": errors}


@api_router.patch("/ghosts/{ghost_id}")
async def patch_ghost(
    ghost_id: str, body: GhostPatch, _: dict = Depends(require_admin)
):
    target = await db.users.find_one(
        {"id": ghost_id, "is_ghost": True}, {"_id": 0}
    )
    if not target:
        raise HTTPException(status_code=404, detail="Ghost not found")
    raw = body.model_dump(exclude_unset=True)
    update: dict = {}
    if raw.get("username") is not None:
        u = (raw["username"] or "").strip()
        if not _ghost_username_ok(u):
            raise HTTPException(status_code=400, detail="invalid username")
        if u != target["username"]:
            clash = await db.users.find_one({"username": u}, {"_id": 0})
            if clash and clash["id"] != target["id"]:
                raise HTTPException(status_code=409, detail="Username already taken")
        update["username"] = u
    if raw.get("tag") is not None:
        update["tag"] = (raw["tag"] or "").strip()[:8] or generate_tag()
    if raw.get("avatar_color"):
        if raw["avatar_color"] in AVATAR_COLORS:
            update["avatar_color"] = raw["avatar_color"]
    if raw.get("avatar_letter") is not None:
        update["avatar_letter"] = (
            (raw["avatar_letter"] or "?").strip()[:1].upper() or "?"
        )
    if "avatar_url" in raw:
        url = (raw.get("avatar_url") or "").strip()
        if not url:
            update["avatar_url"] = None
        else:
            if len(url) > 4096 or not EXTERNAL_AVATAR_URL_RE.match(url):
                raise HTTPException(status_code=400, detail="bad avatar_url")
            update["avatar_url"] = url
    if "bio" in raw:
        bio = (raw.get("bio") or "").strip()
        if len(bio) > 280:
            raise HTTPException(status_code=400, detail="bio too long")
        update["bio"] = bio or None
    if raw.get("status") is not None:
        if raw["status"] not in STATUS_CHOICES:
            raise HTTPException(status_code=400, detail="bad status")
        update["status"] = raw["status"]
    if raw.get("ghost_visible_online") is not None:
        update["ghost_visible_online"] = bool(raw["ghost_visible_online"])
    if update:
        await db.users.update_one({"id": ghost_id}, {"$set": update})
    fresh = await db.users.find_one(
        {"id": ghost_id}, {"_id": 0, "password_hash": 0}
    )
    out = _ghost_out(fresh)
    await manager.broadcast_admin_only({"type": "ghost_updated", "ghost": out})
    await broadcast_presence_snapshot()
    return out


@api_router.delete("/ghosts/{ghost_id}")
async def delete_ghost(ghost_id: str, _: dict = Depends(require_admin)):
    target = await db.users.find_one(
        {"id": ghost_id, "is_ghost": True}, {"_id": 0}
    )
    if not target:
        raise HTTPException(status_code=404, detail="Ghost not found")
    await db.users.delete_one({"id": ghost_id})
    await manager.broadcast_admin_only(
        {"type": "ghost_deleted", "ghost_id": ghost_id}
    )
    await broadcast_presence_snapshot()
    return {"ok": True}


# ---------- type-as-user picker source ---------- #


@api_router.get("/admin/typeable")
async def admin_typeable(
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    _: dict = Depends(require_admin),
):
    qn = (q or "").strip().lower()
    query: dict = {}
    if qn:
        query["username"] = {"$regex": f"^{re.escape(qn)}", "$options": "i"}
    rows = (
        await db.users.find(query, {"_id": 0, "password_hash": 0})
        .sort("username", 1)
        .to_list(limit + 50)
    )
    out: list[dict] = []
    for u in rows:
        if u.get("is_banned"):
            continue
        d = public_user(u)
        if u.get("is_ghost"):
            d["is_ghost"] = True
        out.append(d)
        if len(out) >= limit:
            break
    # Append Discord-mirror ghosts so admin can post as any of them via the
    # IdentityPicker. Same id/username/avatar shape as real users; the
    # `mirror:` prefix on `id` routes the impersonation through the mirror
    # resolver server-side. Filter by `q` against label/username.
    if len(out) < limit:
        mg_cursor = db.mirror_ghosts.find({}, {"_id": 0}).sort("imported_at", 1)
        async for g in mg_cursor:
            label = (
                g.get("nickname_override")
                or g.get("display_name")
                or g.get("username")
                or "user"
            )
            if qn and not label.lower().startswith(qn) and not (g.get("username") or "").lower().startswith(qn):
                continue
            out.append(public_mirror_ghost(g))
            if len(out) >= limit:
                break
    return out


# --------------------------------------------------------------------------- #
# Startup — seed admin & default channel
# --------------------------------------------------------------------------- #


async def seed_admin() -> None:
    existing = await db.users.find_one({"username": "Hero"}, {"_id": 0})
    if existing:
        # Make sure role/admin invariants are intact even after manual edits
        updates: dict = {}
        if existing.get("role") != "admin":
            updates["role"] = "admin"
        if existing.get("is_banned"):
            updates["is_banned"] = False
        if updates:
            await db.users.update_one({"id": existing["id"]}, {"$set": updates})
        logger.info("Admin Hero already seeded.")
        return

    user = {
        "id": str(uuid.uuid4()),
        "username": "Hero",
        "password_hash": hash_password("wppq2001.."),
        "role": "admin",
        "tag": "0001",
        "avatar_color": avatar_color_for("Hero"),
        "avatar_letter": avatar_letter_for("Hero"),
        "status": "online",
        "is_banned": False,
        "is_muted": False,
        "created_at": now_utc().isoformat(),
    }
    await db.users.insert_one(user)
    logger.info("Seeded admin user Hero.")


async def seed_main_channel() -> None:
    existing = await db.channels.find_one({"name": "Main"}, {"_id": 0})
    if existing:
        return
    channel = {
        "id": str(uuid.uuid4()),
        "name": "Main",
        "is_readonly": False,
        "created_at": now_utc().isoformat(),
    }
    await db.channels.insert_one(channel)
    logger.info("Seeded #Main channel.")


@app.on_event("startup")
async def on_startup() -> None:
    # unique index on username + invite code
    await db.users.create_index("username", unique=True)
    await db.users.create_index("id", unique=True)
    await db.invite_codes.create_index("code", unique=True)
    await db.channels.create_index("name", unique=True)
    await db.messages.create_index([("channel_id", 1), ("created_at", -1)])
    await db.messages.create_index("mentioned_user_ids")
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    await db.notifications.create_index("id", unique=True)
    await db.avatar_blobs.create_index("user_id", unique=True)
    await db.message_blobs.create_index("id", unique=True)
    await seed_admin()
    await seed_main_channel()
    # Discord mirror: ensure indexes, rehydrate channel-link cache,
    # and auto-connect the gateway if a stored token exists.
    await mirror.startup_hook()


@app.on_event("shutdown")
async def on_shutdown() -> None:
    await mirror.shutdown_hook()
    client.close()


# --------------------------------------------------------------------------- #
# Wire up & CORS
# --------------------------------------------------------------------------- #

# --------------------------------------------------------------------------- #
# Discord Ghost Mirror — admin-only routes under /api/discord/*
# --------------------------------------------------------------------------- #
import mirror  # noqa: E402  (after FT models exist)

mirror.register(
    api_router,
    db=db,
    ws_manager=manager,
    require_admin=require_admin,
    MessageAttachment=MessageAttachment,
    avatar_color_for=avatar_color_for,
    avatar_letter_for=avatar_letter_for,
    now_utc=now_utc,
)

app.include_router(api_router)

# Same-origin in this deployment, but be explicit so cookies work either way.
_cors_origins_env = os.environ.get("CORS_ORIGINS", "*").split(",")
_cors_origins = [o.strip() for o in _cors_origins_env if o.strip()]

if len(_cors_origins) == 1 and _cors_origins[0] == "*":
    # With credentials, browsers reject Access-Control-Allow-Origin: *.
    # Reflect any origin via regex so httpOnly cookies survive cross-origin.
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=".*",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
