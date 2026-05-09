"""Channel subscription routes."""
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from auth import AdminPublic, get_current_admin
from db import get_db
from discord_manager import manager
import mirror


router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])


class SubIn(BaseModel):
    guild_id: str
    channel_id: str


class SubOut(BaseModel):
    id: str
    guild_id: str
    channel_id: str
    channel_name: str
    guild_name: str
    active: bool
    created_at: str


def _ensure_connected():
    if not manager.is_connected():
        raise HTTPException(status_code=503, detail="Discord client not connected")


async def _broadcast_subs_change(db) -> None:
    subs = [s async for s in db.channel_subs.find({"active": True}, {"_id": 0})]
    await mirror.connection_manager.broadcast(
        {"type": "subscription_change", "subs": subs}
    )


@router.post("", response_model=SubOut)
async def create_sub(body: SubIn, _: AdminPublic = Depends(get_current_admin)):
    _ensure_connected()
    client = manager.get_client()
    try:
        guild = client.get_guild(int(body.guild_id))
        if guild is None:
            raise HTTPException(404, "guild not found")
        channel = guild.get_channel(int(body.channel_id))
        if channel is None:
            raise HTTPException(404, "channel not found in guild")
    except ValueError:
        raise HTTPException(400, "invalid id")

    db = get_db()
    existing = await db.channel_subs.find_one({"channel_id": body.channel_id}, {"_id": 0})
    if existing:
        await db.channel_subs.update_one(
            {"channel_id": body.channel_id},
            {"$set": {"active": True, "channel_name": channel.name, "guild_name": guild.name}},
        )
        sub = await db.channel_subs.find_one({"channel_id": body.channel_id}, {"_id": 0})
    else:
        sub = {
            "id": str(uuid.uuid4()),
            "guild_id": body.guild_id,
            "channel_id": body.channel_id,
            "channel_name": channel.name,
            "guild_name": guild.name,
            "active": True,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        await db.channel_subs.insert_one(sub.copy())

    await mirror.refresh_subscriptions(db)
    await _broadcast_subs_change(db)
    return sub


@router.get("", response_model=list[SubOut])
async def list_subs(_: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    cur = db.channel_subs.find({"active": True}, {"_id": 0}).sort("created_at", -1)
    return [s async for s in cur]


@router.delete("/{sub_id}")
async def delete_sub(sub_id: str, _: AdminPublic = Depends(get_current_admin)):
    db = get_db()
    res = await db.channel_subs.delete_one({"id": sub_id})
    if res.deleted_count == 0:
        raise HTTPException(404, "subscription not found")
    await mirror.refresh_subscriptions(db)
    await _broadcast_subs_change(db)
    return {"deleted": True}
