import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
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

const NEAR_BOTTOM_PX = 100;

export default function Chat() {
  const { user, logout, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [channels, setChannels] = useState([]);
  const [activeChannelId, setActiveChannelId] = useState(null);
  const [messagesByChannel, setMessagesByChannel] = useState({});
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [wsReady, setWsReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [panel, setPanel] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [channelUnreadCounts, setChannelUnreadCounts] = useState({});
  const [scrollToId, setScrollToId] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  // Channel-scoped @-mention suggestions, prefetched once per channel and
  // refreshed in the background on relevant WS events. The popover always
  // serves from this cache so it opens instantly with zero network latency.
  const [mentionables, setMentionables] = useState([]);
  // userMap accrues full user objects from any source (online list, message
  // author snapshots, mention payloads, /me) so mention pills always resolve.
  const [userMap, setUserMap] = useState({});
  // ----- Phase 3: god-mode state -----
  // Server-computed presence snapshot — drives the sidebar header count, the
  // visible-ghost roster, and the ephemeral filler list.
  const [presenceSnapshot, setPresenceSnapshot] = useState(null);
  // Admin-only typeable users for the IdentityPicker (real + persistent ghosts).
  const [typeable, setTypeable] = useState([]);
  // Session-local "type-as-user" selection. Null = self.
  const [impersonateAs, setImpersonateAs] = useState(null);
  // Most-recently-typed-as ids (admin-local recency, this session only).
  // Persisted in sessionStorage so the picker remembers ordering across
  // refreshes within the same tab/session — but cleared on tab close.
  const [recentTypeAsIds, setRecentTypeAsIds] = useState(() => {
    try {
      const raw = sessionStorage.getItem("invitechat:typeas:recent");
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr.filter((x) => typeof x === "string");
      }
    } catch {
      // ignore — sessionStorage can throw in private browsing
    }
    return [];
  });

  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  // Bug 11 (real fix) — visible WS state + reliable reconnect:
  // - reconnectAttemptsRef drives the exponential backoff (capped at 16s)
  // - wsExpectedCloseRef differentiates a clean unmount from an unexpected
  //   close, so we don't reconnect after logout/navigation
  // - wsLastCloseRef stores last close metadata for the status indicator's
  //   tooltip
  const reconnectAttemptsRef = useRef(0);
  const wsExpectedCloseRef = useRef(false);
  const wsLastCloseRef = useRef({ code: null, reason: null, at: null });
  const [wsReconnecting, setWsReconnecting] = useState(false);
  const activeChannelIdRef = useRef(null);
  const scrollHostRef = useRef(null);

  useEffect(() => {
    activeChannelIdRef.current = activeChannelId;
  }, [activeChannelId]);

  // Add current user to userMap so self-mentions resolve immediately
  useEffect(() => {
    if (user?.id) setUserMap((prev) => ({ ...prev, [user.id]: { ...prev[user.id], ...user } }));
  }, [user]);

  // Online list → userMap
  useEffect(() => {
    if (!onlineUsers.length) return;
    setUserMap((prev) => {
      const next = { ...prev };
      for (const u of onlineUsers) next[u.id] = { ...next[u.id], ...u };
      return next;
    });
  }, [onlineUsers]);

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

  // Fetch the full mentionable list for the active channel. Called on channel
  // switch and (debounced) after WS events that could change the list.
  const refreshMentionables = useCallback(async () => {
    if (!activeChannelIdRef.current) return;
    try {
      const params = new URLSearchParams();
      params.set("channel_id", activeChannelIdRef.current);
      params.set("limit", "200");
      const { data } = await api.get(`/users/mentionable?${params}`);
      const rows = data || [];
      setMentionables(rows);
      setUserMap((prev) => {
        const next = { ...prev };
        for (const u of rows) {
          if (u?.id) next[u.id] = { ...next[u.id], ...u };
        }
        return next;
      });
    } catch {
      // ignore — popover will still open with whatever is cached
    }
  }, []);

  useEffect(() => {
    if (!activeChannelId) return;
    refreshMentionables();
  }, [activeChannelId, refreshMentionables]);

  // Coalesce burst-y refreshes so we don't hammer the server during rapid
  // presence/profile churn.
  const mentionablesRefreshRef = useRef(null);
  const scheduleMentionablesRefresh = useCallback(() => {
    if (mentionablesRefreshRef.current) return;
    mentionablesRefreshRef.current = setTimeout(() => {
      mentionablesRefreshRef.current = null;
      refreshMentionables();
    }, 400);
  }, [refreshMentionables]);

  useEffect(() => {
    return () => {
      if (mentionablesRefreshRef.current) {
        clearTimeout(mentionablesRefreshRef.current);
        mentionablesRefreshRef.current = null;
      }
    };
  }, []);

  // Helper: ingest message snapshot authors into userMap
  const ingestMessageAuthors = useCallback((msgs) => {
    if (!msgs?.length) return;
    setUserMap((prev) => {
      const next = { ...prev };
      for (const m of msgs) {
        const id = m.user_id;
        if (!id) continue;
        next[id] = {
          id,
          username: m.username_snapshot,
          avatar_color: m.avatar_color_snapshot,
          avatar_letter: m.avatar_letter_snapshot,
          avatar_url: m.avatar_url_snapshot,
          ...(next[id] || {}),
        };
      }
      return next;
    });
  }, []);

  // ---- Discord-mirror caches ----
  // `mirrorGhosts` is keyed by discord_user_id and feeds:
  //  • `@@MENTION_<id>@@` placeholder pills inside MessageBody
  //  • The reply-quote author label override
  //  • The mirrored-author username/avatar fallback in Message
  // It's hydrated lazily — every server-rendered mirrored message ships a
  // `mention_ghosts` map alongside, so we just merge those in. WS-broadcast
  // `ghost_upsert` events keep it live when ghosts are renamed.
  const [mirrorGhosts, setMirrorGhosts] = useState({});

  const ingestMirrorGhosts = useCallback((msgs) => {
    if (!msgs?.length) return;
    let merged = false;
    const collected = {};
    for (const m of msgs) {
      const mg = m.mention_ghosts;
      if (mg && typeof mg === "object") {
        for (const [k, v] of Object.entries(mg)) {
          if (k && v) {
            collected[k] = v;
            merged = true;
          }
        }
      }
    }
    if (!merged) return;
    setMirrorGhosts((prev) => ({ ...prev, ...collected }));
  }, []);

  const mirrorLookup = useCallback(
    (discordUserId) => {
      if (!discordUserId) return null;
      return mirrorGhosts[discordUserId] || null;
    },
    [mirrorGhosts],
  );

  // Track which channels have actually had their historical messages
  // fetched. WS-arriving live messages seed `messagesByChannel[ch]` BEFORE
  // the user ever switches to that channel — without this separate marker,
  // the messages-fetch effect would see "cache present" and skip the fetch,
  // leaving the user with only WS-arriving rows on first switch.
  const fetchedChannelsRef = useRef(new Set());

  const mergeMessagesIntoChannel = useCallback(
    (channelId, incoming) => {
      const rows = (Array.isArray(incoming) ? incoming : [incoming]).filter(Boolean);
      if (!channelId || !rows.length) return;
      ingestMessageAuthors(rows);
      ingestMirrorGhosts(rows);
      setMessagesByChannel((prev) => {
        const list = prev[channelId] || [];
        const byId = new Map(list.map((m) => [m.id, m]));
        let changed = false;

        for (const row of rows) {
          if (!byId.has(row.id)) changed = true;
          byId.set(row.id, { ...byId.get(row.id), ...row });
        }

        if (!changed) return prev;
        const nextList = Array.from(byId.values()).sort((a, b) =>
          String(a.created_at || "").localeCompare(String(b.created_at || "")),
        );
        return { ...prev, [channelId]: nextList };
      });
    },
    [ingestMessageAuthors, ingestMirrorGhosts],
  );

  const ensureChannelMessages = useCallback(
    async (channelId) => {
      if (!channelId) return;
      // Use the fetched-tracker (NOT messagesByChannel) — WS arrivals may
      // have already populated the cache before the user explicitly
      // switched in. Without this we'd skip the historical fetch and the
      // channel would only show real-time messages.
      if (fetchedChannelsRef.current.has(channelId)) return;
      fetchedChannelsRef.current.add(channelId);
      try {
        const { data } = await api.get(`/channels/${channelId}/messages`);
        // mergeMessagesIntoChannel dedupes by id and keeps WS arrivals.
        mergeMessagesIntoChannel(channelId, data);
      } catch {
        fetchedChannelsRef.current.delete(channelId);
      }
    },
    [mergeMessagesIntoChannel],
  );

  // ----- Load messages for the active channel -----
  useEffect(() => {
    if (!activeChannelId) return;
    if (fetchedChannelsRef.current.has(activeChannelId)) return;
    fetchedChannelsRef.current.add(activeChannelId);
    let cancel = false;
    (async () => {
      try {
        const { data } = await api.get(`/channels/${activeChannelId}/messages`);
        if (!cancel) {
          mergeMessagesIntoChannel(activeChannelId, data);
        }
      } catch {
        if (!cancel) fetchedChannelsRef.current.delete(activeChannelId);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [activeChannelId, mergeMessagesIntoChannel]);

  // ----- Auto-scroll behaviour -----
  // Track whether user is near bottom RIGHT BEFORE we add a new message so we
  // can decide whether to scroll. Stored in a ref so it's read from the latest
  // event handler.
  const wasNearBottomRef = useRef(true);
  const recordScrollState = useCallback(() => {
    const el = scrollHostRef.current;
    if (!el) return;
    wasNearBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  }, []);

  const scrollToBottom = useCallback((behavior = "auto") => {
    const el = scrollHostRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior });
    });
  }, []);

  // Scroll to bottom when the active channel changes
  useEffect(() => {
    wasNearBottomRef.current = true;
    if (!activeChannelId) return;
    setChannelUnreadCounts((prev) => {
      if (!prev[activeChannelId]) return prev;
      return { ...prev, [activeChannelId]: 0 };
    });
    // RAF-after-RAF so layout has measured before we scroll
    requestAnimationFrame(() => requestAnimationFrame(() => scrollToBottom("auto")));
  }, [activeChannelId, scrollToBottom]);

  // After messages mutate, auto-scroll only if we WERE near the bottom.
  const messages = messagesByChannel[activeChannelId] || [];
  const messagesLength = messages.length;
  const lastMessageId = messages[messagesLength - 1]?.id;
  useEffect(() => {
    if (scrollToId) return; // jump-scroll path handles its own scroll
    if (wasNearBottomRef.current) {
      scrollToBottom("smooth");
    }
  }, [messagesLength, lastMessageId, scrollToId, scrollToBottom]);

  // ----- WebSocket lifecycle -----
  const connectWs = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
    const url = wsUrl("/ws");
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsReady(true);
      setWsReconnecting(false);
      // Reset backoff on success — next disconnect starts at 500ms again.
      reconnectAttemptsRef.current = 0;
    };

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
          if (data.snapshot) setPresenceSnapshot(data.snapshot);
          break;
        case "settings_update":
          if (data.snapshot) setPresenceSnapshot(data.snapshot);
          break;
        case "ghost_created":
        case "ghost_updated":
        case "ghost_deleted":
          // The next settings_update broadcast (server fires one alongside)
          // will refresh the visible list. Also nudge the typeable cache
          // since admins can mention/type-as ghosts.
          scheduleMentionablesRefresh();
          break;
        case "presence_join":
          setOnlineUsers((prev) =>
            prev.some((u) => u.id === data.user.id) ? prev : [...prev, data.user],
          );
          scheduleMentionablesRefresh();
          break;
        case "presence_leave":
          setOnlineUsers((prev) => prev.filter((u) => u.id !== data.user_id));
          scheduleMentionablesRefresh();
          break;
        case "presence_update":
          setOnlineUsers((prev) =>
            prev.map((u) => (u.id === data.user_id ? { ...u, status: data.status } : u)),
          );
          break;
        case "profile_update":
          setOnlineUsers((prev) =>
            prev.map((u) => (u.id === data.user.id ? { ...u, ...data.user } : u)),
          );
          setUserMap((prev) => ({ ...prev, [data.user.id]: { ...prev[data.user.id], ...data.user } }));
          // Patch the mentionables cache in-place so avatars/usernames update
          // instantly without waiting for the background refetch.
          setMentionables((prev) =>
            prev.map((u) => (u.id === data.user.id ? { ...u, ...data.user } : u)),
          );
          if (user?.id === data.user.id) refresh();
          scheduleMentionablesRefresh();
          break;
        case "message": {
          const m = data.message;
          const isActiveMessage = m.channel_id === activeChannelIdRef.current;
          if (isActiveMessage) recordScrollState();
          setMessagesByChannel((prev) => {
            const list = prev[m.channel_id] || [];
            if (list.some((x) => x.id === m.id)) return prev;
            return { ...prev, [m.channel_id]: [...list, m] };
          });
          if (!isActiveMessage && m.user_id !== user?.id) {
            setChannelUnreadCounts((prev) => ({
              ...prev,
              [m.channel_id]: (prev[m.channel_id] || 0) + 1,
            }));
          }
          ingestMessageAuthors([m]);
          ingestMirrorGhosts([m]);
          break;
        }
        case "mirror_message_update": {
          // Discord-mirror edit: replace the in-cache message by id. If the
          // id isn't in cache (delayed-embed path: original create dropped
          // because content was empty + Tenor URL stripped, populated embed
          // only arrives in the UPDATE), fall through to append behavior.
          const m = data.message;
          if (!m) break;
          setMessagesByChannel((prev) => {
            const list = prev[m.channel_id] || [];
            const idx = list.findIndex((x) => x.id === m.id);
            if (idx === -1) {
              return { ...prev, [m.channel_id]: [...list, m] };
            }
            const next = list.slice();
            next[idx] = { ...next[idx], ...m };
            return { ...prev, [m.channel_id]: next };
          });
          ingestMessageAuthors([m]);
          ingestMirrorGhosts([m]);
          break;
        }
        case "mirror_message_delete": {
          // Soft-delete: flip `deleted: true` on the matching row so the
          // renderer shows the [message deleted] placeholder in place.
          const cid = data.channel_id;
          if (!cid || !data.id) break;
          setMessagesByChannel((prev) => {
            const list = prev[cid] || [];
            let changed = false;
            const next = list.map((m) => {
              if (m.id === data.id && !m.deleted) {
                changed = true;
                return { ...m, deleted: true };
              }
              return m;
            });
            return changed ? { ...prev, [cid]: next } : prev;
          });
          break;
        }
        case "ghost_upsert": {
          // Mirror-ghost create or rename → patch the cache. React re-renders
          // every visible mention placeholder + reply quote that references
          // this discord_user_id (no message-doc mutation needed). One INFO
          // log retained at receive-time so we can diagnose ghost-rename
          // cascade failures with a single browser-console capture.
          const g = data.ghost;
          // eslint-disable-next-line no-console
          console.info(
            "[mirror] ghost_upsert recv",
            g?.discord_user_id, "→", g?.label,
          );
          if (g?.discord_user_id) {
            setMirrorGhosts((prev) => ({ ...prev, [g.discord_user_id]: g }));
          }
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
          scheduleMentionablesRefresh();
          break;
        case "user_created":
          // Just nudge the mentionables cache; no other UI is bound to this.
          scheduleMentionablesRefresh();
          break;
        case "channel_updated":
          setChannels((prev) =>
            prev.map((c) => (c.id === data.channel.id ? { ...c, ...data.channel } : c)),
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
          setChannelUnreadCounts((prev) => {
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
          setChannelUnreadCounts((prev) => ({ ...prev, [data.channel_id]: 0 }));
          break;
        case "user_banned":
          if (user?.id === data.user_id) {
            // Force the banned user to /banned with a hard navigation so
            // we win the race against `setUser(null)` triggering
            // ProtectedRoute → Navigate("/"). The Banned page itself fires
            // a defensive /auth/logout on mount to clear the cookie.
            window.location.replace("/banned");
          } else {
            setOnlineUsers((prev) => prev.filter((u) => u.id !== data.user_id));
          }
          break;
        case "user_muted":
          if (user?.id === data.user_id) {
            toast.message(
              data.is_muted ? "You have been muted." : "You can talk again.",
            );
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

    ws.onclose = (ev) => {
      setWsReady(false);
      wsLastCloseRef.current = {
        code: ev?.code ?? null,
        reason: ev?.reason || null,
        at: Date.now(),
      };
      // Don't reconnect if the user just logged out and triggered a clean
      // close from the unmount path. Treat any unexpected close as recoverable.
      const wasClean = ev?.code === 1000 || ev?.code === 1001;
      if (wasClean && wsExpectedCloseRef.current) return;
      // Exponential backoff: 0.5s → 1s → 2s → 4s → 8s → 16s, then plateau.
      const attempt = (reconnectAttemptsRef.current || 0) + 1;
      reconnectAttemptsRef.current = attempt;
      const delay = Math.min(500 * 2 ** (attempt - 1), 16000);
      setWsReconnecting(true);
      // eslint-disable-next-line no-console
      console.info(
        "[ws] close code=%s clean=%s — reconnecting in %dms (attempt %d)",
        ev?.code, wasClean, delay, attempt,
      );
      if (!reconnectTimerRef.current) {
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          connectWs();
        }, delay);
      }
    };
    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // noop
      }
    };
  }, [user, logout, navigate, refresh, reloadChannels, ingestMessageAuthors, ingestMirrorGhosts, recordScrollState, scheduleMentionablesRefresh]);

  useEffect(() => {
    connectWs();
    // Page-visibility driven recovery: if the tab was hidden long enough
    // for the WS to drop in the background, force a reconnect attempt as
    // soon as the tab is foregrounded again.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        // eslint-disable-next-line no-console
        console.info("[ws] visibilitychange: forcing reconnect");
        if (reconnectTimerRef.current) {
          clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        connectWs();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      // Mark the next close as expected so the backoff handler skips it.
      wsExpectedCloseRef.current = true;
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
    async (input) => {
      const ch = channels.find((c) => c.id === activeChannelId);
      if (!ch) return;
      const text = typeof input === "string" ? input : input?.text || "";
      const attachment = typeof input === "object" ? input?.attachment : null;
      // Always assume "user posted" → scroll to bottom on next render
      wasNearBottomRef.current = true;
      const impId = impersonateAs?.id || null;
      // Track recently-typed-as for the IdentityPicker ordering. Persist to
      // sessionStorage so the order survives a refresh within the same tab.
      if (impId) {
        setRecentTypeAsIds((prev) => {
          const next = [impId, ...prev.filter((x) => x !== impId)].slice(0, 20);
          try {
            sessionStorage.setItem(
              "invitechat:typeas:recent",
              JSON.stringify(next),
            );
          } catch {
            // ignore — sessionStorage can throw in private browsing
          }
          return next;
        });
      }
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        const frame = { type: "send", channel_id: ch.id, text };
        if (impId) frame.impersonate_user_id = impId;
        if (attachment) frame.attachment = attachment;
        if (replyTo?.id) frame.reply_to_id = replyTo.id;
        ws.send(JSON.stringify(frame));
        setReplyTo(null);
        return;
      }
      try {
        const body = { text };
        if (impId) body.impersonate_user_id = impId;
        if (attachment) body.attachment = attachment;
        if (replyTo?.id) body.reply_to_id = replyTo.id;
        const { data } = await api.post(`/channels/${ch.id}/messages`, body);
        setMessagesByChannel((prev) => {
          const list = prev[ch.id] || [];
          if (list.some((x) => x.id === data.id)) return prev;
          return { ...prev, [ch.id]: [...list, data] };
        });
        ingestMessageAuthors([data]);
        setReplyTo(null);
      } catch (err) {
        toast.error(err?.response?.data?.detail || "Could not send");
      }
    },
    [channels, activeChannelId, impersonateAs, ingestMessageAuthors, replyTo],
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
      await ensureChannelMessages(n.channel_id);
      setChannelUnreadCounts((prev) => ({ ...prev, [n.channel_id]: 0 }));
      setActiveChannelId(n.channel_id);
      setTimeout(() => setScrollToId(n.message_id), 80);
    },
    [ensureChannelMessages],
  );

  const jumpToSearchResult = useCallback(
    async (message) => {
      if (!message?.id || !message.channel_id) return;
      await ensureChannelMessages(message.channel_id);
      mergeMessagesIntoChannel(message.channel_id, message);
      setChannelUnreadCounts((prev) => ({ ...prev, [message.channel_id]: 0 }));
      setActiveChannelId(message.channel_id);
      setTimeout(() => setScrollToId(message.id), 80);
    },
    [ensureChannelMessages, mergeMessagesIntoChannel],
  );

  const handleNotificationsLoaded = useCallback((items, count) => {
    setNotifications(items || []);
    setUnreadCount(count || 0);
  }, []);

  // ----- Phase 4: handle ?channel=&jump= URL params from the audit log -----
  // The Audit tab generates `/chat?channel=<id>&jump=<message_id>` links.
  // When that URL lands, we need to (a) switch to the channel, (b) ensure
  // its messages are loaded, and (c) trigger a scroll to the message.
  // We only run once per (location.search, channels.length) so a manual
  // channel switch later doesn't get re-overridden by stale params.
  const auditJumpHandledRef = useRef("");
  useEffect(() => {
    if (!channels.length) return;
    const search = location.search || "";
    if (auditJumpHandledRef.current === search) return;
    const params = new URLSearchParams(search);
    const ch = params.get("channel");
    const msgId = params.get("jump");
    if (!ch || !msgId) return;
    if (!channels.find((c) => c.id === ch)) return;
    auditJumpHandledRef.current = search;
    (async () => {
      if (!messagesByChannel[ch]) {
        try {
          const { data } = await api.get(`/channels/${ch}/messages`);
          setMessagesByChannel((prev) => ({ ...prev, [ch]: data }));
          ingestMessageAuthors(data);
        } catch {
          // ignore — show whatever is in state
        }
      }
      setActiveChannelId(ch);
      setTimeout(() => setScrollToId(msgId), 80);
      // Strip the params so a refresh doesn't keep re-jumping.
      navigate("/chat", { replace: true });
    })();
  }, [channels, location.search, messagesByChannel, ingestMessageAuthors, navigate]);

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

  // ----- Phase 3: build the visible roster -----
  // The server hands us a pre-merged `online` array via the audience-aware
  // snapshot. For non-admin viewers the array's entries are stripped to the
  // public-facing shape (no `is_ghost`, no `is_ephemeral`). For admin viewers
  // the entries carry `is_ghost: true` so the sidebar can decorate ghost
  // rows. We just render whatever the server sent us — no client-side
  // merging that could leak admin telemetry.
  const displayedOnlineList = useMemo(() => {
    const fromSnap = presenceSnapshot?.online;
    if (Array.isArray(fromSnap)) return fromSnap;
    // Fallback for the brief window between WS connect and first hello —
    // show real online users only. No ghost decorations leak here because
    // sortedOnline only contains real WS-connected users.
    return sortedOnline;
  }, [presenceSnapshot, sortedOnline]);

  const onlineCountDisplay =
    presenceSnapshot?.online_count ?? displayedOnlineList.length;

  // ----- Phase 3: typeable users for the IdentityPicker (admin only) -----
  const isAdmin = user?.role === "admin";
  const refreshTypeable = useCallback(async () => {
    if (user?.role !== "admin") return;
    try {
      const { data } = await api.get("/admin/typeable?limit=200");
      setTypeable(data || []);
    } catch {
      // ignore — fall back to whatever we have cached
    }
  }, [user]);
  useEffect(() => {
    if (isAdmin) refreshTypeable();
  }, [isAdmin, refreshTypeable]);
  // Refresh typeable on any settings/ghost/user churn (debounced inline)
  const typeableRefreshRef = useRef(null);
  useEffect(() => {
    if (!isAdmin) return;
    if (typeableRefreshRef.current) return;
    typeableRefreshRef.current = setTimeout(() => {
      typeableRefreshRef.current = null;
      refreshTypeable();
    }, 600);
    return () => {
      if (typeableRefreshRef.current) {
        clearTimeout(typeableRefreshRef.current);
        typeableRefreshRef.current = null;
      }
    };
  }, [presenceSnapshot, mentionables, isAdmin, refreshTypeable]);

  // Recent posters in the active channel — used to bias the IdentityPicker
  // ordering. Cheap to compute from local messages.
  const channelRecentAuthorIds = useMemo(() => {
    const list = messagesByChannel[activeChannelId] || [];
    const out = [];
    const seen = new Set();
    for (let i = list.length - 1; i >= 0 && out.length < 30; i -= 1) {
      const id = list[i]?.user_id;
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }, [messagesByChannel, activeChannelId]);

  const lookupUser = useCallback((id) => userMap[id] || null, [userMap]);

  // Resolve @username (case-insensitive) against everyone we've ever seen.
  // Also matches the current user even before any onlineUsers hello arrives.
  const mentionLookup = useCallback(
    (username) => {
      if (!username) return null;
      const target = username.toLowerCase();
      for (const id of Object.keys(userMap)) {
        const u = userMap[id];
        if (u?.username && u.username.toLowerCase() === target) return u;
      }
      return null;
    },
    [userMap],
  );

  const activeChannel = channels.find((c) => c.id === activeChannelId);
  const isMuted = !!user?.is_muted && !isAdmin;
  const isReadonly = !!activeChannel?.is_readonly && !isAdmin;

  let readonlyMessage = null;
  if (isReadonly) readonlyMessage = "this channel is read-only";

  const renderSidebarBody = () =>
    panel ? (
      panel === "status" ? (
        <StatusPanel user={user} onBack={handleClosePanel} onSave={savePatch} />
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
        onlineUsers={displayedOnlineList}
        onlineCount={onlineCountDisplay}
        currentUser={user}
        onLogout={handleLogout}
        onOpenAdmin={() => navigate("/admin")}
        onPanel={handlePanelOpen}
      />
    );

  return (
    <div
      data-testid="chat-page"
      className="flex h-screen min-h-0 w-full overflow-hidden bg-zinc-900 text-zinc-50"
     
    >
      {/* Main column — proper flex chain with min-h-0 so the message scroll
          area takes only the remaining space, no overlap with header/input. */}
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            data-testid="chat-mobile-menu-btn"
            onClick={() => {
              setPanel(null);
              setSidebarOpen(true);
            }}
            className="cursor-pointer mr-1 rounded-md p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 md:hidden"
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
                setReplyTo(null);
                setChannelUnreadCounts((prev) => ({ ...prev, [id]: 0 }));
              }}
              isAdmin={isAdmin}
              notifications={notifications}
              unreadCount={unreadCount}
              channelUnreadCounts={channelUnreadCounts}
              onNotificationsLoaded={handleNotificationsLoaded}
              onJumpToNotification={jumpToNotification}
              onJumpToSearchResult={jumpToSearchResult}
            />
          </div>
        </div>

        <div
          ref={scrollHostRef}
          data-testid="chat-scroll"
          onScroll={recordScrollState}
          className="min-h-0 flex-1 overflow-y-auto [scroll-padding-top:4rem]"
        >
          <MessageList
            messages={messages}
            currentUserId={user?.id}
            lookupUser={lookupUser}
            mentionLookup={mentionLookup}
            mirrorLookup={mirrorLookup}
            scrollToId={scrollToId}
            onScrolledTo={() => setScrollToId(null)}
            onReply={(message) => setReplyTo(message)}
          />
        </div>

        {/* Compact WS connection-state dot. Always rendered (whether
            wsReady or not) so admin can see the link state at a glance.
            Tooltip surfaces last-disconnect reason for triage. */}
        <div
          data-testid="chat-ws-status"
          data-state={wsReady ? "open" : wsReconnecting ? "reconnecting" : "closed"}
          title={
            wsReady
              ? "Connected"
              : `Reconnecting… (last close code: ${wsLastCloseRef.current.code ?? "?"})`
          }
          className="mx-3 mb-1 inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-zinc-800 bg-zinc-900/60 px-2.5 py-1 text-[11px] text-zinc-400 sm:mx-6"
        >
          <span
            className={
              wsReady
                ? "h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_4px_rgba(52,211,153,0.6)]"
                : wsReconnecting
                  ? "h-2 w-2 rounded-full bg-amber-400 animate-pulse"
                  : "h-2 w-2 rounded-full bg-rose-500"
            }
          />
          <span>
            {wsReady ? "live" : wsReconnecting ? "reconnecting…" : "offline"}
          </span>
        </div>

        <div className="shrink-0">
          <InputBar
            onSend={sendMessage}
            disabled={isReadonly || isMuted}
            disabledReason={
              isMuted
                ? "You are muted in this server."
                : isReadonly
                  ? "This channel is read-only."
                  : null
            }
            readonlyMessage={readonlyMessage}
            channelId={activeChannelId}
            mentionables={mentionables}
            showIdentityPicker={isAdmin}
            selfUser={user}
            impersonateAs={impersonateAs}
            onChangeImpersonate={setImpersonateAs}
            typeable={typeable}
            recentTypeAsIds={recentTypeAsIds}
            channelRecentAuthorIds={channelRecentAuthorIds}
            replyTo={replyTo}
            onCancelReply={() => setReplyTo(null)}
          />
        </div>
      </div>

      {/* Desktop sidebar */}
      <aside
        data-testid="chat-sidebar-desktop"
        className="hidden h-full w-[320px] shrink-0 border-l border-zinc-800 md:flex md:flex-col"
      >
        {renderSidebarBody()}
      </aside>

      {/* Mobile drawer */}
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
          className="w-[320px] max-w-[85vw] border-zinc-800 bg-zinc-950 p-0 text-zinc-50 md:hidden sm:max-w-[85vw]"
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
