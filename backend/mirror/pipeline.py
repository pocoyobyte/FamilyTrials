"""Discord-message → FT-shaped message pipeline.

Filters bots/commands/empty messages. Resolves authors against
`db.mirror_ghosts` (auto-creating per `mirror_settings.auto_create_ghosts`).
Strips custom emoji, transforms Discord mention syntax to placeholders,
extracts embed media (Tenor/Giphy), HEAD-validates attachments, builds
reply context, and inserts into FT's `db.messages` with the same broadcast
frame (`{"type": "message", "message": ...}`) FT uses for native messages.
"""
from __future__ import annotations

import asyncio
import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

import discord

from .attachments import (
    extract_synthetic_stickers_from_content,
    extract_validated_embed_media,
    extract_validated_stickers,
    split_image_first,
    strip_sticker_urls_from_content,
    strip_urls_from_content,
    to_ft_attachment_shape,
    validate_attachments,
)
from .context import deps


logger = logging.getLogger(__name__)


# ---------- in-memory drop counters (M-C health endpoint) ----------
# Reset to zero on backend boot. Bumped by the pipeline whenever a Discord
# message is dropped so admins can spot silent losses.
drop_counters: dict = {
    "bot": 0,
    "command": 0,
    "empty": 0,
    "head_failed": 0,
}


def _bump_drop(reason: str) -> None:
    if reason in drop_counters:
        drop_counters[reason] += 1


# ---------- discord regexes ----------
_CUSTOM_EMOJI_RE = re.compile(r"<a?:[A-Za-z0-9_]+:\d+>")
_HWS_RE = re.compile(r"[ \t]+")
USER_MENTION_RE = re.compile(r"<@!?(\d+)>")
ROLE_MENTION_RE = re.compile(r"<@&(\d+)>")
CHANNEL_MENTION_RE = re.compile(r"<#(\d+)>")
PLACEHOLDER_RE = re.compile(r"@@MENTION_(\d+)@@")
COMMAND_PREFIX_RE = re.compile(r"^[!.,;>?$\-+~%][A-Za-z0-9]\w*")
SLASH_COMMAND_RE = re.compile(r"^/[A-Za-z]\w*")


# ---------- subscription cache (FT channels keyed by linked discord_channel_id) ----------
# Maps `discord_channel_id` -> the FT `channels` doc that mirrors it.
_link_cache: dict[str, dict] = {}
_link_lock = asyncio.Lock()


async def refresh_link_cache(db) -> dict[str, dict]:
    global _link_cache
    out: dict[str, dict] = {}
    async for ch in db.channels.find(
        {"discord_channel_id": {"$ne": None}}, {"_id": 0}
    ):
        cid = ch.get("discord_channel_id")
        if cid:
            out[str(cid)] = ch
    async with _link_lock:
        _link_cache = out
    logger.info("mirror link cache: %d linked channels", len(out))
    return out


def linked_ft_channel(discord_channel_id: str) -> Optional[dict]:
    return _link_cache.get(str(discord_channel_id))


# ---------- helpers ----------
def avatar_url_from(obj: Any) -> Optional[str]:
    try:
        avatar = getattr(obj, "display_avatar", None) or getattr(obj, "avatar", None)
        if avatar is not None:
            return str(avatar.url)
    except Exception:
        return None
    return None


def sanitize_content(content: Optional[str]) -> str:
    if not content:
        return ""
    out = _CUSTOM_EMOJI_RE.sub("", content)
    out = _HWS_RE.sub(" ", out)
    return out.strip()


def is_command_message(content: Optional[str]) -> bool:
    if not content:
        return False
    s = content.lstrip()
    if not s:
        return False
    return bool(COMMAND_PREFIX_RE.match(s) or SLASH_COMMAND_RE.match(s))


def is_filterable(msg: Any) -> bool:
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


