import React, { useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Pencil, Check, X, Dice5, Ghost as GhostIcon, Eye, EyeOff } from "lucide-react";
import { api } from "@/lib/api";
import { toast } from "sonner";
import Avatar from "@/components/chat/Avatar";
import AdminAvatarUploader from "@/components/admin/AdminAvatarUploader";

const STATUS_CHOICES = ["online", "idle", "dnd", "invisible"];
const ADJECTIVES = [
  "silent", "crimson", "amber", "azure", "verdant", "frosty", "swift",
  "lonely", "drifting", "cobalt", "humble", "midnight", "silver", "gentle",
  "wild", "noble", "twilight", "scarlet", "stormy", "rusted", "wandering",
];
const NOUNS = [
  "owl", "lake", "wolf", "fern", "sparrow", "river", "cinder", "moth",
  "ember", "stone", "pine", "harbor", "fox", "hawk", "willow", "horizon",
  "dusk", "vale", "iris", "raven", "shore", "thorn",
];

function rand(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function suggestUsername() {
  const sfx = String(Math.floor(Math.random() * 1000)).padStart(3, "0");
  return `${rand(ADJECTIVES)}_${rand(NOUNS)}_${sfx}`;
}

function GhostRow({ ghost, onPatch, onDelete, onRefresh }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ ...ghost });
  const [busy, setBusy] = useState(false);

  const start = () => {
    setDraft({ ...ghost });
    setEditing(true);
  };
  const cancel = () => setEditing(false);

  const save = async () => {
    setBusy(true);
    try {
      const patch = {};
      if (draft.username !== ghost.username) patch.username = draft.username;
      if (draft.status !== ghost.status) patch.status = draft.status;
      if ((draft.bio || "") !== (ghost.bio || "")) patch.bio = draft.bio;
      if ((draft.avatar_letter || "") !== (ghost.avatar_letter || ""))
        patch.avatar_letter = draft.avatar_letter;
      if (Object.keys(patch).length === 0) {
        setEditing(false);
        return;
      }
      await onPatch(ghost.id, patch);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  const toggleVisible = async () => {
    setBusy(true);
    try {
      await onPatch(ghost.id, { ghost_visible_online: !ghost.ghost_visible_online });
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr
      data-testid="ghost-row"
      data-ghost-id={ghost.id}
      data-username={ghost.username}
      className="border-b border-neutral-800 last:border-b-0"
    >
      <td className="py-2 pl-3">
        <div className="flex flex-col items-start gap-1.5">
          <Avatar
            letter={ghost.avatar_letter}
            color={ghost.avatar_color}
            url={ghost.avatar_url}
            size="sm"
          />
          {editing && (
            <AdminAvatarUploader
              userId={ghost.id}
              hasAvatar={!!ghost.avatar_url}
              onUpdated={() => onRefresh?.()}
              size="xs"
            />
          )}
        </div>
      </td>
      <td className="py-2 px-2">
        {editing ? (
          <input
            data-testid="ghost-row-username-input"
            value={draft.username}
            onChange={(e) => setDraft((d) => ({ ...d, username: e.target.value }))}
            className="w-32 rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
          />
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm text-neutral-100">
              {ghost.username}
            </span>
            <span className="text-[10px] text-neutral-600">#{ghost.tag}</span>
          </div>
        )}
      </td>
      <td className="py-2 px-2">
        {editing ? (
          <select
            data-testid="ghost-row-status-select"
            value={draft.status}
            onChange={(e) => setDraft((d) => ({ ...d, status: e.target.value }))}
            className="rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
          >
            {STATUS_CHOICES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-xs uppercase tracking-wider text-neutral-400">
            {ghost.status}
          </span>
        )}
      </td>
      <td className="py-2 px-2">
        <button
          type="button"
          data-testid="ghost-row-visibility-toggle"
          onClick={toggleVisible}
          disabled={busy}
          className={`cursor-pointer flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
            ghost.ghost_visible_online
              ? "bg-green-500/15 text-green-300 hover:bg-green-500/25"
              : "bg-neutral-800 text-neutral-400 hover:bg-neutral-700"
          }`}
        >
          {ghost.ghost_visible_online ? (
            <>
              <Eye className="h-3 w-3" /> visible
            </>
          ) : (
            <>
              <EyeOff className="h-3 w-3" /> hidden
            </>
          )}
        </button>
      </td>
      <td className="py-2 px-2">
        {editing ? (
          <input
            data-testid="ghost-row-bio-input"
            value={draft.bio || ""}
            onChange={(e) => setDraft((d) => ({ ...d, bio: e.target.value }))}
            placeholder="bio"
            className="w-full max-w-[16rem] rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
          />
        ) : (
          <span className="line-clamp-1 max-w-[16rem] text-xs text-neutral-500">
            {ghost.bio || <span className="text-neutral-700">—</span>}
          </span>
        )}
      </td>
      <td className="py-2 pr-3">
        <div className="flex items-center justify-end gap-1">
          {editing ? (
            <>
              <button
                type="button"
                data-testid="ghost-row-save"
                onClick={save}
                disabled={busy}
                className="cursor-pointer rounded-md bg-indigo-500/20 p-1.5 text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="ghost-row-cancel"
                onClick={cancel}
                disabled={busy}
                className="cursor-pointer rounded-md bg-neutral-800 p-1.5 text-neutral-300 hover:bg-neutral-700 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="ghost-row-edit"
                onClick={start}
                className="cursor-pointer rounded-md bg-neutral-800 p-1.5 text-neutral-300 hover:bg-neutral-700"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="ghost-row-delete"
                onClick={() => onDelete(ghost.id)}
                className="cursor-pointer rounded-md bg-red-500/15 p-1.5 text-red-300 hover:bg-red-500/25"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

export default function GhostsTab() {
  const [ghosts, setGhosts] = useState([]);
  const [loading, setLoading] = useState(true);
  // Inline create form
  const [newName, setNewName] = useState("");
  const [newStatus, setNewStatus] = useState("online");
  const [newVisible, setNewVisible] = useState(true);
  const [newBio, setNewBio] = useState("");
  const [creating, setCreating] = useState(false);
  // Bulk
  const [bulkN, setBulkN] = useState(10);
  const [bulkUsernames, setBulkUsernames] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/ghosts");
      setGhosts(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load ghosts");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const createOne = async (e) => {
    e?.preventDefault?.();
    if (!newName.trim()) {
      toast.error("Username required");
      return;
    }
    setCreating(true);
    try {
      await api.post("/ghosts", {
        username: newName.trim(),
        status: newStatus,
        ghost_visible_online: newVisible,
        bio: newBio.trim() || undefined,
      });
      toast.success(`Ghost ${newName} created`);
      setNewName("");
      setNewBio("");
      await refresh();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Create failed");
    } finally {
      setCreating(false);
    }
  };

  const patchOne = async (id, patch) => {
    try {
      await api.patch(`/ghosts/${id}`, patch);
      toast.success("Saved");
      await refresh();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Save failed");
    }
  };

  const deleteOne = async (id) => {
    try {
      await api.delete(`/ghosts/${id}`);
      toast.success("Ghost removed");
      setGhosts((prev) => prev.filter((g) => g.id !== id));
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Delete failed");
    }
  };

  const bulkRandom = async () => {
    const n = Number(bulkN);
    if (!Number.isFinite(n) || n <= 0) {
      toast.error("Enter a positive count");
      return;
    }
    if (n > 200) {
      toast.error("Max 200 per batch");
      return;
    }
    setBulkBusy(true);
    try {
      const { data } = await api.post("/ghosts/bulk", {
        count: n,
        visible_online: true,
      });
      toast.success(`Created ${data.created.length} ghosts`);
      await refresh();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Bulk failed");
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkFromList = async () => {
    const usernames = bulkUsernames
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (usernames.length === 0) {
      toast.error("Paste at least one username");
      return;
    }
    setBulkBusy(true);
    try {
      const { data } = await api.post("/ghosts/bulk", {
        usernames,
        visible_online: true,
      });
      const okN = data.created.length;
      const errN = (data.errors || []).length;
      if (errN > 0) {
        toast.message(`Created ${okN}, skipped ${errN}`, {
          description: data.errors.map((e) => `${e.username}: ${e.reason}`).join("\n"),
        });
      } else {
        toast.success(`Created ${okN} ghosts`);
      }
      setBulkUsernames("");
      await refresh();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Bulk failed");
    } finally {
      setBulkBusy(false);
    }
  };

  const visibleN = useMemo(
    () => ghosts.filter((g) => g.ghost_visible_online).length,
    [ghosts],
  );

  return (
    <div data-testid="ghosts-tab" className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-3">
        <GhostIcon className="h-5 w-5 text-fuchsia-300" />
        <h2
          className="text-lg font-bold text-neutral-100"
          style={{ fontFamily: "'Manrope', sans-serif" }}
        >
          Ghosts
        </h2>
        <span className="text-xs text-neutral-500" data-testid="ghosts-count">
          {ghosts.length} total · {visibleN} visible
        </span>
      </div>

      <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
        <h3 className="text-sm font-semibold text-neutral-100">Create a ghost</h3>
        <form
          onSubmit={createOne}
          data-testid="ghost-create-form"
          className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-12"
        >
          <div className="sm:col-span-4">
            <div className="flex items-center gap-1">
              <input
                data-testid="ghost-create-username"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="username"
                className="w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
              />
              <button
                type="button"
                data-testid="ghost-create-suggest"
                aria-label="suggest username"
                onClick={() => setNewName(suggestUsername())}
                className="cursor-pointer rounded-md border border-neutral-800 bg-neutral-950 p-2 text-neutral-400 hover:text-neutral-200"
              >
                <Dice5 className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="sm:col-span-2">
            <select
              data-testid="ghost-create-status"
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value)}
              className="w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            >
              {STATUS_CHOICES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <input
              data-testid="ghost-create-bio"
              value={newBio}
              onChange={(e) => setNewBio(e.target.value)}
              placeholder="bio (optional)"
              className="w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            />
          </div>
          <label className="flex items-center gap-2 sm:col-span-2 text-xs text-neutral-300">
            <input
              type="checkbox"
              data-testid="ghost-create-visible"
              checked={newVisible}
              onChange={(e) => setNewVisible(e.target.checked)}
              className="h-4 w-4 cursor-pointer rounded border-neutral-700 bg-neutral-950"
            />
            visible online
          </label>
          <div className="sm:col-span-1">
            <button
              type="submit"
              data-testid="ghost-create-submit"
              disabled={creating}
              className="cursor-pointer flex h-full w-full items-center justify-center gap-1 rounded-md bg-indigo-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span className="sm:hidden">Add</span>
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
        <h3 className="text-sm font-semibold text-neutral-100">Bulk create</h3>
        <p className="mt-1 text-xs text-neutral-500">
          Generate random ghosts or paste a list (max 200 per batch).
        </p>
        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="text-xs text-neutral-400">Random ghosts</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                data-testid="ghosts-bulk-count"
                type="number"
                min="1"
                max="200"
                value={bulkN}
                onChange={(e) => setBulkN(e.target.value)}
                className="w-24 rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
              />
              <button
                type="button"
                data-testid="ghosts-bulk-random"
                onClick={bulkRandom}
                disabled={bulkBusy}
                className="cursor-pointer rounded-md bg-indigo-500 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
              >
                Generate
              </button>
            </div>
          </div>
          <div>
            <label className="text-xs text-neutral-400">From list (one per line)</label>
            <textarea
              data-testid="ghosts-bulk-usernames"
              value={bulkUsernames}
              onChange={(e) => setBulkUsernames(e.target.value)}
              rows={3}
              placeholder="alex&#10;maya&#10;jake"
              className="mt-1 w-full resize-y rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-100 focus:border-indigo-500/60 focus:outline-none"
            />
            <button
              type="button"
              data-testid="ghosts-bulk-from-list"
              onClick={bulkFromList}
              disabled={bulkBusy}
              className="mt-2 cursor-pointer rounded-md bg-indigo-500 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-400 disabled:opacity-50"
            >
              Create from list
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-neutral-800 bg-neutral-900/60">
        <div className="border-b border-neutral-800 px-5 py-3">
          <h3 className="text-sm font-semibold text-neutral-100">All ghosts</h3>
        </div>
        {loading ? (
          <div className="px-5 py-8 text-sm text-neutral-500">Loading…</div>
        ) : ghosts.length === 0 ? (
          <div className="px-5 py-8 text-sm text-neutral-500">
            No ghosts yet. Use the form above to add one.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                <tr className="border-b border-neutral-800">
                  <th className="py-2 pl-3"> </th>
                  <th className="py-2 px-2">Username</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Visibility</th>
                  <th className="py-2 px-2">Bio</th>
                  <th className="py-2 pr-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {ghosts.map((g) => (
                  <GhostRow
                    key={g.id}
                    ghost={g}
                    onPatch={patchOne}
                    onDelete={deleteOne}
                    onRefresh={refresh}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
