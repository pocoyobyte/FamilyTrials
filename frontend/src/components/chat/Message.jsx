import React from "react";
import { Copy, Reply } from "lucide-react";
import { toast } from "sonner";
import Avatar from "@/components/chat/Avatar";
import MessageBody from "@/components/chat/MessageBody";
import MessageMedia from "@/components/chat/MessageMedia";
import UserPopover from "@/components/chat/UserPopover";

function formatTime(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

/**
 * Live-avatar message row.
 *
 * The author's avatar/username/color are looked up live from the running
 * userMap (fed by online presence + WS profile_update + author snapshots).
 * If the user has been removed from the system, we fall back to the
 * snapshot fields stored on the message itself — preserving deleted-user
 * rendering exactly as it was.
 */
export default function Message({
  message,
  currentUserId,
  lookupUser,
  mentionLookup,
  onReply,
}) {
  const mentionsMe =
    Array.isArray(message.mentioned_user_ids) &&
    message.mentioned_user_ids.includes(currentUserId);

  const live = lookupUser ? lookupUser(message.user_id) : null;
  const username = live?.username ?? message.username_snapshot;
  const avatarLetter = live?.avatar_letter ?? message.avatar_letter_snapshot;
  const avatarColor = live?.avatar_color ?? message.avatar_color_snapshot;
  const avatarUrl = live?.avatar_url ?? message.avatar_url_snapshot;

  const popoverUser = live || {
    id: message.user_id,
    username: message.username_snapshot,
    avatar_color: message.avatar_color_snapshot,
    avatar_letter: message.avatar_letter_snapshot,
    avatar_url: message.avatar_url_snapshot,
    role: "member",
  };

  const wrapperBase =
    "group flex items-start gap-3 rounded-md px-4 py-2 transition-colors hover:bg-neutral-800/40 scroll-mt-16";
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
            letter={avatarLetter}
            color={avatarColor}
            url={avatarUrl}
            size="md"
          />
        </button>
      </UserPopover>
      <div className="min-w-0 flex-1">
        {message.reply_to && (
          <button
            type="button"
            data-testid="chat-message-reply-preview"
            onClick={() => {
              const el = document.querySelector(`[data-message-id="${message.reply_to.id}"]`);
              el?.scrollIntoView({ behavior: "smooth", block: "center" });
              el?.classList.add("animate-mention-pulse");
              window.setTimeout(() => el?.classList.remove("animate-mention-pulse"), 1600);
            }}
            className="mb-1 flex max-w-full items-center gap-2 rounded-md border-l-2 border-neutral-700 bg-neutral-950/50 px-2 py-1 text-left text-xs text-neutral-500 transition-colors hover:border-indigo-400 hover:text-neutral-300"
          >
            <span className="font-medium text-neutral-400">
              @{message.reply_to.username_snapshot}
            </span>
            <span className="truncate">
              {message.reply_to.text || (message.reply_to.attachment ? "image" : "message")}
            </span>
          </button>
        )}
        <div className="flex items-baseline gap-2">
          <UserPopover user={popoverUser}>
            <button
              type="button"
              data-testid="chat-message-username"
              className="cursor-pointer text-base font-semibold text-neutral-50 hover:underline"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {username}
            </button>
          </UserPopover>
          <span className="text-xs text-neutral-500">{formatTime(message.created_at)}</span>
          <div className="ml-auto flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              data-testid="chat-message-reply-btn"
              aria-label="reply"
              onClick={() => onReply?.(message)}
              className="cursor-pointer rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            >
              <Reply className="h-3.5 w-3.5" />
            </button>
            {message.text && (
              <button
                type="button"
                aria-label="copy message"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(message.text);
                    toast.success("Copied");
                  } catch {
                    toast.error("Could not copy");
                  }
                }}
                className="cursor-pointer rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {message.text && (
          <div data-testid="chat-message-text" className="mt-0.5 break-words">
            <MessageBody
              text={message.text}
              currentUserId={currentUserId}
              mentionLookup={mentionLookup}
            />
          </div>
        )}
        <MessageMedia attachment={message.attachment} />
      </div>
    </div>
  );
}