# ---------- settings ----------
async def get_mirror_settings(db) -> dict:
    doc = await db.mirror_settings.find_one({"_id": "global"})
    if not doc:
        await db.mirror_settings.update_one(
            {"_id": "global"},
            {"$setOnInsert": {"auto_create_ghosts": True}},
            upsert=True,
        )
        doc = {"_id": "global", "auto_create_ghosts": True}
    return doc


# ---------- ghost resolution ----------
def _ghost_label(g: dict) -> str:
    return (
        g.get("nickname_override")
        or g.get("display_name")
        or g.get("username")
        or "user"
    )


def _build_ghost_doc(author: Any, source_guild_id: Optional[str], bio: Optional[str], auto_created: bool) -> dict:
    status_val = getattr(author, "status", None)
    return {
        "id": str(uuid.uuid4()),
        "discord_user_id": str(author.id),
        "username": str(author),
        "display_name": getattr(author, "display_name", None) or getattr(author, "global_name", None),
        "nickname_override": None,
        "avatar_url": avatar_url_from(author),
        "bio": bio,
        "last_status": str(status_val) if status_val else None,
        "source_guild_id": str(source_guild_id) if source_guild_id else None,
        "imported_at": datetime.now(timezone.utc).isoformat(),
        "auto_created": auto_created,
    }


async def resolve_or_create_ghost(
    db,
    author: Any,
    source_guild_id: Optional[str],
    client: Optional[Any] = None,
    bypass_settings: bool = False,
) -> Optional[dict]:
    discord_user_id = str(author.id)
    existing = await db.mirror_ghosts.find_one(
        {"discord_user_id": discord_user_id}, {"_id": 0}
    )
    if existing:
        return existing

    if getattr(author, "bot", False):
        return None

    if not bypass_settings:
        s = await get_mirror_settings(db)
        if not s.get("auto_create_ghosts", True):
            return None

    bio: Optional[str] = None
    if client is not None:
        try:
            full = await client.fetch_user(int(discord_user_id))
            bio = getattr(full, "bio", None)
        except Exception:
            pass

    ghost = _build_ghost_doc(author, source_guild_id, bio, auto_created=True)
    res = await db.mirror_ghosts.update_one(
        {"discord_user_id": discord_user_id},
        {"$setOnInsert": ghost},
        upsert=True,
    )
    if not res.upserted_id:
        existing = await db.mirror_ghosts.find_one(
            {"discord_user_id": discord_user_id}, {"_id": 0}
        )
        return existing
    # Newly created ghost — broadcast so admin UI + chat caches update live.
    await broadcast_ghost_upsert(ghost)
    return ghost


# ---------- broadcast helpers ----------
async def broadcast_ghost_upsert(ghost: dict) -> None:
    """Broadcast a mirror_ghost create/update so frontend caches re-render
    every visible mention placeholder + reply-quote label live."""
    ws_manager = deps.ws_manager
    if ws_manager is None:
        logger.warning("ghost_upsert: ws_manager not wired — skipping broadcast")
        return
    summary = _ghost_summary_for_wire(ghost)
    try:
        await ws_manager.broadcast({
            "type": "ghost_upsert",
            "ghost": summary,
        })
        # Sample the active socket count for live observability. Counts the
        # WS users registered in FT's ConnectionManager. Helps diagnose
        # "renamed but chat didn't re-label" reports.
        try:
            n = sum(len(s) for s in getattr(ws_manager, "_sockets", {}).values())
        except Exception:
            n = -1
        logger.info(
            "ghost_upsert broadcast → discord_user_id=%s label=%s nickname_override=%s sockets=%d",
            summary.get("discord_user_id"), summary.get("label"),
            summary.get("nickname_override"), n,
        )
    except Exception:
        logger.exception("ghost_upsert broadcast failed")


