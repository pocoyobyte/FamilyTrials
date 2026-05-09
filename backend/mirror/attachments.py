"""Discord attachment + embed-media validation pipeline.

- HEAD-checks every Discord CDN URL before emitting (drops 4xx/timeouts).
- Extracts media URLs from Tenor/Giphy/etc embeds (gifv/image/video).
- Detects "render as silent looping mp4 with no controls" GIF sources
  via the `display_as_gif` flag.
"""
from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, Optional

import aiohttp


logger = logging.getLogger(__name__)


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

# Hosts whose `.mp4` payloads are actually animated gifs (no controls).
_GIF_SOURCE_HOSTS = ("tenor.com", "giphy.com", "imgur.com")

_HWS_RE = re.compile(r"[ \t]+")

# Matches sticker URLs in either form Discord uses:
#   • Direct CDN: https://media.discordapp.net/stickers/<id>.<ext>?...
#   • Discord's external proxy wrapper: https://images-ext-1.discordapp.net/external/<sig>/.../https/media.discordapp.net/stickers/<id>.<ext>
# Captures sticker_id and ext for synthetic-fallback attachment creation.
_STICKER_URL_ANY_RE = re.compile(
    r"https?://[^\s\"'<>]+?/stickers/(\d+)\.([A-Za-z0-9]+)(?:\?[^\s\"'<>]*)?",
    re.IGNORECASE,
)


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


# ---------- shared aiohttp session ----------
_http_session: Optional[aiohttp.ClientSession] = None


async def _get_http_session() -> aiohttp.ClientSession:
    global _http_session
    if _http_session is None or _http_session.closed:
        timeout = aiohttp.ClientTimeout(total=4.0, connect=2.0)
        _http_session = aiohttp.ClientSession(timeout=timeout)
    return _http_session


# ---------- attachment validation ----------
async def _check_one_attachment(session: aiohttp.ClientSession, attachment: Any) -> Optional[dict]:
    proxy_url = getattr(attachment, "proxy_url", None)
    raw_url = getattr(attachment, "url", None)
    primary = proxy_url or raw_url
    if not primary:
        return None
    try:
        async with session.head(primary, allow_redirects=True) as resp:
            if resp.status < 200 or resp.status >= 300:
                logger.info("attachment HEAD non-2xx (%d): %s", resp.status, primary)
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
        "source": "attachment",
        "display_as_gif": False,
    }


async def validate_attachments(message_attachments) -> list[dict]:
    if not message_attachments:
        return []
    session = await _get_http_session()
    results = await asyncio.gather(
        *[_check_one_attachment(session, a) for a in message_attachments],
        return_exceptions=False,
    )
    return [r for r in results if r is not None]


# ---------- embed media extraction ----------
def _embed_to_attachment(embed: Any) -> Optional[dict]:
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
        if image is not None:
            candidates.append(getattr(image, "proxy_url", None))
            candidates.append(getattr(image, "url", None))
        if video is not None:
            candidates.append(getattr(video, "proxy_url", None))
            candidates.append(getattr(video, "url", None))
    else:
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

    display_as_gif = embed_type == "gifv" or _is_gif_source_url(url)

    return {
        "url": url,
        "proxy_url": None,
        "filename": _filename_from_url(url),
        "content_type": _content_type_from_url(url, embed_type),
        "size": None,
        "source": "embed",
        "display_as_gif": display_as_gif,
    }


async def _check_one_embed(session: aiohttp.ClientSession, embed: Any):
    att = _embed_to_attachment(embed)
    if att is None:
        return None, None
    embed_url = getattr(embed, "url", None)
    try:
        async with session.head(att["url"], allow_redirects=True) as resp:
            if resp.status < 200 or resp.status >= 300:
                logger.info("embed media HEAD non-2xx (%d): %s", resp.status, att["url"])
                return None, None
    except Exception as e:
        logger.info("embed media HEAD failed: %s — %s", att["url"], e)
        return None, None
    return att, embed_url


async def extract_validated_embed_media(message_embeds) -> tuple[list[dict], set]:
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


def strip_urls_from_content(content: str, urls: set) -> str:
    if not content or not urls:
        return content
    out = content
    for u in urls:
        if u and u in out:
            out = out.replace(u, "")
    out = _HWS_RE.sub(" ", out).strip()
    return out


