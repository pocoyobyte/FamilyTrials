"""Discord token management routes.

Encrypted at rest via Fernet; never returned in plaintext. Validates the
token by performing a static Discord login probe before persisting.

The POST handler logs an entry / exit line at INFO level so the lifecycle
of an owner-initiated connect can be traced on the server side without
hitting the Discord client's verbose DEBUG output. This was added after
Bug 16: a broken connect was rendering as a generic "Something went wrong"
toast on the client and the only way to triage was tailing logs.
"""
from __future__ import annotations

import logging
import time
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .context import deps
from .crypto import encrypt_token

logger = logging.getLogger("mirror.routes_token")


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


def build_router() -> APIRouter:
    router = APIRouter(prefix="/discord", tags=["discord:token"])
    require_admin = deps.require_admin

    @router.post("/token", response_model=TokenStatus)
    async def set_token(body: TokenIn, _admin: dict = Depends(require_admin)):
        t0 = time.monotonic()
        # Token contents are never logged — only length, so we can correlate
        # malformed-paste reports without leaking secrets.
        logger.info(
            "POST /api/discord/token: enter (token_len=%d, admin=%s)",
            len(body.token or ""), _admin.get("username"),
        )

        raw = body.token.strip()
        if not raw:
            logger.info("POST /api/discord/token: rejected (empty)")
            raise HTTPException(status_code=400, detail="empty token")

        try:
            await deps.discord.validate_token(raw)
        except ValueError as e:
            logger.info(
                "POST /api/discord/token: rejected (validate_token: %s) elapsed=%.2fs",
                e, time.monotonic() - t0,
            )
            raise HTTPException(
                status_code=400, detail=f"Invalid Discord token: {e}",
            )
        logger.info(
            "POST /api/discord/token: token validated, persisting + starting client (elapsed=%.2fs)",
            time.monotonic() - t0,
        )

        enc = encrypt_token(raw)
        now = datetime.now(timezone.utc).isoformat()
        await deps.db.discord_token.update_one(
            {"_id": "singleton"},
            {"$set": {"encrypted_token": enc, "last_set_at": now}},
            upsert=True,
        )

        await deps.discord.start(raw)
        # Bounded wait so the request never sits longer than the frontend's
        # axios timeout. If the gateway hasn't completed handshake in 12s the
        # client returns is_connected=False and the panel will reflect that —
        # the gateway will continue retrying in the background and the next
        # /token/status poll will pick up the eventual success.
        ready = await deps.discord.wait_ready(timeout=12.0)
        logger.info(
            "POST /api/discord/token: wait_ready=%s elapsed=%.2fs",
            ready, time.monotonic() - t0,
        )

        user = deps.discord.get_self_user()
        return TokenStatus(
            is_set=True,
            connected=deps.discord.is_connected(),
            user=SelfUser(**user) if user else None,
        )

    @router.get("/token/status", response_model=TokenStatus)
    async def token_status(_admin: dict = Depends(require_admin)):
        doc = await deps.db.discord_token.find_one({"_id": "singleton"}, {"_id": 0})
        is_set = bool(doc and doc.get("encrypted_token"))
        user = (
            deps.discord.get_self_user()
            if deps.discord.is_connected() else None
        )
        return TokenStatus(
            is_set=is_set,
            connected=deps.discord.is_connected(),
            user=SelfUser(**user) if user else None,
        )

    @router.delete("/token", response_model=TokenStatus)
    async def delete_token(_admin: dict = Depends(require_admin)):
        logger.info("DELETE /api/discord/token: stopping client")
        await deps.db.discord_token.delete_one({"_id": "singleton"})
        await deps.discord.stop()
        return TokenStatus(is_set=False, connected=False, user=None)

    return router


__all__ = ["build_router"]