def _ghost_summary_for_wire(g: dict) -> dict:
    return {
        "id": g.get("id"),
        "discord_user_id": g.get("discord_user_id"),
        "username": g.get("username"),
        "display_name": g.get("display_name"),
        "nickname_override": g.get("nickname_override"),
        "avatar_url": g.get("avatar_url"),
        "label": _ghost_label(g),
        # M-D additions: surface bio + presence so the chat sidebar roster
        # and user-popover can render directly off the ghost_upsert frame
        # without needing a follow-up GET.
        "bio": g.get("bio"),
        "last_status": g.get("last_status"),
        "source_guild_id": g.get("source_guild_id"),
    }


async def update_ghost_presence(db, discord_user_id: str, new_status: Optional[str]) -> None:
    """Update a mirror_ghost's `last_status` if (and only if) we already
    track this ghost. Broadcasts ghost_upsert so the FT roster reflects the
    presence change live. No-op for unknown discord_user_ids — Discord
    pushes presence for every member of every guild we're in."""
    if db is None:
        return
    res = await db.mirror_ghosts.update_one(
        {"discord_user_id": discord_user_id},
        {"$set": {"last_status": new_status}},
    )
    if res.matched_count == 0:
        return
    g = await db.mirror_ghosts.find_one(
        {"discord_user_id": discord_user_id}, {"_id": 0},
    )
    if g:
        await broadcast_ghost_upsert(g)


async def hydrate_mention_ghosts(db, message_doc: dict) -> dict:
    """Build a {discord_user_id -> ghost summary} map for every mention
    placeholder in the message. Computed at read/broadcast time so renames
    surface live without backfilling every stored doc."""
    mentions = message_doc.get("mentions") or []
    user_ids = [
        m.get("discord_user_id") for m in mentions if m.get("discord_user_id")
    ]
    # Reply-author may also need a current label even when not a mentioned
    # user in the body — pull it in too.
    reply_to = message_doc.get("reply_to") or {}
    if isinstance(reply_to, dict):
        rid = reply_to.get("discord_user_id")
        if rid and rid not in user_ids:
            user_ids.append(rid)
    if not user_ids:
        return {}
    out: dict = {}
    async for g in db.mirror_ghosts.find(
        {"discord_user_id": {"$in": user_ids}}, {"_id": 0},
    ):
        out[g["discord_user_id"]] = _ghost_summary_for_wire(g)
    return out


async def hydrate_mirror_messages(db, rows: list[dict]) -> None:
    """Attach `mention_ghosts` to every mirrored row in-place. Native FT
    messages (no `mentions` field, no `is_mirror`) are left untouched."""
    if not rows:
        return
    # Collect every distinct mention/reply discord_user_id across the batch
    # so we hit Mongo once instead of N times.
    all_ids: set[str] = set()
    for r in rows:
        for m in r.get("mentions") or []:
            uid = m.get("discord_user_id")
            if uid:
                all_ids.add(uid)
        rt = r.get("reply_to") or {}
        if isinstance(rt, dict):
            rid = rt.get("discord_user_id")
            if rid:
                all_ids.add(rid)
    if not all_ids:
        return
    summary_by_uid: dict = {}
    async for g in db.mirror_ghosts.find(
        {"discord_user_id": {"$in": list(all_ids)}}, {"_id": 0},
    ):
        summary_by_uid[g["discord_user_id"]] = _ghost_summary_for_wire(g)
    for r in rows:
        mentions = r.get("mentions") or []
        rt = r.get("reply_to") or {}
        ids: list[str] = []
        for m in mentions:
            uid = m.get("discord_user_id")
            if uid:
                ids.append(uid)
        if isinstance(rt, dict) and rt.get("discord_user_id"):
            ids.append(rt["discord_user_id"])
        if not ids:
            continue
        r["mention_ghosts"] = {
            uid: summary_by_uid[uid] for uid in ids if uid in summary_by_uid
        }


