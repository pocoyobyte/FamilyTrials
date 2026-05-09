import React from "react";
import { avatarBgClass } from "@/lib/colors";

/**
 * Colored letter avatar.
 *
 * size: "sm" (h-8 w-8) | "md" (h-10 w-10) | "lg" (h-14 w-14)
 * online: when set, render a green presence dot
 */
export default function Avatar({
  letter = "?",
  color = "indigo",
  size = "md",
  online = false,
  ringClass = "ring-neutral-950",
  className = "",
}) {
  const sizes = {
    sm: "h-8 w-8 text-sm",
    md: "h-10 w-10 text-base",
    lg: "h-14 w-14 text-xl",
  };
  const dotSize = size === "lg" ? "h-3.5 w-3.5" : "h-3 w-3";
  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`${sizes[size]} ${avatarBgClass(
          color,
        )} rounded-full flex items-center justify-center font-semibold text-white select-none`}
      >
        {letter}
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
