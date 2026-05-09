"""Channel-link routes — link an FT channel to a Discord channel + backfill.

Replaces the standalone `db.channel_subs` concept with a nullable
`discord_channel_id` field on FT's `db.channels`. A linked FT channel is
automatically mirror-enabled.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel, Field

from . import pipeline
from .context import deps


class LinkIn(BaseModel):
    ft_channel_id: str
    discord_guild_id: str
    discord_channel_id: str


class UnlinkIn(BaseModel):
    ft_channel_id: str


class LinkOut(BaseModel):
    ft_channel_id: str
    ft_channel_name: str
    discord_guild_id: Optional[str] = None
    discord_channel_id: str
    discord_channel_name: Optional[str] = None
    discord_guild_name: Optional[str] = None
    linked_at: Optional[str] = None


class CreateFromDiscordIn(BaseModel):
    guild_id: str
    channel_id: str
    ft_name: str = Field(..., min_length=1, max_length=64)
    is_readonly: bool = True  # mirrored channels are read-only by default


class BackfillOut(BaseModel):
    backfilled: int
    messages: list[dict]


def _ensure_connected():
    if not deps.discord.is_connected():
        raise HTTPException(status_code=503, detail="Discord client not connected")


def _link_view(ft_channel: dict, guild_name: Optional[str] = None,
               channel_name: Optional[str] = None) -> dict:
    return {
        "ft_channel_id": ft_channel["id"],
        "ft_channel_name": ft_channel.get("name", ""),
        "discord_guild_id": ft_channel.get("discord_guild_id"),
        "discord_channel_id": ft_channel.get("discord_channel_id"),
        "discord_channel_name": (
            channel_name or ft_channel.get("discord_channel_name")
        ),
        "discord_guild_name": (
            guild_name or ft_channel.get("discord_guild_name")
        ),
        "linked_at": ft_channel.get("discord_linked_at"),
    }


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord/channels", tags=["discord:channels"])
    require_admin = deps.require_admin

    @router.post("/link", response_model=LinkOut)
    async def link_channel(body: LinkIn, _admin: dict = Depends(require_admin)):
        _ensure_connected()
        client = deps.discord.get_client()
        # Validate Discord guild + channel exist in the live cache.
        try:
            guild = client.get_guild(int(body.discord_guild_id))
            channel = (
                guild.get_channel(int(body.discord_channel_id))
                if guild else None
            )
        except ValueError:
            raise HTTPException(400, "invalid id")
        if guild is None:
            raise HTTPException(404, "discord guild not found")
        if channel is None:
            raise HTTPException(404, "discord channel not found in guild")

        db = deps.db
        ft = await db.channels.find_one({"id": body.ft_channel_id}, {"_id": 0})
        if not ft:
            raise HTTPException(404, "FT channel not found")

        # Reject double-linking the same Discord channel to a different FT channel.
        clash = await db.channels.find_one(
            {
                "discord_channel_id": body.discord_channel_id,
                "id": {"$ne": body.ft_channel_id},
            },
            {"_id": 0, "id": 1, "name": 1},
        )
        if clash:
            raise HTTPException(
                409,
                f"discord channel already linked to FT channel '{clash['name']}' ({clash['id']})",
            )

        await db.channels.update_one(
            {"id": body.ft_channel_id},
            {"$set": {
                "discord_channel_id": body.discord_channel_id,
                "discord_guild_id": body.discord_guild_id,
                "discord_channel_name": channel.name,
                "discord_guild_name": guild.name,
                "discord_linked_at": datetime.now(timezone.utc).isoformat(),
            }},
        )
        await pipeline.refresh_link_cache(db)
        ft = await db.channels.find_one({"id": body.ft_channel_id}, {"_id": 0})
        return _link_view(ft, guild_name=guild.name, channel_name=channel.name)

    @router.post("/unlink")
    async def unlink_channel(body: UnlinkIn, _admin: dict = Depends(require_admin)):
        db = deps.db
        ft = await db.channels.find_one({"id": body.ft_channel_id}, {"_id": 0})
        if not ft:
            raise HTTPException(404, "FT channel not found")
        await db.channels.update_one(
            {"id": body.ft_channel_id},
            {"$unset": {
                "discord_channel_id": "",
                "discord_guild_id": "",
                "discord_channel_name": "",
                "discord_guild_name": "",
                "discord_linked_at": "",
            }},
        )
        await pipeline.refresh_link_cache(db)
        return {"unlinked": True}

    @router.get("/links", response_model=list[LinkOut])
    async def list_links(_admin: dict = Depends(require_admin)):
        db = deps.db
        out: list[dict] = []
        async for ft in db.channels.find(
            {"discord_channel_id": {"$ne": None}}, {"_id": 0},
        ):
            out.append(_link_view(ft))
        return out

    @router.post("/create-from-discord", response_model=LinkOut)
    async def create_from_discord(
        body: CreateFromDiscordIn,
        _admin: dict = Depends(require_admin),
    ):
        """One-shot: create an FT channel AND link it to a Discord channel."""
        _ensure_connected()
        client = deps.discord.get_client()
        try:
            guild = client.get_guild(int(body.guild_id))
            channel = guild.get_channel(int(body.channel_id)) if guild else None
        except ValueError:
            raise HTTPException(400, "invalid id")
        if guild is None or channel is None:
            raise HTTPException(404, "discord guild or channel not found")

        db = deps.db

        # Reject if the Discord channel is already linked.
        clash = await db.channels.find_one(
            {"discord_channel_id": body.channel_id}, {"_id": 0, "id": 1, "name": 1},
        )
        if clash:
            raise HTTPException(
                409,
                f"discord channel already linked to FT channel '{clash['name']}' ({clash['id']})",
            )

        ft_name = body.ft_name.strip()
        ft_channel = {
            "id": str(uuid.uuid4()),
            "name": ft_name,
            "is_readonly": body.is_readonly,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "discord_channel_id": body.channel_id,
            "discord_guild_id": body.guild_id,
            "discord_channel_name": channel.name,
            "discord_guild_name": guild.name,
            "discord_linked_at": datetime.now(timezone.utc).isoformat(),
        }
        try:
            await db.channels.insert_one(ft_channel.copy())
        except Exception as e:
            # Likely the unique-name index — surface a clean 400.
            raise HTTPException(
                400, f"could not create FT channel (name '{ft_name}' likely taken): {e}"
            )
        await pipeline.refresh_link_cache(db)
        ft = await db.channels.find_one({"id": ft_channel["id"]}, {"_id": 0})
        return _link_view(ft, guild_name=guild.name, channel_name=channel.name)

    @router.post("/{ft_channel_id}/backfill", response_model=BackfillOut)
    async def backfill(
        ft_channel_id: str = Path(...),
        limit: int = Query(50, ge=1, le=200),
        _admin: dict = Depends(require_admin),
    ):
        _ensure_connected()
        db = deps.db
        ft = await db.channels.find_one({"id": ft_channel_id}, {"_id": 0})
        if not ft:
            raise HTTPException(404, "FT channel not found")
        dcid = ft.get("discord_channel_id")
        if not dcid:
            raise HTTPException(400, "FT channel is not linked to a Discord channel")
        client = deps.discord.get_client()
        try:
            channel = client.get_channel(int(dcid))
        except ValueError:
            raise HTTPException(400, "invalid linked discord_channel_id")
        if channel is None:
            raise HTTPException(404, "discord channel not in client cache")

        out = []
        async for msg in channel.history(limit=limit):
            try:
                res = await pipeline.process_message_create(
                    db, client, msg, broadcast=False,
                )
                if res:
                    out.append(res)
            except Exception:
                pass
        out.reverse()
        return BackfillOut(backfilled=len(out), messages=out)

    return router


__all__ = ["build_router"]
