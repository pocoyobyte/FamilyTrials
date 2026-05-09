import React, { useState } from "react";
import { Ban, CheckCircle2, Loader2, MicOff, Pencil, Trash2, X } from "lucide-react";
import Avatar from "@/components/chat/Avatar";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AVATAR_PALETTE, avatarBgClass } from "@/lib/colors";
import { api } from "@/lib/api";
import { toast } from "sonner";
import AdminAvatarUploader from "@/components/admin/AdminAvatarUploader";

const STATUS_DOTS = {
  online: "bg-green-500",
  idle: "bg-amber-500",
  dnd: "bg-red-500",
  invisible: "bg-neutral-500",
};

function StatusBadge({ status, online }) {
  if (!online) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
        <span className="h-2 w-2 rounded-full bg-neutral-700" />
        offline
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-neutral-300">
      <span className={`h-2 w-2 rounded-full ${STATUS_DOTS[status] || "bg-green-500"}`} />
      {status}
    </span>
  );
}

function FlagPill({ label, color }) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${color}`}
    >
      {label}
    </span>
  );
}

function InlineEditor({ user, onCancel, onSaved }) {
  const [username, setUsername] = useState(user.username);
  const [tag, setTag] = useState(user.tag || "");
  const [letter, setLetter] = useState(user.avatar_letter || "?");
  const [color, setColor] = useState(user.avatar_color || "indigo");
  const [statusVal, setStatusVal] = useState(user.status || "online");
  const [busy, setBusy] = useState(false);
  const [hasAvatar, setHasAvatar] = useState(!!user.avatar_url);

  const submit = async () => {
    setBusy(true);
    try {
      const { data } = await api.patch(`/users/${user.id}`, {
        username: username.trim(),
        tag: tag.trim().slice(0, 8),
        avatar_letter: (letter || "?").slice(0, 1).toUpperCase(),
        avatar_color: color,
        status: statusVal,
      });
      toast.success("Saved");
      onSaved(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr
      data-testid="admin-user-row-editor"
      data-user-id={user.id}
      className="border-t border-neutral-800 bg-neutral-950"
    >
      <td colSpan={6} className="px-3 py-3">
        <div className="grid gap-2 sm:grid-cols-[80px,1fr,1fr,1fr,1fr,auto,auto]">
          <Input
            data-testid="admin-user-edit-letter"
            value={letter}
            onChange={(e) => setLetter(e.target.value.slice(0, 1).toUpperCase())}
            maxLength={1}
            className="h-9 border-neutral-800 bg-neutral-900 text-center text-base font-bold text-neutral-50"
          />
          <Input
            data-testid="admin-user-edit-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="username"
            className="h-9 border-neutral-800 bg-neutral-900 text-sm text-neutral-50"
          />
          <Input
            data-testid="admin-user-edit-tag"
            value={tag}
            onChange={(e) => setTag(e.target.value)}
            placeholder="tag"
            maxLength={8}
            className="h-9 border-neutral-800 bg-neutral-900 text-sm text-neutral-50"
          />
          <select
            data-testid="admin-user-edit-status"
            value={statusVal}
            onChange={(e) => setStatusVal(e.target.value)}
            className="h-9 rounded-md border border-neutral-800 bg-neutral-900 px-2 text-sm text-neutral-50"
          >
            <option value="online">online</option>
            <option value="idle">idle</option>
            <option value="dnd">dnd</option>
            <option value="invisible">invisible</option>
          </select>
          <div className="flex flex-wrap items-center gap-1.5">
            {AVATAR_PALETTE.map((p) => (
              <button
                key={p.name}
                type="button"
                data-testid={`admin-user-edit-color-${p.name}`}
                onClick={() => setColor(p.name)}
                className={`h-6 w-6 rounded-full ${avatarBgClass(p.name)} ${
                  color === p.name ? "ring-2 ring-white ring-offset-1 ring-offset-neutral-950" : ""
                }`}
                aria-label={p.name}
              />
            ))}
          </div>
          <AdminAvatarUploader
            userId={user.id}
            hasAvatar={hasAvatar}
            onUpdated={(u) => {
              setHasAvatar(!!u?.avatar_url);
              onSaved?.(u);
            }}
          />
          <Button
            type="button"
            size="sm"
            data-testid="admin-user-edit-save"
            onClick={submit}
            disabled={busy}
            className="h-9 bg-indigo-500 text-xs hover:bg-indigo-400"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onCancel}
            className="h-9 text-xs text-neutral-400 hover:text-neutral-100"
          >
            Cancel
          </Button>
        </div>
      </td>
    </tr>
  );
}

export default function UserRow({ user, selected, onToggleSelect, onUpdated, onRemoved }) {
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [editing, setEditing] = useState(false);
  const isHero = user.username === "Hero";

  const apply = async (patch, label) => {
    setBusy(true);
    try {
      const { data } = await api.patch(`/users/${user.id}`, patch);
      onUpdated(data);
      if (label) toast.success(label);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not update");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.delete(`/users/${user.id}`);
      toast.success(`Removed ${user.username}`);
      onRemoved(user.id);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not remove");
      setConfirmRemove(false);
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <InlineEditor
        user={user}
        onCancel={() => setEditing(false)}
        onSaved={(u) => {
          onUpdated(u);
          setEditing(false);
        }}
      />
    );
  }

  return (
    <tr
      data-testid="admin-user-row"
      data-user-id={user.id}
      data-username={user.username}
      className="border-t border-neutral-800 hover:bg-neutral-800/40"
    >
      <td className="px-3 py-2.5">
        <input
          type="checkbox"
          data-testid="admin-user-select"
          checked={selected}
          onChange={onToggleSelect}
          className="h-4 w-4 cursor-pointer rounded border-neutral-700 bg-neutral-900 accent-indigo-500"
        />
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2.5">
          <Avatar
            letter={user.avatar_letter}
            color={user.avatar_color}
            size="sm"
            online={user.online}
          />
          <div className="min-w-0">
            <div className="truncate font-medium text-neutral-50">{user.username}</div>
            <div className="text-xs text-neutral-500">#{user.tag}</div>
          </div>
        </div>
      </td>
      <td className="px-3 py-2.5">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
            user.role === "admin"
              ? "bg-indigo-500/15 text-indigo-300"
              : "bg-neutral-800 text-neutral-400"
          }`}
        >
          {user.role}
        </span>
      </td>
      <td className="px-3 py-2.5">
        <StatusBadge status={user.status} online={user.online} />
      </td>
      <td className="px-3 py-2.5">
        <div className="flex flex-wrap gap-1">
          {user.is_banned && <FlagPill label="banned" color="bg-red-500/15 text-red-300" />}
          {user.is_muted && <FlagPill label="muted" color="bg-amber-500/15 text-amber-300" />}
          {!user.is_banned && !user.is_muted && (
            <span className="text-xs text-neutral-600">—</span>
          )}
        </div>
      </td>
      <td className="px-3 py-2.5 text-right">
        <div className="flex items-center justify-end gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="admin-user-toggle-ban"
            disabled={busy || isHero}
            onClick={() =>
              apply(
                { is_banned: !user.is_banned },
                user.is_banned ? "Unbanned" : "Banned",
              )
            }
            className={`h-8 px-2 text-xs ${
              user.is_banned
                ? "text-emerald-300 hover:bg-emerald-500/10"
                : "text-red-300 hover:bg-red-500/10"
            } ${isHero ? "opacity-30" : ""}`}
            title={isHero ? "Hero is protected" : ""}
          >
            {user.is_banned ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Ban className="h-3.5 w-3.5" />}
            <span className="ml-1 hidden sm:inline">{user.is_banned ? "Unban" : "Ban"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="admin-user-toggle-mute"
            disabled={busy}
            onClick={() =>
              apply(
                { is_muted: !user.is_muted },
                user.is_muted ? "Unmuted" : "Muted",
              )
            }
            className="h-8 px-2 text-xs text-amber-300 hover:bg-amber-500/10"
          >
            <MicOff className="h-3.5 w-3.5" />
            <span className="ml-1 hidden sm:inline">{user.is_muted ? "Unmute" : "Mute"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-testid="admin-user-edit"
            onClick={() => setEditing(true)}
            className="h-8 px-2 text-xs text-neutral-300 hover:bg-neutral-700/40"
          >
            <Pencil className="h-3.5 w-3.5" />
            <span className="ml-1 hidden sm:inline">Edit</span>
          </Button>
          {!isHero && !confirmRemove && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="admin-user-remove"
              onClick={() => setConfirmRemove(true)}
              className="h-8 px-2 text-xs text-red-300 hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="ml-1 hidden sm:inline">Remove</span>
            </Button>
          )}
          {confirmRemove && (
            <span className="ml-1 inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-1 text-xs">
              <span className="text-red-200">Sure?</span>
              <button
                type="button"
                data-testid="admin-user-remove-confirm"
                onClick={remove}
                disabled={busy}
                className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-400 disabled:opacity-60"
              >
                Yes
              </button>
              <button
                type="button"
                onClick={() => setConfirmRemove(false)}
                className="rounded p-1 text-neutral-300 hover:bg-neutral-800"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
      </td>
    </tr>
  );
}
