"""Real-time mirroring pipeline: WebSocket fan-out, ghost resolution,
message persistence + broadcast.
"""
import asyncio
import json
import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Optional, Set

import aiohttp
import discord
from fastapi import WebSocket
from motor.motor_asyncio import AsyncIOMotorDatabase


logger = logging.getLogger(__name__)


# ---------- subscription cache ----------
_subscribed: Set[str] = set()
_sub_lock = asyncio.Lock()


async def refresh_subscriptions(db: AsyncIOMotorDatabase) -> Set[str]:
    """Reload the in-memory cache of subscribed channel_ids from Mongo."""
    global _subscribed
    out: Set[str] = set()
    async for d in db.channel_subs.find({"active": True}, {"_id": 0, "channel_id": 1}):
        out.add(d["channel_id"])
    async with _sub_lock:
        _subscribed = out
    logger.info("subscription cache: %d channels", len(out))
    return out


def is_subscribed(channel_id: str) -> bool:
    return channel_id in _subscribed


# ---------- WebSocket connection manager ----------
class ConnectionManager:
    def __init__(self) -> None:
        self.active: Set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def connect(self, ws: WebSocket) -> None:
        async with self._lock:
            self.active.add(ws)

    async def disconnect(self, ws: WebSocket) -> None:
        async with self._lock:
            self.active.discard(ws)

    async def broadcast(self, payload: dict) -> int:
        """Send to every active socket. Returns the number of sockets attempted."""
        text = json.dumps(payload, default=str)
        async with self._lock:
            sockets = list(self.active)
        dead = []
        for ws in sockets:
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    self.active.discard(ws)
        return len(sockets)


connection_manager = ConnectionManager()


# ---------- helpers ----------
# Discord custom emoji: <:name:id> or <a:name:id> — STRIPPED entirely (not placeholdered).
_CUSTOM_EMOJI_RE = re.compile(r"<a?:[A-Za-z0-9_]+:\d+>")
# Collapse runs of horizontal whitespace; preserve newlines so multi-line messages keep shape.
_HWS_RE = re.compile(r"[ \t]+")

# Mention syntaxes
USER_MENTION_RE = re.compile(r"<@!?(\d+)>")
ROLE_MENTION_RE = re.compile(r"<@&(\d+)>")
CHANNEL_MENTION_RE = re.compile(r"<#(\d+)>")
PLACEHOLDER_RE = re.compile(r"@@MENTION_(\d+)@@")

# Command-style messages from real users to drop.
COMMAND_PREFIX_RE = re.compile(r"^[!.,;>?$\-+~%][A-Za-z0-9]\w*")
SLASH_COMMAND_RE = re.compile(r"^/[A-Za-z]\w*")


def sanitize_content(content: Optional[str]) -> str:
    """Strip Discord custom emojis and collapse horizontal whitespace.
    Standard unicode emoji pass through untouched (regex only matches the
    custom-emoji bracket syntax).
    """
    if not content:
        return ""
    out = _CUSTOM_EMOJI_RE.sub("", content)
    out = _HWS_RE.sub(" ", out)
    return out.strip()


def is_command_message(content: Optional[str]) -> bool:
    """True if the content looks like a bot command invocation."""
    if not content:
        return False
    s = content.lstrip()
    if not s:
        return False
    if COMMAND_PREFIX_RE.match(s):
        return True
    if SLASH_COMMAND_RE.match(s):
        return True
    return False


def is_filterable(msg: Any) -> bool:
    """Combined drop-from-mirror predicate.
    Returns True for bots, system message types, and command-style messages.
    """
    author = getattr(msg, "author", None)
    if author is None:
        return True
    if getattr(author, "bot", False):
        return True
    msg_type = getattr(msg, "type", None)
    if msg_type is not None and msg_type not in (
        discord.MessageType.default,
        discord.MessageType.reply,
    ):
        return True
    if is_command_message(getattr(msg, "content", "") or ""):
        return True
    return False


# ---------- attachment validation ----------
_http_session: Optional[aiohttp.ClientSession] = None


async def _get_http_session() -> aiohttp.ClientSession:
    """Lazily create a shared aiohttp session for HEAD checks."""
    global _http_session
    if _http_session is None or _http_session.closed:
        timeout = aiohttp.ClientTimeout(total=4.0, connect=2.0)
        _http_session = aiohttp.ClientSession(timeout=timeout)
    return _http_session


