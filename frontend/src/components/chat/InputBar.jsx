import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, Loader2, Lock, Plus, SendHorizontal, Smile, X } from "lucide-react";
import { toast } from "sonner";
import MentionAutocomplete from "@/components/chat/MentionAutocomplete";
import IdentityPicker from "@/components/chat/IdentityPicker";
import { api, assetUrl } from "@/lib/api";

const MAX_TEXTAREA_LINES = 6;
const EMOJIS = [
  "👍", "❤️", "😂", "🔥", "✨", "👀",
  "😭", "🙏", "😎", "🤝", "🎉", "💯",
  "🙂", "😅", "😤", "🤔", "😮", "🥹",
];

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
  disabledReason = null,
  readonlyMessage = null,
  channelId = null,
  mentionables = [],
  showIdentityPicker = false,
  selfUser = null,
  impersonateAs = null,
  onChangeImpersonate = null,
  typeable = [],
  recentTypeAsIds = [],
  channelRecentAuthorIds = [],
  replyTo = null,
  onCancelReply = null,
}) {
  const [text, setText] = useState("");
  const [mention, setMention] = useState(null);
  const [highlight, setHighlight] = useState(0);
  const [attachment, setAttachment] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const taRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    const lineH = parseFloat(getComputedStyle(el).lineHeight) || 22;
    const maxH = lineH * MAX_TEXTAREA_LINES + 16;
    el.style.height = Math.min(el.scrollHeight, maxH) + "px";
    el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
  }, [text]);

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

  useEffect(() => {
    setHighlight(0);
  }, [suggestions.length, mention?.query]);

  const updateMentionFromCaret = useCallback(() => {
    const el = taRef.current;
    if (!el) return;
    setMention(findMentionAtCaret(el.value, el.selectionStart));
  }, []);

  const uploadFile = useCallback(async (file) => {
    if (!file) return;
    if (!file.type?.startsWith("image/")) {
      toast.error("Only images and GIFs can be uploaded");
      return;
    }
    const form = new FormData();
    form.append("file", file);
    setUploading(true);
    try {
      const { data } = await api.post("/message-media", form, {
        headers: { "Content-Type": "multipart/form-data" },
        skipErrorToast: true,
      });
      setAttachment(data);
      requestAnimationFrame(() => taRef.current?.focus());
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not upload image");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }, []);

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && !attachment) || disabled || uploading) return;
    onSend({ text: trimmed, attachment });
    setText("");
    setAttachment(null);
    setMention(null);
    setEmojiOpen(false);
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

  const insertEmoji = (emoji) => {
    const el = taRef.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    const next = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    setText(next);
    setEmojiOpen(false);
    requestAnimationFrame(() => {
      const pos = start + emoji.length;
      taRef.current?.focus();
      taRef.current?.setSelectionRange(pos, pos);
    });
  };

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
        className="mx-3 mb-4 flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-4 py-3 text-sm text-amber-300 sm:mx-6 sm:mb-6"
      >
        <Lock className="h-4 w-4" />
        <span>{readonlyMessage}</span>
      </div>
    );
  }

  const impersonating = !!(impersonateAs && impersonateAs.id !== selfUser?.id);

  return (
    <div
      className="relative mx-3 mb-4 sm:mx-6 sm:mb-6"
      onDragOver={(e) => {
        if (!disabled) e.preventDefault();
      }}
      onDrop={(e) => {
        if (disabled) return;
        const file = e.dataTransfer.files?.[0];
        if (file) {
          e.preventDefault();
          uploadFile(file);
        }
      }}
    >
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

      {emojiOpen && (
        <div
          data-testid="chat-emoji-popover"
          className="absolute bottom-full right-0 z-30 mb-2 grid w-[240px] grid-cols-6 gap-1 rounded-lg border border-neutral-800 bg-neutral-900 p-2 shadow-xl"
        >
          {EMOJIS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertEmoji(emoji)}
              className="cursor-pointer rounded-md p-2 text-lg leading-none transition-colors hover:bg-neutral-800"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}

      {replyTo && (
        <div
          data-testid="chat-input-replying-to"
          className="mb-2 flex items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-950/80 px-3 py-2 text-xs text-neutral-400"
        >
          <div className="min-w-0 flex-1">
            <div className="font-medium text-neutral-200">
              Replying to @{replyTo.username_snapshot}
            </div>
            <div className="truncate">
              {replyTo.text || (replyTo.attachment ? "image" : "message")}
            </div>
          </div>
          <button
            type="button"
            aria-label="cancel reply"
            onClick={onCancelReply}
            className="cursor-pointer rounded-md p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {attachment && (
        <div
          data-testid="chat-input-attachment-preview"
          className="mb-2 flex items-center gap-3 rounded-lg border border-neutral-800 bg-neutral-950/80 p-2"
        >
          <img
            src={assetUrl(attachment.url)}
            alt={attachment.filename || "upload preview"}
            className="h-14 w-16 rounded-md object-cover"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-neutral-200">
              {attachment.filename || "Image"}
            </div>
            <div className="text-xs text-neutral-500">
              {attachment.content_type === "image/gif" ? "GIF" : "Image"} attached
            </div>
          </div>
          <button
            type="button"
            aria-label="remove attachment"
            onClick={() => setAttachment(null)}
            className="cursor-pointer rounded-md p-1.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        data-testid="chat-input-form"
        className={`flex items-center gap-2 rounded-lg border bg-neutral-950 px-3 py-2 shadow-[0_-12px_40px_rgba(0,0,0,0.18)] transition-colors ${
          impersonating
            ? "border-amber-500/40 ring-1 ring-amber-500/30"
            : "border-neutral-800 focus-within:border-neutral-700"
        }`}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => uploadFile(e.target.files?.[0])}
        />
        {showIdentityPicker && selfUser && (
          <IdentityPicker
            selfUser={selfUser}
            impersonateAs={impersonateAs}
            onChange={onChangeImpersonate}
            typeable={typeable}
            recentIds={recentTypeAsIds}
            channelRecentIds={channelRecentAuthorIds}
          />
        )}
        <button
          type="button"
          data-testid="chat-input-plus-btn"
          aria-label="upload image or GIF"
          onClick={() => fileRef.current?.click()}
          disabled={disabled || uploading}
          className="cursor-pointer shrink-0 rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Plus className="h-5 w-5" />}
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
          onPaste={(e) => {
            const file = Array.from(e.clipboardData?.files || []).find((f) =>
              f.type?.startsWith("image/"),
            );
            if (file) uploadFile(file);
          }}
          onBlur={() => setTimeout(() => setMention(null), 150)}
          placeholder={
            disabled
              ? disabledReason || "you can't send right now"
              : impersonating
                ? `Type a message as @${impersonateAs.username}...`
                : channelId
                  ? "Message the room..."
                  : "Type a message..."
          }
          disabled={disabled}
          maxLength={2000}
          className="flex-1 resize-none bg-transparent py-1 text-[15px] leading-[22px] text-neutral-100 placeholder:text-neutral-500 focus:outline-none disabled:cursor-not-allowed"
        />
        <button
          type="button"
          data-testid="chat-input-emoji-btn"
          aria-label="emoji"
          onClick={() => setEmojiOpen((v) => !v)}
          className="cursor-pointer shrink-0 rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200"
        >
          <Smile className="h-5 w-5" />
        </button>
        <button
          type="submit"
          data-testid="chat-input-send-btn"
          aria-label="send"
          disabled={disabled || uploading || (!text.trim() && !attachment)}
          className="cursor-pointer shrink-0 rounded-md bg-indigo-500 p-2 text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {attachment && !text.trim() ? <Image className="h-4 w-4" /> : <SendHorizontal className="h-4 w-4" />}
        </button>
      </form>
    </div>
  );
}
