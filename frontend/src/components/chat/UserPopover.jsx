import React from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import Avatar from "@/components/chat/Avatar";

/**
 * Hovering/clicking a username or avatar pops up the user's mini profile card
 * showing their avatar (image-or-letter), tag, role, and bio.
 */
export default function UserPopover({ user, children }) {
  if (!user) return children;
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        data-testid="user-popover"
        data-username={user.username}
        className="w-72 border-neutral-800 bg-neutral-900 p-0 text-neutral-50"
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
              className="truncate text-base font-semibold"
              style={{ fontFamily: "'Manrope', sans-serif" }}
            >
              {user.username}
              {user.tag && (
                <span className="ml-1 text-xs font-normal text-neutral-500">#{user.tag}</span>
              )}
            </div>
            <div className="text-xs text-neutral-500">
              {user.role === "admin" ? "Administrator" : "Member"}
              {user.is_muted && " · muted"}
            </div>
          </div>
        </div>
        {user.bio && (
          <div
            data-testid="user-popover-bio"
            className="border-t border-neutral-800 px-4 py-3 text-sm leading-relaxed text-neutral-300"
          >
            {user.bio}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
