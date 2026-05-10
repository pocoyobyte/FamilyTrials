import React from "react";
import { Copy, Reply } from "lucide-react";
import { toast } from "sonner";
import Avatar from "@/components/chat/Avatar";
import MessageBody from "@/components/chat/MessageBody";
import MessageMedia from "@/components/chat/MessageMedia";
import MirrorAttachments from "@/components/chat/MirrorAttachments";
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
 * Native FT messages render exactly as before.
 * Discord-mirrored messages add three extras:
 *  • `@@MENTION_<id>@@` placeholders → live label via mirrorLookup
 *  • `attachments_extra[]` tile grid via MirrorAttachments
 *  • `reply_to.discord_user_id` → live re-label via mirrorLookup
 *  • `reply_to.attachment_thumb_url` → 24×24 thumb in the quote
 *  • soft-delete (`message.deleted: true`) → strikethrough + "[deleted]"
 *
 * `mirrorLookup(discord_user_id)` returns the current ghost summary
 * `{ id, discord_user_id, username, display_name, nickname_override,
 *    avatar_url, label }` or null if uncached.
 */
export default function Message({
  message,
  currentUserId,
  lookupUser,
  mentionLookup,
  mirrorLookup,
  onReply,
}) {
  const mentionsMe =
    Array.isArray(message.mentioned_user_ids) &&
    message.mentioned_user_ids.includes(currentUserId);

  const live = lookupUser ? lookupUser(message.user_id) : null;
  // For Discord-mirrored authors there is no FT-user row to resolve. Use the
  // live mirror_ghost cache (keyed by discord_user_id) so renames update the
  // visible username + avatar without a refetch.
  const liveGhost =
    !live && message.discord_user_id && mirrorLookup
      ? mirrorLookup(message.discord_user_id)
      : null;
  const username =
    live?.username ?? liveGhost?.label ?? message.username_snapshot;
  const avatarLetter = live?.avatar_letter ?? message.avatar_letter_snapshot;
  const avatarColor = live?.avatar_color ?? message.avatar_color_snapshot;
  const avatarUrl =
    live?.avatar_url ?? liveGhost?.avatar_url ?? message.avatar_url_snapshot;

  const popoverUser = live || {
    id: message.user_id,
    username: message.username_snapshot,
    avatar_color: message.avatar_color_snapshot,
    avatar_letter: message.avatar_letter_snapshot,
    avatar_url: message.avatar_url_snapshot,
    role: "member",
  };

  const isDeleted = !!message.deleted;

  // Modern-sleek density (Bug 18 pivot): 36px avatar + py-2 row, hover
  // reveals a soft white-alpha tint instead of a hard zinc shift, and the
  // self-mention accent uses the secondary indigo accent so it doesn't
  // compete with emerald primary CTAs elsewhere in the chrome.
  const wrapperBase =
    "group flex items-start gap-3 rounded-md px-4 py-2 leading-relaxed transition-colors hover:bg-white/[0.02] scroll-mt-16";
  const wrapperAccent = isDeleted
    ? "opacity-60"
    : mentionsMe
      ? "border-l-2 border-accent2 bg-accent2-soft hover:bg-indigo-500/20"
      : "";

  // Reply-quote: prefer the live ghost label when the parent has a
  // discord_user_id, so renames re-label every quote without refresh.
  const reply = message.reply_to;
  let replyAuthorLabel = reply?.username_snapshot;
  if (reply?.discord_user_id && mirrorLookup) {
    const g = mirrorLookup(reply.discord_user_id);
    if (g?.label) replyAuthorLabel = g.label;
  }
  const replyThumb = reply?.attachment_thumb_url;

  return (
    <div
      data-testid="chat-message"
      data-message-id={message.id}
      data-mentions-me={mentionsMe ? "true" : "false"}
      data-mirror={message.is_mirror ? "true" : "false"}
      data-deleted={isDeleted ? "true" : "false"}
      className={`${wrapperBase} ${wrapperAccent}`}
    >
      <UserPopover user={popoverUser}>
        <button
          type="button"
          data-testid="chat-message-avatar-btn"
          className="cursor-pointer rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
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
        {reply && (
          <button
            type="button"
            data-testid="chat-message-reply-preview"
            onClick={() => {
              const el = document.querySelector(`[data-message-id="${reply.id}"]`);
              el?.scrollIntoView({ behavior: "smooth", block: "center" });
              el?.classList.add("animate-mention-pulse");
              window.setTimeout(() => el?.classList.remove("animate-mention-pulse"), 1600);
            }}
            className="mb-1 flex max-w-full items-center gap-2 rounded-md border-l-[3px] border-accent2/70 bg-white/[0.02] px-2 py-1 text-left text-xs text-text-muted transition-colors hover:border-accent2 hover:text-text-secondary"
          >
            {replyThumb && (
              <img
                src={replyThumb}
                alt=""
                loading="lazy"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
                className="h-6 w-6 shrink-0 rounded-sm border border-zinc-800 bg-zinc-900 object-cover"
              />
            )}
            <span className="font-medium text-zinc-400">
              @{replyAuthorLabel}
            </span>
            <span className="truncate">
              {reply.text || (reply.attachment || replyThumb ? "image" : "message")}
            </span>
          </button>
        )}
        <div className="flex items-baseline gap-2">
          <UserPopover user={popoverUser}>
            <button
              type="button"
              data-testid="chat-message-username"
              className="cursor-pointer text-[15px] font-semibold text-text-primary transition-colors hover:text-emerald-300 hover:underline"
            >
              {username}
            </button>
          </UserPopover>
          <span className="text-[12px] text-text-muted">
            {formatTime(message.created_at)}
          </span>
          {message.edited_at && !isDeleted && (
            <span className="text-[11px] text-text-muted/70">
              (edited)
            </span>
          )}
          <div className="ml-auto flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            {!isDeleted && (
              <button
                type="button"
                data-testid="chat-message-reply-btn"
                aria-label="reply"
                onClick={() => onReply?.(message)}
                className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
              >
                <Reply className="h-3.5 w-3.5" />
              </button>
            )}
            {!isDeleted && message.text && (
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
                className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {isDeleted ? (
          <div
            data-testid="chat-message-deleted"
            className="mt-0.5 select-none text-sm italic text-zinc-500"
          >
            [message deleted]
          </div>
        ) : (
          <>
            {message.text && (
              <div data-testid="chat-message-text" className="mt-0.5 break-words">
                <MessageBody
                  text={message.text}
                  currentUserId={currentUserId}
                  mentionLookup={mentionLookup}
                  mirrorLookup={mirrorLookup}
                />
              </div>
            )}
            <MessageMedia attachment={message.attachment} />
            <MirrorAttachments items={message.attachments_extra} />
          </>
        )}
      </div>
    </div>
  );
}
