"""Singleton Discord client manager (selfbot via discord.py-self).

Wraps `discord.Client`, runs it as a background asyncio task, and exposes
read-only data accessors used by the lookup/ghost-import endpoints. Event
handlers fan out to `mirror.pipeline` for live mirroring.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Optional

import discord


logger = logging.getLogger(__name__)


def _avatar_url(obj: Any) -> Optional[str]:
    try:
        if obj is None:
            return None
        avatar = getattr(obj, "display_avatar", None) or getattr(obj, "avatar", None)
        if avatar is not None:
            return str(avatar.url)
        icon = getattr(obj, "icon", None)
        if icon is not None:
            return str(icon.url)
    except Exception:
        return None
    return None


class DiscordClientManager:
    def __init__(self) -> None:
        self._client: Optional[discord.Client] = None
        self._task: Optional[asyncio.Task] = None
        self._ready_event: asyncio.Event = asyncio.Event()
        self._lock = asyncio.Lock()

    # ---------------- lifecycle ----------------
    async def validate_token(self, token: str) -> dict:
        """Static login probe (no gateway). Raises ValueError on failure.

        Both `probe.login` and `probe.close` are wrapped in `asyncio.wait_for`
        because the underlying aiohttp call can occasionally stall on Discord's
        edge / Cloudflare layer for tens of seconds — far longer than the
        frontend's axios timeout. A bounded wait converts that into a clean
        `ValueError("login timed out")` instead of a request that just hangs
        indefinitely and ends up rendering as a generic "Something went wrong"
        toast on the client."""
        probe = discord.Client(chunk_guilds_at_startup=False)
        try:
            try:
                await asyncio.wait_for(probe.login(token), timeout=8.0)
            except asyncio.TimeoutError as e:
                raise ValueError("login timed out (>8s)") from e
        except discord.LoginFailure as e:
            raise ValueError(f"invalid token: {e}") from e
        except ValueError:
            raise
        except Exception as e:
            raise ValueError(f"login failed: {e}") from e
        finally:
            try:
                await asyncio.wait_for(probe.close(), timeout=3.0)
            except Exception:
                pass
        user = probe.user
        return {
            "id": str(user.id) if user else None,
            "username": str(user) if user else None,
            "avatar_url": _avatar_url(user),
        }

    async def start(self, token: str) -> None:
        """Start (or restart) the persistent client in the background."""
        async with self._lock:
            await self._stop_locked()
            self._ready_event = asyncio.Event()
            client = discord.Client(chunk_guilds_at_startup=True)
            self._client = client

            @client.event
            async def on_ready():  # type: ignore
                logger.info("Discord client ready as %s", client.user)
                self._ready_event.set()

            @client.event
            async def on_message(message):  # type: ignore
                ch_id = getattr(getattr(message, "channel", None), "id", None)
                author = getattr(message, "author", None)
                logger.info(
                    "on_message fired: channel_id=%s author=%s bot=%s type=%s",
                    ch_id, author,
                    getattr(author, "bot", None),
                    getattr(message, "type", None),
                )
                from . import pipeline as _pipeline
                from .context import deps
                try:
                    await _pipeline.process_message_create(deps.db, client, message)
                except Exception:
                    logger.exception("on_message error")

            @client.event
            async def on_message_edit(before, after):  # type: ignore
                logger.info(
                    "on_message_edit fired: channel_id=%s msg=%s",
                    getattr(getattr(after, "channel", None), "id", None),
                    getattr(after, "id", None),
                )
                from . import pipeline as _pipeline
                from .context import deps
                try:
                    await _pipeline.process_message_edit(deps.db, after, client=client)
                except Exception:
                    logger.exception("on_message_edit error")

            @client.event
            async def on_message_delete(message):  # type: ignore
                logger.info(
                    "on_message_delete fired: channel_id=%s msg=%s",
                    getattr(getattr(message, "channel", None), "id", None),
                    getattr(message, "id", None),
                )
                from . import pipeline as _pipeline
                from .context import deps
                try:
                    await _pipeline.process_message_delete(deps.db, message)
                except Exception:
                    logger.exception("on_message_delete error")

            @client.event
            async def on_presence_update(before, after):  # type: ignore
                """Live presence updates for users we already mirror as ghosts.
                Gated to known ghosts only — Discord may push presence for the
                full guild member list and we don't want to spam Mongo or the
                websocket fanout for users we don't track."""
                # Cheap-out: only ghosts already in our DB qualify.
                from . import pipeline as _pipeline
                from .context import deps
                try:
                    discord_user_id = str(getattr(after, "id", "") or "")
                    if not discord_user_id:
                        return
                    new_status = getattr(after, "status", None)
                    new_status_str = str(new_status) if new_status is not None else None
                    # Don't even hit Mongo if status didn't actually change.
                    old_status = getattr(before, "status", None)
                    old_status_str = str(old_status) if old_status is not None else None
                    if old_status_str == new_status_str:
                        return
                    await _pipeline.update_ghost_presence(
                        deps.db, discord_user_id, new_status_str,
                    )
                except Exception:
                    logger.exception("on_presence_update error")

            logger.info(
                "Discord event handlers registered: on_ready, on_message, on_message_edit, on_message_delete"
            )

            async def runner():
                try:
                    await client.start(token)
                except discord.LoginFailure as e:
                    logger.error("Discord login failed: %s", e)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception("Discord client crashed")
                finally:
                    self._ready_event.clear()

            self._task = asyncio.create_task(runner(), name="discord-client")

    async def stop(self) -> None:
        async with self._lock:
            await self._stop_locked()

    async def _stop_locked(self) -> None:
        client = self._client
        task = self._task
        self._client = None
        self._task = None
        self._ready_event.clear()
        if client is not None:
            try:
                await client.close()
            except Exception:
                logger.exception("error closing discord client")
        if task is not None and not task.done():
            try:
                await asyncio.wait_for(task, timeout=5)
            except asyncio.TimeoutError:
                task.cancel()
            except Exception:
                pass

    # ---------------- state ----------------
    def is_connected(self) -> bool:
        c = self._client
        return bool(c is not None and c.is_ready() and not c.is_closed())

    def get_client(self):
        return self._client

    async def wait_ready(self, timeout: float = 10.0) -> bool:
        try:
            await asyncio.wait_for(self._ready_event.wait(), timeout=timeout)
            return True
        except asyncio.TimeoutError:
            return False

    def get_self_user(self) -> Optional[dict]:
        if not self.is_connected():
            return None
        u = self._client.user  # type: ignore
        if u is None:
            return None
        return {
            "id": str(u.id),
            "username": str(u),
            "avatar_url": _avatar_url(u),
        }

    # ---------------- data accessors ----------------
    def get_guilds(self) -> list[dict]:
        if not self.is_connected():
            raise RuntimeError("not connected")
        out = []
        for g in self._client.guilds:  # type: ignore
            out.append({
                "id": str(g.id),
                "name": g.name,
                "icon_url": _avatar_url(g),
                "member_count": getattr(g, "member_count", None),
            })
        return out

    def _get_guild(self, guild_id: str):
        if not self.is_connected():
            raise RuntimeError("not connected")
        try:
            gid = int(guild_id)
        except ValueError as e:
            raise ValueError("invalid guild id") from e
        guild = self._client.get_guild(gid)  # type: ignore
        if guild is None:
            raise LookupError("guild not found")
        return guild

    def get_channels(self, guild_id: str) -> list[dict]:
        guild = self._get_guild(guild_id)
        out = []
        for ch in guild.channels:
            if isinstance(ch, discord.TextChannel):
                out.append({"id": str(ch.id), "name": ch.name, "type": "text"})
        return out

    async def get_members(self, guild_id: str, limit: int = 100) -> list[dict]:
        guild = self._get_guild(guild_id)
        members: list[Any] = []
        if guild.members:
            members = list(guild.members)[:limit]
        else:
            try:
                async for m in guild.fetch_members(limit=limit):
                    members.append(m)
            except Exception as e:
                logger.warning("fetch_members failed for %s: %s", guild_id, e)

        out = []
        for m in members:
            status_val = getattr(m, "status", None)
            out.append({
                "discord_user_id": str(m.id),
                "username": str(m),
                "display_name": getattr(m, "display_name", str(m)),
                "avatar_url": _avatar_url(m),
                "bio": None,
                "status": str(status_val) if status_val else None,
            })
        return out

    async def fetch_user(self, user_id: str) -> dict:
        if not self.is_connected():
            raise RuntimeError("not connected")
        try:
            uid = int(user_id)
        except ValueError as e:
            raise ValueError("invalid user id") from e
        user = await self._client.fetch_user(uid)  # type: ignore
        bio = getattr(user, "bio", None)
        return {
            "discord_user_id": str(user.id),
            "username": str(user),
            "display_name": getattr(user, "display_name", str(user)),
            "avatar_url": _avatar_url(user),
            "bio": bio,
            "status": None,
        }


# Note: The actual singleton instance is created once in `mirror.register()`
# and stored in `mirror.context.deps.discord`. Don't create a module-level
# instance here — it would race with the one in deps.
