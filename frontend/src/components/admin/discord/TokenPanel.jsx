// TokenPanel — Discord token management (set, status, disconnect).
//
// Modern-sleek aesthetic (Bug 18 pivot) + Bug 17 eye-toggle reveal:
//   - Status row reads as a single horizontal stats card (rounded-xl,
//     subtle white-alpha border, color-coded plug glyph in an emerald
//     soft chip when connected, neutral otherwise).
//   - The token field has a show/hide eye toggle so the owner can verify
//     they pasted the right value before submitting. Default state is
//     masked. This applies ONLY to the Discord token field — owner
//     passwords on /login still mask always.
//
// The token is encrypted at rest with Fernet (see backend/mirror/crypto.py)
// and never echoed back from the server — the eye-toggle reveals only the
// value the operator currently has typed in this session.
import React, { useEffect, useState } from "react";
import {
  Eye,
  EyeOff,
  Loader2,
  Plug,
  PlugZap,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { api } from "@/lib/api";

export default function TokenPanel() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [revealed, setRevealed] = useState(false);

  const reload = async () => {
    try {
      const { data } = await api.get("/discord/token/status");
      setStatus(data);
    } catch {
      // ignore — the panel will show "no token saved" until status arrives
    }
  };

  useEffect(() => {
    reload();
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    const tok = tokenInput.trim();
    if (!tok) return;
    setLoading(true);
    try {
      const { data } = await api.post(
        "/discord/token",
        { token: tok },
        { skipErrorToast: true },
      );
      setStatus(data);
      setTokenInput("");
      setRevealed(false);
      toast.success(
        data.connected
          ? `Connected as ${data.user?.username ?? "Discord user"}`
          : "Token saved (not connected yet)",
      );
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.response?.data?.message ||
        "Could not save token";
      toast.error(String(msg));
    } finally {
      setLoading(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Disconnect and forget the saved Discord token?")) return;
    setLoading(true);
    try {
      const { data } = await api.delete("/discord/token");
      setStatus(data);
      toast.success("Disconnected.");
    } catch {
      toast.error("Could not disconnect");
    } finally {
      setLoading(false);
    }
  };

  const connected = !!status?.connected;
  const isSet = !!status?.is_set;

  return (
    <div data-testid="mirror-token-panel" className="space-y-5">
      {/* Status card */}
      <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-elevated/40 p-4">
        <div
          className={`flex h-10 w-10 items-center justify-center rounded-lg ${
            connected ? "bg-emerald-500/15 text-emerald-400" : "bg-white/[0.04] text-text-muted"
          }`}
        >
          {connected ? <PlugZap className="h-5 w-5" /> : <Plug className="h-5 w-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium text-text-primary">
            {connected
              ? `Connected as ${status?.user?.username ?? "?"}`
              : isSet
                ? "Token saved · not connected"
                : "No token saved"}
          </div>
          <div className="truncate text-[13px] text-text-secondary">
            {connected
              ? "Live gateway events flowing into mirrored channels."
              : "Submit a Discord user token below to start mirroring."}
          </div>
        </div>
        {isSet && (
          <Button
            type="button"
            data-testid="mirror-token-disconnect-btn"
            variant="outline"
            size="sm"
            disabled={loading}
            onClick={disconnect}
            className="gap-1.5 rounded-lg border-red-500/20 bg-red-500/[0.04] text-red-300 hover:bg-red-500/10 hover:text-red-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Disconnect
          </Button>
        )}
      </div>

      {/* Submit form */}
      <form onSubmit={submit} className="space-y-2">
        <Label
          htmlFor="discord-token-input"
          className="text-[12px] text-text-secondary"
        >
          {isSet ? "Replace token" : "Set token"}
        </Label>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Input
              id="discord-token-input"
              data-testid="mirror-token-input"
              type={revealed ? "text" : "password"}
              autoComplete="off"
              spellCheck="false"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="MTM2..."
              className="h-10 rounded-lg border-white/[0.08] bg-sunken pr-10 font-mono text-[13px] text-text-primary placeholder:text-text-muted focus-visible:border-emerald-500 focus-visible:ring-emerald-500/30"
            />
            <button
              type="button"
              data-testid="mirror-token-reveal-btn"
              onClick={() => setRevealed((v) => !v)}
              aria-label={revealed ? "Hide token" : "Show token"}
              tabIndex={-1}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-text-muted transition-colors hover:text-text-primary"
            >
              {revealed ? (
                <EyeOff className="h-4 w-4" aria-hidden />
              ) : (
                <Eye className="h-4 w-4" aria-hidden />
              )}
            </button>
          </div>
          <Button
            type="submit"
            data-testid="mirror-token-submit-btn"
            disabled={loading || !tokenInput.trim()}
            className="h-10 gap-2 rounded-lg bg-emerald-500 px-5 text-[13px] font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plug className="h-4 w-4" />
            )}
            {isSet ? "Replace" : "Connect"}
          </Button>
        </div>
        <p className="text-[12px] text-text-muted">
          The token is encrypted at rest and never returned from the server.
          Submitting here will validate the token via Discord and reconnect
          the gateway.
        </p>
      </form>
    </div>
  );
}
