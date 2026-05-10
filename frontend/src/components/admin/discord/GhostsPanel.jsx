// GhostsPanel — manage Discord-mirror ghosts (db.mirror_ghosts).
// Distinct from FT's native impersonation ghosts (db.users.is_ghost).
// Inline blur-to-save nickname_override (PATCH /discord/ghosts/{id}).
import React, { useEffect, useState } from "react";
import {
  Loader2,
  Search,
  Trash2,
  RefreshCw,
  Wand2,
  Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { api } from "@/lib/api";


function GhostRow({ ghost, onPatch, onDelete }) {
  const [val, setVal] = useState(ghost.nickname_override ?? "");
  useEffect(() => {
    setVal(ghost.nickname_override ?? "");
  }, [ghost.nickname_override]);

  const commit = async () => {
    const next = val.trim();
    const cur = ghost.nickname_override ?? "";
    if (next === cur) return;
    await onPatch(ghost.id, next);
  };

  return (
    <tr
      data-testid={`mirror-ghost-row-${ghost.id}`}
      className="border-b border-zinc-800 last:border-b-0"
    >
      <td className="py-2 pr-3">
        <div className="flex items-center gap-2">
          {ghost.avatar_url ? (
            <img
              src={ghost.avatar_url}
              alt=""
              className="h-7 w-7 rounded-full bg-zinc-800 object-cover"
              referrerPolicy="no-referrer"
              onError={(e) => {
                // Discord CDN 415s on animated `.gif` avatars at certain
                // sizes — swap to the static `.png` variant first; only
                // hide if THAT also fails.
                const cur = e.currentTarget;
                if (cur.dataset.fallbackTried !== "1" &&
                    /discordapp\.(net|com).*\.gif/.test(cur.src)) {
                  cur.dataset.fallbackTried = "1";
                  cur.src = cur.src.replace(/\.gif(\?|$)/, ".png$1");
                  return;
                }
                cur.style.visibility = "hidden";
              }}
            />
          ) : (
            <span className="grid h-7 w-7 place-items-center rounded-full bg-zinc-800 text-xs text-zinc-300">
              {(ghost.username || "?")[0]?.toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <div className="truncate text-sm text-zinc-100">
              {ghost.display_name || ghost.username}
            </div>
            <div className="truncate text-xs text-zinc-500">
              @{ghost.username}
            </div>
          </div>
        </div>
      </td>
      <td className="py-2 pr-3">
        <Input
          data-testid={`mirror-ghost-nick-${ghost.id}`}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          placeholder="—"
          className="h-8 max-w-[14rem]"
          maxLength={32}
        />
      </td>
      <td className="py-2 pr-3 text-xs text-zinc-500">
        {ghost.auto_created ? (
          <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase text-blue-300">
            auto
          </span>
        ) : (
          <span className="rounded bg-zinc-700/40 px-1.5 py-0.5 text-[10px] font-medium uppercase text-zinc-300">
            manual
          </span>
        )}
      </td>
      <td className="py-2 pr-3 text-xs text-zinc-500">
        {ghost.source_guild_id || "—"}
      </td>
      <td className="py-2 pr-1 text-right">
        <Button
          data-testid={`mirror-ghost-delete-${ghost.id}`}
          size="icon"
          variant="ghost"
          onClick={() => onDelete(ghost.id, ghost.username)}
          className="h-8 w-8 text-zinc-500 hover:bg-rose-950/50 hover:text-rose-300"
          aria-label="delete ghost"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </td>
    </tr>
  );
}


export default function GhostsPanel() {
  const [ghosts, setGhosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [guildFilter, setGuildFilter] = useState("all");
  const [guilds, setGuilds] = useState([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importGuildId, setImportGuildId] = useState("");
  const [importLimit, setImportLimit] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const reload = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("limit", "200");
      if (search.trim()) params.set("search", search.trim());
      if (guildFilter && guildFilter !== "all") params.set("guild_id", guildFilter);
      const { data } = await api.get(`/discord/ghosts?${params.toString()}`);
      setGhosts(data || []);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load ghosts");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/discord/guilds", {
          skipErrorToast: true,
        });
        setGuilds(data || []);
      } catch {
        // ignore — gateway may not be connected yet
      }
    })();
  }, []);

  useEffect(() => {
    const t = setTimeout(reload, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, guildFilter]);

  const patchGhost = async (id, nickname_override) => {
    try {
      await api.patch(`/discord/ghosts/${id}`, {
        nickname_override: nickname_override || null,
      });
      setGhosts((prev) =>
        prev.map((g) =>
          g.id === id ? { ...g, nickname_override: nickname_override || null } : g,
        ),
      );
      toast.success("Saved.");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Save failed");
    }
  };

  const deleteGhost = async (id, username) => {
    if (!window.confirm(`Delete ghost @${username}? This cannot be undone.`))
      return;
    try {
      await api.delete(`/discord/ghosts/${id}`);
      setGhosts((prev) => prev.filter((g) => g.id !== id));
      toast.success("Deleted.");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Delete failed");
    }
  };

  const submitImport = async () => {
    if (!importGuildId) return;
    setSubmitting(true);
    try {
      const body = { guild_id: importGuildId };
      const lim = parseInt(importLimit, 10);
      if (Number.isFinite(lim) && lim > 0) body.limit = lim;
      const { data } = await api.post("/discord/ghosts/import", body);
      toast.success(
        `Imported ${data.imported}, skipped ${data.skipped} (total ${data.total_ghosts}).`,
      );
      setImportOpen(false);
      setImportGuildId("");
      setImportLimit("");
      await reload();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Import failed");
    } finally {
      setSubmitting(false);
    }
  };

  const clearGhosts = async () => {
    const guildLabel =
      guildFilter && guildFilter !== "all"
        ? guilds.find((g) => g.id === guildFilter)?.name || guildFilter
        : null;
    const promptMsg = guildLabel
      ? `Clear ALL mirror ghosts for guild "${guildLabel}"?`
      : `Clear ALL mirror ghosts? This cannot be undone.`;
    if (!window.confirm(promptMsg)) return;
    if (!guildLabel && !window.confirm("Are you absolutely sure? This wipes every ghost."))
      return;
    try {
      const url =
        guildFilter && guildFilter !== "all"
          ? `/discord/ghosts/clear?guild_id=${encodeURIComponent(guildFilter)}`
          : "/discord/ghosts/clear";
      // Send an explicit empty JSON body so the request always carries a
      // valid application/json payload; some FastAPI/middleware combos
      // surface 422 on bodyless POSTs even when the route declares no body.
      const { data } = await api.post(url, {});
      toast.success(`Deleted ${data.deleted}.`);
      await reload();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Clear failed");
    }
  };

  const resolveStale = async () => {
    setSubmitting(true);
    try {
      const { data } = await api.post(
        "/discord/admin/resolve-stale-mentions",
        {},
        { skipErrorToast: true },
      );
      toast.success(
        `Resolved ${data.users_resolved} of ${data.users_total} users · patched ${data.messages_patched} messages.`,
      );
      await reload();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Resolve failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="mirror-ghosts-panel" className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <Input
            data-testid="mirror-ghosts-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name / nickname"
            className="pl-8"
          />
        </div>
        <div className="space-y-1">
          <Label className="text-[11px] uppercase tracking-wide text-zinc-500">
            Source guild
          </Label>
          <Select value={guildFilter} onValueChange={setGuildFilter}>
            <SelectTrigger
              data-testid="mirror-ghosts-guild-filter"
              className="min-w-[12rem]"
            >
              <SelectValue placeholder="All guilds" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All guilds</SelectItem>
              {guilds.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Dialog open={importOpen} onOpenChange={setImportOpen}>
          <DialogTrigger asChild>
            <Button
              data-testid="mirror-ghosts-import-btn"
              size="sm"
              className="gap-2"
            >
              <Download className="h-3.5 w-3.5" />
              Import
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Import mirror ghosts</DialogTitle>
              <DialogDescription>
                Imports every member of the selected Discord guild as a mirror
                ghost. Existing ghosts are preserved.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs uppercase tracking-wide text-zinc-500">
                  Discord guild
                </Label>
                <Select
                  value={importGuildId}
                  onValueChange={setImportGuildId}
                >
                  <SelectTrigger data-testid="mirror-import-guild-select">
                    <SelectValue placeholder="Pick guild" />
                  </SelectTrigger>
                  <SelectContent>
                    {guilds.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs uppercase tracking-wide text-zinc-500">
                  Max members (blank = all)
                </Label>
                <Input
                  data-testid="mirror-import-limit"
                  type="number"
                  min="1"
                  value={importLimit}
                  onChange={(e) => setImportLimit(e.target.value)}
                  placeholder="100"
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="ghost"
                onClick={() => setImportOpen(false)}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button
                data-testid="mirror-import-submit-btn"
                onClick={submitImport}
                disabled={submitting || !importGuildId}
                className="gap-2"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Import
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Button
          data-testid="mirror-ghosts-resolve-btn"
          size="sm"
          variant="outline"
          disabled={submitting}
          onClick={resolveStale}
          className="gap-2"
        >
          {submitting ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Wand2 className="h-3.5 w-3.5" />
          )}
          Resolve stale mentions
        </Button>
        <Button
          data-testid="mirror-ghosts-refresh-btn"
          size="sm"
          variant="outline"
          onClick={reload}
          className="gap-2"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
        <Button
          data-testid="mirror-ghosts-clear-btn"
          size="sm"
          variant="outline"
          onClick={clearGhosts}
          className="gap-2 border-rose-900/50 text-rose-300 hover:bg-rose-950/50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </Button>
      </div>

      <div className="rounded-lg border border-zinc-800 bg-zinc-900/40">
        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-left text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-xs uppercase tracking-wide text-zinc-500">
                <th className="w-1/3 py-2 pr-3 pl-4 font-medium">Ghost</th>
                <th className="w-1/4 py-2 pr-3 font-medium">Nickname override</th>
                <th className="w-20 py-2 pr-3 font-medium">Type</th>
                <th className="w-1/4 py-2 pr-3 font-medium">Source guild</th>
                <th className="w-12 py-2 pr-1" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-zinc-500">
                    Loading…
                  </td>
                </tr>
              ) : ghosts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-zinc-500">
                    No ghosts. Import some, or wait for live messages to auto-create them.
                  </td>
                </tr>
              ) : (
                ghosts.map((g) => (
                  <GhostRow
                    key={g.id}
                    ghost={g}
                    onPatch={patchGhost}
                    onDelete={deleteGhost}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
