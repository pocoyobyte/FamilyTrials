import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Lock, Plus, Smile, SendHorizontal } from "lucide-react";
import MentionAutocomplete from "@/components/chat/MentionAutocomplete";
import { api } from "@/lib/api";

const MAX_TEXTAREA_LINES = 6;

/**
 * Find the active @-mention token immediately to the left of the caret. Returns
 * { token, start, end, query } or null. The token must start with `@` and be
 * preceded by start-of-string or whitespace.
 */
function findMentionAtCaret(value, caret) {
  if (caret == null) return null;
  let i = caret - 1;
  // walk back to find the most recent `@` not separated by whitespace/newline
  while (i >= 0) {
    const ch = value[i];
    if (ch === "@") {
      const prev = i > 0 ? value[i - 1] : " ";
      if (prev === " " || prev === "\n" || prev === "\t" || i === 0) {
        const query = value.slice(i + 1, caret);
        // Bail if the query has whitespace — popover already closed
        if (/\s/.test(query)) return null;
        // Limit query to alphanumerics/_/.
        if (!/^[A-Za-z0-9_.]*$/.test(query)) return null;
        return { start: i, end: caret, query };
      }
      return null;
    }
    if (ch === " " || ch === "\n" || ch === "\t") return null;
    i -= 1;
  }
  return null;
}

export default function InputBar({
  onSend,
  disabled = false,
  readonlyMessage = null,
  channelId = null,
}) {
  const [text, setText] = useState("");
  const [mention, setMention] = useState(null); // { start, end, query }
  const [suggestions, setSuggestions] = useState([]);
  const [highlight, setHighlight] = useState(0);
  const taRef = useRef(null);
  const lastQueryRef = useRef("");
  const debounceRef = useRef(null);

  // Auto-grow up to MAX_TEXTAREA_LINES, then scroll.
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    const lineH = parseFloat(getComputedStyle(el).lineHeight) || 22;
    const maxH = lineH * MAX_TEXTAREA_LINES + 16;
    el.style.height = Math.min(el.scrollHeight, maxH) + "px";
    el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
  }, [text]);

  // Debounced fetch of mention suggestions
  useEffect(() => {
    if (!mention) {
      setSuggestions([]);
      return;
    }
    const q = mention.query;
    lastQueryRef.current = q;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (channelId) params.set("channel_id", channelId);
        if (q) params.set("q", q);
        params.set("limit", "8");
        const { data } = await api.get(`/users/mentionable?${params}`);
        // Stale-result guard
        if (lastQueryRef.current !== q) return;
        setSuggestions(data || []);
        setHighlight(0);
      } catch {
        setSuggestions([]);
      }
    }, 120);
    return () => clearTimeout(debounceRef.current);
  }, [mention, channelId]);

  const updateMentionFromCaret = useCallback(() => {
    const el = taRef.current;
    if (!el) return;
    const found = findMentionAtCaret(el.value, el.selectionStart);
    setMention(found);
  }, []);

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setText("");
    setMention(null);
    setSuggestions([]);
  };

  const insertSelection = useCallback(
    (user) => {
      if (!mention) return;
      const before = text.slice(0, mention.start);
      const after = text.slice(mention.end);
      const next = `${before}@${user.username} ${after}`;
      setText(next);
      const newCaret = mention.start + user.username.length + 2; // @ + name + space
      requestAnimationFrame(() => {
        const el = taRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(newCaret, newCaret);
        }
      });
      setMention(null);
      setSuggestions([]);
    },
    [mention, text],
  );

  const onKeyDown = (e) => {
    const popOpen = !!mention && suggestions.length > 0;
    if (popOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlight((h) => (h + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlight((h) => (h - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        if (!e.shiftKey || e.key === "Tab") {
          e.preventDefault();
          insertSelection(suggestions[highlight]);
          return;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        setSuggestions([]);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const onChange = (e) => {
    setText(e.target.value);
    // Defer to next tick so selectionStart reflects the change
    requestAnimationFrame(updateMentionFromCaret);
  };

  if (readonlyMessage) {
    return (
      <div
        data-testid="chat-input-readonly"
        className="mx-3 mb-4 flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm text-amber-300 sm:mx-6 sm:mb-6"
      >
        <Lock className="h-4 w-4" />
        <span>{readonlyMessage}</span>
      </div>
    );
  }

  return (
    <div className="relative mx-3 mb-4 sm:mx-6 sm:mb-6">
      <MentionAutocomplete
        open={!!mention && suggestions.length > 0}
        users={suggestions}
        highlightIndex={highlight}
        onHover={setHighlight}
        onSelect={insertSelection}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        data-testid="chat-input-form"
        className="flex items-end gap-2 rounded-xl border border-neutral-800 bg-neutral-900 px-3 py-2"
      >
        <button
          type="button"
          data-testid="chat-input-plus-btn"
          aria-label="add (coming soon)"
          className="cursor-pointer mb-1 rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200"
        >
          <Plus className="h-5 w-5" />
        </button>
        <textarea
          ref={taRef}
          rows={1}
          data-testid="chat-input"
          value={text}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onClick={updateMentionFromCaret}
          onSelect={updateMentionFromCaret}
          onBlur={() => {
            // close popover on blur (with a small delay so the click on a row
            // can register first via mousedown)
            setTimeout(() => setMention(null), 150);
          }}
          placeholder={disabled ? "you can't send right now" : "Type a message..."}
          disabled={disabled}
          maxLength={2000}
          className="flex-1 resize-none bg-transparent py-1 text-[15px] leading-[22px] text-neutral-100 placeholder:text-neutral-500 focus:outline-none disabled:cursor-not-allowed"
        />
        <button
          type="button"
          data-testid="chat-input-emoji-btn"
          aria-label="emoji (coming soon)"
          className="cursor-pointer mb-1 rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200"
        >
          <Smile className="h-5 w-5" />
        </button>
        <button
          type="submit"
          data-testid="chat-input-send-btn"
          aria-label="send"
          disabled={disabled || !text.trim()}
          className="cursor-pointer mb-1 rounded-md bg-indigo-500 p-2 text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <SendHorizontal className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