async def _check_one_attachment(session: aiohttp.ClientSession, attachment: Any) -> Optional[dict]:
    """HEAD-check a single Discord attachment. Return validated dict or None."""
    proxy_url = getattr(attachment, "proxy_url", None)
    raw_url = getattr(attachment, "url", None)
    primary = proxy_url or raw_url
    if not primary:
        return None
    try:
        async with session.head(primary, allow_redirects=True) as resp:
            if resp.status < 200 or resp.status >= 300:
                logger.info(
                    "attachment HEAD non-2xx (status=%d): %s", resp.status, primary,
                )
                return None
    except Exception as e:
        logger.info("attachment HEAD failed: %s — %s", primary, e)
        return None
    return {
        "url": primary,
        "proxy_url": proxy_url,
        "filename": getattr(attachment, "filename", None),
        "content_type": getattr(attachment, "content_type", None),
        "size": getattr(attachment, "size", None),
    }


async def validate_attachments(message_attachments) -> list[dict]:
    """Validate every attachment via HEAD; drop those that 4xx/5xx/timeout.
    Runs checks concurrently per message."""
    if not message_attachments:
        return []
    session = await _get_http_session()
    results = await asyncio.gather(
        *[_check_one_attachment(session, a) for a in message_attachments],
        return_exceptions=False,
    )
    return [r for r in results if r is not None]


# ---------- embed media extraction ----------
_EXT_TO_CT = {
    ".gif": "image/gif",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}

# Hosts whose `.mp4` payloads are actually animated gifs and should be rendered
# without video controls. Substring match — Discord's media proxy may wrap these
# (e.g. `media.discordapp.net/external/.../media.tenor.com/...mp4`).
_GIF_SOURCE_HOSTS = ("tenor.com", "giphy.com", "imgur.com")


def _is_gif_source_url(url: str) -> bool:
    if not url:
        return False
    lower = url.lower()
    has_gif_marker = lower.split("?")[0].endswith(".mp4") or "gifv" in lower
    if not has_gif_marker:
        return False
    return any(h in lower for h in _GIF_SOURCE_HOSTS)


def _content_type_from_url(url: str, embed_type: Optional[str]) -> Optional[str]:
    if not url:
        return None
    base = url.lower().split("?")[0]
    for ext, ct in _EXT_TO_CT.items():
        if base.endswith(ext):
            return ct
    if embed_type == "gifv":
        return "image/gif"
    if embed_type == "image":
        return "image/png"
    if embed_type == "video":
        return "video/mp4"
    return None


def _filename_from_url(url: str) -> str:
    base = (url or "").split("?")[0].rstrip("/")
    name = base.rsplit("/", 1)[-1]
    return name or "embed_media"


def _embed_to_attachment(embed: Any) -> Optional[dict]:
    """Pick best media URL from a Tenor/Giphy/etc embed, or None if not media-like.

    For `gifv` embeds we prefer the image variants first (sometimes Discord's
    media proxy gives us a real animated GIF) and only fall back to mp4. The
    `display_as_gif` flag tells the frontend to render the result as a silent
    autoplay-loop with no controls (visually identical to a gif), even when
    the underlying URL is an mp4 (Tenor stopped serving real .gif years ago).
    """
    embed_type = getattr(embed, "type", None)
    provider = getattr(embed, "provider", None)
    provider_name = (
        (getattr(provider, "name", None) or "").lower() if provider else ""
    )

    is_media_embed = (
        embed_type in ("gifv", "image", "video")
        or provider_name in ("tenor", "giphy")
    )
    if not is_media_embed:
        return None

    image = getattr(embed, "image", None)
    video = getattr(embed, "video", None)
    thumb = getattr(embed, "thumbnail", None)

    candidates: list[Optional[str]] = []
    if embed_type == "gifv":
        # Prefer the image variant — Discord's proxy sometimes returns a real
        # animated GIF. Fall back to the mp4 video form otherwise.
        if image is not None:
            candidates.append(getattr(image, "proxy_url", None))
            candidates.append(getattr(image, "url", None))
        if video is not None:
            candidates.append(getattr(video, "proxy_url", None))
            candidates.append(getattr(video, "url", None))
    else:
        # Existing priority for non-gifv media embeds.
        if video is not None:
            candidates.append(getattr(video, "proxy_url", None))
            candidates.append(getattr(video, "url", None))
        if image is not None:
            candidates.append(getattr(image, "proxy_url", None))
            candidates.append(getattr(image, "url", None))

    if thumb is not None:
        candidates.append(getattr(thumb, "proxy_url", None))
        candidates.append(getattr(thumb, "url", None))

    url = next((c for c in candidates if c), None)
    if not url:
        return None

    # Display-as-gif heuristic: gifv type, OR a known gif-source host serving mp4.
    display_as_gif = embed_type == "gifv" or _is_gif_source_url(url)

    return {
        "url": url,
        "filename": _filename_from_url(url),
        "content_type": _content_type_from_url(url, embed_type),
        "size": None,
        "source": "embed",
        "display_as_gif": display_as_gif,
    }


