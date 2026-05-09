import React, { useCallback, useEffect, useState } from "react";
import { Copy, Link as LinkIcon, Loader2, Plus, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { toast } from "sonner";

function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      resolve();
    } catch (e) {
      reject(e);
    }
  });
}

function StatusPill({ inv }) {
  if (inv.redeemed_by) {
    return (
      <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">
        used by {inv.redeemed_by_username || "?"}
      </span>
    );
  }
  if (inv.revoked) {
    return (
      <span className="inline-flex items-center rounded-full bg-red-500/15 px-2 py-0.5 text-xs text-red-300">
        revoked
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-indigo-500/15 px-2 py-0.5 text-xs text-indigo-300">
      ready
    </span>
  );
}

export default function InvitesTab() {
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const origin =
    typeof window !== "undefined" ? window.location.origin : "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/invites");
      setInvites(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load invites");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const generate = async () => {
    setGenerating(true);
    try {
      const { data } = await api.post("/invites");
      try {
        await copyToClipboard(data.code);
        toast.success(`Invite ${data.code} copied to clipboard`);
      } catch {
        toast.success(`Invite ${data.code} created`);
      }
      await load();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not generate");
    } finally {
      setGenerating(false);
    }
  };

  const revoke = async (code) => {
    try {
      await api.post(`/invites/${code}/revoke`);
      toast.success(`Revoked ${code}`);
      setInvites((prev) =>
        prev.map((i) => (i.code === code ? { ...i, revoked: true } : i)),
      );
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not revoke");
    }
  };

  const linkFor = (code) => `${origin}/redeem?code=${code}`;

  return (
    <div data-testid="admin-invites-tab" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3">
        <div>
          <div
            className="text-sm font-semibold text-neutral-50"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            Invite codes
          </div>
          <div className="text-xs text-neutral-500">
            Each code is single-use. Share the link or the code itself.
          </div>
        </div>
        <Button
          size="sm"
          data-testid="admin-invites-generate-btn"
          onClick={generate}
          disabled={generating}
          className="h-9 gap-1 bg-indigo-500 text-xs hover:bg-indigo-400"
        >
          {generating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          Generate new
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-900">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-neutral-800 text-xs uppercase tracking-wider text-neutral-500">
            <tr>
              <th className="px-3 py-2.5 text-left">Code</th>
              <th className="px-3 py-2.5 text-left">Status</th>
              <th className="px-3 py-2.5 text-left">Created by</th>
              <th className="px-3 py-2.5 text-left">Created</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-neutral-500">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </td>
              </tr>
            )}
            {!loading && invites.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-8 text-center text-neutral-500">
                  No invites yet — click "Generate new".
                </td>
              </tr>
            )}
            {!loading &&
              invites.map((inv) => {
                const isReady = !inv.redeemed_by && !inv.revoked;
                return (
                  <tr
                    key={inv.code}
                    data-testid="admin-invite-row"
                    data-invite-code={inv.code}
                    className="border-t border-neutral-800 hover:bg-neutral-800/40"
                  >
                    <td className="px-3 py-2.5 font-mono text-sm tracking-widest text-neutral-50">
                      {inv.code}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusPill inv={inv} />
                    </td>
                    <td className="px-3 py-2.5 text-xs text-neutral-300">
                      {inv.created_by_username || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-neutral-500">
                      {inv.created_at
                        ? new Date(inv.created_at).toLocaleDateString()
                        : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          data-testid="admin-invite-copy-code"
                          onClick={async () => {
                            try {
                              await copyToClipboard(inv.code);
                              toast.success("Code copied");
                            } catch {
                              toast.error("Could not copy");
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-neutral-300 hover:bg-neutral-800 hover:text-white"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          Code
                        </button>
                        {isReady && (
                          <button
                            type="button"
                            data-testid="admin-invite-copy-link"
                            onClick={async () => {
                              try {
                                await copyToClipboard(linkFor(inv.code));
                                toast.success("Link copied");
                              } catch {
                                toast.error("Could not copy");
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-indigo-300 hover:bg-indigo-500/10"
                          >
                            <LinkIcon className="h-3.5 w-3.5" />
                            Link
                          </button>
                        )}
                        {isReady && (
                          <button
                            type="button"
                            data-testid="admin-invite-revoke"
                            onClick={() => revoke(inv.code)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-red-300 hover:bg-red-500/10"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Revoke
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
