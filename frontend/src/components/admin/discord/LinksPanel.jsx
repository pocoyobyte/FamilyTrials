// LinksPanel — link an FT channel to a Discord channel + backfill.
//
// Operational flow:
//   1) Pick (or search) an FT channel on the left.
//   2) On the right, see current link state.
//      - If unlinked: Guild dropdown → Channel dropdown → "Link" submit.
//      - If linked: "Backfill last N" + "Unlink".
//   3) "Create new FT channel from Discord channel" — one-shot create+link.
import React, { useEffect, useMemo, useState } from "react";
import {
  Link as LinkIcon,
  Unlink,
  Loader2,
  Plus,
  Search,
  Hash,
  RefreshCw,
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


export default function LinksPanel() {
  const [ftChannels, setFtChannels] = useState([]);
  const [links, setLinks] = useState([]);
  const [search, setSearch] = useState("");
  const [selectedFtId, setSelectedFtId] = useState(null);
  const [guilds, setGuilds] = useState([]);
  const [guildsLoading, setGuildsLoading] = useState(false);
  const [pickedGuildId, setPickedGuildId] = useState("");
  const [discordChannels, setDiscordChannels] = useState([]);
  const [pickedDcId, setPickedDcId] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // create-from-discord dialog state
  const [createOpen, setCreateOpen] = useState(false);
  const [createGuildId, setCreateGuildId] = useState("");
  const [createDcChannels, setCreateDcChannels] = useState([]);
  const [createDcId, setCreateDcId] = useState("");
  const [createFtName, setCreateFtName] = useState("");

  const reloadAll = async () => {
    try {
      const [chRes, linkRes] = await Promise.all([
        api.get("/channels"),
        api.get("/discord/channels/links"),
      ]);
      setFtChannels(chRes.data || []);
      setLinks(linkRes.data || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    reloadAll();
  }, []);

  // Fetch guilds once when first needed (link form OR create dialog).
  const ensureGuilds = async () => {
    if (guilds.length || guildsLoading) return;
    setGuildsLoading(true);
    try {
      const { data } = await api.get("/discord/guilds");
      setGuilds(data || []);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load guilds");
    } finally {
      setGuildsLoading(false);
    }
  };

  // When user picks a guild for the link form, fetch its text channels.
  useEffect(() => {
    if (!pickedGuildId) {
      setDiscordChannels([]);
      setPickedDcId("");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get(
          `/discord/guilds/${pickedGuildId}/channels`,
        );
        if (!cancelled) {
          setDiscordChannels(data || []);
          setPickedDcId("");
        }
      } catch {
        if (!cancelled) {
          setDiscordChannels([]);
          setPickedDcId("");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pickedGuildId]);

  // For the create dialog, separate channel cache.
  useEffect(() => {
    if (!createGuildId) {
      setCreateDcChannels([]);
      setCreateDcId("");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get(
          `/discord/guilds/${createGuildId}/channels`,
        );
        if (!cancelled) {
          setCreateDcChannels(data || []);
          setCreateDcId("");
        }
      } catch {
        if (!cancelled) setCreateDcChannels([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [createGuildId]);

  const linkByFtId = useMemo(() => {
    const m = {};
    for (const l of links) m[l.ft_channel_id] = l;
    return m;
  }, [links]);

  const filteredFt = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ftChannels;
    return ftChannels.filter((c) => c.name.toLowerCase().includes(q));
  }, [ftChannels, search]);

  const selectedFt = useMemo(
    () => ftChannels.find((c) => c.id === selectedFtId) || null,
    [ftChannels, selectedFtId],
  );
  const selectedLink = selectedFt ? linkByFtId[selectedFt.id] : null;

  const submitLink = async () => {
    if (!selectedFt || !pickedGuildId || !pickedDcId) return;
    setSubmitting(true);
    try {
      await api.post(
        "/discord/channels/link",
        {
          ft_channel_id: selectedFt.id,
          discord_guild_id: pickedGuildId,
          discord_channel_id: pickedDcId,
        },
        { skipErrorToast: true },
      );
      toast.success("Linked.");
      setPickedGuildId("");
      setDiscordChannels([]);
      setPickedDcId("");
      await reloadAll();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Link failed");
    } finally {
      setSubmitting(false);
    }
  };

  const submitUnlink = async () => {
    if (!selectedFt) return;
    if (!window.confirm(`Unlink "${selectedFt.name}" from Discord?`)) return;
    setSubmitting(true);
    try {
      await api.post("/discord/channels/unlink", {
        ft_channel_id: selectedFt.id,
      });
      toast.success("Unlinked.");
      await reloadAll();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Unlink failed");
    } finally {
      setSubmitting(false);
    }
  };

  const submitBackfill = async (limit = 50) => {
    if (!selectedFt) return;
    setSubmitting(true);
    try {
      const { data } = await api.post(
        `/discord/channels/${selectedFt.id}/backfill?limit=${limit}`,
      );
      toast.success(`Backfilled ${data.backfilled} message(s).`);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Backfill failed");
    } finally {
      setSubmitting(false);
    }
  };

  const submitCreate = async () => {
    if (!createGuildId || !createDcId || !createFtName.trim()) return;
    setSubmitting(true);
    try {
      const { data } = await api.post(
        "/discord/channels/create-from-discord",
        {
          guild_id: createGuildId,
          channel_id: createDcId,
          ft_name: createFtName.trim(),
          is_readonly: true,
        },
        { skipErrorToast: true },
      );
      toast.success(`Channel "${data.ft_channel_name}" created and linked.`);
      setCreateOpen(false);
      setCreateGuildId("");
      setCreateDcChannels([]);
      setCreateDcId("");
      setCreateFtName("");
      await reloadAll();
      setSelectedFtId(data.ft_channel_id);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Create failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="mirror-links-panel" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-neutral-200">
          Channel Links
        </h3>
        <div className="flex items-center gap-2">
          <Button
            data-testid="mirror-links-refresh-btn"
            variant="outline"
            size="sm"
            onClick={reloadAll}
            className="gap-2"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Dialog
            open={createOpen}
            onOpenChange={(v) => {
              setCreateOpen(v);
              if (v) ensureGuilds();
            }}
          >
            <DialogTrigger asChild>
              <Button
                data-testid="mirror-links-create-btn"
                size="sm"
                className="gap-2"
              >
                <Plus className="h-3.5 w-3.5" />
                Create FT channel from Discord
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Create FT channel from Discord</DialogTitle>
                <DialogDescription>
                  Creates a new FT channel and links it to a Discord channel
                  in one step.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs uppercase tracking-wide text-neutral-500">
                    Discord guild
                  </Label>
                  <Select
                    value={createGuildId}
                    onValueChange={setCreateGuildId}
                  >
                    <SelectTrigger data-testid="mirror-create-guild-select">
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
                  <Label className="text-xs uppercase tracking-wide text-neutral-500">
                    Discord channel
                  </Label>
                  <Select
                    value={createDcId}
                    onValueChange={setCreateDcId}
                    disabled={!createGuildId}
                  >
                    <SelectTrigger data-testid="mirror-create-channel-select">
                      <SelectValue placeholder="Pick channel" />
                    </SelectTrigger>
                    <SelectContent>
                      {createDcChannels.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          # {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label
                    htmlFor="mirror-create-ft-name"
                    className="text-xs uppercase tracking-wide text-neutral-500"
                  >
                    FT channel name
                  </Label>
                  <Input
                    id="mirror-create-ft-name"
                    data-testid="mirror-create-name-input"
                    value={createFtName}
                    maxLength={64}
                    onChange={(e) => setCreateFtName(e.target.value)}
                    placeholder="discord-mirror-1"
                  />
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="ghost"
                  onClick={() => setCreateOpen(false)}
                  disabled={submitting}
                >
                  Cancel
                </Button>
                <Button
                  data-testid="mirror-create-submit-btn"
                  onClick={submitCreate}
                  disabled={
                    submitting ||
                    !createGuildId ||
                    !createDcId ||
                    !createFtName.trim()
                  }
                  className="gap-2"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Create + link
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_2fr]">
        {/* LEFT: FT channel list */}
        <div className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-900/40 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-500" />
            <Input
              data-testid="mirror-links-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search FT channels"
              className="pl-8"
            />
          </div>
          <div className="max-h-[460px] overflow-y-auto pr-1">
            {filteredFt.length === 0 ? (
              <div className="py-6 text-center text-xs text-neutral-500">
                No channels.
              </div>
            ) : (
              <ul className="space-y-1">
                {filteredFt.map((c) => {
                  const linked = !!linkByFtId[c.id];
                  const active = selectedFtId === c.id;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        data-testid={`mirror-links-ft-${c.id}`}
                        onClick={() => setSelectedFtId(c.id)}
                        className={`flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                          active
                            ? "border-indigo-500/50 bg-indigo-500/10 text-white"
                            : "border-transparent text-neutral-300 hover:bg-neutral-800/60"
                        }`}
                      >
                        <Hash className="h-3.5 w-3.5 text-neutral-500" />
                        <span className="truncate flex-1">{c.name}</span>
                        {linked && (
                          <span
                            className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase text-emerald-300"
                            title={linkByFtId[c.id].discord_channel_name}
                          >
                            linked
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {/* RIGHT: detail */}
        <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-4">
          {!selectedFt ? (
            <div className="text-center text-sm text-neutral-500">
              Select an FT channel on the left.
            </div>
          ) : selectedLink ? (
            <div className="space-y-4">
              <div>
                <div className="text-xs uppercase tracking-wide text-neutral-500">
                  Linked
                </div>
                <div className="mt-1 text-base font-medium text-neutral-100">
                  <Hash className="mr-1 inline h-4 w-4 text-neutral-500" />
                  {selectedFt.name}{" "}
                  <span className="text-neutral-500">↔</span>{" "}
                  <span className="text-emerald-300">
                    #{selectedLink.discord_channel_name}
                  </span>{" "}
                  <span className="text-xs text-neutral-500">
                    in {selectedLink.discord_guild_name}
                  </span>
                </div>
                {selectedLink.linked_at && (
                  <div className="mt-1 text-xs text-neutral-500">
                    since {new Date(selectedLink.linked_at).toLocaleString()}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  data-testid="mirror-link-backfill-btn"
                  size="sm"
                  variant="outline"
                  disabled={submitting}
                  onClick={() => submitBackfill(50)}
                  className="gap-2"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Backfill last 50
                </Button>
                <Button
                  data-testid="mirror-link-unlink-btn"
                  size="sm"
                  variant="outline"
                  disabled={submitting}
                  onClick={submitUnlink}
                  className="gap-2 border-rose-900/50 text-rose-300 hover:bg-rose-950/50"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Unlink
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="text-xs uppercase tracking-wide text-neutral-500">
                  Not linked
                </div>
                <div className="mt-1 text-base font-medium text-neutral-100">
                  <Hash className="mr-1 inline h-4 w-4 text-neutral-500" />
                  {selectedFt.name}
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs uppercase tracking-wide text-neutral-500">
                  Discord guild
                </Label>
                <Select
                  value={pickedGuildId}
                  onValueChange={setPickedGuildId}
                  onOpenChange={(open) => open && ensureGuilds()}
                >
                  <SelectTrigger data-testid="mirror-link-guild-select">
                    <SelectValue
                      placeholder={
                        guildsLoading ? "Loading…" : "Pick guild"
                      }
                    />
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
                <Label className="text-xs uppercase tracking-wide text-neutral-500">
                  Discord channel (text only)
                </Label>
                <Select
                  value={pickedDcId}
                  onValueChange={setPickedDcId}
                  disabled={!pickedGuildId}
                >
                  <SelectTrigger data-testid="mirror-link-channel-select">
                    <SelectValue placeholder="Pick channel" />
                  </SelectTrigger>
                  <SelectContent>
                    {discordChannels.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        # {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                data-testid="mirror-link-submit-btn"
                onClick={submitLink}
                disabled={submitting || !pickedGuildId || !pickedDcId}
                className="gap-2"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <LinkIcon className="h-4 w-4" />
                )}
                Link
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
