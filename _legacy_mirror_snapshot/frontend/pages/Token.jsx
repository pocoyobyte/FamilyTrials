import React, { useState } from "react";
import { useOutletContext } from "react-router-dom";
import { Loader2, Plug, Trash2, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { StatusIndicator } from "../components/StatusIndicator";

export default function TokenPage() {
  const { status, refreshStatus } = useOutletContext();
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const onConnect = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    setSubmitting(true);
    try {
      const { data } = await api.post("/discord/token", { token: token.trim() });
      setSuccess(
        data.connected
          ? `CONNECTED AS ${data.user?.username || "UNKNOWN"}`
          : "TOKEN STORED — CONNECTING…"
      );
      setToken("");
      await refreshStatus();
    } catch (err) {
      setError(err?.response?.data?.detail || "Failed to set token");
    } finally {
      setSubmitting(false);
    }
  };

  const onDisconnect = async () => {
    setError("");
    setSuccess("");
    setDeleting(true);
    try {
      await api.delete("/discord/token");
      setSuccess("DISCONNECTED — TOKEN CLEARED");
      await refreshStatus();
    } catch (err) {
      setError(err?.response?.data?.detail || "Failed to disconnect");
    } finally {
      setDeleting(false);
    }
  };

  const state = status.connected
    ? "connected"
    : status.is_set
    ? "connecting"
    : "idle";

  return (
    <div className="max-w-3xl flex flex-col gap-8">
      <div>
        <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500 mb-2">
          /CONFIG/DISCORD
        </p>
        <h2 className="font-mono text-2xl tracking-tighter uppercase text-zinc-100">
          USER TOKEN
        </h2>
        <p className="font-sans text-sm text-zinc-500 mt-3 max-w-2xl">
          Paste a Discord user token. The backend validates it against Discord, encrypts it
          with Fernet, and persists it server-side. The raw token is never returned.
        </p>
      </div>

      <div
        className="bg-zinc-900/50 border border-zinc-800 p-5"
        data-testid="connection-status-card"
      >
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-4">
            {status.user?.avatar_url ? (
              <img
                src={status.user.avatar_url}
                alt=""
                className="w-12 h-12 border border-zinc-800"
                data-testid="status-self-avatar"
              />
            ) : (
              <div className="w-12 h-12 border border-zinc-800 bg-zinc-950 flex items-center justify-center font-mono text-zinc-700">
                ◌
              </div>
            )}
            <div>
              <p className="font-mono text-[10px] tracking-[0.25em] uppercase text-zinc-600">
                ACTIVE IDENTITY
              </p>
              <p
                className="font-mono text-sm text-zinc-100"
                data-testid="status-self-username"
              >
                {status.user?.username || "—"}
              </p>
              {status.user?.id && (
                <p className="font-mono text-[10px] tracking-wider text-zinc-600 mt-0.5">
                  id:{status.user.id}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-4">
            <StatusIndicator state={state} testid="token-page-status" />
            <button
              onClick={refreshStatus}
              data-testid="refresh-status-button"
              className="border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:border-zinc-600 px-3 py-2 font-mono uppercase text-[10px] tracking-widest transition-colors flex items-center gap-2"
            >
              <RefreshCw size={12} strokeWidth={1.5} /> REFRESH
            </button>
          </div>
        </div>
      </div>

      <form onSubmit={onConnect} className="flex flex-col gap-3" data-testid="token-form">
        <label
          htmlFor="discord-token"
          className="font-mono text-xs tracking-[0.2em] uppercase text-zinc-500"
        >
          {status.is_set ? "REPLACE TOKEN" : "PASTE TOKEN"}
        </label>
        <input
          id="discord-token"
          name="token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="MTAxN…"
          data-testid="discord-token-input"
          className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono px-4 py-3 focus:outline-none focus:ring-1 focus:ring-zinc-500 focus:border-zinc-500 placeholder:text-zinc-700 w-full"
        />
        <div className="flex gap-3 flex-wrap">
          <button
            type="submit"
            disabled={submitting || !token.trim()}
            data-testid="connect-discord-button"
            className="bg-zinc-100 text-zinc-950 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500 font-mono uppercase text-xs tracking-[0.25em] px-5 py-3 transition-colors flex items-center gap-2"
          >
            {submitting ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Plug size={14} strokeWidth={1.5} />
            )}
            {submitting ? "VALIDATING…" : status.is_set ? "REPLACE & CONNECT" : "CONNECT"}
          </button>

          {status.is_set && (
            <button
              type="button"
              onClick={onDisconnect}
              disabled={deleting}
              data-testid="disconnect-discord-button"
              className="border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 disabled:opacity-50 font-mono uppercase text-xs tracking-[0.25em] px-5 py-3 transition-colors flex items-center gap-2"
            >
              {deleting ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Trash2 size={14} strokeWidth={1.5} />
              )}
              {deleting ? "CLEARING…" : "DISCONNECT"}
            </button>
          )}
        </div>

        {error && (
          <div
            data-testid="token-error"
            className="border border-rose-500/30 bg-rose-500/5 text-rose-400 font-mono text-xs uppercase tracking-wider px-3 py-2 mt-2"
          >
            {error}
          </div>
        )}
        {success && (
          <div
            data-testid="token-success"
            className="border border-emerald-500/30 bg-emerald-500/5 text-emerald-400 font-mono text-xs uppercase tracking-wider px-3 py-2 mt-2"
          >
            {success}
          </div>
        )}
      </form>
    </div>
  );
}
