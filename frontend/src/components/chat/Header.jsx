import React from "react";
import { Search, UserCircle2 } from "lucide-react";
import ChannelSwitcher from "@/components/chat/ChannelSwitcher";

export default function Header({
  onOpenSidebar,
  channels = [],
  activeChannelId,
  onSwitchChannel,
  isAdmin,
}) {
  return (
    <div
      data-testid="chat-header"
      className="flex h-14 items-center justify-between border-b border-neutral-800 bg-neutral-900 px-2 sm:px-4"
    >
      <ChannelSwitcher
        channels={channels}
        activeId={activeChannelId}
        onSwitch={onSwitchChannel}
        isAdmin={isAdmin}
      />

      <div className="flex items-center gap-1">
        <button
          type="button"
          data-testid="chat-header-search-btn"
          aria-label="search (coming soon)"
          className="rounded-md p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
        >
          <Search className="h-5 w-5" />
        </button>
        <button
          type="button"
          data-testid="chat-header-profile-btn"
          aria-label="open profile sidebar"
          onClick={onOpenSidebar}
          className="rounded-md p-2 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
        >
          <UserCircle2 className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
