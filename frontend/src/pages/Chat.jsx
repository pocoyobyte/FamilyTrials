import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { useAuth } from "@/context/AuthContext";
import { api, wsUrl } from "@/lib/api";
import Header from "@/components/chat/Header";
import MessageList from "@/components/chat/MessageList";
import InputBar from "@/components/chat/InputBar";
import SidebarContent from "@/components/chat/SidebarContent";

export default function Chat() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [channel, setChannel] = useState(null);
  const [messages, setMessages] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [wsReady, setWsReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const channelRef = useRef(null);

  // ----- Load channel + last 50 messages on mount -----
  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const { data: channels } = await api.get("/channels");
        const main = channels.find((c) => c.name === "Main") || channels[0];
        if (cancel) return;
        if (!main) return;
        setChannel(main);
        channelRef.current = main;
        const { data: msgs } = await api.get(`/channels/${main.id}/messages`);
        if (!cancel) setMessages(msgs);
      } catch (err) {
        // unauthorized — bounce to landing
        if (err?.response?.status === 401) navigate("/", { replace: true });
      }
    })();
    return () => {
      cancel = true;
    };
  }, [navigate]);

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
      if (data.type === "hello") {
        setOnlineUsers(data.online || []);
      } else if (data.type === "presence_join") {
        setOnlineUsers((prev) => {
          if (prev.some((u) => u.id === data.user.id)) return prev;
          return [...prev, data.user];
        });
      } else if (data.type === "presence_leave") {
        setOnlineUsers((prev) => prev.filter((u) => u.id !== data.user_id));
      } else if (data.type === "message") {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.message.id)) return prev;
          return [...prev, data.message];
        });
      }
    };

    ws.onclose = () => {
      setWsReady(false);
      // reconnect after a short delay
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
  }, []);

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

  // ----- Send message (prefers WS, falls back to REST) -----
  const sendMessage = useCallback(
    async (text) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "send", text }));
        return;
      }
      const ch = channelRef.current;
      if (!ch) return;
      try {
        const { data } = await api.post(`/channels/${ch.id}/messages`, { text });
        setMessages((prev) =>
          prev.some((m) => m.id === data.id) ? prev : [...prev, data],
        );
      } catch (err) {
        // surface backend error in console; UI surfaces still simple in Phase 1
        // eslint-disable-next-line no-console
        console.error(err?.response?.data?.detail || err.message);
      }
    },
    [],
  );

  const handleLogout = useCallback(async () => {
    await logout();
    navigate("/", { replace: true });
  }, [logout, navigate]);

  const sortedOnline = useMemo(() => {
    return [...onlineUsers].sort((a, b) => {
      // current user first
      if (user) {
        if (a.id === user.id) return -1;
        if (b.id === user.id) return 1;
      }
      // admins next
      if (a.role !== b.role) {
        if (a.role === "admin") return -1;
        if (b.role === "admin") return 1;
      }
      return a.username.localeCompare(b.username);
    });
  }, [onlineUsers, user]);

  return (
    <div
      data-testid="chat-page"
      className="flex h-screen w-full overflow-hidden bg-neutral-900 text-neutral-50"
      style={{ fontFamily: "'IBM Plex Sans', sans-serif" }}
    >
      {/* Main column */}
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <Header
          channelName={channel?.name || "Main"}
          onOpenSidebar={() => setSidebarOpen(true)}
        />
        <div
          data-testid="chat-scroll"
          className="flex-1 overflow-y-auto"
        >
          <MessageList messages={messages} />
        </div>
        {!wsReady && (
          <div
            data-testid="chat-ws-status"
            className="mx-3 mb-1 rounded-md border border-amber-500/20 bg-amber-500/5 px-3 py-1.5 text-xs text-amber-300 sm:mx-6"
          >
            reconnecting…
          </div>
        )}
        <InputBar onSend={sendMessage} disabled={false} />
      </div>

      {/* Desktop sidebar */}
      <aside
        data-testid="chat-sidebar-desktop"
        className="hidden h-full w-[320px] shrink-0 border-l border-neutral-800 md:flex md:flex-col"
      >
        <SidebarContent
          onlineUsers={sortedOnline}
          currentUser={user}
          onLogout={handleLogout}
        />
      </aside>

      {/* Mobile drawer */}
      <Sheet open={sidebarOpen} onOpenChange={setSidebarOpen}>
        <SheetContent
          side="right"
          data-testid="chat-sidebar-mobile"
          className="w-[320px] max-w-[85vw] border-neutral-800 bg-neutral-950 p-0 text-neutral-50 sm:max-w-[85vw]"
        >
          <SheetTitle className="sr-only">Profile and online users</SheetTitle>
          <SheetDescription className="sr-only">
            View who is online and access your profile actions.
          </SheetDescription>
          <SidebarContent
            onlineUsers={sortedOnline}
            currentUser={user}
            onLogout={handleLogout}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