def split_image_first(attachments: list[dict]) -> tuple[Optional[dict], list[dict]]:
    """Return (first image-like attachment, remaining attachments).

    The first image attachment is promoted to FT's PR#1 `attachment` slot
    (a single `MessageAttachment`). The rest go to our extended
    `attachments_extra` field for the M-C frontend port to render.
    """
    if not attachments:
        return None, []
    first_idx = None
    for i, a in enumerate(attachments):
        ct = (a.get("content_type") or "").lower()
        if ct.startswith("image/"):
            first_idx = i
            break
    if first_idx is None:
        # No image-like → nothing fills FT's `attachment` slot; everything
        # becomes `attachments_extra`.
        return None, list(attachments)
    first = attachments[first_idx]
    rest = attachments[:first_idx] + attachments[first_idx + 1:]
    return first, rest


def to_ft_attachment_shape(att: dict) -> dict:
    """Normalise an attachment dict to the shape FT's MessageAttachment
    Pydantic validator expects: {url, content_type, filename, size, width, height}.
    """
    ct = att.get("content_type") or "image/png"
    # FT's content_type whitelist: png/jpeg/jpg/webp/gif. Coerce non-image
    # content_types (e.g. video/mp4 from a Tenor gifv) to gif so the value
    # passes validation while still rendering animated.
    if not ct.startswith("image/") or ct not in {
        "image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"
    }:
        ct = "image/gif"
    return {
        "url": att.get("url"),
        "content_type": ct,
        "filename": att.get("filename"),
        "size": att.get("size"),
        "width": None,
        "height": None,
    }


# ---------- Discord sticker handling ----------
# Discord exposes stickers via `message.stickers` (list of StickerItem).
# StickerItem fields used: .id, .name, .url, .format (StickerFormatType).
# Format mapping:
#   png    → image/png   (static)
#   apng   → image/png   (animated PNG; browsers <img>-animate natively)
#   gif    → image/gif   (browsers <img>-animate natively)
#   lottie → JSON; unrenderable inline → DROP
_STICKER_URL_RE = re.compile(
    r"https?://(?:media\.discordapp\.net|cdn\.discordapp\.com)/stickers/\d+\.[A-Za-z0-9]+(?:\?[^\s]*)?"
)


def _format_name(format_obj: Any) -> str:
    """Best-effort extract a lowercase format name (`png`/`apng`/`lottie`/`gif`)
    from a discord.StickerFormatType-ish value."""
    name = getattr(format_obj, "name", None)
    if isinstance(name, str):
        return name.lower()
    if isinstance(format_obj, str):
        return format_obj.lower()
    # Fallback to numeric ints (1=png, 2=apng, 3=lottie, 4=gif per Discord docs)
    val = getattr(format_obj, "value", None)
    if isinstance(val, int):
        return {1: "png", 2: "apng", 3: "lottie", 4: "gif"}.get(val, "")
    return ""


def _sticker_to_attachment(sticker: Any) -> Optional[dict]:
    """Build an attachment-shaped dict from a StickerItem, or None to drop."""
    fmt = _format_name(getattr(sticker, "format", None))
    if not fmt or fmt == "lottie":
        # Lottie sticker — JSON-driven vector animation; no inline render.
        return None
    if fmt not in ("png", "apng", "gif"):
        # Unknown format — defensive drop.
        return None
    url = getattr(sticker, "url", None)
    if not url:
        return None
    name = getattr(sticker, "name", None) or "sticker"
    ext = "gif" if fmt == "gif" else "png"
    content_type = "image/gif" if fmt == "gif" else "image/png"
    # display_as_gif TRUE for animated formats. The frontend GifTile renders
    # via <video> first; for apng/png that fails fast and falls through to
    # <img> which animates natively. Net result: animated stickers loop
    # silently without controls.
    return {
        "url": url,
        "proxy_url": url,
        "filename": f"{name}.{ext}",
        "content_type": content_type,
        "size": None,
        "source": "sticker",
        "display_as_gif": fmt in ("apng", "gif"),
    }