async def _check_one_embed(session: aiohttp.ClientSession, embed: Any):
    """HEAD-validate an embed-derived attachment; return (att_dict_or_None, embed_url_to_strip_or_None)."""
    att = _embed_to_attachment(embed)
    if att is None:
        return None, None
    embed_url = getattr(embed, "url", None)
    try:
        async with session.head(att["url"], allow_redirects=True) as resp:
            if resp.status < 200 or resp.status >= 300:
                logger.info(
                    "embed media HEAD non-2xx (status=%d): %s", resp.status, att["url"],
                )
                return None, None
    except Exception as e:
        logger.info("embed media HEAD failed: %s — %s", att["url"], e)
        return None, None
    return att, embed_url


async def extract_validated_embed_media(message_embeds) -> tuple[list[dict], set]:
    """Return (validated embed-derived attachments, set of original embed URLs to strip from content)."""
    if not message_embeds:
        return [], set()
    session = await _get_http_session()
    results = await asyncio.gather(
        *[_check_one_embed(session, e) for e in message_embeds],
        return_exceptions=False,
    )
    valid: list[dict] = []
    urls: set = set()
    for att, embed_url in results:
        if att is not None:
            valid.append(att)
            if embed_url:
                urls.add(embed_url)
    return valid, urls


def _strip_urls_from_content(content: str, urls: set) -> str:
    if not content or not urls:
        return content
    out = content
    for u in urls:
        if u and u in out:
            out = out.replace(u, "")
    # Re-collapse horizontal whitespace and trim
    out = _HWS_RE.sub(" ", out).strip()
    return out


def avatar_url(obj: Any) -> Optional[str]:
    try:
        avatar = getattr(obj, "display_avatar", None) or getattr(obj, "avatar", None)
        if avatar is not None:
            return str(avatar.url)
    except Exception:
        return None
    return None


# ---------- settings ----------
async def get_settings(db: AsyncIOMotorDatabase) -> dict:
    doc = await db.settings.find_one({"_id": "global"})
    if not doc:
        await db.settings.update_one(
            {"_id": "global"},
            {"$setOnInsert": {"auto_create_ghosts": True}},
            upsert=True,
        )
        doc = {"_id": "global", "auto_create_ghosts": True}
    return doc


# ---------- ghost resolution ----------
def _build_ghost_doc(author: Any, source_guild_id: Optional[str], bio: Optional[str], auto_created: bool) -> dict:
    status_val = getattr(author, "status", None)
    return {
        "id": str(uuid.uuid4()),
        "discord_user_id": str(author.id),
        "username": str(author),
        "display_name": getattr(author, "display_name", None) or getattr(author, "global_name", None),
        "nickname_override": None,
        "avatar_url": avatar_url(author),
        "bio": bio,
        "last_status": str(status_val) if status_val else None,
        "source_guild_id": str(source_guild_id) if source_guild_id else None,
        "imported_at": datetime.now(timezone.utc).isoformat(),
        "auto_created": auto_created,
    }


