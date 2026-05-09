"""Discord Ghost Mirror — integrated into FamilyTrials.

Public surface:
- `register(api_router, *, db, ws_manager, require_admin, ...)` wires every
  Discord-prefixed router into FT's `api_router` using FT-supplied
  dependencies (cookie-auth, motor db, FT's ConnectionManager, the
  `MessageAttachment` model, helper functions). Returns the configured
  `DiscordClientManager` singleton so the caller can hook startup/shutdown.
- `startup_hook(db, discord_client)` runs at FastAPI startup: ensures
  Mongo indexes, rehydrates the in-memory channel-link cache from
  `db.channels`, and auto-connects the Discord gateway if a stored token
  exists.
- `shutdown_hook(discord_client)` closes the gateway connection cleanly.
"""
from __future__ import annotations

import logging
from typing import Any, Callable

from fastapi import APIRouter

from .client import DiscordClientManager
from .context import deps as _deps_holder

logger = logging.getLogger("mirror")


def register(
    api_router: APIRouter,
    *,
    db: Any,
    ws_manager: Any,
    require_admin: Callable,
    MessageAttachment: Any,
    avatar_color_for: Callable[[str], str],
    avatar_letter_for: Callable[[str], str],
    now_utc: Callable[..., Any],
) -> DiscordClientManager:
    """Register all Discord routes onto the supplied APIRouter and return the
    DiscordClientManager singleton (so caller can wire lifespan hooks)."""
    # Stash FT-supplied dependencies in the shared context module before we
    # import any submodule that consumes them at module-import time.
    _deps_holder.db = db
    _deps_holder.ws_manager = ws_manager
    _deps_holder.require_admin = require_admin
    _deps_holder.MessageAttachment = MessageAttachment
    _deps_holder.avatar_color_for = avatar_color_for
    _deps_holder.avatar_letter_for = avatar_letter_for
    _deps_holder.now_utc = now_utc
    _deps_holder.discord = DiscordClientManager()

    # Import factories AFTER deps are set so route closures capture them.
    from .routes_token import build_router as _token
    from .routes_lookup import build_router as _lookup
    from .routes_ghosts import build_router as _ghosts
    from .routes_subs import build_router as _subs
    from .routes_settings import build_router as _settings
    from .routes_admin import build_router as _admin
    from .routes_health import build_router as _health

    for build in (_token, _lookup, _ghosts, _subs, _settings, _admin, _health):
        api_router.include_router(build())

    logger.info("Discord mirror routers registered under /api/discord")
    return _deps_holder.discord


async def startup_hook() -> None:
    """Called from FT's @app.on_event('startup'). Indexes + cache + auto-connect."""
    from .pipeline import refresh_link_cache, ensure_indexes
    from .crypto import decrypt_token

    db = _deps_holder.db
    discord = _deps_holder.discord
    if db is None or discord is None:
        logger.warning("startup_hook called before register() — skipping")
        return

    try:
        await ensure_indexes(db)
        await refresh_link_cache(db)
    except Exception:
        logger.exception("mirror index/cache init failed")

    try:
        doc = await db.discord_token.find_one({"_id": "singleton"}, {"_id": 0})
        if doc and doc.get("encrypted_token"):
            try:
                token = decrypt_token(doc["encrypted_token"])
                await discord.start(token)
                logger.info("Auto-started Discord gateway from stored token")
            except Exception:
                logger.exception("failed to auto-start Discord gateway")
    except Exception:
        logger.exception("mirror startup_hook error")


async def shutdown_hook() -> None:
    discord = _deps_holder.discord
    if discord is None:
        return
    try:
        await discord.stop()
    except Exception:
        logger.exception("error stopping discord gateway")


__all__ = ["register", "startup_hook", "shutdown_hook"]
