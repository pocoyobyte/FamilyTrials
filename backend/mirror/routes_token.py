"""Discord token management routes.

Encrypted at rest via Fernet; never returned in plaintext. Validates the
token by performing a static Discord login probe before persisting.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from .context import deps
from .crypto import encrypt_token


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
        raw = body.token.strip()
        if not raw:
            raise HTTPException(status_code=400, detail="empty token")

        try:
            await deps.discord.validate_token(raw)
        except ValueError as e:
            raise HTTPException(
                status_code=400, detail=f"Invalid Discord token: {e}",
            )

        enc = encrypt_token(raw)
        now = datetime.now(timezone.utc).isoformat()
        await deps.db.discord_token.update_one(
            {"_id": "singleton"},
            {"$set": {"encrypted_token": enc, "last_set_at": now}},
            upsert=True,
        )

        await deps.discord.start(raw)
        await deps.discord.wait_ready(timeout=15)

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
        await deps.db.discord_token.delete_one({"_id": "singleton"})
        await deps.discord.stop()
        return TokenStatus(is_set=False, connected=False, user=None)

    return router


__all__ = ["build_router"]
