import React, { useEffect, useMemo, useRef, useState } from "react";
import Avatar from "@/components/chat/Avatar";

/**
 * Inline popover anchored above the input bar. Renders directly in normal flow
 * so the parent input controls keyboard focus; we just expose imperative
 * arrow-key + select handles via props.
 */
export default function MentionAutocomplete({
  open,
  users,
  highlightIndex,
  onHover,
  onSelect,
}) {
  const ref = useRef(null);

  useEffect(() => {
    if (!open || !ref.current) return;
    const item = ref.current.querySelector(`[data-mention-idx="${highlightIndex}"]`);
    if (item) item.scrollIntoView({ block: "nearest" });
  }, [open, highlightIndex]);

  if (!open || !users.length) return null;

  return (
    <div
      ref={ref}
      data-testid="chat-mention-popover"
      className="absolute bottom-full left-0 right-0 z-30 mb-2 max-h-64 overflow-y-auto rounded-xl border border-neutral-800 bg-neutral-900 shadow-xl"
    >
      <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-neutral-500">
        Mention a user
      </div>
      {users.map((u, i) => (
        <button
          key={u.id}
          type="button"
          data-mention-idx={i}
          data-testid="chat-mention-option"
          data-username={u.username}
          onMouseDown={(e) => {
            // mousedown so the input doesn't lose focus before onClick fires
            e.preventDefault();
            onSelect(u);
          }}
          onMouseEnter={() => onHover(i)}
          className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition-colors ${
            i === highlightIndex
              ? "bg-indigo-500/15 text-neutral-50"
              : "text-neutral-200 hover:bg-neutral-800"
          }`}
        >
          <Avatar
            letter={u.avatar_letter}
            color={u.avatar_color}
            url={u.avatar_url}
            size="xs"
          />
          <span className="truncate text-sm font-medium">{u.username}</span>
          {u.tag && (
            <span className="ml-auto text-[11px] text-neutral-500">#{u.tag}</span>
          )}
          {u.role === "admin" && (
            <span className="rounded bg-indigo-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-indigo-300">
              admin
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
