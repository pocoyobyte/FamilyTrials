"""Singleton Discord client manager.

Wraps `discord.py-self`'s `discord.Client` and runs it as a background asyncio task.
Provides validation, lifecycle, and read-only data accessors.
"""
import asyncio
import logging
from typing import Any, Optional

import discord


logger = logging.getLogger(__name__)


def _avatar_url(obj: Any) -> Optional[str]:
    """Return display avatar URL from a User/Member/Guild-like object, or None."""
    try:
        if obj is None:
            return None
        # User / Member
        avatar = getattr(obj, "display_avatar", None) or getattr(obj, "avatar", None)
        if avatar is not None:
            return str(avatar.url)
        # Guild icon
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

    # -------- lifecycle --------
    async def validate_token(self, token: str) -> dict:
        """Validate a token by performing a static login (no gateway connection).

        Returns a dict with self user info on success. Raises ValueError on failure.
        """
        probe = discord.Client(chunk_guilds_at_startup=False)
        try:
            await probe.login(token)
        except discord.LoginFailure as e:
            raise ValueError(f"invalid token: {e}") from e
        except Exception as e:
            raise ValueError(f"login failed: {e}") from e
        finally:
            try:
                await probe.close()
            except Exception:
                pass
        # discord.py-self also returns user info; for safety, return minimal info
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
                # Diagnostic entry log so we can prove the gateway fired.
                ch_id = getattr(getattr(message, "channel", None), "id", None)
                author = getattr(message, "author", None)
                logger.info(
                    "on_message fired: channel_id=%s (%s) author=%s bot=%s type=%s",
                    ch_id,
                    type(ch_id).__name__,
                    author,
                    getattr(author, "bot", None),
                    getattr(message, "type", None),
                )
                from db import get_db
                import mirror as _mirror
                try:
                    await _mirror.process_message_create(get_db(), client, message)
                except Exception as e:
                    logger.exception("on_message error: %s", e)

            @client.event
            async def on_message_edit(before, after):  # type: ignore
                logger.info(
                    "on_message_edit fired: channel_id=%s msg=%s",
                    getattr(getattr(after, "channel", None), "id", None),
                    getattr(after, "id", None),
                )
                from db import get_db
                import mirror as _mirror
                try:
                    await _mirror.process_message_edit(get_db(), after, client=client)
                except Exception as e:
                    logger.exception("on_message_edit error: %s", e)

            @client.event
            async def on_message_delete(message):  # type: ignore
                logger.info(
                    "on_message_delete fired: channel_id=%s msg=%s",
                    getattr(getattr(message, "channel", None), "id", None),
                    getattr(message, "id", None),
                )
                from db import get_db
                import mirror as _mirror
                try:
                    await _mirror.process_message_delete(get_db(), message)
                except Exception as e:
                    logger.exception("on_message_delete error: %s", e)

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
                except Exception as e:
                    logger.exception("Discord client crashed: %s", e)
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
                logger.exception("Error closing discord client")
        if task is not None and not task.done():
            try:
                await asyncio.wait_for(task, timeout=5)
            except asyncio.TimeoutError:
                task.cancel()
            except Exception:
                pass

    # -------- state --------
    def is_connected(self) -> bool:
        c = self._client
        return bool(c is not None and c.is_ready() and not c.is_closed())

    def get_client(self):
        """Return the underlying discord.Client (or None)."""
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

    # -------- data accessors --------
    def get_guilds(self) -> list[dict]:
        if not self.is_connected():
            raise RuntimeError("not connected")
        out = []
        for g in self._client.guilds:  # type: ignore
            out.append(
                {
                    "id": str(g.id),
                    "name": g.name,
                    "icon_url": _avatar_url(g),
                    "member_count": getattr(g, "member_count", None),
                }
            )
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
            # text channels only — type 0 / GuildText
            if isinstance(ch, discord.TextChannel):
                out.append(
                    {
                        "id": str(ch.id),
                        "name": ch.name,
                        "type": "text",
                    }
                )
        return out

    async def get_members(self, guild_id: str, limit: int = 100) -> list[dict]:
        guild = self._get_guild(guild_id)
        members: list[Any] = []
        # Prefer cached members (chunked)
        if guild.members:
            members = list(guild.members)[:limit]
        else:
            # Fallback: async iterator
            try:
                async for m in guild.fetch_members(limit=limit):
                    members.append(m)
            except Exception as e:
                logger.warning("fetch_members failed for %s: %s", guild_id, e)

        out = []
        for m in members:
            status_val = getattr(m, "status", None)
            out.append(
                {
                    "discord_user_id": str(m.id),
                    "username": str(m),
                    "display_name": getattr(m, "display_name", str(m)),
                    "avatar_url": _avatar_url(m),
                    "bio": None,  # expensive to fetch per-member; use /users/{id}
                    "status": str(status_val) if status_val else None,
                }
            )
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


# Module-level singleton
manager = DiscordClientManager()
