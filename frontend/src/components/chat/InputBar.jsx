import React, { useState } from "react";
import { Lock, Plus, Smile, SendHorizontal } from "lucide-react";

export default function InputBar({ onSend, disabled = false, readonlyMessage = null }) {
  const [text, setText] = useState("");

  const submit = (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setText("");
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
    <form
      onSubmit={submit}
      data-testid="chat-input-form"
      className="mx-3 mb-4 flex items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900 px-3 py-2 sm:mx-6 sm:mb-6"
    >
      <button
        type="button"
        data-testid="chat-input-plus-btn"
        aria-label="add (coming soon)"
        className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200"
      >
        <Plus className="h-5 w-5" />
      </button>
      <input
        type="text"
        data-testid="chat-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={disabled ? "you can't send right now" : "Type a message..."}
        disabled={disabled}
        maxLength={2000}
        className="flex-1 bg-transparent text-[15px] text-neutral-100 placeholder:text-neutral-500 focus:outline-none disabled:cursor-not-allowed"
      />
      <button
        type="button"
        data-testid="chat-input-emoji-btn"
        aria-label="emoji (coming soon)"
        className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-200"
      >
        <Smile className="h-5 w-5" />
      </button>
      <button
        type="submit"
        data-testid="chat-input-send-btn"
        aria-label="send"
        disabled={disabled || !text.trim()}
        className="rounded-md bg-indigo-500 p-2 text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <SendHorizontal className="h-4 w-4" />
      </button>
    </form>
  );
}
