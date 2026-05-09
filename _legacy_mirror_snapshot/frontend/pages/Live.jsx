import React, { useEffect, useState, useCallback, useRef } from "react";
import { Loader2, Hash, RefreshCw, History, CornerDownRight } from "lucide-react";
import { api } from "../lib/api";
import { useWebSocket } from "../lib/ws";

const MENTION_PLACEHOLDER_RE = /@@MENTION_(\d+)@@/g;

function _label(g) {
  if (!g) return null;
  return g.nickname_override || g.display_name || g.username || g.label || null;
}

function renderContent(content, ghostsByUserId) {
  if (!content) return "";
  return content.replace(MENTION_PLACEHOLDER_RE, (_match, uid) => {
    const g = ghostsByUserId?.[uid];
    const label = _label(g);
    return label ? `@${label}` : "@unknown-user";
  });
}

export default function Live() {
  const [subs, setSubs] = useState([]);
  const [activeChannelId, setActiveChannelId] = useState(null);
  const [messagesByChannel, setMessagesByChannel] = useState({});
  const [ghostsCache, setGhostsCache] = useState({});
  const [ghostsByUserId, setGhostsByUserId] = useState({});
  const [loadingMessages, setLoadingMessages] = useState({});
  const [backfilling, setBackfilling] = useState({});

  const seedGhostMaps = useCallback((entries) => {
    if (!entries || entries.length === 0) return;
    setGhostsCache((prev) => {
      const next = { ...prev };
      for (const g of entries) {
        if (!g) continue;
        if (g.id) {
          next[g.id] = {
            ...g,
            label:
              g.nickname_override || g.display_name || g.username || g.label,
          };
        }
      }
      return next;
    });
    setGhostsByUserId((prev) => {
      const next = { ...prev };
      for (const g of entries) {
        if (!g) continue;
        if (g.discord_user_id) {
          next[g.discord_user_id] = {
            ...g,
            label:
              g.nickname_override || g.display_name || g.username || g.label,
          };
        }
      }
      return next;
    });
  }, []);

  const loadSubs = useCallback(async () => {
    try {
      const { data } = await api.get("/subscriptions");
      setSubs(data);
      if (data.length > 0 && !activeChannelId) {
        setActiveChannelId(data[0].channel_id);
      }
    } catch {
      /* handled */
    }
  }, [activeChannelId]);

  useEffect(() => {
    loadSubs();
  }, [loadSubs]);

  const loadMessagesFor = useCallback(
    async (channelId) => {
      if (!channelId) return;
      setLoadingMessages((m) => ({ ...m, [channelId]: true }));
      try {
        const { data } = await api.get("/messages", {
          params: { channel_id: channelId, limit: 100 },
        });
        setMessagesByChannel((prev) => ({ ...prev, [channelId]: data }));
        const seedFrom = [];
        for (const m of data) {
          if (m.ghost) seedFrom.push(m.ghost);
          if (m.mention_ghosts) seedFrom.push(...m.mention_ghosts);
        }
        seedGhostMaps(seedFrom);
      } catch {
        /* handled */
      } finally {
        setLoadingMessages((m) => ({ ...m, [channelId]: false }));
      }
    },
    [seedGhostMaps],
  );

  useEffect(() => {
    if (activeChannelId && messagesByChannel[activeChannelId] === undefined) {
      loadMessagesFor(activeChannelId);
    }
  }, [activeChannelId, loadMessagesFor, messagesByChannel]);

  const onWsMessage = useCallback(
    (evt) => {
      if (evt.type === "hello") {
        setSubs(evt.subscriptions || []);
        return;
      }
      if (evt.type === "subscription_change") {
        setSubs(evt.subs || []);
        return;
      }
      if (evt.type === "ghost_upsert" && evt.ghost) {
        seedGhostMaps([evt.ghost]);
        return;
      }
      if (evt.type === "message_create") {
        const cid = evt.channel_id;
        setMessagesByChannel((prev) => {
          const list = prev[cid] || [];
          if (
            list.some(
              (m) => m.discord_message_id === evt.message.discord_message_id,
            )
          ) {
            return prev;
          }
          return { ...prev, [cid]: [...list, evt.message] };
        });
        const seedFrom = [];
        if (evt.message.ghost) seedFrom.push(evt.message.ghost);
        if (evt.message.mention_ghosts)
          seedFrom.push(...evt.message.mention_ghosts);
        seedGhostMaps(seedFrom);
        return;
      }
      if (evt.type === "message_update") {
        const cid = evt.channel_id;
        setMessagesByChannel((prev) => {
          const list = prev[cid] || [];
          return {
            ...prev,
            [cid]: list.map((m) =>
              m.discord_message_id === evt.message.discord_message_id
                ? evt.message
                : m,
            ),
          };
        });
        const seedFrom = [];
        if (evt.message.ghost) seedFrom.push(evt.message.ghost);
        if (evt.message.mention_ghosts)
          seedFrom.push(...evt.message.mention_ghosts);
        seedGhostMaps(seedFrom);
        return;
      }
      if (evt.type === "message_delete") {
        const cid = evt.channel_id;
        setMessagesByChannel((prev) => {
          const list = prev[cid] || [];
          return {
            ...prev,
            [cid]: list.map((m) =>
              m.discord_message_id === evt.discord_message_id
                ? { ...m, deleted: true }
                : m,
            ),
          };
        });
        return;
      }
    },
    [seedGhostMaps],
  );

  const wsState = useWebSocket(onWsMessage);

  const onBackfill = async () => {
    if (!activeChannelId) return;
    setBackfilling((b) => ({ ...b, [activeChannelId]: true }));
    try {
      await api.post("/messages/backfill", {
        channel_id: activeChannelId,
        limit: 50,
      });
      await loadMessagesFor(activeChannelId);
    } catch {
      /* handled */
    } finally {
      setBackfilling((b) => ({ ...b, [activeChannelId]: false }));
    }
  };

  const activeSub = subs.find((s) => s.channel_id === activeChannelId);
  const activeMessages = activeChannelId
    ? messagesByChannel[activeChannelId] || []
    : [];
  // Resolve labels through ghostsCache (so renames apply live)
  const resolvedMessages = activeMessages.map((m) => {
    const cached = m.ghost?.id ? ghostsCache[m.ghost.id] : null;
    if (!cached) return m;
    return {
      ...m,
      ghost: {
        ...m.ghost,
        ...cached,
        label:
          cached.nickname_override ||
          cached.display_name ||
          cached.username ||
          m.ghost?.label,
      },
    };
  });

  return (
    <div className="flex flex-col gap-4 h-full min-h-0">
      <div className="flex items-baseline justify-between gap-4">
        <div>
          <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500 mb-2">
            /MIRROR/LIVE
          </p>
          <h2 className="font-mono text-2xl tracking-tighter uppercase text-zinc-100">
            LIVE STREAM
          </h2>
        </div>
        <span
          data-testid="ws-state-indicator"
          className={`font-mono text-[10px] tracking-[0.25em] uppercase ${
            wsState === "connected"
              ? "text-emerald-500"
              : wsState === "connecting"
                ? "text-amber-500"
                : "text-rose-500"
          }`}
        >
          ▌ WS:{wsState.toUpperCase()}
        </span>
      </div>

      {/* Tabs */}
      {subs.length === 0 ? (
        <div
          data-testid="no-subs-banner"
          className="border border-amber-500/30 bg-amber-500/5 text-amber-400 font-mono text-xs uppercase tracking-wider px-4 py-3"
        >
          NO ACTIVE SUBSCRIPTIONS — go to /CHANNELS
        </div>
      ) : (
        <>
          <div className="flex flex-wrap border-b border-zinc-800" data-testid="live-tabs">
            {subs.map((s) => (
              <button
                key={s.id}
                onClick={() => setActiveChannelId(s.channel_id)}
                data-testid={`live-tab-${s.channel_id}`}
                className={[
                  "px-4 py-2 font-mono text-xs uppercase tracking-widest transition-colors flex items-center gap-2 border-b-2 -mb-px",
                  activeChannelId === s.channel_id
                    ? "text-zinc-100 border-emerald-500"
                    : "text-zinc-500 border-transparent hover:text-zinc-200",
                ].join(" ")}
              >
                <Hash size={12} strokeWidth={1.5} />
                {s.channel_name}
              </button>
            ))}
          </div>

          {activeSub && (
            <div className="flex items-center gap-3 flex-wrap">
              <p className="font-mono text-[10px] tracking-widest uppercase text-zinc-500">
                {activeSub.guild_name} · #{activeSub.channel_name}
              </p>
              <button
                onClick={() => loadMessagesFor(activeChannelId)}
                data-testid="reload-messages-button"
                className="border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600 px-2 py-1 font-mono uppercase text-[10px] tracking-widest transition-colors flex items-center gap-1.5"
              >
                <RefreshCw size={10} strokeWidth={1.5} /> RELOAD
              </button>
              <button
                onClick={onBackfill}
                disabled={backfilling[activeChannelId]}
                data-testid="backfill-button"
                className="border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600 px-2 py-1 font-mono uppercase text-[10px] tracking-widest transition-colors flex items-center gap-1.5"
              >
                <History size={10} strokeWidth={1.5} />
                {backfilling[activeChannelId] ? "BACKFILLING…" : "BACKFILL 50"}
              </button>
            </div>
          )}

          <ChannelStream
            channelId={activeChannelId}
            messages={resolvedMessages}
            ghostsByUserId={ghostsByUserId}
            loading={loadingMessages[activeChannelId]}
          />
        </>
      )}
    </div>
  );
}

