"""Mirror-ghost CRUD + bulk import (db.mirror_ghosts).

Distinct from FT's existing `db.users` impersonation-ghost concept. This
collection mirrors Discord users (avatar / username / bio / nickname
override) so live messages can be rendered as that ghost's identity.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from .context import deps


logger = logging.getLogger(__name__)


class ImportIn(BaseModel):
    guild_id: str
    limit: Optional[int] = Field(None, ge=1, le=10000)


class ImportOut(BaseModel):
    imported: int
    skipped: int
    total_ghosts: int


class GhostOut(BaseModel):
    id: str
    discord_user_id: str
    username: str
    display_name: Optional[str] = None
    nickname_override: Optional[str] = None
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    last_status: Optional[str] = None
    source_guild_id: Optional[str] = None
    imported_at: str
    auto_created: bool = False


class GhostPatch(BaseModel):
    nickname_override: Optional[str] = None


class DeleteOut(BaseModel):
    deleted: int


def _avatar_url(obj):
    try:
        avatar = getattr(obj, "display_avatar", None) or getattr(obj, "avatar", None)
        if avatar is not None:
            return str(avatar.url)
    except Exception:
        return None
    return None


def _ensure_connected():
    if not deps.discord.is_connected():
        raise HTTPException(status_code=503, detail="Discord client not connected")


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord/ghosts", tags=["discord:ghosts"])
    require_admin = deps.require_admin

    @router.post("/import", response_model=ImportOut)
    async def import_ghosts(body: ImportIn, _admin: dict = Depends(require_admin)):
        _ensure_connected()
        db = deps.db
        client = deps.discord.get_client()
        try:
            gid = int(body.guild_id)
        except ValueError:
            raise HTTPException(400, "invalid guild_id")
        guild = client.get_guild(gid)
        if guild is None:
            raise HTTPException(404, "guild not found")

        imported = 0
        skipped = 0

        # discord.py-self quirk: Guild.fetch_members has no `limit` kwarg in
        # this fork. Force a chunk into the cache, then iterate.
        if not guild.members:
            try:
                await guild.chunk(cache=True)
            except Exception as e:
                logger.warning("guild.chunk() failed for %s: %s", guild.id, e)

        members_iter = list(guild.members)
        if body.limit is not None:
            members_iter = members_iter[: body.limit]

        for member in members_iter:
            if getattr(member, "bot", False):
                skipped += 1
                continue
            try:
                doc = {
                    "id": str(uuid.uuid4()),
                    "discord_user_id": str(member.id),
                    "username": str(member),
                    "display_name": (
                        getattr(member, "display_name", None)
                        or getattr(member, "global_name", None)
                    ),
                    "nickname_override": None,
                    "avatar_url": _avatar_url(member),
                    "bio": None,
                    "last_status": (
                        str(member.status)
                        if getattr(member, "status", None) else None
                    ),
                    "source_guild_id": str(guild.id),
                    "imported_at": datetime.now(timezone.utc).isoformat(),
                    "auto_created": False,
                }
                try:
                    full = await client.fetch_user(member.id)
                    doc["bio"] = getattr(full, "bio", None)
                except Exception:
                    pass

                res = await db.mirror_ghosts.update_one(
                    {"discord_user_id": doc["discord_user_id"]},
                    {"$setOnInsert": doc},
                    upsert=True,
                )
                if res.upserted_id:
                    imported += 1
                    # Broadcast the new ghost so any open chat updates
                    # mention placeholders + reply quote labels live.
                    try:
                        from . import pipeline as _pipeline
                        await _pipeline.broadcast_ghost_upsert(doc)
                    except Exception:
                        pass
                else:
                    skipped += 1
            except Exception as e:
                skipped += 1
                logger.warning(
                    "ghost import skip user %s: %s",
                    getattr(member, "id", "?"), e,
                )

        total = await db.mirror_ghosts.count_documents({})
        return ImportOut(imported=imported, skipped=skipped, total_ghosts=total)

    @router.get("", response_model=list[GhostOut])
    async def list_mirror_ghosts(
        guild_id: Optional[str] = None,
        search: Optional[str] = None,
        limit: int = Query(100, ge=1, le=500),
        offset: int = Query(0, ge=0),
        _admin: dict = Depends(require_admin),
    ):
        db = deps.db
        q: dict = {}
        if guild_id:
            q["source_guild_id"] = guild_id
        if search:
            regex = {"$regex": search, "$options": "i"}
            q["$or"] = [
                {"username": regex},
                {"display_name": regex},
                {"nickname_override": regex},
            ]
        cur = (
            db.mirror_ghosts.find(q, {"_id": 0})
            .sort("imported_at", -1)
            .skip(offset)
            .limit(limit)
        )
        return [g async for g in cur]

    @router.get("/{ghost_id}", response_model=GhostOut)
    async def get_ghost(ghost_id: str, _admin: dict = Depends(require_admin)):
        g = await deps.db.mirror_ghosts.find_one({"id": ghost_id}, {"_id": 0})
        if not g:
            raise HTTPException(404, "ghost not found")
        return g

    @router.patch("/{ghost_id}", response_model=GhostOut)
    async def patch_ghost(
        ghost_id: str, body: GhostPatch,
        _admin: dict = Depends(require_admin),
    ):
        nick = body.nickname_override
        if isinstance(nick, str):
            nick = nick.strip() or None
        res = await deps.db.mirror_ghosts.update_one(
            {"id": ghost_id}, {"$set": {"nickname_override": nick}},
        )
        if res.matched_count == 0:
            raise HTTPException(404, "ghost not found")
        g = await deps.db.mirror_ghosts.find_one({"id": ghost_id}, {"_id": 0})
        # Broadcast so every visible @mention + reply-quote of this ghost
        # re-labels live without a refresh.
        try:
            from . import pipeline as _pipeline
            logger.info(
                "patch_ghost: invoking broadcast_ghost_upsert id=%s discord_user_id=%s nickname_override=%r",
                g.get("id"), g.get("discord_user_id"), g.get("nickname_override"),
            )
            await _pipeline.broadcast_ghost_upsert(g)
        except Exception:
            logger.exception("patch_ghost: broadcast_ghost_upsert failed")
        return g

    @router.post("/{ghost_id}/refresh-bio", response_model=GhostOut)
    async def refresh_bio(ghost_id: str, _admin: dict = Depends(require_admin)):
        """Re-fetch the Discord profile (bio + avatar + display_name) and
        update the mirror ghost. Broadcasts ghost_upsert so any open chat
        roster + popovers refresh live."""
        if not deps.discord.is_connected():
            raise HTTPException(status_code=503, detail="Discord client not connected")
        client = deps.discord.get_client()
        g = await deps.db.mirror_ghosts.find_one({"id": ghost_id}, {"_id": 0})
        if not g:
            raise HTTPException(404, "ghost not found")
        try:
            full = await client.fetch_user(int(g["discord_user_id"]))
        except Exception as e:
            raise HTTPException(502, f"discord error: {e}")
        avatar = getattr(full, "display_avatar", None) or getattr(full, "avatar", None)
        avatar_url = str(avatar.url) if avatar else g.get("avatar_url")
        updates = {
            "bio": getattr(full, "bio", None),
            "avatar_url": avatar_url,
            "display_name": getattr(full, "display_name", None) or getattr(full, "global_name", None),
        }
        await deps.db.mirror_ghosts.update_one(
            {"id": ghost_id}, {"$set": updates},
        )
        g = await deps.db.mirror_ghosts.find_one({"id": ghost_id}, {"_id": 0})
        try:
            from . import pipeline as _pipeline
            await _pipeline.broadcast_ghost_upsert(g)
        except Exception:
            logger.exception("refresh_bio: ghost_upsert broadcast failed")
        return g

    @router.delete("/{ghost_id}", response_model=DeleteOut)
    async def delete_ghost(ghost_id: str, _admin: dict = Depends(require_admin)):
        res = await deps.db.mirror_ghosts.delete_one({"id": ghost_id})
        if res.deleted_count == 0:
            raise HTTPException(404, "ghost not found")
        return DeleteOut(deleted=res.deleted_count)

    @router.post("/clear", response_model=DeleteOut)
    async def clear_ghosts(
        guild_id: Optional[str] = None,
        _admin: dict = Depends(require_admin),
    ):
        q = {"source_guild_id": guild_id} if guild_id else {}
        res = await deps.db.mirror_ghosts.delete_many(q)
        return DeleteOut(deleted=res.deleted_count)

    return router


__all__ = ["build_router"]
