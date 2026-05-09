import React, { useCallback, useEffect, useState } from "react";
import { Hash, Loader2, Lock, Pencil, Trash2, Unlock, X, Eraser } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { toast } from "sonner";

function ChannelRow({ channel, onUpdated, onRemoved }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(channel.name);
  const [readonly, setReadonly] = useState(!!channel.is_readonly);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const isMain = channel.name === "Main";

  const save = async () => {
    setBusy(true);
    try {
      const { data } = await api.patch(`/channels/${channel.id}`, {
        name: name.trim(),
        is_readonly: readonly,
      });
      onUpdated(data);
      toast.success("Saved");
      setEditing(false);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const toggleReadonly = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.patch(`/channels/${channel.id}`, {
        is_readonly: !channel.is_readonly,
      });
      onUpdated(data);
      toast.success(`${data.is_readonly ? "Locked" : "Unlocked"} #${data.name}`);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not update");
    } finally {
      setBusy(false);
    }
  };

  const clear = async () => {
    setBusy(true);
    try {
      const { data } = await api.post(`/channels/${channel.id}/clear`);
      toast.success(`Cleared ${data.deleted} message(s)`);
      onUpdated({ ...channel, message_count: 0 });
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not clear");
    } finally {
      setBusy(false);
      setConfirmClear(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.delete(`/channels/${channel.id}`);
      toast.success(`Deleted #${channel.name}`);
      onRemoved(channel.id);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not delete");
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr
      data-testid="admin-channel-row"
      data-channel-name={channel.name}
      className="border-t border-neutral-800 hover:bg-neutral-800/40"
    >
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2">
          <Hash className="h-4 w-4 text-neutral-500" />
          {editing ? (
            <Input
              data-testid="admin-channel-edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={32}
              disabled={isMain}
              className="h-8 w-48 border-neutral-800 bg-neutral-900 text-sm text-neutral-50"
            />
          ) : (
            <span className="font-medium text-neutral-50">{channel.name}</span>
          )}
          {channel.is_readonly && !editing && (
            <Lock className="h-3.5 w-3.5 text-amber-400" />
          )}
          {isMain && (
            <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
              default
            </span>
          )}
        </div>
      </td>
      <td className="px-3 py-2.5">
        {editing ? (
          <Switch
            data-testid="admin-channel-edit-readonly"
            checked={readonly}
            onCheckedChange={setReadonly}
          />
        ) : (
          <button
            type="button"
            data-testid="admin-channel-toggle-readonly"
            onClick={toggleReadonly}
            disabled={busy}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs ${
              channel.is_readonly
                ? "bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
            }`}
          >
            {channel.is_readonly ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
            {channel.is_readonly ? "read-only" : "open"}
          </button>
        )}
      </td>
      <td className="px-3 py-2.5 text-xs text-neutral-500">
        {new Date(channel.created_at || Date.now()).toLocaleDateString()}
      </td>
      <td className="px-3 py-2.5 text-right">
        <div className="flex items-center justify-end gap-1">
          {editing ? (
            <>
              <Button
                size="sm"
                data-testid="admin-channel-save"
                onClick={save}
                disabled={busy || isMain}
                className="h-8 bg-indigo-500 text-xs hover:bg-indigo-400"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setName(channel.name);
                  setReadonly(!!channel.is_readonly);
                }}
                className="h-8 text-xs text-neutral-400"
              >
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                data-testid="admin-channel-edit"
                onClick={() => setEditing(true)}
                disabled={isMain}
                className="h-8 px-2 text-xs text-neutral-300 hover:bg-neutral-700/40"
                title={isMain ? "Main cannot be renamed" : ""}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span className="ml-1 hidden sm:inline">Rename</span>
              </Button>
              {!confirmClear ? (
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="admin-channel-clear"
                  onClick={() => setConfirmClear(true)}
                  className="h-8 px-2 text-xs text-amber-300 hover:bg-amber-500/10"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  <span className="ml-1 hidden sm:inline">Clear</span>
                </Button>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs">
                  <span className="text-amber-200">Clear messages?</span>
                  <button
                    type="button"
                    data-testid="admin-channel-clear-confirm"
                    onClick={clear}
                    disabled={busy}
                    className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-neutral-900 hover:bg-amber-400"
                  >
                    Yes
                  </button>
                  <button onClick={() => setConfirmClear(false)} className="rounded p-1 text-neutral-300 hover:bg-neutral-800">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
              {!isMain && !confirmDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="admin-channel-delete"
                  onClick={() => setConfirmDelete(true)}
                  className="h-8 px-2 text-xs text-red-300 hover:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="ml-1 hidden sm:inline">Delete</span>
                </Button>
              )}
              {confirmDelete && (
                <span className="inline-flex items-center gap-1 rounded-full border border-red-500/40 bg-red-500/10 px-2 py-1 text-xs">
                  <span className="text-red-200">Sure?</span>
                  <button
                    type="button"
                    data-testid="admin-channel-delete-confirm"
                    onClick={remove}
                    disabled={busy}
                    className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-400"
                  >
                    Yes
                  </button>
                  <button onClick={() => setConfirmDelete(false)} className="rounded p-1 text-neutral-300 hover:bg-neutral-800">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </>
          )}
        </div>
      </td>
    </tr>
  );
}

function CreateChannelForm({ onCreated }) {
  const [name, setName] = useState("");
  const [readonly, setReadonly] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const { data } = await api.post("/channels", {
        name: trimmed,
        is_readonly: readonly,
      });
      toast.success(`# ${data.name} created`);
      setName("");
      setReadonly(false);
      onCreated(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not create");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      data-testid="admin-channel-create-form"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3"
    >
      <Input
        data-testid="admin-channel-create-name"
        placeholder="new-channel-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        minLength={1}
        maxLength={32}
        className="h-9 flex-1 min-w-[220px] border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
      />
      <label className="flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-950 px-3 py-1.5 text-xs text-neutral-300">
        <span>Read-only</span>
        <Switch
          data-testid="admin-channel-create-readonly"
          checked={readonly}
          onCheckedChange={setReadonly}
        />
      </label>
      <Button
        type="submit"
        size="sm"
        data-testid="admin-channel-create-submit"
        disabled={busy}
        className="h-9 bg-indigo-500 text-xs hover:bg-indigo-400"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Create channel"}
      </Button>
    </form>
  );
}

export default function ChannelsTab() {
  const [channels, setChannels] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/channels");
      setChannels(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load channels");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div data-testid="admin-channels-tab" className="flex flex-col gap-3">
      <CreateChannelForm onCreated={(c) => setChannels((p) => [...p, c])} />

      <div className="overflow-x-auto rounded-lg border border-neutral-800 bg-neutral-900">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-neutral-800 text-xs uppercase tracking-wider text-neutral-500">
            <tr>
              <th className="px-3 py-2.5 text-left">Channel</th>
              <th className="px-3 py-2.5 text-left">Access</th>
              <th className="px-3 py-2.5 text-left">Created</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-neutral-500">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                </td>
              </tr>
            )}
            {!loading && channels.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-neutral-500">
                  No channels yet.
                </td>
              </tr>
            )}
            {!loading &&
              channels.map((c) => (
                <ChannelRow
                  key={c.id}
                  channel={c}
                  onUpdated={(u) =>
                    setChannels((prev) =>
                      prev.map((x) => (x.id === u.id ? { ...x, ...u } : x)),
                    )
                  }
                  onRemoved={(id) =>
                    setChannels((prev) => prev.filter((x) => x.id !== id))
                  }
                />
              ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
