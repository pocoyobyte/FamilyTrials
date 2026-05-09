import React, { useEffect, useState } from "react";
import { avatarBgClass } from "@/lib/colors";
import { assetUrl } from "@/lib/api";

/**
 * Colored letter avatar with optional image (avatar_url) overlay.
 * Always renders a circle with object-cover so any image fits cleanly.
 * Falls back to the colored letter on missing/broken image — including
 * external URLs that 404, time out, or hit a CORS block.
 */
export default function Avatar({
  letter = "?",
  color = "indigo",
  url = null,
  size = "md",
  online = false,
  ringClass = "ring-neutral-950",
  className = "",
}) {
  const [broken, setBroken] = useState(false);

  // Reset the "broken" flag whenever the source URL changes — otherwise a
  // user uploading a fresh avatar after a previous image failed would still
  // see the letter fallback even though the new URL works.
  useEffect(() => {
    setBroken(false);
  }, [url]);

  const sizes = {
    xs: "h-6 w-6 text-xs",
    sm: "h-8 w-8 text-sm",
    md: "h-10 w-10 text-base",
    lg: "h-14 w-14 text-xl",
    xl: "h-20 w-20 text-2xl",
  };
  const dotSize = size === "xl" || size === "lg" ? "h-3.5 w-3.5" : "h-3 w-3";
  const resolvedUrl = assetUrl(url);
  const showImage = resolvedUrl && !broken;

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${sizes[size]} ${avatarBgClass(
          color,
        )} rounded-full overflow-hidden flex items-center justify-center font-semibold text-white select-none`}
      >
        {showImage ? (
          <img
            src={resolvedUrl}
            alt=""
            onError={() => setBroken(true)}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          <span aria-hidden="true">{letter || "?"}</span>
        )}
      </div>
      {online && (
        <span
          className={`absolute bottom-0 right-0 ${dotSize} bg-green-500 rounded-full ring-2 ${ringClass}`}
          aria-label="online"
        />
      )}
    </div>
  );
}
