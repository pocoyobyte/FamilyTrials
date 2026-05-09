// TokenPanel — Discord token management (set, status, disconnect).
// Token field is password-style and never echoed back from the server.
import React, { useEffect, useState } from "react";
import { Loader2, Plug, PlugZap, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { api } from "@/lib/api";

export default function TokenPanel() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [tokenInput, setTokenInput] = useState("");

  const reload = async () => {
    try {
      const { data } = await api.get("/discord/token/status");
      setStatus(data);
    } catch {
      // ignore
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
    <div data-testid="mirror-token-panel" className="space-y-4">
      <div className="rounded-lg border border-neutral-800 bg-neutral-900/60 p-4">
        <div className="flex items-center gap-3">
          {connected ? (
            <PlugZap className="h-5 w-5 text-emerald-400" />
          ) : (
            <Plug className="h-5 w-5 text-neutral-500" />
          )}
          <div className="min-w-0">
            <div className="text-sm font-medium text-neutral-100">
              {connected
                ? `Connected as ${status?.user?.username ?? "?"}`
                : isSet
                  ? "Token saved · not connected"
                  : "No token saved"}
            </div>
            <div className="text-xs text-neutral-500 truncate">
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
              className="ml-auto gap-2 border-rose-900/50 text-rose-300 hover:bg-rose-950/50 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Disconnect
            </Button>
          )}
        </div>
      </div>

      <form onSubmit={submit} className="space-y-2">
        <Label
          htmlFor="discord-token-input"
          className="text-xs uppercase tracking-wide text-neutral-500"
        >
          {isSet ? "Replace token" : "Set token"}
        </Label>
        <div className="flex gap-2">
          <Input
            id="discord-token-input"
            data-testid="mirror-token-input"
            type="password"
            autoComplete="off"
            spellCheck="false"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="MTM2..."
            className="font-mono"
          />
          <Button
            type="submit"
            data-testid="mirror-token-submit-btn"
            disabled={loading || !tokenInput.trim()}
            className="gap-2"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plug className="h-4 w-4" />
            )}
            {isSet ? "Replace" : "Connect"}
          </Button>
        </div>
        <p className="text-xs text-neutral-500">
          The token is encrypted at rest and never returned from the server.
          Submitting here will validate the token via Discord and reconnect the gateway.
        </p>
      </form>
    </div>
  );
}