function ChannelStream({ channelId, messages, ghostsByUserId, loading }) {
  const scrollRef = useRef(null);
  const stickToBottomRef = useRef(true);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, channelId]);

  const onScroll = (e) => {
    const el = e.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distance < 80;
  };

  if (!channelId) return null;

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      data-testid="message-stream"
      className="border border-zinc-800 bg-zinc-900/30 flex-1 min-h-0 overflow-y-auto"
    >
      {loading ? (
        <div className="px-4 py-6 flex items-center gap-2 text-zinc-500 font-mono text-xs">
          <Loader2 size={12} className="animate-spin" /> LOADING…
        </div>
      ) : messages.length === 0 ? (
        <div className="px-4 py-10 text-center font-mono text-xs tracking-widest uppercase text-zinc-600">
          NO MESSAGES YET — POST IN DISCORD OR BACKFILL
        </div>
      ) : (
        <ul className="divide-y divide-zinc-800/40">
          {messages.map((m) => (
            <MessageRow
              key={m.discord_message_id}
              m={m}
              ghostsByUserId={ghostsByUserId}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function MessageRow({ m, ghostsByUserId }) {
  const label = m.ghost?.label || m.ghost?.username || "[unknown]";
  const time = m.created_at
    ? new Date(m.created_at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const renderedContent = m.content
    ? renderContent(m.content, ghostsByUserId)
    : "";
  return (
    <li
      data-testid={`message-${m.discord_message_id}`}
      className={`px-4 py-3 flex gap-3 ${m.deleted ? "opacity-50" : ""}`}
    >
      {m.ghost?.avatar_url ? (
        <Avatar src={m.ghost.avatar_url} fallbackChar={label[0]?.toUpperCase()} />
      ) : (
        <div className="w-8 h-8 border border-zinc-800 bg-zinc-950 shrink-0 mt-0.5 flex items-center justify-center font-mono text-[10px] text-zinc-600">
          {label[0]?.toUpperCase() || "?"}
        </div>
      )}
      <div className="flex-1 min-w-0">
        {m.reply_to && (
          <ReplyQuote replyTo={m.reply_to} ghostsByUserId={ghostsByUserId} />
        )}
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-sm text-zinc-100 truncate">
            {label}
          </span>
          {m.ghost?.nickname_override && (
            <span className="font-mono text-[9px] tracking-widest uppercase text-emerald-500/80">
              ALIAS
            </span>
          )}
          <span className="font-mono text-[10px] text-zinc-600 tracking-wider">
            {time}
          </span>
          {m.edited_at && (
            <span className="font-mono text-[9px] tracking-widest uppercase text-zinc-600">
              EDITED
            </span>
          )}
          {m.deleted && (
            <span className="font-mono text-[9px] tracking-widest uppercase text-rose-500">
              DELETED
            </span>
          )}
        </div>
        {renderedContent && (
          <p
            className={`font-sans text-sm text-zinc-300 whitespace-pre-wrap break-words mt-0.5 ${
              m.deleted ? "line-through" : ""
            }`}
          >
            {renderedContent}
          </p>
        )}
        {m.attachments && m.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-2">
            {m.attachments.map((a) => (
              <Attachment key={a.url} a={a} />
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

function Avatar({ src, fallbackChar }) {
  const [ok, setOk] = useState(true);
  if (!ok) {
    return (
      <div className="w-8 h-8 border border-zinc-800 bg-zinc-950 shrink-0 mt-0.5 flex items-center justify-center font-mono text-[10px] text-zinc-600">
        {fallbackChar || "?"}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt=""
      onError={() => setOk(false)}
      className="w-8 h-8 border border-zinc-800 shrink-0 mt-0.5"
    />
  );
}

function MicroAvatar({ src, fallbackChar }) {
  const [ok, setOk] = useState(true);
  if (!ok || !src) {
    return (
      <span className="w-4 h-4 border border-zinc-800 bg-zinc-950 inline-flex items-center justify-center font-mono text-[8px] text-zinc-600 shrink-0">
        {fallbackChar || "?"}
      </span>
    );
  }
  return (
    <img
      src={src}
      alt=""
      onError={() => setOk(false)}
      className="w-4 h-4 border border-zinc-800 shrink-0 inline-block"
    />
  );
}

function ReplyQuote({ replyTo, ghostsByUserId }) {
  const ghost = replyTo.discord_user_id
    ? ghostsByUserId?.[replyTo.discord_user_id]
    : null;
  const liveLabel =
    ghost?.nickname_override ||
    ghost?.display_name ||
    ghost?.username ||
    null;
  const label = liveLabel || replyTo.author_label_cached || null;

  // Generic stub for fully unresolvable parents.
  if (!label && replyTo.excerpt === "[message]") {
    return (
      <div
        data-testid="reply-quote-generic"
        className="border-l-2 border-zinc-700 pl-2 mb-1 flex items-center gap-1.5 font-mono text-[10px] tracking-wide text-zinc-600"
      >
        <CornerDownRight size={10} strokeWidth={1.5} />
        <span>replied to a message</span>
      </div>
    );
  }

  return (
    <div
      data-testid="reply-quote"
      className="border-l-2 border-emerald-500/40 pl-2 mb-1 flex items-center gap-1.5 text-[11px] text-zinc-400"
    >
      <CornerDownRight
        size={10}
        strokeWidth={1.5}
        className="text-zinc-600 shrink-0"
      />
      {replyTo.attachment_thumb_url && (
        <MicroAvatar
          src={replyTo.attachment_thumb_url}
          fallbackChar="◌"
        />
      )}
      {ghost?.avatar_url && (
        <MicroAvatar
          src={ghost.avatar_url}
          fallbackChar={(label || "?")[0]?.toUpperCase()}
        />
      )}
      {label && (
        <span className="font-mono text-zinc-300 shrink-0">@{label}</span>
      )}
      <span className="text-zinc-500 truncate min-w-0">{replyTo.excerpt}</span>
    </div>
  );
}

function BrokenMediaBadge({ filename }) {
  return (
    <span
      data-testid="attachment-broken"
      className="border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-[10px] text-zinc-600"
    >
      ◌ {filename || "media"} unavailable
    </span>
  );
}

function GifAttachment({ a }) {
  // For .gif/.png/.jpg URLs, skip the doomed <video> attempt and render as <img>
  // immediately. For .mp4/.webm/.mov, render as silent autoplay-loop video.
  const initialStage = (() => {
    const lower = (a.url || "").toLowerCase().split("?")[0];
    if (
      lower.endsWith(".mp4") ||
      lower.endsWith(".webm") ||
      lower.endsWith(".mov")
    ) {
      return "video";
    }
    return "img";
  })();
  const [stage, setStage] = useState(initialStage);

  if (stage === "broken") {
    return <BrokenMediaBadge filename={a.filename} />;
  }
  if (stage === "img") {
    // Try the original URL first; onError will downgrade to broken.
    return (
      <a
        href={a.url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="attachment-gif-img"
      >
        <img
          src={a.url}
          alt={a.filename}
          onError={() => setStage("broken")}
          className="max-h-64 max-w-[320px] rounded border border-zinc-800"
        />
      </a>
    );
  }
  return (
    <video
      src={a.url}
      autoPlay
      loop
      muted
      playsInline
      preload="metadata"
      onError={() => setStage("img")}
      data-testid="attachment-gif"
      className="max-h-64 max-w-[320px] rounded border border-zinc-800"
    />
  );
}

function Attachment({ a }) {
  const ct = a.content_type || "";
  const [ok, setOk] = useState(true);

  // Branch 1: gif-style render (Tenor/Giphy/etc embeds — autoplay loop, no controls)
  if (a.display_as_gif) {
    return <GifAttachment a={a} />;
  }

  if (!ok) {
    return <BrokenMediaBadge filename={a.filename} />;
  }

  if (ct.startsWith("image/")) {
    return (
      <a
        href={a.url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="attachment-image"
      >
        <img
          src={a.url}
          alt={a.filename}
          onError={() => setOk(false)}
          className="max-h-64 border border-zinc-800"
        />
      </a>
    );
  }
  if (ct.startsWith("video/")) {
    return (
      <video
        controls
        src={a.url}
        onError={() => setOk(false)}
        className="max-h-64 border border-zinc-800"
        data-testid="attachment-video"
      />
    );
  }
  return (
    <a
      href={a.url}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="attachment-link"
      className="border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-xs text-zinc-300 hover:border-zinc-600 transition-colors"
    >
      ⬇ {a.filename}
    </a>
  );
}
