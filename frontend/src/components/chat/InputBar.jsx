import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Lock, Plus, Smile, SendHorizontal } from "lucide-react";
import MentionAutocomplete from "@/components/chat/MentionAutocomplete";
import IdentityPicker from "@/components/chat/IdentityPicker";

const MAX_TEXTAREA_LINES = 6;

/**
 * Find the active @-mention token immediately to the left of the caret. Returns
 * { start, end, query } or null. The token must start with `@` and be
 * preceded by start-of-string or whitespace.
 */
function findMentionAtCaret(value, caret) {
  if (caret == null) return null;
  let i = caret - 1;
  while (i >= 0) {
    const ch = value[i];
    if (ch === "@") {
      const prev = i > 0 ? value[i - 1] : " ";
      if (prev === " " || prev === "\n" || prev === "\t" || i === 0) {
        const query = value.slice(i + 1, caret);
        if (/\s/.test(query)) return null;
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
  // channelId is kept in the prop list for compatibility but mention fetching
  // now happens once at the page level — this component never makes network
  // calls during typing.
  // eslint-disable-next-line no-unused-vars
  channelId = null,
  mentionables = [],
  // ----- Phase 3: type-as-user (admin only) -----
  showIdentityPicker = false,
  selfUser = null,
  impersonateAs = null,
  onChangeImpersonate = null,
  typeable = [],
  recentTypeAsIds = [],
  channelRecentAuthorIds = [],
}) {
  const [text, setText] = useState("");
  const [mention, setMention] = useState(null);
  const [highlight, setHighlight] = useState(0);
  const taRef = useRef(null);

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

  // Client-side filter of the prefetched mentionables. Prefix-match on
  // username (case-insensitive); preserves the recent-author-first ordering
  // returned by the server.
  const suggestions = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    if (!q) return mentionables.slice(0, 8);
    const out = [];
    for (const u of mentionables) {
      if (u?.username && u.username.toLowerCase().startsWith(q)) {
        out.push(u);
        if (out.length >= 8) break;
      }
    }
    return out;
  }, [mention, mentionables]);

  // Reset highlight when the suggestion set changes
  useEffect(() => {
    setHighlight(0);
  }, [suggestions.length, mention?.query]);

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
  };

  const insertSelection = useCallback(
    (user) => {
      if (!mention || !user) return;
      const before = text.slice(0, mention.start);
      const after = text.slice(mention.end);
      const next = `${before}@${user.username} ${after}`;
      setText(next);
      const newCaret = mention.start + user.username.length + 2;
      requestAnimationFrame(() => {
        const el = taRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(newCaret, newCaret);
        }
      });
      setMention(null);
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

  const impersonating = !!(impersonateAs && impersonateAs.id !== selfUser?.id);

  return (
    <div className="relative mx-3 mb-4 sm:mx-6 sm:mb-6">
      {impersonating && (
        <div
          data-testid="chat-input-typing-as"
          className="mb-1.5 flex items-center gap-2 px-1 text-[11px] text-amber-300"
        >
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400" />
          typing as <span className="font-semibold">@{impersonateAs.username}</span>
          <button
            type="button"
            data-testid="chat-input-reset-identity"
            onClick={() => onChangeImpersonate?.(null)}
            className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-200/80 hover:bg-amber-500/10 hover:text-amber-100"
          >
            reset
          </button>
        </div>
      )}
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
        className={`flex items-end gap-2 rounded-xl border bg-neutral-900 px-3 py-2 transition-colors ${
          impersonating
            ? "border-amber-500/40 ring-1 ring-amber-500/30"
            : "border-neutral-800"
        }`}
      >
        {showIdentityPicker && selfUser && (
          <div className="mb-1 flex items-center">
            <IdentityPicker
              selfUser={selfUser}
              impersonateAs={impersonateAs}
              onChange={onChangeImpersonate}
              typeable={typeable}
              recentIds={recentTypeAsIds}
              channelRecentIds={channelRecentAuthorIds}
            />
          </div>
        )}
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
          onBlur={() => setTimeout(() => setMention(null), 150)}
          placeholder={
            disabled
              ? "you can't send right now"
              : impersonating
                ? `Type a message as @${impersonateAs.username}…`
                : "Type a message..."
          }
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