async def resolve_or_create_ghost(
    db: AsyncIOMotorDatabase,
    author: Any,
    source_guild_id: Optional[str],
    client: Optional[Any] = None,
    broadcast: bool = True,
    bypass_settings: bool = False,
) -> Optional[dict]:
    discord_user_id = str(author.id)
    existing = await db.ghosts.find_one({"discord_user_id": discord_user_id}, {"_id": 0})
    if existing:
        return existing

    # Defense-in-depth: never auto-create ghosts for bots, even if a caller
    # forgets to filter upstream.
    if getattr(author, "bot", False):
        return None

    if not bypass_settings:
        settings = await get_settings(db)
        if not settings.get("auto_create_ghosts", True):
            return None

    bio: Optional[str] = None
    if client is not None:
        try:
            full = await client.fetch_user(int(discord_user_id))
            bio = getattr(full, "bio", None)
        except Exception:
            pass

    ghost = _build_ghost_doc(author, source_guild_id, bio, auto_created=True)

    res = await db.ghosts.update_one(
        {"discord_user_id": discord_user_id},
        {"$setOnInsert": ghost},
        upsert=True,
    )
    if not res.upserted_id:
        # Race: someone else inserted; refetch
        existing = await db.ghosts.find_one({"discord_user_id": discord_user_id}, {"_id": 0})
        return existing

    if broadcast:
        await connection_manager.broadcast({"type": "ghost_upsert", "ghost": ghost})
    return ghost


# ---------- mention transformation ----------
async def transform_mentions(
    content: str,
    db: AsyncIOMotorDatabase,
    client: Optional[Any],
    guild: Optional[Any],
    pre_resolved: Optional[list] = None,
) -> tuple[str, list[dict]]:
    """Replace mention syntaxes in raw content.

    - <@&role_id> → "@<role.name>" (best-effort, falls back to "@role")
    - <#channel_id> → "#<channel.name>" (best-effort, falls back to "#channel")
    - <@user_id> / <@!user_id> → "@@MENTION_<user_id>@@" placeholder; collected
      into the returned mentions list.

    User mention resolution (always-on, ungated by `auto_create_ghosts`):
      1. existing ghost in db → use it
      2. `pre_resolved` (i.e. `message.mentions`) → discord.py pre-populates these
         from the gateway payload; instant, no API call
      3. `client.get_user(uid)` → in-memory cache, no network
      4. `await client.fetch_user(uid)` → network (selfbots often 403)
      5. all of above failed → ghost_id stays null → frontend renders "@unknown-user"

    Returns (transformed_content, mentions_list).
    """
    if not content:
        return "", []

    # 1. Role mentions: inline replace
    def _replace_role(m):
        rid_str = m.group(1)
        if guild is not None:
            try:
                role = guild.get_role(int(rid_str))
                if role is not None and getattr(role, "name", None):
                    return f"@{role.name}"
            except Exception:
                pass
        return "@role"

    content = ROLE_MENTION_RE.sub(_replace_role, content)

    # 2. Channel mentions: inline replace
    def _replace_channel(m):
        cid_str = m.group(1)
        if client is not None:
            try:
                ch = client.get_channel(int(cid_str))
                if ch is not None and getattr(ch, "name", None):
                    return f"#{ch.name}"
            except Exception:
                pass
        return "#channel"

    content = CHANNEL_MENTION_RE.sub(_replace_channel, content)

    # 3. User mentions: collect distinct ids in encounter order, resolve ghosts.
    seen: set = set()
    user_ids_in_order: list[str] = []
    for m in USER_MENTION_RE.finditer(content):
        uid = m.group(1)
        if uid not in seen:
            seen.add(uid)
            user_ids_in_order.append(uid)

    # Build instant lookup from pre_resolved (msg.mentions) — gateway-resolved
    # User objects, no network needed. This is by far the most reliable source
    # for selfbot mentions; fetch_user usually 403s on user accounts.
    pre_map: dict = {}
    if pre_resolved:
        for u in pre_resolved:
            try:
                pre_map[str(u.id)] = u
            except Exception:
                pass

    mentions: list[dict] = []
    if user_ids_in_order:
        existing: dict = {}
        async for g in db.ghosts.find(
            {"discord_user_id": {"$in": user_ids_in_order}}, {"_id": 0}
        ):
            existing[g["discord_user_id"]] = g

        source_guild_id = str(guild.id) if guild is not None else None
        for uid in user_ids_in_order:
            ghost = existing.get(uid)
            if ghost is None:
                # 2. msg.mentions (pre-resolved from gateway)
                user = pre_map.get(uid)
                # 3. in-memory cache lookup (no network)
                if user is None and client is not None:
                    try:
                        user = client.get_user(int(uid))
                    except Exception:
                        user = None
                # 4. last-resort network fetch (often 403 on selfbots)
                if user is None and client is not None:
                    try:
                        user = await client.fetch_user(int(uid))
                    except Exception as e:
                        logger.info(
                            "mention fetch_user failed for %s: %s", uid, e
                        )
                        user = None
                # Upsert as ghost (always-on for mentions; bypass settings toggle)
                if user is not None and not getattr(user, "bot", False):
                    ghost = await resolve_or_create_ghost(
                        db, user, source_guild_id,
                        client=client, broadcast=True, bypass_settings=True,
                    )
            mentions.append(
                {
                    "discord_user_id": uid,
                    "ghost_id": ghost["id"] if ghost else None,
                }
            )

    content = USER_MENTION_RE.sub(
        lambda m: f"@@MENTION_{m.group(1)}@@", content
    )
    return content, mentions


