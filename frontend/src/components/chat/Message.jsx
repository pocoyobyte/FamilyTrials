import React from "react";
import Avatar from "@/components/chat/Avatar";

function formatTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function Message({ message }) {
  return (
    <div
      data-testid="chat-message"
      data-message-id={message.id}
      className="group flex items-start gap-3 rounded-md px-4 py-2 transition-colors hover:bg-neutral-800/40"
    >
      <Avatar
        letter={message.avatar_letter_snapshot}
        color={message.avatar_color_snapshot}
        size="md"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            data-testid="chat-message-username"
            className="text-base font-semibold text-neutral-50"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            {message.username_snapshot}
          </span>
          <span className="text-xs text-neutral-500">{formatTime(message.created_at)}</span>
        </div>
        <p
          data-testid="chat-message-text"
          className="mt-0.5 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-neutral-200"
        >
          {message.text}
        </p>
      </div>
    </div>
  );
}
