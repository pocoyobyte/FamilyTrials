"""Mirror operational health endpoint."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from . import pipeline
from .context import deps


class GatewayInfo(BaseModel):
    connected: bool
    user_id: Optional[str] = None
    username: Optional[str] = None
    last_connect_at: Optional[str] = None


class LinkInfo(BaseModel):
    ft_channel_id: str
    ft_name: Optional[str] = None
    discord_channel_id: Optional[str] = None
    discord_name: Optional[str] = None
    last_message_at: Optional[str] = None


class LinksBlock(BaseModel):
    count: int
    items: list[LinkInfo]


class GhostsBlock(BaseModel):
    total: int
    auto_created: int
    manual: int


class DropsBlock(BaseModel):
    bot: int
    command: int
    empty: int
    head_failed: int


class HealthOut(BaseModel):
    gateway: GatewayInfo
    links: LinksBlock
    ghosts: GhostsBlock
    drops: DropsBlock
    server_time: str


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord", tags=["discord:health"])
    require_admin = deps.require_admin

    @router.get("/health", response_model=HealthOut)
    async def health(_admin: dict = Depends(require_admin)):
        db = deps.db
        # Gateway
        gw_user = deps.discord.get_self_user() if deps.discord.is_connected() else None
        token_doc = await db.discord_token.find_one(
            {"_id": "singleton"}, {"_id": 0, "last_set_at": 1},
        )
        gateway = GatewayInfo(
            connected=deps.discord.is_connected(),
            user_id=gw_user["id"] if gw_user else None,
            username=gw_user["username"] if gw_user else None,
            last_connect_at=(token_doc or {}).get("last_set_at"),
        )

        # Links — pull from cache (kept in sync with db on link/unlink)
        link_items: list[LinkInfo] = []
        for ch in pipeline._link_cache.values():
            ft_channel_id = ch["id"]
            last = await db.messages.find_one(
                {"channel_id": ft_channel_id, "is_mirror": True},
                {"_id": 0, "created_at": 1},
                sort=[("created_at", -1)],
            )
            link_items.append(LinkInfo(
                ft_channel_id=ft_channel_id,
                ft_name=ch.get("name"),
                discord_channel_id=ch.get("discord_channel_id"),
                discord_name=ch.get("discord_channel_name"),
                last_message_at=(last or {}).get("created_at"),
            ))

        # Ghosts
        total = await db.mirror_ghosts.count_documents({})
        auto = await db.mirror_ghosts.count_documents({"auto_created": True})
        manual = total - auto

        return HealthOut(
            gateway=gateway,
            links=LinksBlock(count=len(link_items), items=link_items),
            ghosts=GhostsBlock(total=total, auto_created=auto, manual=manual),
            drops=DropsBlock(**pipeline.drop_counters),
            server_time=datetime.now(timezone.utc).isoformat(),
        )

    return router


__all__ = ["build_router"]
