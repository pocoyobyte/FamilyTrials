import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, RotateCcw, Ghost as GhostIcon } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import Avatar from "@/components/chat/Avatar";

/**
 * Admin-only "type-as-user" picker. Sits inline next to the message composer.
 * Shows the currently-selected identity (default: admin's own account).
 * Clicking opens a searchable dropdown of typeable users (real + persistent
 * ghosts) with prefix-filter, keyboard nav, and a "Reset to me" item pinned
 * at the top.
 */
export default function IdentityPicker({
  selfUser,
  impersonateAs,
  onChange,
  typeable,
  recentIds = [],
  channelRecentIds = [],
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  // Sort & filter — entirely client-side, instant on every keystroke.
  const sortedFiltered = useMemo(() => {
    if (!selfUser) return [];
    const q = query.trim().toLowerCase();
    const recentSet = new Set(recentIds);
    const channelRecentSet = new Set(channelRecentIds);
    const candidates = typeable.filter((u) => u.id !== selfUser.id);
    const matched = q
      ? candidates.filter((u) =>
          (u.username || "").toLowerCase().startsWith(q),
        )
      : candidates;
    matched.sort((a, b) => {
      const aR = recentSet.has(a.id) ? 0 : 1;
      const bR = recentSet.has(b.id) ? 0 : 1;
      if (aR !== bR) return aR - bR;
      // Within recents preserve order (most-recent first)
      if (aR === 0) return recentIds.indexOf(a.id) - recentIds.indexOf(b.id);
      const aC = channelRecentSet.has(a.id) ? 0 : 1;
      const bC = channelRecentSet.has(b.id) ? 0 : 1;
      if (aC !== bC) return aC - bC;
      return (a.username || "").localeCompare(b.username || "");
    });
    return matched.slice(0, 50);
  }, [typeable, query, recentIds, channelRecentIds, selfUser]);

  // Keep highlight in range as filter changes
  useEffect(() => {
    setHighlight(0);
  }, [sortedFiltered.length, open, query]);

  // Autofocus search on open
  useEffect(() => {
    if (open) {
      const t = setTimeout(() => inputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [open]);

  // Scroll highlighted into view
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector(
      `[data-identity-idx="${highlight}"]`,
    );
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [highlight, open]);

  const pickSelf = () => {
    onChange(null);
    setOpen(false);
  };

  const pick = (u) => {
    onChange(u);
    setOpen(false);
  };

  const onKeyDown = (e) => {
    const total = sortedFiltered.length + 1; // +1 for "Reset to me"
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => (h + 1) % total);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => (h - 1 + total) % total);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (highlight === 0) pickSelf();
      else pick(sortedFiltered[highlight - 1]);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };

  const display = impersonateAs || selfUser;
  if (!selfUser || !display) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="identity-picker-trigger"
          data-impersonating={impersonateAs ? "true" : "false"}
          title={`Type as ${display.username}${display.tag ? ` #${display.tag}` : ""}`}
          aria-label="choose identity to type as"
          className={`cursor-pointer flex h-[30px] shrink-0 items-center gap-1.5 rounded-md px-2.5 transition-colors ${
            impersonateAs
              ? "bg-amber-500/10 text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/15"
              : "bg-neutral-800/50 text-neutral-300 opacity-90 hover:bg-neutral-800 hover:opacity-100"
          }`}
        >
          <Avatar
            letter={display.avatar_letter}
            color={display.avatar_color}
            url={display.avatar_url}
            size="xs"
          />
          {/* Username + tag collapse to icon-only on narrow viewports so the
              composer row doesn't crowd the input. Tooltip carries the
              identity for that case. */}
          <span className="hidden max-w-[10ch] truncate text-[12px] font-semibold leading-none sm:inline">
            {display.username}
          </span>
          {display.tag && (
            <span className="hidden text-[10px] font-normal leading-none text-neutral-500 sm:inline">
              #{display.tag}
            </span>
          )}
          <ChevronDown className="h-3.5 w-3.5 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        data-testid="identity-picker-popover"
        className="w-72 max-w-[calc(100vw-2rem)] border-neutral-800 bg-neutral-900 p-0 text-neutral-50"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-neutral-800 px-3 py-2">
          <Search className="h-4 w-4 text-neutral-500" />
          <input
            ref={inputRef}
            data-testid="identity-picker-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a user…"
            className="flex-1 bg-transparent text-sm text-neutral-100 placeholder:text-neutral-500 focus:outline-none"
          />
        </div>
        <div ref={listRef} className="max-h-72 overflow-y-auto py-1">
          <button
            type="button"
            data-identity-idx={0}
            data-testid="identity-picker-reset"
            onMouseEnter={() => setHighlight(0)}
            onClick={pickSelf}
            className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition-colors ${
              highlight === 0
                ? "bg-indigo-500/15 text-neutral-50"
                : "text-neutral-200 hover:bg-neutral-800"
            }`}
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-neutral-800 text-neutral-300">
              <RotateCcw className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-medium">Reset to me</span>
            <span className="ml-auto truncate text-[11px] text-neutral-500">
              @{selfUser.username}
            </span>
          </button>
          {sortedFiltered.length === 0 ? (
            <div className="px-3 py-3 text-xs text-neutral-500">
              No users match.
            </div>
          ) : (
            sortedFiltered.map((u, i) => (
              <button
                key={u.id}
                type="button"
                data-identity-idx={i + 1}
                data-testid="identity-picker-option"
                data-username={u.username}
                onMouseEnter={() => setHighlight(i + 1)}
                onClick={() => pick(u)}
                className={`flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left transition-colors ${
                  highlight === i + 1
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
                <span className="truncate text-sm font-medium">
                  {u.username}
                </span>
                {u.tag && (
                  <span className="text-[11px] text-neutral-500">#{u.tag}</span>
                )}
                <span className="ml-auto flex items-center gap-1">
                  {u.is_ghost && (
                    <GhostIcon
                      className="h-3.5 w-3.5 text-fuchsia-300"
                      aria-label="ghost"
                    />
                  )}
                  {u.role === "admin" && (
                    <span className="rounded bg-indigo-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-indigo-300">
                      admin
                    </span>
                  )}
                </span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