# ---------- reply context (Bug 9) ----------
def _excerpt_truncate(content: str, limit: int = 120) -> str:
    if not content:
        return ""
    s = content.replace("\n", " ").replace("\r", " ")
    s = _HWS_RE.sub(" ", s).strip()
    if len(s) <= limit:
        return s
    return s[:limit].rstrip() + "…"


async def _resolve_placeholder_labels(
    db: AsyncIOMotorDatabase,
    content_with_placeholders: str,
    mentions_list: Optional[list],
) -> str:
    """Replace @@MENTION_<id>@@ tokens with @<current_label> as a static snapshot."""
    if not content_with_placeholders or "@@MENTION_" not in content_with_placeholders:
        return content_with_placeholders or ""
    user_ids = list(
        {
            m.get("discord_user_id")
            for m in (mentions_list or [])
            if m.get("discord_user_id")
        }
    )
    label_map: dict = {}
    if user_ids:
        async for g in db.ghosts.find(
            {"discord_user_id": {"$in": user_ids}}, {"_id": 0}
        ):
            label_map[g["discord_user_id"]] = (
                g.get("nickname_override")
                or g.get("display_name")
                or g.get("username")
                or "user"
            )
    return PLACEHOLDER_RE.sub(
        lambda m: f"@{label_map.get(m.group(1), 'unknown-user')}",
        content_with_placeholders,
    )


def _pick_thumb_from_stored(attachments: Optional[list]) -> Optional[str]:
    """Pick the first image attachment URL from a list of stored attachment dicts."""
    for a in attachments or []:
        if not isinstance(a, dict):
            continue
        ct = a.get("content_type") or ""
        if ct.startswith("image/"):
            return a.get("proxy_url") or a.get("url")
    return None


async def _pick_thumb_from_discord(discord_attachments) -> Optional[str]:
    """Pick first image attachment URL from raw discord.Attachment list, HEAD-validated."""
    if not discord_attachments:
        return None
    session = await _get_http_session()
    for a in discord_attachments:
        ct = getattr(a, "content_type", None) or ""
        if not ct.startswith("image/"):
            continue
        url = getattr(a, "proxy_url", None) or getattr(a, "url", None)
        if not url:
            continue
        try:
            async with session.head(url, allow_redirects=True) as resp:
                if 200 <= resp.status < 300:
                    return url
        except Exception:
            continue
    return None


