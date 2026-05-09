import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router-dom";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Menu } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { api, wsUrl } from "@/lib/api";
import { toast } from "sonner";
import Header from "@/components/chat/Header";
import MessageList from "@/components/chat/MessageList";
import InputBar from "@/components/chat/InputBar";
import SidebarContent from "@/components/chat/SidebarContent";
import {
  StatusPanel,
  EditProfilePanel,
} from "@/components/chat/ProfilePanels";

export default function Chat() {
  const { user, logout, refresh } = useAuth();
  const navigate = useNavigate();

  const [channels, setChannels] = useState([]);
  const [activeChannelId, setActiveChannelId] = useState(null);
  const [messagesByChannel, setMessagesByChannel] = useState({});
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [wsReady, setWsReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [panel, setPanel] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [scrollToId, setScrollToId] = useState(null);

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const activeChannelIdRef = useRef(null);

  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
  }, [activeChannelId]);

  // ----- Initial unread count -----
  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/notifications?unread=true&limit=50");
        setNotifications(data.items || []);
        setUnreadCount(data.unread_count || 0);
      } catch {
        // ignore
      }
    })();
  }, []);

  // ----- Load channels list -----
  const reloadChannels = useCallback(async () => {
    try {
      const { data } = await api.get("/channels");
      setChannels(data);
      setActiveChannelId((prev) => {
        if (prev && data.some((c) => c.id === prev)) return prev;
        const main = data.find((c) => c.name === "Main") || data[0];
        return main?.id || null;
      });
    } catch (err) {
      if (err?.response?.status === 401) navigate("/", { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    reloadChannels();
  }, [reloadChannels]);

  // ----- Load messages for the active channel -----
  useEffect(() => {
    if (!activeChannelId) return;
    if (messagesByChannel[activeChannelId]) return;
    let cancel = false;
    (async () => {
      try {
        const { data } = await api.get(
          `/channels/${activeChannelId}/messages`,
        );
        if (!cancel)
          setMessagesByChannel((prev) => ({ ...prev, [activeChannelId]: data }));
      } catch {
        // ignore
      }
    })();
    return () => {
      cancel = true;
    };
  }, [activeChannelId, messagesByChannel]);

  // ----- WebSocket lifecycle -----
  const connectWs = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
    const url = wsUrl("/ws");
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => setWsReady(true);

    ws.onmessage = (evt) => {
      let data;
      try {
        data = JSON.parse(evt.data);
      } catch {
        return;
      }
      switch (data.type) {
        case "hello":
          setOnlineUsers(data.online || []);
          break;
        case "presence_join":
          setOnlineUsers((prev) =>
            prev.some((u) => u.id === data.user.id) ? prev : [...prev, data.user],
          );
          break;
        case "presence_leave":
          setOnlineUsers((prev) => prev.filter((u) => u.id !== data.user_id));
          break;
        case "presence_update":
          setOnlineUsers((prev) =>
            prev.map((u) =>
              u.id === data.user_id ? { ...u, status: data.status } : u,
            ),
          );
          break;
        case "profile_update":
          setOnlineUsers((prev) =>
            prev.map((u) => (u.id === data.user.id ? { ...u, ...data.user } : u)),
          );
          if (user?.id === data.user.id) refresh();
          break;
        case "message": {
          const m = data.message;
          setMessagesByChannel((prev) => {
            const list = prev[m.channel_id] || [];
            if (list.some((x) => x.id === m.id)) return prev;
            return { ...prev, [m.channel_id]: [...list, m] };
          });
          break;
        }
        case "mention":
          if (data.notification) {
            setNotifications((prev) => [data.notification, ...prev].slice(0, 50));
            setUnreadCount((c) => c + 1);
            toast.message(`@${data.notification.from_username} mentioned you`, {
              description: data.notification.preview,
            });
          }
          break;
        case "channel_created":
          setChannels((prev) =>
            prev.some((c) => c.id === data.channel.id) ? prev : [...prev, data.channel],
          );
          break;
        case "channel_updated":
          setChannels((prev) =>
            prev.map((c) =>
              c.id === data.channel.id ? { ...c, ...data.channel } : c,
            ),
          );
          break;
        case "channel_deleted": {
          const deletedId = data.channel_id;
          setChannels((prev) => prev.filter((c) => c.id !== deletedId));
          setMessagesByChannel((prev) => {
            const next = { ...prev };
            delete next[deletedId];
            return next;
          });
          if (activeChannelIdRef.current === deletedId) {
            setActiveChannelId(null);
            toast.message("This channel was deleted. Switched to Main.");
            setTimeout(reloadChannels, 0);
          }
          break;
        }
        case "channel_cleared":
          setMessagesByChannel((prev) => ({ ...prev, [data.channel_id]: [] }));
          break;
        case "user_banned":
          if (user?.id === data.user_id) {
            toast.error("You have been banned.");
            logout().then(() => navigate("/", { replace: true }));
          } else {
            setOnlineUsers((prev) => prev.filter((u) => u.id !== data.user_id));
          }
          break;
        case "user_muted":
          if (user?.id === data.user_id) {
            toast.message(data.is_muted ? "You have been muted." : "You can talk again.");
            refresh();
          }
          break;
        case "user_removed":
          if (user?.id === data.user_id) {
            toast.error("Your account was removed.");
            logout().then(() => navigate("/", { replace: true }));
          } else {
            setOnlineUsers((prev) => prev.filter((u) => u.id !== data.user_id));
          }
          break;
        case "error":
          toast.error(data.message || "Something went wrong");
          break;
        default:
          break;
      }
    };

    ws.onclose = () => {
      setWsReady(false);
      if (!reconnectTimerRef.current) {
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          connectWs();
        }, 1500);
      }
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // noop
      }
    };
  }, [user, logout, navigate, refresh, reloadChannels]);

  useEffect(() => {
    connectWs();
    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      const ws = wsRef.current;
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [connectWs]);

  // ----- Send message -----
  const sendMessage = useCallback(
    async (text) => {
      const ch = channels.find((c) => c.id === activeChannelId);
      if (!ch) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "send", channel_id: ch.id, text }));
        return;
      }
      try {
        const { data } = await api.post(`/channels/${ch.id}/messages`, { text });
        setMessagesByChannel((prev) => {
          const list = prev[ch.id] || [];
          if (list.some((x) => x.id === data.id)) return prev;
          return { ...prev, [ch.id]: [...list, data] };
        });
      } catch (err) {
        toast.error(err?.response?.data?.detail || "Could not send");
      }
    },
    [channels, activeChannelId],
  );

  const handleLogout = useCallback(async () => {
    await logout();
    navigate("/", { replace: true });
  }, [logout, navigate]);

  const savePatch = useCallback(
    async (patch) => {
      if (!user?.id) return;
      const { data } = await api.patch(`/users/${user.id}`, patch);
      await refresh();
      toast.success("Saved");
      return data;
    },
    [user, refresh],
  );

  // FIX duplicate-panel bug: only set the panel state. Do NOT also open the
  // mobile Sheet — on desktop the aside is already visible and would render the
  // same panel under a stacked drawer.
  const handlePanelOpen = useCallback((p) => {
    if (p === "appearance") {
      toast.message("More themes coming soon.");
      return;
    }
    setPanel(p);
  }, []);

  const handleClosePanel = useCallback(() => {
    setPanel(null);
    setSidebarOpen(false);
  }, []);

  // Notification jump: switch to channel + ensure messages loaded + scroll
  const jumpToNotification = useCallback(
    async (n) => {
      if (!n) return;
      try {
        await api.post(`/notifications/${n.id}/read`);
      } catch {
        // ignore
      }
      setNotifications((prev) =>
        prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));

      // ensure channel messages are loaded
      if (!messagesByChannel[n.channel_id]) {
        try {
          const { data } = await api.get(`/channels/${n.channel_id}/messages`);
          setMessagesByChannel((prev) => ({ ...prev, [n.channel_id]: data }));
        } catch {
          // ignore
        }
      }
      setActiveChannelId(n.channel_id);
      // delay scroll so the message is in DOM
      setTimeout(() => setScrollToId(n.message_id), 60);
    },
    [messagesByChannel],
  );

  const handleNotificationsLoaded = useCallback((items, count) => {
    setNotifications(items || []);
    setUnreadCount(count || 0);
  }, []);

  const sortedOnline = useMemo(() => {
    return [...onlineUsers].sort((a, b) => {
      if (user) {
        if (a.id === user.id) return -1;
        if (b.id === user.id) return 1;
      }
      if (a.role !== b.role) {
        if (a.role === "admin") return -1;
        if (b.role === "admin") return 1;
      }
      return a.username.localeCompare(b.username);
    });
  }, [onlineUsers, user]);

  const lookupUser = useCallback(
    (id) => onlineUsers.find((u) => u.id === id),
    [onlineUsers],
  );

  const activeChannel = channels.find((c) => c.id === activeChannelId);
  const isAdmin = user?.role === "admin";
  const isMuted = !!user?.is_muted && !isAdmin;
  const isReadonly = !!activeChannel?.is_readonly && !isAdmin;
  const messages = messagesByChannel[activeChannelId] || [];

  let readonlyMessage = null;
  if (isMuted) readonlyMessage = "you are muted";
  else if (isReadonly) readonlyMessage = "this channel is read-only";

  // The panel is rendered EXACTLY ONCE per breakpoint:
  //   • desktop (md+): inside the persistent <aside>, replacing SidebarContent
  //   • mobile (<md):  inside the Sheet drawer when sidebarOpen is true
  // The Sheet is gated by `md:hidden` on its trigger; we never render both at
  // the same breakpoint, so a single X click closes the visible one cleanly.
  const renderSidebarBody = () =>
    panel ? (
      panel === "status" ? (
        <StatusPanel
          user={user}
          onBack={handleClosePanel}
          onSave={savePatch}
        />
      ) : (
        <EditProfilePanel
          user={user}
          onBack={handleClosePanel}
          onSave={savePatch}
          onAfterAvatarUpload={refresh}
          mode={
            panel === "edit-avatar"
              ? "avatar"
              : panel === "edit-username"
                ? "username"
                : "full"
          }
        />
      )
    ) : (
      <SidebarContent
        onlineUsers={sortedOnline}
        currentUser={user}
        onLogout={handleLogout}
        onOpenAdmin={() => navigate("/admin")}
        onPanel={handlePanelOpen}
      />
    );

  return (
    <div
      data-testid="chat-page"
      className="flex h-screen w-full overflow-hidden bg-neutral-900 text-neutral-50"
      style={{ fontFamily: "'IBM Plex Sans', sans-serif" }}
    >
      {/* Main column */}
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <div className="flex items-center md:contents">
          {/* mobile: hamburger to open Sheet */}
          <button
            type="button"
            data-testid="chat-mobile-menu-btn"
            onClick={() => {
              setPanel(null);
              setSidebarOpen(true);
            }}
            className="cursor-pointer mr-1 rounded-md p-2 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 md:hidden"
            aria-label="open sidebar"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <Header
              channels={channels}
              activeChannelId={activeChannelId}
              onSwitchChannel={(id) => {
                setActiveChannelId(id);
                setScrollToId(null);
              }}
              isAdmin={isAdmin}
              notifications={notifications}
              unreadCount={unreadCount}
              onNotificationsLoaded={handleNotificationsLoaded}
              onJumpToNotification={jumpToNotification}
            />
          </div>
        </div>
        <div data-testid="chat-scroll" className="flex-1 overflow-y-auto">
          <MessageList
            messages={messages}
            currentUserId={user?.id}
            currentUsername={user?.username}
            lookupUser={lookupUser}
            scrollToId={scrollToId}
            onScrolledTo={() => setScrollToId(null)}
          />
        </div>
        {!wsReady && (
          <div
            data-testid="chat-ws-status"
            className="mx-3 mb-1 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-300 sm:mx-6"
          >
            reconnecting…
          </div>
        )}
        <InputBar
          onSend={sendMessage}
          disabled={isReadonly || isMuted}
          readonlyMessage={readonlyMessage}
        />
      </div>

      {/* Desktop sidebar — single owner of the panel/sidebar at md+ */}
      <aside
        data-testid="chat-sidebar-desktop"
        className="hidden h-full w-[320px] shrink-0 border-l border-neutral-800 md:flex md:flex-col"
      >
        {renderSidebarBody()}
      </aside>

      {/* Mobile drawer — single owner of the panel/sidebar at <md */}
      <Sheet
        open={sidebarOpen}
        onOpenChange={(o) => {
          setSidebarOpen(o);
          if (!o) setPanel(null);
        }}
      >
        <SheetContent
          side="right"
          data-testid="chat-sidebar-mobile"
          className="w-[320px] max-w-[85vw] border-neutral-800 bg-neutral-950 p-0 text-neutral-50 md:hidden sm:max-w-[85vw]"
        >
          <SheetTitle className="sr-only">Profile and online users</SheetTitle>
          <SheetDescription className="sr-only">
            View who is online and access your profile actions.
          </SheetDescription>
          {renderSidebarBody()}
        </SheetContent>
      </Sheet>
    </div>
  );
}
