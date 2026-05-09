"""Message history + backfill routes."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from auth import AdminPublic, get_current_admin
from db import get_db
from discord_manager import manager
import mirror


router = APIRouter(prefix="/messages", tags=["messages"])


class BackfillIn(BaseModel):
    channel_id: str
    limit: int = Field(50, ge=1, le=200)


class BackfillOut(BaseModel):
    backfilled: int
    messages: list[dict]


def _ensure_connected():
    if not manager.is_connected():
        raise HTTPException(status_code=503, detail="Discord client not connected")


@router.get("")
async def list_messages(
    channel_id: str = Query(...),
    limit: int = Query(50, ge=1, le=200),
    before: Optional[str] = None,
    _: AdminPublic = Depends(get_current_admin),
):
    db = get_db()
    q: dict = {"channel_id": channel_id}
    if before:
        q["created_at"] = {"$lt": before}
    cur = db.messages.find(q, {"_id": 0}).sort("created_at", -1).limit(limit)
    out = []
    async for m in cur:
        out.append(await mirror.hydrate_message(db, m))
    out.reverse()  # chronological
    return out


@router.post("/backfill", response_model=BackfillOut)
async def backfill(body: BackfillIn, _: AdminPublic = Depends(get_current_admin)):
    _ensure_connected()
    db = get_db()
    sub = await db.channel_subs.find_one(
        {"channel_id": body.channel_id, "active": True}, {"_id": 0}
    )
    if not sub:
        raise HTTPException(400, "channel not subscribed")
    client = manager.get_client()
    try:
        cid = int(body.channel_id)
    except ValueError:
        raise HTTPException(400, "invalid channel_id")
    channel = client.get_channel(cid)
    if channel is None:
        raise HTTPException(404, "channel not in client cache")

    out = []
    async for msg in channel.history(limit=body.limit):
        try:
            res = await mirror.process_message_create(db, client, msg, broadcast=False)
            if res:
                out.append(res)
        except Exception:
            pass
    out.reverse()
    return BackfillOut(backfilled=len(out), messages=out)
