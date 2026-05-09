"""Discord routes: token mgmt + read-only guild/channel/member access."""
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from auth import AdminPublic, get_current_admin
from crypto_utils import encrypt_token
from db import get_db
from discord_manager import manager


router = APIRouter(prefix="/discord", tags=["discord"])


# ---------- models ----------
class TokenIn(BaseModel):
    token: str = Field(..., min_length=10)


class SelfUser(BaseModel):
    id: Optional[str] = None
    username: Optional[str] = None
    avatar_url: Optional[str] = None


class TokenStatus(BaseModel):
    is_set: bool
    connected: bool
    user: Optional[SelfUser] = None


class GuildOut(BaseModel):
    id: str
    name: str
    icon_url: Optional[str] = None
    member_count: Optional[int] = None


class ChannelOut(BaseModel):
    id: str
    name: str
    type: str


class MemberOut(BaseModel):
    discord_user_id: str
    username: str
    display_name: str
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    status: Optional[str] = None


# ---------- helpers ----------
def _ensure_connected():
    if not manager.is_connected():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Discord client not connected",
        )


# ---------- token mgmt ----------
@router.post("/token", response_model=TokenStatus)
async def set_token(body: TokenIn, _: AdminPublic = Depends(get_current_admin)):
    raw = body.token.strip()
    if not raw:
        raise HTTPException(status_code=400, detail="empty token")

    # Validate first; reject if invalid (do NOT store).
    try:
        await manager.validate_token(raw)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=f"Invalid Discord token: {e}")

    # Persist encrypted token (single-doc upsert).
    db = get_db()
    enc = encrypt_token(raw)
    now = datetime.now(timezone.utc).isoformat()
    await db.discord_token.update_one(
        {"_id": "singleton"},
        {"$set": {"encrypted_token": enc, "last_set_at": now}},
        upsert=True,
    )

    # Restart the persistent client.
    await manager.start(raw)
    await manager.wait_ready(timeout=15)

    user = manager.get_self_user()
    return TokenStatus(
        is_set=True,
        connected=manager.is_connected(),
        user=SelfUser(**user) if user else None,
    )


@router.get("/token/status", response_model=TokenStatus)
async def token_status(_: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    doc = await db.discord_token.find_one({"_id": "singleton"}, {"_id": 0})
    is_set = bool(doc and doc.get("encrypted_token"))
    user = manager.get_self_user() if manager.is_connected() else None
    return TokenStatus(
        is_set=is_set,
        connected=manager.is_connected(),
        user=SelfUser(**user) if user else None,
    )


@router.delete("/token", response_model=TokenStatus)
async def delete_token(_: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    await db.discord_token.delete_one({"_id": "singleton"})
    await manager.stop()
    return TokenStatus(is_set=False, connected=False, user=None)


# ---------- read endpoints ----------
@router.get("/guilds", response_model=list[GuildOut])
async def list_guilds(_: AdminPublic = Depends(get_current_admin)):
    _ensure_connected()
    return manager.get_guilds()


@router.get("/guilds/{guild_id}/channels", response_model=list[ChannelOut])
async def list_channels(guild_id: str, _: AdminPublic = Depends(get_current_admin)):
    _ensure_connected()
    try:
        return manager.get_channels(guild_id)
    except LookupError:
        raise HTTPException(status_code=404, detail="guild not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/guilds/{guild_id}/members", response_model=list[MemberOut])
async def list_members(
    guild_id: str,
    limit: int = Query(100, ge=1, le=1000),
    _: AdminPublic = Depends(get_current_admin),
):
    _ensure_connected()
    try:
        return await manager.get_members(guild_id, limit=limit)
    except LookupError:
        raise HTTPException(status_code=404, detail="guild not found")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/users/{user_id}", response_model=MemberOut)
async def fetch_user(user_id: str, _: AdminPublic = Depends(get_current_admin)):
    _ensure_connected()
    try:
        return await manager.fetch_user(user_id)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"discord error: {e}")
