import React, { useEffect, useRef } from "react";
import Message from "@/components/chat/Message";

export default function MessageList({
  messages,
  currentUserId,
  lookupUser,
  mentionLookup,
  mirrorLookup,
  scrollToId,
  onScrolledTo,
  onReply,
}) {
  const sentinel = useRef(null);

  useEffect(() => {
    if (!scrollToId) return;
    const el = document.querySelector(`[data-message-id="${scrollToId}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("animate-mention-pulse");
    const t = setTimeout(() => {
      el.classList.remove("animate-mention-pulse");
      onScrolledTo?.();
    }, 2200);
    return () => clearTimeout(t);
  }, [scrollToId, onScrolledTo]);

  if (!messages.length) {
    return (
      <div
        data-testid="chat-empty"
        className="flex h-full items-center justify-center px-6 text-center text-sm text-neutral-500"
      >
        It's quiet in here. Be the first to say something.
      </div>
    );
  }

  return (
    <div
      data-testid="chat-message-list"
      className="flex min-h-full flex-col justify-end gap-1 px-2 py-4 sm:px-4"
    >
      {messages.map((m) => (
        <Message
          key={m.id}
          message={m}
          currentUserId={currentUserId}
          lookupUser={lookupUser}
          mentionLookup={mentionLookup}
          mirrorLookup={mirrorLookup}
          onReply={onReply}
        />
      ))}
      <div ref={sentinel} data-testid="chat-message-list-end" />
    </div>
  );
}