async def build_reply_to(
    db: AsyncIOMotorDatabase,
    client: Optional[Any],
    msg: Any,
) -> Optional[dict]:
    """Build the reply_to context object for a message, or None if not a reply.

    Resolution priority for the parent message:
      1. our own messages collection
      2. message.reference.cached_message
      3. await message.channel.fetch_message(parent_id)

    Parent author resolution uses the same chain as Bug-7 mention resolution
    (always-on, bypass_settings=True). Bots are NOT upserted as ghosts; we
    still record their name in author_label_cached so the quote shows
    "replied to BotName".
    """
    msg_type = getattr(msg, "type", None)
    ref = getattr(msg, "reference", None)
    if msg_type != discord.MessageType.reply or ref is None:
        return None
    parent_id_int = getattr(ref, "message_id", None)
    if not parent_id_int:
        return None
    parent_id = str(parent_id_int)

    # 1. Own DB lookup
    parent_doc = await db.messages.find_one(
        {"discord_message_id": parent_id}, {"_id": 0}
    )
    if parent_doc:
        author_uid = parent_doc.get("discord_user_id")
        ghost_id = parent_doc.get("ghost_id")
        author_label = None
        if ghost_id:
            g = await db.ghosts.find_one({"id": ghost_id}, {"_id": 0})
            if g:
                author_label = (
                    g.get("nickname_override")
                    or g.get("display_name")
                    or g.get("username")
                )
        excerpt_resolved = await _resolve_placeholder_labels(
            db,
            parent_doc.get("content", "") or "",
            parent_doc.get("mentions", []),
        )
        excerpt = _excerpt_truncate(excerpt_resolved)
        thumb = _pick_thumb_from_stored(parent_doc.get("attachments"))
        if not excerpt:
            excerpt = (
                "[attachment]"
                if (thumb or parent_doc.get("attachments"))
                else "[message]"
            )
        return {
            "discord_message_id": parent_id,
            "discord_user_id": author_uid,
            "ghost_id": ghost_id,
            "author_label_cached": author_label,
            "excerpt": excerpt,
            "attachment_thumb_url": thumb,
        }

    # 2. cached_message
    parent_msg = getattr(ref, "cached_message", None)

    # 3. fetch_message
    if parent_msg is None and getattr(msg, "channel", None) is not None:
        try:
            parent_msg = await msg.channel.fetch_message(int(parent_id))
        except discord.NotFound:
            parent_msg = None
        except discord.HTTPException as e:
            logger.info(
                "reply parent fetch_message %s HTTPException: %s", parent_id, e
            )
            parent_msg = None
        except Exception as e:
            logger.info("reply parent fetch_message %s failed: %s", parent_id, e)
            parent_msg = None

    if parent_msg is None:
        return {
            "discord_message_id": parent_id,
            "discord_user_id": None,
            "ghost_id": None,
            "author_label_cached": None,
            "excerpt": "[message]",
            "attachment_thumb_url": None,
        }

    author = getattr(parent_msg, "author", None)
    is_bot = getattr(author, "bot", False) if author is not None else False
    author_uid = str(author.id) if author is not None else None
    author_label = None
    ghost_id = None
    if author is not None:
        author_label = (
            getattr(author, "global_name", None)
            or getattr(author, "display_name", None)
            or getattr(author, "name", None)
            or str(author)
        )
        if not is_bot:
            source_guild_id = (
                str(parent_msg.guild.id)
                if getattr(parent_msg, "guild", None)
                else None
            )
            ghost = await resolve_or_create_ghost(
                db, author, source_guild_id,
                client=client, broadcast=True, bypass_settings=True,
            )
            if ghost:
                ghost_id = ghost["id"]

    parent_content = getattr(parent_msg, "content", "") or ""
    parent_clean = sanitize_content(parent_content)
    parent_with_placeholders, parent_mentions = await transform_mentions(
        parent_clean, db, client, getattr(parent_msg, "guild", None),
        pre_resolved=getattr(parent_msg, "mentions", None),
    )
    excerpt_resolved = await _resolve_placeholder_labels(
        db, parent_with_placeholders, parent_mentions
    )
    excerpt = _excerpt_truncate(excerpt_resolved)

    parent_atts = getattr(parent_msg, "attachments", None) or []
    thumb = await _pick_thumb_from_discord(parent_atts)

    if not excerpt:
        excerpt = "[attachment]" if (thumb or parent_atts) else "[message]"

    return {
        "discord_message_id": parent_id,
        "discord_user_id": author_uid,
        "ghost_id": ghost_id,
        "author_label_cached": author_label,
        "excerpt": excerpt,
        "attachment_thumb_url": thumb,
    }


# ---------- message hydration ----------
def _ghost_summary(ghost: dict) -> dict:
    label = (
        ghost.get("nickname_override")
        or ghost.get("display_name")
        or ghost.get("username")
    )
    return {
        "id": ghost.get("id"),
        "discord_user_id": ghost.get("discord_user_id"),
        "username": ghost.get("username"),
        "display_name": ghost.get("display_name"),
        "nickname_override": ghost.get("nickname_override"),
        "avatar_url": ghost.get("avatar_url"),
        "label": label,
    }


def attach_ghost(msg_doc: dict, ghost: Optional[dict]) -> dict:
    out = {k: v for k, v in msg_doc.items() if k != "_id"}
    if ghost is None:
        out["ghost"] = {
            "id": msg_doc.get("ghost_id"),
            "discord_user_id": msg_doc.get("discord_user_id"),
            "username": "[unknown]",
            "display_name": None,
            "nickname_override": None,
            "avatar_url": None,
            "label": "[unknown]",
        }
    else:
        out["ghost"] = _ghost_summary(ghost)
    return out


