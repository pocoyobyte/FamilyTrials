"""Read-only Discord lookup routes (guilds / channels / members / users).

All gated by FT's `require_admin`. Returns 503 with a clear message if the
gateway is not connected.
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from .context import deps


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


def _ensure_connected() -> None:
    if not deps.discord.is_connected():
        raise HTTPException(
            status_code=503, detail="Discord client not connected",
        )


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord", tags=["discord:lookup"])
    require_admin = deps.require_admin

    @router.get("/guilds", response_model=list[GuildOut])
    async def list_guilds(_admin: dict = Depends(require_admin)):
        _ensure_connected()
        return deps.discord.get_guilds()

    @router.get("/guilds/{guild_id}/channels", response_model=list[ChannelOut])
    async def list_channels(guild_id: str, _admin: dict = Depends(require_admin)):
        _ensure_connected()
        try:
            return deps.discord.get_channels(guild_id)
        except LookupError:
            raise HTTPException(status_code=404, detail="guild not found")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @router.get("/guilds/{guild_id}/members", response_model=list[MemberOut])
    async def list_members(
        guild_id: str,
        limit: int = Query(100, ge=1, le=1000),
        _admin: dict = Depends(require_admin),
    ):
        _ensure_connected()
        try:
            return await deps.discord.get_members(guild_id, limit=limit)
        except LookupError:
            raise HTTPException(status_code=404, detail="guild not found")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))

    @router.get("/users/{user_id}", response_model=MemberOut)
    async def fetch_discord_user(user_id: str, _admin: dict = Depends(require_admin)):
        _ensure_connected()
        try:
            return await deps.discord.fetch_user(user_id)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"discord error: {e}")

    return router


__all__ = ["build_router"]
