import React, { useState } from "react";
import { ExternalLink, ImageOff } from "lucide-react";
import { assetUrl } from "@/lib/api";

export default function MessageMedia({ attachment }) {
  const [broken, setBroken] = useState(false);
  if (!attachment?.url) return null;

  const src = assetUrl(attachment.url);
  const label = attachment.filename || "image";
  const isGif = attachment.content_type === "image/gif";

  if (broken) {
    return (
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        className="mt-2 inline-flex max-w-full items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900/70 px-3 py-2 text-sm text-neutral-300 hover:border-neutral-700 hover:text-neutral-100"
      >
        <ImageOff className="h-4 w-4 text-neutral-500" />
        <span className="truncate">{label}</span>
        <ExternalLink className="h-3.5 w-3.5 text-neutral-500" />
      </a>
    );
  }

  return (
    <a
      href={src}
      target="_blank"
      rel="noreferrer"
      data-testid="chat-message-media"
      className="mt-2 block w-fit max-w-full overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950 transition-colors hover:border-neutral-700"
      aria-label={`open ${label}`}
    >
      <img
        src={src}
        alt={label}
        loading="lazy"
        onError={() => setBroken(true)}
        className="max-h-[360px] max-w-full object-contain sm:max-w-[520px]"
      />
      {isGif && (
        <span className="absolute sr-only">GIF</span>
      )}
    </a>
  );
}
