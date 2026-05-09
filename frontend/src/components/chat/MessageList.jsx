import React, { useEffect, useRef } from "react";
import Message from "@/components/chat/Message";

export default function MessageList({ messages, currentUserId, currentUsername, lookupUser, scrollToId, onScrolledTo }) {
  const bottomRef = useRef(null);
  const scrollHostRef = useRef(null);

  useEffect(() => {
    if (scrollToId) return; // scrollToId branch handles its own scroll
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, scrollToId]);

  useEffect(() => {
    if (!scrollToId) return;
    const el = document.querySelector(`[data-message-id="${scrollToId}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("animate-mention-pulse");
    const timer = setTimeout(() => {
      el.classList.remove("animate-mention-pulse");
      onScrolledTo?.();
    }, 2200);
    return () => clearTimeout(timer);
  }, [scrollToId, messages, onScrolledTo]);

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
      ref={scrollHostRef}
      data-testid="chat-message-list"
      className="flex flex-col gap-1 px-2 py-4 sm:px-4"
    >
      {messages.map((m) => (
        <Message
          key={m.id}
          message={m}
          currentUserId={currentUserId}
          currentUsername={currentUsername}
          lookupUser={lookupUser}
        />
      ))}
      <div ref={bottomRef} />
    </div>
  );
}
