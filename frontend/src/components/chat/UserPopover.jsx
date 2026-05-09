import React from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import Avatar from "@/components/chat/Avatar";
import { userRoleLine } from "@/lib/userRole";

/**
 * Hovering/clicking a username or avatar pops up the user's mini profile card
 * showing their avatar (image-or-letter), tag, role, and bio.
 */
export default function UserPopover({ user, children }) {
  if (!user) return children;
  const roleLine = userRoleLine(user);
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        data-testid="user-popover"
        data-username={user.username}
        className="w-72 max-w-[calc(100vw-2rem)] border-neutral-800 bg-neutral-900 p-0 text-neutral-50"
      >
        <div className="flex items-start gap-3 p-4">
          <Avatar
            letter={user.avatar_letter}
            color={user.avatar_color}
            url={user.avatar_url}
            size="lg"
          />
          <div className="min-w-0 flex-1">
            <div
              className="break-words text-base font-semibold [overflow-wrap:anywhere]"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {user.username}
              {user.tag && (
                <span className="ml-1 text-xs font-normal text-neutral-500">#{user.tag}</span>
              )}
            </div>
            <div
              data-testid="user-popover-role"
              className={`text-xs ${roleLine.className}`}
            >
              {roleLine.text}
              {roleLine.muted && (
                <>
                  <span className="text-neutral-600"> · </span>
                  <span className={roleLine.mutedClassName}>Muted</span>
                </>
              )}
            </div>
          </div>
        </div>
        {user.bio && (
          <div
            data-testid="user-popover-bio"
            className="max-h-32 max-w-full overflow-y-auto whitespace-pre-wrap break-words border-t border-neutral-800 px-4 py-3 text-sm leading-relaxed text-neutral-300 [overflow-wrap:anywhere] [word-break:break-word]"
          >
            {user.bio}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
