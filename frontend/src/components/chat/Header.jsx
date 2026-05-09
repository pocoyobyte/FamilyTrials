import React from "react";
import ChannelSwitcher from "@/components/chat/ChannelSwitcher";
import BellMenu from "@/components/chat/BellMenu";
import MessageSearch from "@/components/chat/MessageSearch";

export default function Header({
  channels = [],
  activeChannelId,
  onSwitchChannel,
  isAdmin,
  notifications,
  unreadCount,
  channelUnreadCounts,
  onNotificationsLoaded,
  onJumpToNotification,
  onJumpToSearchResult,
}) {
  const activeChannel = channels.find((c) => c.id === activeChannelId);

  return (
    <div
      data-testid="chat-header"
      className="flex h-14 items-center justify-between border-b border-neutral-800 bg-neutral-900 px-2 sm:px-4"
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {/* Subtle brand label — kept narrow so the channel switcher remains
            the primary affordance. Hidden on extra-small viewports to keep
            mobile composer real estate clean. Hard-coded for now;
            configurable in a later phase. */}
        <span
          data-testid="chat-header-brand"
          className="hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-500 sm:inline"
          style={{ fontFamily: "'Manrope', sans-serif" }}
        >
          InviteChat
        </span>
        <span className="hidden text-neutral-700 sm:inline">·</span>
        <ChannelSwitcher
          channels={channels}
          activeId={activeChannelId}
          onSwitch={onSwitchChannel}
          isAdmin={isAdmin}
          unreadCounts={channelUnreadCounts}
        />
      </div>

      <div className="flex items-center gap-1">
        <MessageSearch
          activeChannelId={activeChannelId}
          activeChannelName={activeChannel?.name}
          onJump={onJumpToSearchResult}
        />
        <BellMenu
          notifications={notifications}
          unreadCount={unreadCount}
          onNotificationsLoaded={onNotificationsLoaded}
          onJump={onJumpToNotification}
        />
      </div>
    </div>
  );
}
