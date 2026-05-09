"""Mirror admin maintenance routes."""
from __future__ import annotations

import asyncio
import logging
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import pipeline
from .context import deps


logger = logging.getLogger(__name__)


class ResolveStaleOut(BaseModel):
    users_total: int
    users_resolved: int
    users_failed: int
    messages_patched: int


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord/admin", tags=["discord:admin"])
    require_admin = deps.require_admin

    @router.post("/resolve-stale-mentions", response_model=ResolveStaleOut)
    async def resolve_stale_mentions(_admin: dict = Depends(require_admin)):
        """Walk every mirrored message whose `mentions[]` has any entry with
        `ghost_id is null`, attempt to resolve via cache + fetch_user, upsert
        the ghost, and patch every matching mention array element. Idempotent.
        200ms sleep between fetch_user calls to respect Discord rate limits.
        """
        if not deps.discord.is_connected():
            raise HTTPException(status_code=503, detail="Discord client not connected")
        db = deps.db
        client = deps.discord.get_client()

        agg = [
            {"$match": {"mentions.ghost_id": None}},
            {"$unwind": "$mentions"},
            {"$match": {
                "mentions.ghost_id": None,
                "mentions.discord_user_id": {"$ne": None},
            }},
            {"$group": {"_id": "$mentions.discord_user_id"}},
        ]
        user_ids: list[str] = []
        async for d in db.messages.aggregate(agg):
            if d.get("_id"):
                user_ids.append(d["_id"])

        resolved = 0
        failed = 0
        messages_patched = 0
        for idx, uid in enumerate(user_ids):
            user: Optional[object] = None
            try:
                user = client.get_user(int(uid))
            except Exception:
                user = None
            if user is None:
                try:
                    user = await client.fetch_user(int(uid))
                except Exception as e:
                    logger.warning(
                        "resolve_stale fetch_user failed for %s: %s", uid, e,
                    )
                    user = None

            if user is None or getattr(user, "bot", False):
                failed += 1
            else:
                ghost = await pipeline.resolve_or_create_ghost(
                    db, user, None, client=client, bypass_settings=True,
                )
                if ghost:
                    update_res = await db.messages.update_many(
                        {"mentions": {"$elemMatch": {
                            "discord_user_id": uid, "ghost_id": None,
                        }}},
                        {"$set": {"mentions.$[elem].ghost_id": ghost["id"]}},
                        array_filters=[
                            {"elem.discord_user_id": uid, "elem.ghost_id": None}
                        ],
                    )
                    messages_patched += update_res.modified_count
                    resolved += 1
                    # Broadcast so chat caches relabel mention pills live.
                    try:
                        await pipeline.broadcast_ghost_upsert(ghost)
                    except Exception:
                        pass
                else:
                    failed += 1

            if idx < len(user_ids) - 1:
                await asyncio.sleep(0.2)

        logger.info(
            "resolve_stale_mentions done: total=%d resolved=%d failed=%d patched=%d",
            len(user_ids), resolved, failed, messages_patched,
        )
        return ResolveStaleOut(
            users_total=len(user_ids),
            users_resolved=resolved,
            users_failed=failed,
            messages_patched=messages_patched,
        )

    return router


__all__ = ["build_router"]
