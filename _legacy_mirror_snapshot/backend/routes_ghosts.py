"""Ghost CRUD routes."""
import logging
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from auth import AdminPublic, get_current_admin
from db import get_db
from discord_manager import manager
from mirror import avatar_url, connection_manager


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/ghosts", tags=["ghosts"])


# ----- models -----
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


def _ensure_connected():
    if not manager.is_connected():
        raise HTTPException(status_code=503, detail="Discord client not connected")


# ----- endpoints -----
@router.post("/import", response_model=ImportOut)
async def import_ghosts(body: ImportIn, _: AdminPublic = Depends(get_current_admin)):
    _ensure_connected()
    db = get_db()
    client = manager.get_client()
    try:
        gid = int(body.guild_id)
    except ValueError:
        raise HTTPException(400, "invalid guild_id")
    guild = client.get_guild(gid)
    if guild is None:
        raise HTTPException(404, "guild not found")

    imported = 0
    skipped = 0
    fetch_limit = body.limit  # None means all

    # discord.py-self: Guild.fetch_members() does NOT accept a `limit` kwarg
    # and returns a list (not an async iterator). The reliable path is the
    # chunked member cache, which is populated because the client was started
    # with chunk_guilds_at_startup=True. If the cache is empty, force a chunk.
    if not guild.members:
        try:
            await guild.chunk(cache=True)
        except Exception as e:
            logger.warning("guild.chunk() failed for %s: %s", guild.id, e)

    members_iter = list(guild.members)
    if fetch_limit is not None:
        members_iter = members_iter[:fetch_limit]

    for member in members_iter:
        # Skip bot accounts — only mirror real human members.
        if getattr(member, "bot", False):
            skipped += 1
            continue
        try:
            doc = {
                "id": str(uuid.uuid4()),
                "discord_user_id": str(member.id),
                "username": str(member),
                "display_name": getattr(member, "display_name", None) or getattr(member, "global_name", None),
                "nickname_override": None,
                "avatar_url": avatar_url(member),
                "bio": None,
                "last_status": str(member.status) if getattr(member, "status", None) else None,
                "source_guild_id": str(guild.id),
                "imported_at": datetime.now(timezone.utc).isoformat(),
                "auto_created": False,
            }
            try:
                full = await client.fetch_user(member.id)
                doc["bio"] = getattr(full, "bio", None)
            except Exception:
                pass

            res = await db.ghosts.update_one(
                {"discord_user_id": doc["discord_user_id"]},
                {"$setOnInsert": doc},
                upsert=True,
            )
            if res.upserted_id:
                imported += 1
                await connection_manager.broadcast({"type": "ghost_upsert", "ghost": doc})
            else:
                skipped += 1
        except Exception as e:
            skipped += 1
            logger.warning("ghost import skip user %s: %s", getattr(member, "id", "?"), e)

    total = await db.ghosts.count_documents({})
    return ImportOut(imported=imported, skipped=skipped, total_ghosts=total)


@router.get("", response_model=list[GhostOut])
async def list_ghosts(
    guild_id: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    _: AdminPublic = Depends(get_current_admin),
):
    db = get_db()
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
    cur = db.ghosts.find(q, {"_id": 0}).sort("imported_at", -1).skip(offset).limit(limit)
    return [g async for g in cur]


@router.get("/{ghost_id}", response_model=GhostOut)
async def get_ghost(ghost_id: str, _: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    g = await db.ghosts.find_one({"id": ghost_id}, {"_id": 0})
    if not g:
        raise HTTPException(404, "ghost not found")
    return g


@router.patch("/{ghost_id}", response_model=GhostOut)
async def patch_ghost(
    ghost_id: str, body: GhostPatch, _: AdminPublic = Depends(get_current_admin)
):
    db = get_db()
    nick = body.nickname_override
    if isinstance(nick, str):
        nick = nick.strip() or None
    res = await db.ghosts.update_one({"id": ghost_id}, {"$set": {"nickname_override": nick}})
    if res.matched_count == 0:
        raise HTTPException(404, "ghost not found")
    g = await db.ghosts.find_one({"id": ghost_id}, {"_id": 0})
    await connection_manager.broadcast({"type": "ghost_upsert", "ghost": g})
    return g


@router.delete("/{ghost_id}", response_model=DeleteOut)
async def delete_ghost(ghost_id: str, _: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    res = await db.ghosts.delete_one({"id": ghost_id})
    if res.deleted_count == 0:
        raise HTTPException(404, "ghost not found")
    return DeleteOut(deleted=res.deleted_count)


@router.post("/clear", response_model=DeleteOut)
async def clear_ghosts(
    guild_id: Optional[str] = None, _: AdminPublic = Depends(get_current_admin)
):
    db = get_db()
    q = {"source_guild_id": guild_id} if guild_id else {}
    res = await db.ghosts.delete_many(q)
    return DeleteOut(deleted=res.deleted_count)
