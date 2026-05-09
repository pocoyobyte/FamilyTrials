import React, { useEffect, useState, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import { Hash, Plug, PlugZap, Loader2 } from "lucide-react";
import { api } from "../lib/api";

export default function Channels() {
  const { status } = useOutletContext();
  const [guilds, setGuilds] = useState([]);
  const [selectedGuild, setSelectedGuild] = useState("");
  const [channels, setChannels] = useState([]);
  const [subs, setSubs] = useState([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [loadingSubs, setLoadingSubs] = useState(true);
  const [working, setWorking] = useState({});

  useEffect(() => {
    if (!status.connected) return;
    (async () => {
      try {
        const { data } = await api.get("/discord/guilds");
        setGuilds(data);
      } catch {
        /* handled */
      }
    })();
  }, [status.connected]);

  const loadSubs = useCallback(async () => {
    setLoadingSubs(true);
    try {
      const { data } = await api.get("/subscriptions");
      setSubs(data);
    } catch {
      /* handled */
    } finally {
      setLoadingSubs(false);
    }
  }, []);

  useEffect(() => {
    loadSubs();
  }, [loadSubs]);

  useEffect(() => {
    if (!selectedGuild) {
      setChannels([]);
      return;
    }
    (async () => {
      setLoadingChannels(true);
      try {
        const { data } = await api.get(
          `/discord/guilds/${selectedGuild}/channels`,
        );
        setChannels(data);
      } catch {
        setChannels([]);
      } finally {
        setLoadingChannels(false);
      }
    })();
  }, [selectedGuild]);

  const subForChannel = (channelId) =>
    subs.find((s) => s.channel_id === channelId);

  const subscribe = async (channel) => {
    setWorking((w) => ({ ...w, [channel.id]: true }));
    try {
      await api.post("/subscriptions", {
        guild_id: selectedGuild,
        channel_id: channel.id,
      });
      await loadSubs();
    } catch {
      /* handled */
    } finally {
      setWorking((w) => ({ ...w, [channel.id]: false }));
    }
  };

  const unsubscribe = async (sub) => {
    setWorking((w) => ({ ...w, [sub.channel_id]: true }));
    try {
      await api.delete(`/subscriptions/${sub.id}`);
      await loadSubs();
    } catch {
      /* handled */
    } finally {
      setWorking((w) => ({ ...w, [sub.channel_id]: false }));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500 mb-2">
          /MIRROR/SUBSCRIPTIONS
        </p>
        <h2 className="font-mono text-2xl tracking-tighter uppercase text-zinc-100">
          CHANNEL SUBSCRIPTIONS
        </h2>
      </div>

      {/* Active subs */}
      <section
        className="border border-zinc-800 bg-zinc-900/30"
        data-testid="active-subs-section"
      >
        <header className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
          <p className="font-mono text-[10px] tracking-[0.3em] uppercase text-zinc-500">
            ACTIVE
          </p>
          <span
            className="font-mono text-[10px] text-zinc-600"
            data-testid="active-subs-count"
          >
            {loadingSubs ? "—" : subs.length}
          </span>
        </header>
        {loadingSubs ? (
          <div className="px-4 py-3 flex items-center gap-2 text-zinc-500 font-mono text-xs">
            <Loader2 size={12} className="animate-spin" /> LOADING…
          </div>
        ) : subs.length === 0 ? (
          <div className="px-4 py-6 text-center font-mono text-xs tracking-widest uppercase text-zinc-600">
            NO ACTIVE SUBSCRIPTIONS
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800/60">
            {subs.map((s) => (
              <li
                key={s.id}
                data-testid={`active-sub-${s.id}`}
                className="px-4 py-2.5 flex items-center gap-3"
              >
                <PlugZap
                  size={14}
                  strokeWidth={1.5}
                  className="text-emerald-500 shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <p className="font-mono text-sm text-zinc-100 truncate">
                    #{s.channel_name}
                  </p>
                  <p className="font-mono text-[10px] text-zinc-600 tracking-wider truncate">
                    {s.guild_name} · ch:{s.channel_id.slice(-6)}
                  </p>
                </div>
                <button
                  onClick={() => unsubscribe(s)}
                  disabled={working[s.channel_id]}
                  data-testid={`unsubscribe-${s.id}`}
                  className="border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 font-mono uppercase text-[10px] tracking-widest px-3 py-1 transition-colors"
                >
                  {working[s.channel_id] ? "…" : "UNSUBSCRIBE"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Guild picker + channel list */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <select
            value={selectedGuild}
            onChange={(e) => setSelectedGuild(e.target.value)}
            data-testid="channels-guild-select"
            className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-sm px-3 py-2 focus:outline-none focus:border-zinc-600"
          >
            <option value="">— select guild —</option>
            {guilds.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          {loadingChannels && (
            <Loader2 size={14} className="animate-spin text-zinc-500" />
          )}
        </div>

        {selectedGuild && !loadingChannels && (
          <div className="border border-zinc-800 bg-zinc-900/30">
            {channels.length === 0 ? (
              <div className="px-4 py-6 text-center font-mono text-xs tracking-widest uppercase text-zinc-600">
                NO TEXT CHANNELS
              </div>
            ) : (
              <ul className="divide-y divide-zinc-800/60">
                {channels.map((c) => {
                  const sub = subForChannel(c.id);
                  const busy = working[c.id];
                  return (
                    <li
                      key={c.id}
                      data-testid={`channel-row-${c.id}`}
                      className="px-4 py-2.5 flex items-center gap-3 hover:bg-zinc-800/30 transition-colors"
                    >
                      <Hash
                        size={14}
                        strokeWidth={1.5}
                        className={
                          sub
                            ? "text-emerald-500 shrink-0"
                            : "text-zinc-600 shrink-0"
                        }
                      />
                      <span className="font-mono text-sm text-zinc-100 flex-1 truncate">
                        {c.name}
                      </span>
                      {sub ? (
                        <button
                          onClick={() => unsubscribe(sub)}
                          disabled={busy}
                          data-testid={`channel-unsubscribe-${c.id}`}
                          className="border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 font-mono uppercase text-[10px] tracking-widest px-3 py-1 transition-colors"
                        >
                          {busy ? "…" : "UNSUBSCRIBE"}
                        </button>
                      ) : (
                        <button
                          onClick={() => subscribe(c)}
                          disabled={busy}
                          data-testid={`channel-subscribe-${c.id}`}
                          className="border border-emerald-500/30 text-emerald-500 hover:bg-emerald-500/10 disabled:opacity-30 font-mono uppercase text-[10px] tracking-widest px-3 py-1 transition-colors flex items-center gap-1.5"
                        >
                          <Plug size={10} strokeWidth={1.5} />
                          {busy ? "…" : "SUBSCRIBE"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