async def extract_validated_stickers(message_stickers) -> list[dict]:
    """HEAD-validate each sticker URL; drop dead ones. Returns the surviving
    attachment-shaped dicts in the same order as `message.stickers`."""
    if not message_stickers:
        return []
    candidates: list[dict] = []
    for s in message_stickers:
        a = _sticker_to_attachment(s)
        if a is not None:
            candidates.append(a)
    if not candidates:
        return []
    session = await _get_http_session()

    async def _check(att: dict) -> Optional[dict]:
        try:
            async with session.head(att["url"], allow_redirects=True) as resp:
                if resp.status < 200 or resp.status >= 300:
                    logger.info(
                        "sticker HEAD non-2xx (%d): %s",
                        resp.status, att["url"],
                    )
                    return None
        except Exception as e:
            logger.info("sticker HEAD failed: %s — %s", att["url"], e)
            return None
        return att

    results = await asyncio.gather(*[_check(a) for a in candidates], return_exceptions=False)
    out = [r for r in results if r is not None]
    if out:
        logger.info(
            "stickers captured: %s",
            [f"{a['filename']} (display_as_gif={a['display_as_gif']})" for a in out],
        )
    return out


def strip_sticker_urls_from_content(content: str, stickers) -> str:
    """Remove every sticker CDN URL from `content` (Discord's client some-
    times auto-injects them as plain-text alongside the StickerItem)."""
    if not content:
        return content
    out = _STICKER_URL_RE.sub("", content)
    # Also strip the broader proxy-or-direct sticker pattern — handles
    # Discord's `images-ext-1.discordapp.net/external/.../stickers/<id>.<ext>`
    # proxy-wrapped form.
    out = _STICKER_URL_ANY_RE.sub("", out)
    # Belt-and-suspenders: strip any literal URL that exactly matches a
    # sticker we captured (covers query-string-decorated variants).
    if stickers:
        for s in stickers:
            url = getattr(s, "url", None)
            if url and url in out:
                out = out.replace(url, "")
    out = _HWS_RE.sub(" ", out).strip()
    return out


async def extract_synthetic_stickers_from_content(content: str) -> list[dict]:
    """Fallback for the case where a Discord user pasted a sticker URL into
    a regular message (not via the sticker picker). The Discord embed for
    such pastes uses a signed proxy URL that expires — by the time we HEAD
    it we get a 401. Recover by extracting the sticker ID + extension from
    the URL pattern, building a DIRECT (unsigned, public) CDN URL, and
    HEAD-validating that.

    Returns attachment-shaped dicts ready for the same render path as
    real `message.stickers` entries.
    """
    if not content:
        return []
    # Collect unique (sticker_id, ext) pairs in first-occurrence order.
    seen: set = set()
    pairs: list[tuple[str, str]] = []
    for m in _STICKER_URL_ANY_RE.finditer(content):
        sid = m.group(1)
        ext = (m.group(2) or "").lower()
        if sid in seen:
            continue
        seen.add(sid)
        # Normalise extension. Discord supports png/gif (apng treats as png).
        if ext == "apng":
            ext = "png"
        if ext not in ("png", "gif"):
            continue
        pairs.append((sid, ext))
    if not pairs:
        return []

    session = await _get_http_session()

    async def _make(sid: str, ext: str) -> Optional[dict]:
        url = f"https://media.discordapp.net/stickers/{sid}.{ext}"
        try:
            async with session.head(url, allow_redirects=True) as resp:
                if resp.status < 200 or resp.status >= 300:
                    logger.info(
                        "synthetic sticker HEAD non-2xx (%d): %s",
                        resp.status, url,
                    )
                    return None
        except Exception as e:
            logger.info("synthetic sticker HEAD failed: %s — %s", url, e)
            return None
        return {
            "url": url,
            "proxy_url": url,
            "filename": f"sticker_{sid}.{ext}",
            "content_type": "image/gif" if ext == "gif" else "image/png",
            "size": None,
            "source": "sticker",
            "display_as_gif": ext == "gif",
        }

    results = await asyncio.gather(*[_make(s, e) for s, e in pairs], return_exceptions=False)
    out = [r for r in results if r is not None]
    if out:
        logger.info(
            "synthetic stickers captured from content: %s",
            [a["filename"] for a in out],
        )
    return out