# ---------- mention transformation ----------
async def transform_mentions(
    content: str,
    db,
    client: Optional[Any],
    guild: Optional[Any],
    pre_resolved: Optional[list] = None,
) -> tuple[str, list[dict]]:
    """Replace Discord mention syntaxes:
    - <@&role> → @role-name
    - <#channel> → #channel-name
    - <@user> / <@!user> → @@MENTION_<id>@@ placeholder, collected into mentions[].

    User mention resolution (always-on; ungated by auto_create_ghosts):
      1. db.mirror_ghosts hit
      2. msg.mentions (gateway-resolved)
      3. client.get_user(uid) cache
      4. client.fetch_user(uid) network
      5. ghost_id stays null (frontend renders @unknown-user)
    """
    if not content:
        return "", []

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

    seen: set = set()
    user_ids_in_order: list[str] = []
    for m in USER_MENTION_RE.finditer(content):
        uid = m.group(1)
        if uid not in seen:
            seen.add(uid)
            user_ids_in_order.append(uid)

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
        async for g in db.mirror_ghosts.find(
            {"discord_user_id": {"$in": user_ids_in_order}}, {"_id": 0}
        ):
            existing[g["discord_user_id"]] = g

        source_guild_id = str(guild.id) if guild is not None else None
        for uid in user_ids_in_order:
            ghost = existing.get(uid)
            if ghost is None:
                user = pre_map.get(uid)
                if user is None and client is not None:
                    try:
                        user = client.get_user(int(uid))
                    except Exception:
                        user = None
                if user is None and client is not None:
                    try:
                        user = await client.fetch_user(int(uid))
                    except Exception as e:
                        logger.info("mention fetch_user failed for %s: %s", uid, e)
                        user = None
                if user is not None and not getattr(user, "bot", False):
                    ghost = await resolve_or_create_ghost(
                        db, user, source_guild_id,
                        client=client, bypass_settings=True,
                    )
            mentions.append(
                {"discord_user_id": uid, "ghost_id": ghost["id"] if ghost else None}
            )

    content = USER_MENTION_RE.sub(lambda m: f"@@MENTION_{m.group(1)}@@", content)
    return content, mentions


# ---------- reply context ----------
def _excerpt_truncate(content: str, limit: int = 120) -> str:
    if not content:
        return ""
    s = content.replace("\n", " ").replace("\r", " ")
    s = _HWS_RE.sub(" ", s).strip()
    return s if len(s) <= limit else s[:limit].rstrip() + "…"


async def _resolve_placeholder_labels(db, content_with_placeholders: str, mentions_list: Optional[list]) -> str:
    if not content_with_placeholders or "@@MENTION_" not in content_with_placeholders:
        return content_with_placeholders or ""
    user_ids = list({
        m.get("discord_user_id") for m in (mentions_list or [])
        if m.get("discord_user_id")
    })
    label_map: dict = {}
    if user_ids:
        async for g in db.mirror_ghosts.find(
            {"discord_user_id": {"$in": user_ids}}, {"_id": 0}
        ):
            label_map[g["discord_user_id"]] = _ghost_label(g)
    return PLACEHOLDER_RE.sub(
        lambda m: f"@{label_map.get(m.group(1), 'unknown-user')}",
        content_with_placeholders,
    )


def _pick_thumb_from_stored(message_doc: dict) -> Optional[str]:
    att = message_doc.get("attachment")
    if isinstance(att, dict):
        ct = (att.get("content_type") or "").lower()
        if ct.startswith("image/"):
            return att.get("url")
    extras = message_doc.get("attachments_extra") or []
    for a in extras:
        if not isinstance(a, dict):
            continue
        ct = (a.get("content_type") or "").lower()
        if ct.startswith("image/"):
            return a.get("proxy_url") or a.get("url")
    return None


