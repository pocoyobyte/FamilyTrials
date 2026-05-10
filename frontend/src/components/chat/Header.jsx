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
      className="flex h-14 items-center justify-between border-b border-white/[0.06] bg-elevated/60 px-2 backdrop-blur sm:px-4"
    >
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {/* Subtle brand label — kept narrow so the channel switcher remains
            the primary affordance. Hidden on extra-small viewports to keep
            mobile composer real estate clean. */}
        <span
          data-testid="chat-header-brand"
          className="hidden text-[13px] font-semibold tracking-tight text-text-primary sm:inline"
        >
          InviteChat
        </span>
        <span className="hidden text-text-muted sm:inline">/</span>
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