async def hydrate_message(
    db: AsyncIOMotorDatabase,
    msg_doc: dict,
    ghost: Optional[dict] = None,
) -> dict:
    """Attach the author ghost summary AND mention_ghost summaries to a stored message.

    Frontend uses these to resolve `@@MENTION_<id>@@` placeholders in content
    against current ghost data, so renames re-label retroactively.
    """
    if ghost is None:
        ghost = await db.ghosts.find_one(
            {"id": msg_doc.get("ghost_id")}, {"_id": 0}
        )
    out = attach_ghost(msg_doc, ghost)

    # Resolve mention_ghosts from the mentions array on the doc.
    mention_user_ids = [
        m.get("discord_user_id")
        for m in (msg_doc.get("mentions") or [])
        if m.get("discord_user_id")
    ]
    mention_ghosts: list[dict] = []
    if mention_user_ids:
        async for g in db.ghosts.find(
            {"discord_user_id": {"$in": mention_user_ids}}, {"_id": 0}
        ):
            mention_ghosts.append(_ghost_summary(g))
    out["mention_ghosts"] = mention_ghosts
    return out


# ---------- live event handlers ----------
def _msg_doc_from_discord(msg: Any, ghost: dict, content: str, mentions: list[dict]) -> dict:
    created = msg.created_at
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return {
        "id": str(uuid.uuid4()),
        "discord_message_id": str(msg.id),
        "channel_id": str(msg.channel.id),
        "guild_id": str(msg.guild.id) if msg.guild else None,
        "ghost_id": ghost["id"],
        "discord_user_id": ghost["discord_user_id"],
        "content": content,
        "mentions": mentions,
        "attachments": [
            {
                "url": a.url,
                "filename": a.filename,
                "content_type": a.content_type,
                "size": a.size,
            }
            for a in (msg.attachments or [])
        ],
        "created_at": created.isoformat(),
        "edited_at": None,
        "deleted": False,
        "raw_mentions": [str(u.id) for u in (getattr(msg, "mentions", []) or [])],
    }


async def process_message_create(
    db: AsyncIOMotorDatabase,
    client: Any,
    msg: Any,
    broadcast: bool = True,
) -> Optional[dict]:
    channel_id = str(msg.channel.id)
    cache_size = len(_subscribed)
    in_subs = is_subscribed(channel_id)
    logger.info(
        "process_message_create: channel=%s in_subs=%s cache_size=%d msg_id=%s",
        channel_id, in_subs, cache_size, getattr(msg, "id", None),
    )
    if not in_subs:
        return None
    # Combined drop-from-mirror filter: bot, system msg type, command-like content.
    if is_filterable(msg):
        logger.info(
            "skip msg %s: filtered (bot=%s type=%s content=%r)",
            msg.id,
            getattr(getattr(msg, "author", None), "bot", None),
            getattr(msg, "type", None),
            (getattr(msg, "content", "") or "")[:60],
        )
        return None

    source_guild = str(msg.guild.id) if msg.guild else None
    ghost = await resolve_or_create_ghost(
        db, msg.author, source_guild, client=client, broadcast=broadcast
    )
    if ghost is None:
        logger.info("dropping msg %s — author %s has no ghost", msg.id, msg.author.id)
        return None

    # Sanitize (strip custom emojis, collapse whitespace) then transform mentions.
    raw_content = getattr(msg, "content", "") or ""
    content_clean = sanitize_content(raw_content)
    content_with_placeholders, mentions = await transform_mentions(
        content_clean, db, client, getattr(msg, "guild", None),
        pre_resolved=getattr(msg, "mentions", None),
    )

    # Validate attachments via HEAD; drop invalid CDN URLs (signed/expired).
    valid_attachments = await validate_attachments(getattr(msg, "attachments", None) or [])

    # Extract Tenor/Giphy/etc embed media (gifv/image/video) and HEAD-validate.
    embed_media, urls_to_strip = await extract_validated_embed_media(
        getattr(msg, "embeds", None) or []
    )
    all_attachments = valid_attachments + embed_media

    # Strip Tenor/Giphy URLs from content if we successfully captured the media.
    content_final = _strip_urls_from_content(content_with_placeholders, urls_to_strip)

    # Drop entirely empty messages (no content AND no valid attachments + embed media).
    if not content_final.strip() and not all_attachments:
        logger.info(
            "skip msg %s: empty after sanitize and no valid attachments/embeds", msg.id,
        )
        return None

    # Build reply context (Bug 9) — None if not a reply.
    reply_to = await build_reply_to(db, client, msg)

    doc = _msg_doc_from_discord(msg, ghost, content_final, mentions)
    doc["attachments"] = all_attachments
    doc["reply_to"] = reply_to
    res = await db.messages.update_one(
        {"discord_message_id": doc["discord_message_id"]},
        {"$setOnInsert": doc},
        upsert=True,
    )
    if not res.upserted_id:
        existing_msg = await db.messages.find_one(
            {"discord_message_id": doc["discord_message_id"]}, {"_id": 0}
        )
        if existing_msg:
            doc = existing_msg

    payload = await hydrate_message(db, doc, ghost=ghost)
    if broadcast:
        n_sockets = await connection_manager.broadcast(
            {"type": "message_create", "channel_id": channel_id, "message": payload}
        )
        logger.info(
            "broadcasted message_create for %s to %d sockets",
            doc["discord_message_id"], n_sockets,
        )
    return payload


