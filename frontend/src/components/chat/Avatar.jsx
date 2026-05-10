import React, { useEffect, useState } from "react";
import { avatarBgClass } from "@/lib/colors";
import { assetUrl } from "@/lib/api";

/**
 * Circular user avatar with optional image overlay (Bug 18 pivot).
 *
 * Modern social apps lean into circular avatars — keeps the UI feeling
 * clean and personable. Reserve square-rounded shapes for app-icon /
 * brand-logo contexts where it actually reads as such.
 *
 * Two-stage fallback chain on image load failure:
 *   1. If the URL ends in `.gif` (Discord animated avatar) and Discord's CDN
 *      415s/refuses it, swap to the static `.png` variant which is always
 *      available. This is a Discord-CDN-specific behavior we observed in
 *      production (the same hash served at `?size=1024` for animated avatars
 *      sometimes returns 415 even when the static variant is fine).
 *   2. If the swapped URL also fails, fall through to the colored letter
 *      placeholder.
 */
export default function Avatar({
  letter = "?",
  color = "indigo",
  url = null,
  size = "md",
  online = false,
  ringClass = "ring-base",
  className = "",
}) {
  const [stage, setStage] = useState("primary"); // 'primary' | 'png-swap' | 'broken'

  // Reset the fallback state whenever the source URL changes — otherwise a
  // user uploading a fresh avatar after a previous image failed would still
  // see the letter fallback even though the new URL works.
  useEffect(() => {
    setStage("primary");
  }, [url]);

  // Sizes:
  //   xxs (16px) — reply quote thumbnails
  //   xs  (24px) — roster, mention quotes
  //   sm  (28px) — compact controls
  //   md  (36px) — chat messages (Discord-equivalent)
  //   lg  (56px) — profile cards
  //   xl  (80px) — profile editor
  // All circular (`rounded-full`). The colored-letter fallback inherits the
  // same shape so size + outline never "shift" when an image fails to load.
  const sizes = {
    xxs: "h-4 w-4 text-[9px]",
    xs: "h-6 w-6 text-xs",
    sm: "h-7 w-7 text-xs",
    md: "h-9 w-9 text-sm",
    lg: "h-14 w-14 text-xl",
    xl: "h-20 w-20 text-2xl",
  };
  const dotSize = size === "xl" || size === "lg" ? "h-3 w-3" : "h-2.5 w-2.5";
  const resolvedUrl = assetUrl(url);

  // Decide which URL to render based on the current fallback stage.
  const isAnimatedDiscord =
    typeof resolvedUrl === "string" &&
    resolvedUrl.includes(".gif") &&
    /discordapp\.(net|com)/.test(resolvedUrl);
  let renderUrl = resolvedUrl;
  if (stage === "png-swap" && isAnimatedDiscord) {
    // Replace `.gif` with `.png` while keeping any query string intact.
    renderUrl = resolvedUrl.replace(/\.gif(\?|$)/, ".png$1");
  }
  const showImage = renderUrl && stage !== "broken";

  const onImgError = () => {
    if (stage === "primary" && isAnimatedDiscord) {
      setStage("png-swap"); // try static PNG variant of the same hash
    } else {
      setStage("broken");
    }
  };

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${sizes[size]} ${avatarBgClass(
          color,
        )} overflow-hidden rounded-full flex items-center justify-center font-semibold text-white select-none`}
      >
        {showImage ? (
          <img
            src={renderUrl}
            alt=""
            onError={onImgError}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          <span aria-hidden="true">{letter || "?"}</span>
        )}
      </div>
      {online && (
        <span
          className={`absolute bottom-0 right-0 ${dotSize} bg-emerald-500 rounded-full ring-2 ${ringClass}`}
          aria-label="online"
        />
      )}
    </div>
  );
}
