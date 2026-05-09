import React, { useEffect, useRef } from "react";
import Message from "@/components/chat/Message";

export default function MessageList({ messages }) {
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  if (!messages.length) {
    return (
      <div
        data-testid="chat-empty"
        className="flex h-full items-center justify-center px-6 text-center text-sm text-neutral-500"
      >
        It's quiet in here. Be the first to say something in&nbsp;
        <span className="text-neutral-300">#Main</span>.
      </div>
    );
  }

  return (
    <div
      data-testid="chat-message-list"
      className="flex flex-col gap-1 px-2 py-4 sm:px-4"
    >
      {messages.map((m) => (
        <Message key={m.id} message={m} />
      ))}
      <div ref={bottomRef} />
    </div>
  );
}