async def _pick_thumb_from_discord(discord_attachments, discord_stickers=None) -> Optional[str]:
    from .attachments import _get_http_session
    session = await _get_http_session()
    # 1. Prefer image attachments
    for a in discord_attachments or []:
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
    # 2. Fall through to stickers (renderable formats only)
    for s in discord_stickers or []:
        from .attachments import _sticker_to_attachment
        att = _sticker_to_attachment(s)
        if att is None:
            continue
        url = att["url"]
        try:
            async with session.head(url, allow_redirects=True) as resp:
                if 200 <= resp.status < 300:
                    return url
        except Exception:
            continue
    return None


async def build_reply_to(db, client: Optional[Any], msg: Any) -> Optional[dict]:
    """FT PR#1 `MessageReplyPreview` shape extended with `discord_user_id`
    and `attachment_thumb_url`. Returns None if msg isn't a reply."""
    msg_type = getattr(msg, "type", None)
    ref = getattr(msg, "reference", None)
    if msg_type != discord.MessageType.reply or ref is None:
        return None
    parent_id_int = getattr(ref, "message_id", None)
    if not parent_id_int:
        return None
    parent_id = str(parent_id_int)

    # 1. Own DB lookup (use discord_message_id, not FT's `id` field)
    parent_doc = await db.messages.find_one(
        {"discord_message_id": parent_id}, {"_id": 0}
    )
    if parent_doc:
        author_uid = parent_doc.get("discord_user_id")
        ft_user_id = parent_doc.get("user_id") or ""
        author_label = parent_doc.get("username_snapshot") or ""
        # Re-resolve label from current ghost (handles renames since persistence)
        if author_uid:
            g = await db.mirror_ghosts.find_one(
                {"discord_user_id": author_uid}, {"_id": 0}
            )
            if g:
                author_label = _ghost_label(g)
        excerpt_resolved = await _resolve_placeholder_labels(
            db, parent_doc.get("text", "") or "", parent_doc.get("mentions", []),
        )
        excerpt = _excerpt_truncate(excerpt_resolved)
        thumb = _pick_thumb_from_stored(parent_doc)
        if not excerpt:
            had_attachment = bool(parent_doc.get("attachment") or parent_doc.get("attachments_extra"))
            excerpt = "[attachment]" if (thumb or had_attachment) else "[message]"
        return {
            "id": parent_doc.get("id") or parent_id,
            "user_id": ft_user_id,
            "username_snapshot": author_label,
            "text": excerpt,
            "attachment": None,
            # extended fields:
            "discord_message_id": parent_id,
            "discord_user_id": author_uid,
            "attachment_thumb_url": thumb,
        }

    # 2. cached_message from gateway
    parent_msg = getattr(ref, "cached_message", None)

    # 3. fetch_message
    if parent_msg is None and getattr(msg, "channel", None) is not None:
        try:
            parent_msg = await msg.channel.fetch_message(int(parent_id))
        except discord.NotFound:
            parent_msg = None
        except discord.HTTPException as e:
            logger.info("reply parent %s HTTPException: %s", parent_id, e)
            parent_msg = None
        except Exception as e:
            logger.info("reply parent %s failed: %s", parent_id, e)
            parent_msg = None

    if parent_msg is None:
        return {
            "id": parent_id,
            "user_id": "",
            "username_snapshot": "unknown",
            "text": "[message]",
            "attachment": None,
            "discord_message_id": parent_id,
            "discord_user_id": None,
            "attachment_thumb_url": None,
        }

    author = getattr(parent_msg, "author", None)
    is_bot = getattr(author, "bot", False) if author is not None else False
    author_uid = str(author.id) if author is not None else None
    author_label = "unknown"
    ft_user_id = ""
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
                if getattr(parent_msg, "guild", None) else None
            )
            ghost = await resolve_or_create_ghost(
                db, author, source_guild_id, client=client, bypass_settings=True,
            )
            if ghost:
                ft_user_id = ghost["id"]
                author_label = _ghost_label(ghost)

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
    parent_stickers = getattr(parent_msg, "stickers", None) or []
    thumb = await _pick_thumb_from_discord(parent_atts, parent_stickers)
    if not excerpt:
        had_media = bool(thumb or parent_atts or parent_stickers)
        excerpt = "[attachment]" if had_media else "[message]"

    return {
        "id": parent_id,
        "user_id": ft_user_id,
        "username_snapshot": author_label,
        "text": excerpt,
        "attachment": None,
        "discord_message_id": parent_id,
        "discord_user_id": author_uid,
        "attachment_thumb_url": thumb,
    }


