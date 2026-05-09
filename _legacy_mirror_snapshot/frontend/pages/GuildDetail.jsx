import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Hash, ArrowLeft, Users, Loader2, RefreshCw } from "lucide-react";
import { api } from "../lib/api";

const STATUS_DOT = {
  online: "bg-emerald-500",
  idle: "bg-amber-500",
  dnd: "bg-rose-500",
  offline: "bg-zinc-700",
  invisible: "bg-zinc-700",
};

export default function GuildDetail() {
  const { guildId } = useParams();
  const [channels, setChannels] = useState([]);
  const [members, setMembers] = useState([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [errorChannels, setErrorChannels] = useState("");
  const [errorMembers, setErrorMembers] = useState("");

  const loadChannels = async () => {
    setLoadingChannels(true);
    setErrorChannels("");
    try {
      const { data } = await api.get(`/discord/guilds/${guildId}/channels`);
      setChannels(data);
    } catch (err) {
      setErrorChannels(err?.response?.data?.detail || "Failed to load channels");
    } finally {
      setLoadingChannels(false);
    }
  };

  const loadMembers = async () => {
    setLoadingMembers(true);
    setErrorMembers("");
    try {
      const { data } = await api.get(`/discord/guilds/${guildId}/members?limit=100`);
      setMembers(data);
    } catch (err) {
      setErrorMembers(err?.response?.data?.detail || "Failed to load members");
    } finally {
      setLoadingMembers(false);
    }
  };

  useEffect(() => {
    loadChannels();
    loadMembers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guildId]);

  return (
    <div className="flex flex-col gap-6 h-full min-h-0">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <Link
            to="/dashboard/guilds"
            data-testid="back-to-guilds"
            className="inline-flex items-center gap-2 font-mono text-[10px] tracking-[0.3em] uppercase text-zinc-500 hover:text-zinc-100 transition-colors mb-2"
          >
            <ArrowLeft size={12} strokeWidth={1.5} /> BACK TO GUILDS
          </Link>
          <h2
            className="font-mono text-2xl tracking-tighter uppercase text-zinc-100"
            data-testid="guild-detail-title"
          >
            GUILD <span className="text-zinc-600">/</span>{" "}
            <span className="text-emerald-500">{guildId.slice(-6)}</span>
          </h2>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 flex-1 min-h-0">
        {/* Channels pane */}
        <section
          className="col-span-1 lg:col-span-4 border border-zinc-800 bg-zinc-900/30 flex flex-col h-full overflow-hidden"
          data-testid="channels-pane"
        >
          <header className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 shrink-0">
            <p className="font-mono text-[10px] tracking-[0.3em] uppercase text-zinc-500">
              # TEXT CHANNELS
            </p>
            <div className="flex items-center gap-3">
              <span
                className="font-mono text-[10px] text-zinc-600"
                data-testid="channel-count"
              >
                {loadingChannels ? "—" : channels.length}
              </span>
              <button
                onClick={loadChannels}
                data-testid="refresh-channels-button"
                className="text-zinc-500 hover:text-zinc-100 transition-colors"
                aria-label="refresh channels"
              >
                <RefreshCw size={12} strokeWidth={1.5} />
              </button>
            </div>
          </header>
          <div className="flex-1 overflow-y-auto">
            {loadingChannels ? (
              <div className="px-4 py-3 flex items-center gap-2 text-zinc-500 font-mono text-xs">
                <Loader2 size={12} className="animate-spin" /> LOADING…
              </div>
            ) : errorChannels ? (
              <div
                data-testid="channels-error"
                className="px-4 py-3 text-rose-400 font-mono text-xs"
              >
                {errorChannels}
              </div>
            ) : channels.length === 0 ? (
              <div className="px-4 py-3 text-zinc-600 font-mono text-xs uppercase tracking-widest">
                NO TEXT CHANNELS
              </div>
            ) : (
              <ul>
                {channels.map((c) => (
                  <li
                    key={c.id}
                    data-testid={`channel-list-item-${c.id}`}
                    className="px-4 py-2.5 border-b border-zinc-800/60 hover:bg-zinc-800/30 transition-colors flex items-center gap-2 group cursor-default"
                  >
                    <Hash
                      size={14}
                      strokeWidth={1.5}
                      className="text-zinc-600 group-hover:text-emerald-500 transition-colors shrink-0"
                    />
                    <span className="font-mono text-sm text-zinc-200 truncate flex-1">
                      {c.name}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-700 tracking-wider">
                      {c.id.slice(-6)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        {/* Members pane */}
        <section
          className="col-span-1 lg:col-span-8 border border-zinc-800 bg-zinc-900/30 flex flex-col h-full overflow-hidden"
          data-testid="members-pane"
        >
          <header className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 shrink-0">
            <p className="font-mono text-[10px] tracking-[0.3em] uppercase text-zinc-500">
              <Users size={10} strokeWidth={1.5} className="inline mr-2 -mt-0.5" />
              MEMBERS PREVIEW
            </p>
            <div className="flex items-center gap-3">
              <span
                className="font-mono text-[10px] text-zinc-600"
                data-testid="member-count"
              >
                {loadingMembers ? "—" : `${members.length} / 100`}
              </span>
              <button
                onClick={loadMembers}
                data-testid="refresh-members-button"
                className="text-zinc-500 hover:text-zinc-100 transition-colors"
                aria-label="refresh members"
              >
                <RefreshCw size={12} strokeWidth={1.5} />
              </button>
            </div>
          </header>
          <div className="flex-1 overflow-y-auto">
            {loadingMembers ? (
              <div className="px-4 py-3 flex items-center gap-2 text-zinc-500 font-mono text-xs">
                <Loader2 size={12} className="animate-spin" /> LOADING…
              </div>
            ) : errorMembers ? (
              <div
                data-testid="members-error"
                className="px-4 py-3 text-rose-400 font-mono text-xs"
              >
                {errorMembers}
              </div>
            ) : members.length === 0 ? (
              <div className="px-4 py-3 text-zinc-600 font-mono text-xs uppercase tracking-widest">
                NO MEMBERS RETURNED
              </div>
            ) : (
              <ul className="divide-y divide-zinc-800/60">
                {members.map((m) => (
                  <li
                    key={m.discord_user_id}
                    data-testid={`member-preview-item-${m.discord_user_id}`}
                    className="px-4 py-2.5 hover:bg-zinc-800/30 transition-colors flex items-center gap-3"
                  >
                    {m.avatar_url ? (
                      <img
                        src={m.avatar_url}
                        alt=""
                        className="w-7 h-7 border border-zinc-800 shrink-0"
                      />
                    ) : (
                      <div className="w-7 h-7 border border-zinc-800 bg-zinc-950 flex items-center justify-center font-mono text-[10px] text-zinc-600 shrink-0">
                        {m.display_name?.[0]?.toUpperCase() || "?"}
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <p className="font-mono text-sm text-zinc-100 truncate">
                        {m.display_name}
                      </p>
                      <p className="font-mono text-[10px] text-zinc-600 truncate tracking-wider">
                        {m.username}
                      </p>
                    </div>
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        STATUS_DOT[m.status] || "bg-zinc-700"
                      }`}
                      title={m.status || "unknown"}
                    />
                    <span className="hidden sm:inline font-mono text-[10px] text-zinc-600 uppercase tracking-widest w-16 text-right">
                      {m.status || "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
