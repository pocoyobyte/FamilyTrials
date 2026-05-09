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
import logging
import os
import random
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
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field, field_validator
from starlette.middleware.cors import CORSMiddleware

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
        "status": user.get("status", "online"),
        "is_muted": user.get("is_muted", False),
    }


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
    text: str
    created_at: str


class InviteOut(BaseModel):
    code: str
    created_at: str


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


manager = ConnectionManager()


# --------------------------------------------------------------------------- #
# Routes — auth
# --------------------------------------------------------------------------- #


@api_router.get("/")
async def root():
    return {"app": "InviteChat", "phase": 1}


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
    msg = {
        "id": str(uuid.uuid4()),
        "channel_id": channel["id"],
        "user_id": user["id"],
        "username_snapshot": user["username"],
        "avatar_color_snapshot": user["avatar_color"],
        "avatar_letter_snapshot": user["avatar_letter"],
        "text": text,
        "created_at": now_utc().isoformat(),
    }
    await db.messages.insert_one(msg.copy())
    await manager.broadcast({"type": "message", "message": msg})
    return msg


@api_router.post("/channels/{channel_id}/messages", response_model=MessageOut)
async def post_message(
    channel_id: str,
    payload: MessageIn,
    current_user: dict = Depends(get_current_user),
):
    channel = await db.channels.find_one({"id": channel_id}, {"_id": 0})
    if not channel:
        raise HTTPException(status_code=404, detail="Channel not found")
    if current_user.get("is_muted"):
        raise HTTPException(status_code=403, detail="You are muted in this server.")
    if channel.get("is_readonly") and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="This channel is read-only.")

    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message cannot be empty")
    msg = await _store_and_broadcast_message(channel, current_user, text)
    return MessageOut(**msg)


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

    main = await db.channels.find_one({"name": "Main"}, {"_id": 0})

    try:
        while True:
            data = await websocket.receive_json()
            mtype = data.get("type")
            if mtype == "ping":
                await websocket.send_json({"type": "pong"})
                continue
            if mtype == "send":
                text = (data.get("text") or "").strip()
                if not text or len(text) > 2000:
                    continue
                # refresh user on each send to honor mute toggles
                fresh = await db.users.find_one({"id": user["id"]}, {"_id": 0})
                if not fresh or fresh.get("is_banned"):
                    await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
                    return
                if fresh.get("is_muted"):
                    await websocket.send_json({"type": "error", "message": "You are muted."})
                    continue
                if not main:
                    continue
                if main.get("is_readonly") and fresh.get("role") != "admin":
                    await websocket.send_json({"type": "error", "message": "Channel is read-only."})
                    continue
                await _store_and_broadcast_message(main, fresh, text)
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
