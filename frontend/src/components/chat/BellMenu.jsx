import React, { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Check, Hash } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import Avatar from "@/components/chat/Avatar";
import { api } from "@/lib/api";

function relTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function BellMenu({
  notifications = [],
  unreadCount = 0,
  onNotificationsLoaded,
  onJump,
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("unread");
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);
  // Pulse the bell briefly when the unread count climbs (a new mention
  // arrived). Subtle scale/glow tween — no obnoxious shake.
  const [pulse, setPulse] = useState(false);
  const prevUnreadRef = useRef(unreadCount);
  useEffect(() => {
    const previous = prevUnreadRef.current;
    prevUnreadRef.current = unreadCount;
    if (unreadCount > previous) {
      setPulse(true);
      const t = setTimeout(() => setPulse(false), 1200);
      return () => clearTimeout(t);
    }
  }, [unreadCount]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const { data } = await api.get("/notifications?limit=50");
      onNotificationsLoaded?.(data.items, data.unread_count);
    } catch {
      // ignore
    } finally {
      setBusy(false);
    }
  }, [onNotificationsLoaded]);

  useEffect(() => {
    if (open && !loaded.current) {
      loaded.current = true;
      refresh();
    }
  }, [open, refresh]);

  const markAllRead = async () => {
    try {
      await api.post("/notifications/read-all");
      refresh();
    } catch {
      // ignore
    }
  };

  const items = tab === "unread" ? notifications.filter((n) => !n.read) : notifications;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="chat-header-bell-btn"
          aria-label="notifications"
          className={`relative cursor-pointer rounded-md p-2 text-neutral-400 transition-all hover:bg-neutral-800 hover:text-neutral-100 ${
            pulse ? "animate-bell-pulse text-amber-300" : ""
          }`}
        >
          <Bell className="h-5 w-5" />
          {unreadCount > 0 && (
            <span
              data-testid="chat-bell-badge"
              className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-neutral-900"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        data-testid="chat-bell-menu"
        className="w-[360px] max-w-[90vw] border-neutral-800 bg-neutral-900 p-0 text-neutral-50"
      >
        <div className="flex items-center justify-between border-b border-neutral-800 px-3 py-2.5">
          <div className="flex items-center gap-1 rounded-md border border-neutral-800 bg-neutral-950 p-0.5">
            <button
              type="button"
              data-testid="chat-bell-tab-unread"
              onClick={() => setTab("unread")}
              className={`cursor-pointer rounded-[4px] px-2.5 py-1 text-xs font-medium ${
                tab === "unread" ? "bg-indigo-500 text-white" : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              Unread {unreadCount > 0 && <span className="ml-1 opacity-80">({unreadCount})</span>}
            </button>
            <button
              type="button"
              data-testid="chat-bell-tab-all"
              onClick={() => setTab("all")}
              className={`cursor-pointer rounded-[4px] px-2.5 py-1 text-xs font-medium ${
                tab === "all" ? "bg-indigo-500 text-white" : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              All
            </button>
          </div>
          <button
            type="button"
            data-testid="chat-bell-mark-all"
            onClick={markAllRead}
            disabled={busy || unreadCount === 0}
            className="cursor-pointer text-xs text-indigo-300 hover:text-indigo-200 disabled:cursor-default disabled:text-neutral-600"
          >
            Mark all read
          </button>
        </div>

        <div className="max-h-[400px] overflow-y-auto">
          {items.length === 0 && (
            <div className="px-4 py-8 text-center text-sm text-neutral-500">
              {tab === "unread" ? "All caught up." : "Nothing here yet."}
            </div>
          )}
          {items.map((n) => (
            <button
              key={n.id}
              type="button"
              data-testid="chat-bell-item"
              data-notif-id={n.id}
              onClick={() => {
                onJump?.(n);
                setOpen(false);
              }}
              className={`flex w-full cursor-pointer items-start gap-3 border-b border-neutral-800/60 px-3 py-3 text-left transition-colors hover:bg-neutral-800/60 ${
                !n.read ? "bg-indigo-500/5" : ""
              }`}
            >
              <Avatar
                letter={n.from_avatar_letter}
                color={n.from_avatar_color}
                url={n.from_avatar_url}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5 text-sm">
                  <span className="font-semibold text-neutral-50">{n.from_username}</span>
                  <span className="text-xs text-neutral-500">mentioned you in</span>
                  <span className="inline-flex items-center text-xs font-medium text-indigo-300">
                    <Hash className="mr-0.5 h-3 w-3" />
                    {n.channel_name}
                  </span>
                </div>
                <div className="mt-0.5 line-clamp-2 text-sm text-neutral-300">{n.preview}</div>
                <div className="mt-1 text-[11px] text-neutral-500">{relTime(n.created_at)}</div>
              </div>
              {!n.read && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-indigo-400" />}
              {n.read && <Check className="mt-1 h-3 w-3 shrink-0 text-neutral-600" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