# ---------- doc construction + persist + broadcast ----------
def _build_ft_msg_doc(
    msg: Any, ghost: dict, ft_channel: dict,
    text: str, mentions: list[dict],
    first_image: Optional[dict], extras: list[dict],
    reply_to: Optional[dict],
) -> dict:
    created = msg.created_at
    if created is None:
        created = datetime.now(timezone.utc)
    elif created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)

    label = _ghost_label(ghost)
    avatar_color_for = deps.avatar_color_for
    avatar_letter_for = deps.avatar_letter_for

    doc = {
        "id": str(uuid.uuid4()),
        "channel_id": ft_channel["id"],
        "user_id": ghost["id"],
        "username_snapshot": label,
        "avatar_color_snapshot": avatar_color_for(label),
        "avatar_letter_snapshot": avatar_letter_for(label),
        "avatar_url_snapshot": ghost.get("avatar_url"),
        "text": text,
        "created_at": created.isoformat(),
        "mentioned_user_ids": [],  # FT-native mentions only
        # ---- mirror extensions ----
        "discord_message_id": str(msg.id),
        "discord_user_id": str(msg.author.id),
        "discord_guild_id": str(msg.guild.id) if msg.guild else None,
        "discord_channel_id": str(msg.channel.id),
        "mentions": mentions,
        "attachments_extra": extras,
        "deleted": False,
        "edited_at": None,
        "is_mirror": True,
    }
    if first_image is not None:
        doc["attachment"] = to_ft_attachment_shape(first_image)
    if reply_to is not None:
        doc["reply_to_id"] = reply_to.get("id") or reply_to.get("discord_message_id")
        doc["reply_to"] = reply_to
    return doc


async def _broadcast_message(doc: dict, frame_type: str = "message") -> None:
    """Broadcast a mirrored message. `frame_type`:
    - "message" for first-create (matches FT's native frame; FE dedupes by id)
    - "mirror_message_update" for edits (FE replaces in place)
    The wire payload has live `mention_ghosts` hydrated so renames since
    persistence surface immediately."""
    ws_manager = deps.ws_manager
    if ws_manager is None:
        return
    wire = _serialise_for_wire(doc)
    db = deps.db
    if db is not None:
        try:
            wire["mention_ghosts"] = await hydrate_mention_ghosts(db, doc)
        except Exception:
            logger.exception("mention_ghosts hydration failed")
    payload = {"type": frame_type, "message": wire}
    try:
        await ws_manager.broadcast(payload)
    except Exception:
        logger.exception("ws broadcast failed")


async def _broadcast_message_delete(doc: dict) -> None:
    """Broadcast a mirrored delete so the FE can render-as-deleted in place."""
    ws_manager = deps.ws_manager
    if ws_manager is None:
        return
    try:
        await ws_manager.broadcast({
            "type": "mirror_message_delete",
            "channel_id": doc.get("channel_id"),
            "id": doc.get("id"),
            "discord_message_id": doc.get("discord_message_id"),
        })
    except Exception:
        logger.exception("ws delete broadcast failed")


def _serialise_for_wire(doc: dict) -> dict:
    """Strip Mongo-internal keys + return a JSON-safe copy."""
    return {k: v for k, v in doc.items() if k != "_id"}


