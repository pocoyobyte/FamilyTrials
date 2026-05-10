// MirrorAttachments — multi-tile renderer for mirrored Discord messages.
//
// Branch order (Bug 13 regression fix):
//   1. URL extension is the primary signal for "image vs video":
//      - .gif / .png / .apng / .jpg / .webp → IMG always (browsers
//        auto-animate gif/apng natively; no <video> phase, no phantom
//        height reservation when metadata fails to decode).
//      - .mp4 / .webm / .mov → VIDEO (silent looping for display_as_gif,
//        controls otherwise).
//   2. If extension is ambiguous, fall back to content_type starts-with
//      "image/" or "video/", then `display_as_gif`.
//   3. Anything else → external link tile.
//
// Why this matters: when GifTile rendered <video src=".gif"> for synthetic
// stickers, browsers reserved ~150px for the un-decodable video element
// before fallback-to-img kicked in. Multiplied across ~30 attachments in a
// busy channel that's >4000px of phantom dead space at the bottom of the
// scroll host. By picking the renderer purely from the URL extension for
// known image formats we never enter the failed-<video> phase.
import React, { useState } from "react";
import { ExternalLink, ImageOff } from "lucide-react";


function _extOf(url) {
  if (!url) return "";
  const stripped = url.split("?")[0].split("#")[0];
  const dot = stripped.lastIndexOf(".");
  if (dot < 0) return "";
  return stripped.slice(dot + 1).toLowerCase();
}

const _IMAGE_EXTS = new Set(["gif", "png", "apng", "jpg", "jpeg", "webp"]);
const _VIDEO_EXTS = new Set(["mp4", "webm", "mov"]);


// 3-stage video tile: video → img → unavailable. Used ONLY for true video URLs.
function GifVideoTile({ url, alt }) {
  const [stage, setStage] = useState("video");
  if (stage === "gone") {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
      >
        <ImageOff className="h-3.5 w-3.5" />
        <span>media unavailable</span>
        <ExternalLink className="h-3 w-3" />
      </a>
    );
  }
  if (stage === "img") {
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        onError={() => setStage("gone")}
        className="block max-h-[260px] max-w-full rounded-lg border border-zinc-800 bg-zinc-950 object-contain"
      />
    );
  }
  return (
    <video
      src={url}
      autoPlay
      loop
      muted
      playsInline
      preload="metadata"
      // Inline width/height anchors layout so a metadata-decode failure
      // doesn't reserve the browser's default 150px placeholder height.
      width={320}
      height={180}
      onError={() => setStage("img")}
      className="block max-h-[260px] max-w-full rounded-lg border border-zinc-800 bg-zinc-950 object-contain"
    />
  );
}


function ImgTile({ url, alt }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
      >
        <ImageOff className="h-3.5 w-3.5" />
        <span>{alt || "media"}</span>
        <ExternalLink className="h-3 w-3" />
      </a>
    );
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label={`open ${alt || "image"}`}>
      <img
        src={url}
        alt={alt}
        loading="lazy"
        onError={() => setBroken(true)}
        className="block max-h-[260px] max-w-full rounded-lg border border-zinc-800 bg-zinc-950 object-contain transition-colors hover:border-zinc-700"
      />
    </a>
  );
}


function VideoTile({ url, alt }) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
      >
        <ImageOff className="h-3.5 w-3.5" />
        <span>{alt || "video"}</span>
        <ExternalLink className="h-3 w-3" />
      </a>
    );
  }
  return (
    <video
      src={url}
      controls
      preload="metadata"
      width={320}
      height={180}
      onError={() => setBroken(true)}
      className="block max-h-[260px] max-w-full rounded-lg border border-zinc-800 bg-zinc-950 object-contain"
    />
  );
}


function FileTile({ url, alt }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex max-w-full items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300 hover:border-zinc-700 hover:text-zinc-100"
    >
      <ExternalLink className="h-3.5 w-3.5" />
      <span className="truncate">{alt || url}</span>
    </a>
  );
}


export default function MirrorAttachments({ items }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <div data-testid="mirror-attachments-extra" className="mt-2 flex flex-wrap gap-2">
      {items.map((a, i) => {
        const url = a.proxy_url || a.url;
        if (!url) return null;
        const alt = a.filename || "media";
        const ext = _extOf(url);
        const ct = (a.content_type || "").toLowerCase();

        // Extension-first decision (Bug 13 regression fix).
        let Tile;
        if (_IMAGE_EXTS.has(ext)) {
          // .gif/.png/.apng/.jpg/.webp → never enter the <video> phase.
          // Browsers auto-animate gif/apng inside <img>.
          Tile = ImgTile;
        } else if (_VIDEO_EXTS.has(ext)) {
          // True video container → choose loop-no-controls for display_as_gif,
          // controls otherwise.
          Tile = a.display_as_gif ? GifVideoTile : VideoTile;
        } else if (ct.startsWith("image/")) {
          Tile = ImgTile;
        } else if (ct.startsWith("video/")) {
          Tile = a.display_as_gif ? GifVideoTile : VideoTile;
        } else {
          Tile = FileTile;
        }
        return <Tile key={`${url}-${i}`} url={url} alt={alt} />;
      })}
    </div>
  );
}
