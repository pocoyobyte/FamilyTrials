import React, { useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { Server, Users, ChevronRight, Loader2 } from "lucide-react";
import { api } from "../lib/api";

export default function Guilds() {
  const { status } = useOutletContext();
  const [guilds, setGuilds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get("/discord/guilds");
        if (mounted) setGuilds(data);
      } catch (err) {
        if (mounted) {
          if (err?.response?.status === 503) {
            setError("Discord client not connected. Set a token first.");
          } else {
            setError(err?.response?.data?.detail || "Failed to load guilds");
          }
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [status.connected]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500 mb-2">
          /DISCORD/GUILDS
        </p>
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <h2 className="font-mono text-2xl tracking-tighter uppercase text-zinc-100">
            SERVERS
          </h2>
          <p
            className="font-mono text-xs tracking-widest uppercase text-zinc-500"
            data-testid="guild-count"
          >
            {loading ? "—" : `${guilds.length} TOTAL`}
          </p>
        </div>
      </div>

      {!status.connected && !loading && (
        <div
          data-testid="not-connected-banner"
          className="border border-amber-500/30 bg-amber-500/5 text-amber-400 font-mono text-xs uppercase tracking-wider px-4 py-3"
        >
          DISCORD CLIENT NOT CONNECTED — go to /TOKEN
        </div>
      )}

      {loading && (
        <div
          className="flex items-center gap-3 text-zinc-500 font-mono text-xs uppercase tracking-widest"
          data-testid="guilds-loading"
        >
          <Loader2 size={14} className="animate-spin" /> LOADING GUILDS…
        </div>
      )}

      {error && !loading && (
        <div
          data-testid="guilds-error"
          className="border border-rose-500/30 bg-rose-500/5 text-rose-400 font-mono text-xs uppercase tracking-wider px-4 py-3"
        >
          {error}
        </div>
      )}

      {!loading && !error && guilds.length === 0 && (
        <div
          data-testid="guilds-empty"
          className="border border-zinc-800 bg-zinc-900/30 px-6 py-10 text-center"
        >
          <Server size={24} strokeWidth={1.5} className="text-zinc-700 mx-auto mb-3" />
          <p className="font-mono text-xs tracking-widest uppercase text-zinc-500">
            NO GUILDS FOUND
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-4">
        {guilds.map((g) => (
          <Link
            key={g.id}
            to={`/dashboard/guilds/${g.id}`}
            data-testid={`guild-card-${g.id}`}
            className="group bg-zinc-900/50 border border-zinc-800 p-4 hover:border-zinc-600 transition-colors flex items-start gap-4"
          >
            {g.icon_url ? (
              <img
                src={g.icon_url}
                alt=""
                className="w-12 h-12 border border-zinc-800 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 border border-zinc-800 bg-zinc-950 flex items-center justify-center font-mono text-zinc-500 shrink-0">
                {g.name?.[0]?.toUpperCase() || "?"}
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="font-mono text-sm text-zinc-100 truncate" title={g.name}>
                {g.name}
              </p>
              <div className="flex items-center gap-3 mt-2">
                <span className="flex items-center gap-1 font-mono text-[10px] tracking-widest uppercase text-zinc-500">
                  <Users size={10} strokeWidth={1.5} />
                  {g.member_count ?? "—"}
                </span>
                <span className="font-mono text-[10px] tracking-widest uppercase text-zinc-700">
                  id:{g.id.slice(-6)}
                </span>
              </div>
            </div>
            <ChevronRight
              size={16}
              strokeWidth={1.5}
              className="text-zinc-700 group-hover:text-emerald-500 transition-colors mt-1"
            />
          </Link>
        ))}
      </div>
    </div>
  );
}
