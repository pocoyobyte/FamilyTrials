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
from typing import Optional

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

mongo_url = os.environ["MONGO_URL"]
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ["DB_NAME"]]

JWT_SECRET = os.environ.get("JWT_SECRET", "invitechat-dev-secret-change-in-prod-32chars")
JWT_ALGO = "HS256"
JWT_EXP_HOURS = 24 * 7  # one week
COOKIE_NAME = "access_token"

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
        secure=True,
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


# matches @username tokens in message bodies (alphanumeric + . _, length 2-24)
MENTION_RE = re.compile(r"@([A-Za-z0-9_.]{2,24})")
# permitted external avatar URL pattern (or data:image/... up to 4 KB caller-side)
EXTERNAL_AVATAR_URL_RE = re.compile(
    r"^(https?://|data:image/(png|jpe?g|gif|webp);)",
    re.IGNORECASE,
)
MAX_AVATAR_BYTES = 10 * 1024 * 1024  # 10 MB
MAX_GIF_DIM = 512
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
        if not all(c.isalnum() or c in "._-" for c in v):
            raise ValueError("username can only contain letters, digits, . _ -")
        return v

    @field_validator("password")
    @classmethod
    def validate_password(cls, v: str) -> str:
        if len(v) < 6:
            raise ValueError("password must be at least 6 chars")
        return v


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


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
    mentioned_user_ids: list[str] = []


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

    async def broadcast(self, payload: dict) -> None:
        dead: list[tuple[str, WebSocket]] = []
        # snapshot to avoid mutation during iteration
        for uid, sockets in list(self._sockets.items()):
            for ws in list(sockets):
                try:
                    await ws.send_json(payload)
                except Exception:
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
        for ws in sockets:
            try:
                await ws.send_json(payload)
            except Exception:
                pass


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
    if not user or not verify_password(payload.password, user["password_hash"]):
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
    return [MessageOut(**r) for r in rows]


async def _store_and_broadcast_message(channel: dict, user: dict, text: str) -> dict:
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
    await db.messages.insert_one(msg.copy())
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

    is_admin = current_user.get("role") == "admin"
    # Phase-3 hook: admin may send as another user. Ignored for non-admins.
    author = current_user
    if impersonate_user_id and is_admin:
        target = await db.users.find_one({"id": impersonate_user_id}, {"_id": 0})
        if target:
            author = target

    if not is_admin:
        if current_user.get("is_muted"):
            raise HTTPException(status_code=403, detail="You are muted in this server.")
        if channel.get("is_readonly"):
            raise HTTPException(status_code=403, detail="This channel is read-only.")

    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message cannot be empty")
    msg = await _store_and_broadcast_message(channel, author, text)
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
    _: dict = Depends(require_admin),
):
    query: dict = {}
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
    if any(k in update for k in ("username", "tag", "avatar_color", "avatar_letter", "avatar_url", "bio", "role")):
        await manager.broadcast({"type": "profile_update", "user": public_user(fresh)})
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
            out.append(public_user(u))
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
            out.append(public_user(u))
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
    token = token_q
    if not token:
        # browsers send cookies on the WS upgrade for same-origin requests
        token = websocket.cookies.get(COOKIE_NAME)
    if not token:
        return None
    user_id = decode_jwt(token)
    if not user_id:
        return None
    user = await db.users.find_one({"id": user_id}, {"_id": 0})
    if not user or user.get("is_banned"):
        return None
    return user


@app.websocket("/api/ws")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = Query(default=None)):
    user = await _resolve_ws_user(websocket, token)
    if not user:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    await websocket.accept()
    became_online = await manager.connect(websocket, user)

    # initial state for this client
    await websocket.send_json({
        "type": "hello",
        "user": public_user(user),
        "online": manager.online_users(),
    })

    if became_online:
        await manager.broadcast({"type": "presence_join", "user": public_user(user)})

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
                if not text or len(text) > 2000:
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
                # Phase-3 hook: admin may impersonate
                author = fresh
                if imp_id and is_admin:
                    target = await db.users.find_one({"id": imp_id}, {"_id": 0})
                    if target:
                        author = target

                if not is_admin:
                    if fresh.get("is_muted"):
                        await websocket.send_json({"type": "error", "message": "You are muted."})
                        continue
                    if channel.get("is_readonly"):
                        await websocket.send_json({"type": "error", "message": "This channel is read-only."})
                        continue
                await _store_and_broadcast_message(channel, author, text)
    except WebSocketDisconnect:
        pass
    except Exception as exc:  # noqa: BLE001
        logger.warning("ws error for %s: %s", user.get("username"), exc)
    finally:
        gone = await manager.disconnect(websocket, user["id"])
        if gone:
            await manager.broadcast({"type": "presence_leave", "user_id": user["id"]})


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
    await seed_admin()
    await seed_main_channel()


@app.on_event("shutdown")
async def on_shutdown() -> None:
    client.close()


# --------------------------------------------------------------------------- #
# Wire up & CORS
# --------------------------------------------------------------------------- #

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