# ---------- public entry points ----------
async def process_message_create(db, client: Any, msg: Any, broadcast: bool = True) -> Optional[dict]:
    if db is None:
        return None
    discord_channel_id = str(msg.channel.id)
    ft_channel = linked_ft_channel(discord_channel_id)
    logger.info(
        "process_message_create: discord_channel=%s linked=%s msg=%s",
        discord_channel_id, bool(ft_channel), getattr(msg, "id", None),
    )
    if ft_channel is None:
        return None
    if is_filterable(msg):
        author = getattr(msg, "author", None)
        is_bot = bool(getattr(author, "bot", False))
        cmd = is_command_message(getattr(msg, "content", "") or "")
        if is_bot:
            _bump_drop("bot")
        elif cmd:
            _bump_drop("command")
        logger.info(
            "skip msg %s: filtered (bot=%s type=%s cmd=%s)",
            msg.id, is_bot,
            getattr(msg, "type", None), cmd,
        )
        return None

    source_guild = str(msg.guild.id) if msg.guild else None
    ghost = await resolve_or_create_ghost(db, msg.author, source_guild, client=client)
    if ghost is None:
        logger.info("dropping msg %s — no ghost for author %s", msg.id, msg.author.id)
        return None

    raw_content = getattr(msg, "content", "") or ""
    content_clean = sanitize_content(raw_content)
    content_placeholders, mentions = await transform_mentions(
        content_clean, db, client, getattr(msg, "guild", None),
        pre_resolved=getattr(msg, "mentions", None),
    )

    valid_attachments = await validate_attachments(getattr(msg, "attachments", None) or [])
    embed_media, urls_to_strip = await extract_validated_embed_media(
        getattr(msg, "embeds", None) or []
    )
    msg_stickers = getattr(msg, "stickers", None) or []
    sticker_atts = await extract_validated_stickers(msg_stickers)
    # Fallback: a user pasted a sticker URL as plain text. Discord's embed
    # for such pastes has a signed proxy URL that expires before we HEAD it
    # → captured as nothing. Recover by recognising sticker URLs directly
    # in the content body and synthesising stickers from their direct CDN URL.
    captured_sticker_urls = {a["url"] for a in sticker_atts}
    synthetic_stickers = await extract_synthetic_stickers_from_content(
        content_placeholders
    )
    # De-dup: skip synthetics whose URL we already captured via message.stickers.
    synthetic_stickers = [
        s for s in synthetic_stickers if s["url"] not in captured_sticker_urls
    ]
    all_attachments = (
        valid_attachments + embed_media + sticker_atts + synthetic_stickers
    )
    content_final = strip_urls_from_content(content_placeholders, urls_to_strip)
    if msg_stickers or synthetic_stickers:
        # Discord clients sometimes auto-inject the sticker CDN URL into the
        # message body alongside the StickerItem payload — strip those once
        # we've captured the sticker as a structured attachment. Also strips
        # the URL form when only synthetic-fallback recovery was used.
        content_final = strip_sticker_urls_from_content(
            content_final, msg_stickers
        )

    if not content_final.strip() and not all_attachments:
        # If the source message HAD attachments but they all failed HEAD
        # validation, count this as a head_failed drop, otherwise empty.
        had_raw_atts = bool(getattr(msg, "attachments", None))
        had_raw_embeds = bool(getattr(msg, "embeds", None))
        had_raw_stickers = bool(msg_stickers)
        if had_raw_atts or had_raw_embeds or had_raw_stickers:
            _bump_drop("head_failed")
        else:
            _bump_drop("empty")
        logger.info("skip msg %s: empty after sanitize/no media", msg.id)
        return None

    first_image, extras = split_image_first(all_attachments)
    reply_to = await build_reply_to(db, client, msg)
    doc = _build_ft_msg_doc(
        msg, ghost, ft_channel,
        content_final, mentions,
        first_image, extras,
        reply_to,
    )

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

    if broadcast:
        await _broadcast_message(doc)

    return _serialise_for_wire(doc)


