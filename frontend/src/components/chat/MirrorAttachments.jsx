// MirrorAttachments — extra-attachments renderer for mirrored Discord messages.
//
// Renders a tile for each entry in `attachments_extra`. Branches on
// `display_as_gif` first (silent looping mp4, no controls; falls back to img,
// then to "media unavailable" badge), then content_type:
//   - image/* → <img> with onError fallback
//   - video/* → <video controls> with onError fallback
//   - else    → external link with filename
import React, { useState } from "react";
import { ExternalLink, ImageOff } from "lucide-react";


function GifTile({ url, alt }) {
  // 3-stage fallback: video → img → unavailable.
  const [stage, setStage] = useState("video"); // 'video' | 'img' | 'gone'
  if (stage === "gone") {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900/70 px-3 py-2 text-xs text-neutral-300 hover:border-neutral-700 hover:text-neutral-100"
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
        className="block max-h-[260px] max-w-full rounded-lg border border-neutral-800 bg-neutral-950 object-contain"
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
      onError={() => setStage("img")}
      className="block max-h-[260px] max-w-full rounded-lg border border-neutral-800 bg-neutral-950 object-contain"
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
        className="inline-flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900/70 px-3 py-2 text-xs text-neutral-300 hover:border-neutral-700 hover:text-neutral-100"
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
        className="block max-h-[260px] max-w-full rounded-lg border border-neutral-800 bg-neutral-950 object-contain transition-colors hover:border-neutral-700"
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
        className="inline-flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900/70 px-3 py-2 text-xs text-neutral-300 hover:border-neutral-700 hover:text-neutral-100"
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
      onError={() => setBroken(true)}
      className="block max-h-[260px] max-w-full rounded-lg border border-neutral-800 bg-neutral-950 object-contain"
    />
  );
}

function FileTile({ url, alt }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="inline-flex max-w-full items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900/70 px-3 py-2 text-xs text-neutral-300 hover:border-neutral-700 hover:text-neutral-100"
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
        const ct = (a.content_type || "").toLowerCase();
        const Tile = a.display_as_gif
          ? GifTile
          : ct.startsWith("image/")
            ? ImgTile
            : ct.startsWith("video/")
              ? VideoTile
              : FileTile;
        return <Tile key={`${url}-${i}`} url={url} alt={alt} />;
      })}
    </div>
  );
}