async def process_message_edit(
    db: AsyncIOMotorDatabase,
    after: Any,
    client: Optional[Any] = None,
) -> None:
    channel_id = str(after.channel.id)
    if not is_subscribed(channel_id):
        return
    if getattr(after.author, "bot", False):
        return

    # If we don't yet have this message in our DB (e.g. originally dropped as
    # empty because it was just a Tenor URL), the subsequent MESSAGE_UPDATE
    # carries the populated embeds — treat as a fresh create.
    existing = await db.messages.find_one(
        {"discord_message_id": str(after.id)}, {"_id": 0}
    )
    if existing is None:
        logger.info(
            "edit for unseen msg %s — falling through to create (likely delayed embed)",
            after.id,
        )
        await process_message_create(db, client, after)
        return

    raw_content = getattr(after, "content", "") or ""
    content_clean = sanitize_content(raw_content)
    content_with_placeholders, mentions = await transform_mentions(
        content_clean, db, client, getattr(after, "guild", None),
        pre_resolved=getattr(after, "mentions", None),
    )

    valid_attachments = await validate_attachments(
        getattr(after, "attachments", None) or []
    )
    embed_media, urls_to_strip = await extract_validated_embed_media(
        getattr(after, "embeds", None) or []
    )
    all_attachments = valid_attachments + embed_media
    content_final = _strip_urls_from_content(content_with_placeholders, urls_to_strip)

    reply_to = await build_reply_to(db, client, after)

    edited_at = datetime.now(timezone.utc).isoformat()
    await db.messages.update_one(
        {"discord_message_id": str(after.id)},
        {
            "$set": {
                "content": content_final,
                "mentions": mentions,
                "attachments": all_attachments,
                "edited_at": edited_at,
                "reply_to": reply_to,
            }
        },
    )
    updated = await db.messages.find_one(
        {"discord_message_id": str(after.id)}, {"_id": 0}
    )
    if not updated:
        return
    payload = await hydrate_message(db, updated)
    n_sockets = await connection_manager.broadcast(
        {"type": "message_update", "channel_id": channel_id, "message": payload}
    )
    logger.info(
        "broadcasted message_update for %s to %d sockets", str(after.id), n_sockets,
    )


async def process_message_delete(db: AsyncIOMotorDatabase, msg: Any) -> None:
    channel_id = str(msg.channel.id)
    if not is_subscribed(channel_id):
        return
    res = await db.messages.update_one(
        {"discord_message_id": str(msg.id)}, {"$set": {"deleted": True}}
    )
    if res.matched_count == 0:
        return
    n_sockets = await connection_manager.broadcast(
        {
            "type": "message_delete",
            "channel_id": channel_id,
            "discord_message_id": str(msg.id),
        }
    )
    logger.info(
        "broadcasted message_delete for %s to %d sockets", str(msg.id), n_sockets,
    )


# ---------- index bootstrap ----------
async def ensure_indexes(db: AsyncIOMotorDatabase) -> None:
    await db.ghosts.create_index("discord_user_id", unique=True)
    await db.ghosts.create_index("source_guild_id")
    await db.channel_subs.create_index("channel_id", unique=True)
    await db.messages.create_index("discord_message_id", unique=True)
    await db.messages.create_index([("channel_id", 1), ("created_at", -1)])