async def process_message_edit(db, after: Any, client: Optional[Any] = None) -> None:
    if db is None:
        return
    discord_channel_id = str(after.channel.id)
    if linked_ft_channel(discord_channel_id) is None:
        return
    if getattr(after.author, "bot", False):
        return

    existing = await db.messages.find_one(
        {"discord_message_id": str(after.id)}, {"_id": 0}
    )
    if existing is None:
        # Delayed-embed path: original create was dropped (e.g. only-Tenor-URL),
        # then a MESSAGE_UPDATE arrives carrying the populated embed.
        logger.info(
            "edit for unseen msg %s — falling through to create (delayed embed)",
            after.id,
        )
        await process_message_create(db, client, after)
        return

    raw_content = getattr(after, "content", "") or ""
    content_clean = sanitize_content(raw_content)
    content_placeholders, mentions = await transform_mentions(
        content_clean, db, client, getattr(after, "guild", None),
        pre_resolved=getattr(after, "mentions", None),
    )
    valid_attachments = await validate_attachments(getattr(after, "attachments", None) or [])
    embed_media, urls_to_strip = await extract_validated_embed_media(
        getattr(after, "embeds", None) or []
    )
    after_stickers = getattr(after, "stickers", None) or []
    sticker_atts = await extract_validated_stickers(after_stickers)
    captured_sticker_urls = {a["url"] for a in sticker_atts}
    synthetic_stickers = await extract_synthetic_stickers_from_content(
        content_placeholders
    )
    synthetic_stickers = [
        s for s in synthetic_stickers if s["url"] not in captured_sticker_urls
    ]
    all_attachments = (
        valid_attachments + embed_media + sticker_atts + synthetic_stickers
    )
    content_final = strip_urls_from_content(content_placeholders, urls_to_strip)
    if after_stickers or synthetic_stickers:
        content_final = strip_sticker_urls_from_content(content_final, after_stickers)

    first_image, extras = split_image_first(all_attachments)
    reply_to = await build_reply_to(db, client, after)

    edited_at = datetime.now(timezone.utc).isoformat()
    set_fields: dict = {
        "text": content_final,
        "mentions": mentions,
        "attachments_extra": extras,
        "edited_at": edited_at,
        "reply_to": reply_to,
    }
    if first_image is not None:
        set_fields["attachment"] = to_ft_attachment_shape(first_image)
    else:
        # Use $unset via separate update if the edit removed all images.
        set_fields["attachment"] = None

    await db.messages.update_one(
        {"discord_message_id": str(after.id)},
        {"$set": set_fields},
    )
    updated = await db.messages.find_one(
        {"discord_message_id": str(after.id)}, {"_id": 0}
    )
    if updated:
        # Broadcast as `mirror_message_update` — distinct from FT's native
        # `"message"` frame so the FE replaces in place rather than dedup-
        # ignoring the second copy.
        await _broadcast_message(updated, frame_type="mirror_message_update")


async def process_message_delete(db, msg: Any) -> None:
    if db is None:
        return
    discord_channel_id = str(msg.channel.id)
    if linked_ft_channel(discord_channel_id) is None:
        return
    res = await db.messages.update_one(
        {"discord_message_id": str(msg.id)},
        {"$set": {"deleted": True}},
    )
    if res.matched_count == 0:
        return
    doc = await db.messages.find_one(
        {"discord_message_id": str(msg.id)}, {"_id": 0}
    )
    if doc:
        await _broadcast_message_delete(doc)
    logger.info("marked deleted: %s", msg.id)


# ---------- index bootstrap ----------
async def ensure_indexes(db) -> None:
    await db.mirror_ghosts.create_index("discord_user_id", unique=True)
    await db.mirror_ghosts.create_index("source_guild_id")
    await db.channels.create_index(
        "discord_channel_id", unique=True, sparse=True,
    )
    await db.messages.create_index(
        "discord_message_id", unique=True, sparse=True,
    )
