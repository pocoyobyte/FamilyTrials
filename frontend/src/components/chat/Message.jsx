import React from "react";
import Avatar from "@/components/chat/Avatar";
import MarkdownText from "@/components/chat/MarkdownText";
import UserPopover from "@/components/chat/UserPopover";

function formatTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function Message({ message, currentUserId, currentUsername, lookupUser }) {
  const mentionsMe =
    Array.isArray(message.mentioned_user_ids) &&
    message.mentioned_user_ids.includes(currentUserId);

  // Hydrate the popover with the latest known user info if available; otherwise
  // fall back to the snapshot fields stored on the message.
  const popoverUser = (lookupUser && lookupUser(message.user_id)) || {
    id: message.user_id,
    username: message.username_snapshot,
    avatar_color: message.avatar_color_snapshot,
    avatar_letter: message.avatar_letter_snapshot,
    avatar_url: message.avatar_url_snapshot,
    role: "member",
  };

  const wrapperBase =
    "group flex items-start gap-3 rounded-md px-4 py-2 transition-colors hover:bg-neutral-800/40";
  const wrapperAccent = mentionsMe
    ? "border-l-2 border-amber-400 bg-amber-500/5 hover:bg-amber-500/10"
    : "";

  return (
    <div
      data-testid="chat-message"
      data-message-id={message.id}
      data-mentions-me={mentionsMe ? "true" : "false"}
      className={`${wrapperBase} ${wrapperAccent}`}
    >
      <UserPopover user={popoverUser}>
        <button
          type="button"
          data-testid="chat-message-avatar-btn"
          className="cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <Avatar
            letter={message.avatar_letter_snapshot}
            color={message.avatar_color_snapshot}
            url={message.avatar_url_snapshot}
            size="md"
          />
        </button>
      </UserPopover>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <UserPopover user={popoverUser}>
            <button
              type="button"
              data-testid="chat-message-username"
              className="cursor-pointer text-base font-semibold text-neutral-50 hover:underline"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {message.username_snapshot}
            </button>
          </UserPopover>
          <span className="text-xs text-neutral-500">{formatTime(message.created_at)}</span>
        </div>
        <div data-testid="chat-message-text" className="mt-0.5 break-words">
          <MarkdownText text={message.text} currentUsername={currentUsername} />
        </div>
      </div>
    </div>
  );
}
