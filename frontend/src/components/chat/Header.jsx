import React from "react";
import { Hash, Search, UserCircle2 } from "lucide-react";

export default function Header({ onOpenSidebar, channelName = "Main" }) {
  return (
    <div
      data-testid="chat-header"
      className="flex h-14 items-center justify-between border-b border-neutral-800 bg-neutral-900 px-4 sm:px-6"
    >
      <div className="flex items-center gap-2">
        <Hash className="h-5 w-5 text-neutral-400" />
        <span
          data-testid="chat-header-channel-name"
          className="text-lg font-bold tracking-tight text-neutral-50"
          style={{ fontFamily: "'Manrope', sans-serif" }}
        >
          {channelName}
        </span>
      </div>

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
