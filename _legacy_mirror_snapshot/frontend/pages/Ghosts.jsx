import React, { useEffect, useState, useCallback } from "react";
import { useOutletContext } from "react-router-dom";
import {
  Loader2,
  UserPlus,
  Search,
  Trash2,
  Wand2,
  Eraser,
} from "lucide-react";
import { api } from "../lib/api";

export default function Ghosts() {
  const { status } = useOutletContext();
  const [guilds, setGuilds] = useState([]);
  const [selectedGuild, setSelectedGuild] = useState("");
  const [ghosts, setGhosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [importLimit, setImportLimit] = useState("100");
  const [importAll, setImportAll] = useState(false);
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState("");

  // Load guilds list
  useEffect(() => {
    if (!status.connected) return;
    (async () => {
      try {
        const { data } = await api.get("/discord/guilds");
        setGuilds(data);
      } catch {
        /* handled by interceptor */
      }
    })();
  }, [status.connected]);

  const loadGhosts = useCallback(async () => {
    setLoading(true);
    try {
      const params = { limit: 200 };
      if (selectedGuild) params.guild_id = selectedGuild;
      if (search.trim()) params.search = search.trim();
      const { data } = await api.get("/ghosts", { params });
      setGhosts(data);
    } catch {
      /* handled */
    } finally {
      setLoading(false);
    }
  }, [selectedGuild, search]);

  useEffect(() => {
    loadGhosts();
  }, [loadGhosts]);

  const onImport = async () => {
    if (!selectedGuild) {
      setMsg("Pick a guild first");
      return;
    }
    setImporting(true);
    setMsg("");
    try {
      const body = { guild_id: selectedGuild };
      if (!importAll) body.limit = parseInt(importLimit, 10) || 100;
      const { data } = await api.post("/ghosts/import", body);
      setMsg(
        `IMPORTED ${data.imported} · SKIPPED ${data.skipped} · TOTAL ${data.total_ghosts}`,
      );
      await loadGhosts();
    } catch (err) {
      setMsg(err?.response?.data?.detail || "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const onPatchNick = async (id, value) => {
    try {
      const { data } = await api.patch(`/ghosts/${id}`, {
        nickname_override: value || null,
      });
      setGhosts((prev) => prev.map((g) => (g.id === id ? data : g)));
    } catch {
      /* handled */
    }
  };

  const onDelete = async (id) => {
    try {
      await api.delete(`/ghosts/${id}`);
      setGhosts((prev) => prev.filter((g) => g.id !== id));
    } catch {
      /* handled */
    }
  };

  const onClear = async () => {
    if (!selectedGuild) {
      setMsg("Pick a guild to clear");
      return;
    }
    if (!window.confirm("Wipe ALL ghosts for this guild?")) return;
    try {
      const { data } = await api.post("/ghosts/clear", null, {
        params: { guild_id: selectedGuild },
      });
      setMsg(`CLEARED ${data.deleted}`);
      await loadGhosts();
    } catch {
      /* handled */
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500 mb-2">
          /MIRROR/GHOSTS
        </p>
        <h2 className="font-mono text-2xl tracking-tighter uppercase text-zinc-100">
          GHOST ROSTER
        </h2>
      </div>

      {/* Import controls */}
      <div className="bg-zinc-900/50 border border-zinc-800 p-5 flex flex-col gap-3" data-testid="ghost-import-card">
        <p className="font-mono text-[10px] tracking-[0.3em] uppercase text-zinc-500">
          IMPORT
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedGuild}
            onChange={(e) => setSelectedGuild(e.target.value)}
            data-testid="ghost-guild-select"
            className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-sm px-3 py-2 focus:outline-none focus:border-zinc-600"
          >
            <option value="">— select guild —</option>
            {guilds.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>

          <label className="flex items-center gap-2 font-mono text-[10px] tracking-widest uppercase text-zinc-400">
            <input
              type="checkbox"
              checked={importAll}
              onChange={(e) => setImportAll(e.target.checked)}
              data-testid="import-all-checkbox"
              className="accent-emerald-500"
            />
            ALL
          </label>

          {!importAll && (
            <input
              type="number"
              min={1}
              max={10000}
              value={importLimit}
              onChange={(e) => setImportLimit(e.target.value)}
              data-testid="import-limit-input"
              className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-sm px-3 py-2 focus:outline-none focus:border-zinc-600 w-24"
            />
          )}

          <button
            onClick={onImport}
            disabled={importing || !selectedGuild}
            data-testid="import-ghosts-button"
            className="bg-zinc-100 text-zinc-950 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500 font-mono uppercase text-xs tracking-[0.25em] px-4 py-2 transition-colors flex items-center gap-2"
          >
            {importing ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <UserPlus size={14} strokeWidth={1.5} />
            )}
            {importing ? "IMPORTING…" : "IMPORT"}
          </button>

          <button
            onClick={onClear}
            data-testid="clear-ghosts-button"
            disabled={!selectedGuild}
            className="border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 font-mono uppercase text-xs tracking-[0.25em] px-4 py-2 transition-colors flex items-center gap-2"
          >
            <Eraser size={14} strokeWidth={1.5} /> CLEAR
          </button>
        </div>
        {msg && (
          <p className="font-mono text-[10px] tracking-widest uppercase text-emerald-500" data-testid="import-message">
            {msg}
          </p>
        )}
      </div>

      {/* Search + table */}
      <div className="flex items-center gap-3">
        <Search size={14} strokeWidth={1.5} className="text-zinc-500" />
        <input
          placeholder="search username / display / nickname"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid="ghost-search-input"
          className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-sm px-3 py-2 focus:outline-none focus:border-zinc-600 flex-1 max-w-md"
        />
        <span className="font-mono text-[10px] tracking-widest uppercase text-zinc-500" data-testid="ghost-count">
          {loading ? "…" : `${ghosts.length} GHOSTS`}
        </span>
      </div>

      <div className="border border-zinc-800 bg-zinc-900/30">
        {loading ? (
          <div className="px-4 py-6 flex items-center gap-2 text-zinc-500 font-mono text-xs">
            <Loader2 size={12} className="animate-spin" /> LOADING…
          </div>
        ) : ghosts.length === 0 ? (
          <div className="px-4 py-10 text-center font-mono text-xs tracking-widest uppercase text-zinc-600">
            NO GHOSTS
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800/60">
            {ghosts.map((g) => (
              <GhostRow
                key={g.id}
                ghost={g}
                onPatchNick={onPatchNick}
                onDelete={onDelete}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function GhostRow({ ghost, onPatchNick, onDelete }) {
  const [nick, setNick] = useState(ghost.nickname_override || "");

  useEffect(() => {
    setNick(ghost.nickname_override || "");
  }, [ghost.nickname_override]);

  const commit = () => {
    if ((nick || null) !== (ghost.nickname_override || null)) {
      onPatchNick(ghost.id, nick.trim());
    }
  };

  return (
    <li
      className="px-4 py-3 hover:bg-zinc-800/30 transition-colors flex items-center gap-4"
      data-testid={`ghost-row-${ghost.id}`}
    >
      {ghost.avatar_url ? (
        <img
          src={ghost.avatar_url}
          alt=""
          className="w-9 h-9 border border-zinc-800 shrink-0"
        />
      ) : (
        <div className="w-9 h-9 border border-zinc-800 bg-zinc-950 flex items-center justify-center font-mono text-zinc-600 shrink-0">
          {(ghost.display_name || ghost.username || "?")[0]?.toUpperCase()}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <p className="font-mono text-sm text-zinc-100 truncate">
            {ghost.display_name || ghost.username}
          </p>
          {ghost.auto_created && (
            <span className="font-mono text-[9px] tracking-widest uppercase text-amber-500 border border-amber-500/30 px-1.5 py-0.5">
              AUTO
            </span>
          )}
        </div>
        <p className="font-mono text-[10px] text-zinc-600 tracking-wider truncate">
          {ghost.username} · id:{ghost.discord_user_id}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Wand2 size={12} strokeWidth={1.5} className="text-zinc-600" />
        <input
          placeholder="nickname override"
          value={nick}
          onChange={(e) => setNick(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.target.blur();
          }}
          data-testid={`ghost-nick-input-${ghost.id}`}
          className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono text-xs px-2 py-1 focus:outline-none focus:border-zinc-600 w-48"
        />
      </div>
      <button
        onClick={() => onDelete(ghost.id)}
        data-testid={`ghost-delete-${ghost.id}`}
        className="text-zinc-600 hover:text-rose-500 transition-colors"
        aria-label="delete ghost"
      >
        <Trash2 size={14} strokeWidth={1.5} />
      </button>
    </li>
  );
}
