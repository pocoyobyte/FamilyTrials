import React, { useEffect, useMemo, useRef, useState } from "react";
import { Hash, Loader2, Search, X } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";

function formatTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function highlightText(text, query) {
  if (!text || !query) return text || "";
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const parts = [];
  let cursor = 0;
  let matchIndex = lower.indexOf(needle);
  let key = 0;

  while (matchIndex !== -1) {
    if (matchIndex > cursor) parts.push(text.slice(cursor, matchIndex));
    parts.push(
      <mark
        key={`hit-${key}`}
        className="rounded bg-amber-400/20 px-0.5 text-amber-200"
      >
        {text.slice(matchIndex, matchIndex + needle.length)}
      </mark>,
    );
    cursor = matchIndex + needle.length;
    matchIndex = lower.indexOf(needle, cursor);
    key += 1;
  }

  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

export default function MessageSearch({
  activeChannelId,
  activeChannelName,
  onJump,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const trimmed = query.trim();

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open || !activeChannelId || trimmed.length < 2) {
      setResults([]);
      setBusy(false);
      setError("");
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setBusy(true);
      setError("");
      try {
        const { data } = await api.get(
          `/channels/${activeChannelId}/messages/search`,
          {
            params: { q: trimmed, limit: 25 },
            skipErrorToast: true,
          },
        );
        if (!cancelled) setResults(data || []);
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setError(err?.response?.data?.detail || "Search failed");
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeChannelId, open, trimmed]);

  const title = useMemo(() => {
    if (!activeChannelName) return "Search messages";
    return `Search #${activeChannelName}`;
  }, [activeChannelName]);

  const jumpTo = (message) => {
    onJump?.(message);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="chat-header-search-btn"
          aria-label="search messages"
          className="cursor-pointer rounded-md p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <Search className="h-5 w-5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        data-testid="chat-search-popover"
        className="w-[420px] max-w-[92vw] border-neutral-800 bg-neutral-900 p-0 text-neutral-50"
      >
        <div className="flex items-center gap-2 border-b border-neutral-800 px-3 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-neutral-500" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (e.key === "Enter" && results[0]) jumpTo(results[0]);
            }}
            placeholder={title}
            data-testid="chat-search-input"
            className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50 placeholder:text-neutral-500 focus-visible:ring-indigo-500"
          />
          {query && (
            <button
              type="button"
              aria-label="clear search"
              onClick={() => setQuery("")}
              className="cursor-pointer rounded-md p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="max-h-[420px] overflow-y-auto">
          {trimmed.length < 2 && (
            <div className="px-4 py-8 text-center text-sm text-neutral-500">
              Type at least 2 characters.
            </div>
          )}
          {trimmed.length >= 2 && busy && (
            <div className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-neutral-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              Searching
            </div>
          )}
          {trimmed.length >= 2 && !busy && error && (
            <div className="px-4 py-8 text-center text-sm text-red-300">
              {error}
            </div>
          )}
          {trimmed.length >= 2 && !busy && !error && results.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-neutral-500">
              No messages found.
            </div>
          )}
          {!busy &&
            !error &&
            results.map((message) => (
              <button
                key={message.id}
                type="button"
                data-testid="chat-search-result"
                data-message-id={message.id}
                onClick={() => jumpTo(message)}
                className="flex w-full cursor-pointer flex-col gap-1 border-b border-neutral-800/60 px-3 py-3 text-left transition-colors hover:bg-neutral-800/60"
              >
                <div className="flex min-w-0 items-center gap-2 text-xs">
                  <span className="truncate font-semibold text-neutral-200">
                    {message.username_snapshot}
                  </span>
                  <span className="text-neutral-600">/</span>
                  <span className="inline-flex min-w-0 items-center text-indigo-300">
                    <Hash className="mr-0.5 h-3 w-3 shrink-0" />
                    <span className="truncate">{activeChannelName || "channel"}</span>
                  </span>
                  <span className="ml-auto shrink-0 text-neutral-500">
                    {formatTime(message.created_at)}
                  </span>
                </div>
                <div className="line-clamp-2 text-sm leading-5 text-neutral-300">
                  {highlightText(message.text, trimmed)}
                </div>
              </button>
            ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
