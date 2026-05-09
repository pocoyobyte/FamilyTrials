import React, { useState } from "react";
import { Ban, CheckCircle2, Loader2, MicOff, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { toast } from "sonner";

const STATUS_OPTIONS = ["online", "idle", "dnd", "invisible"];

export default function BatchActionBar({ selectedIds, onClear, onApplied, onRemoved }) {
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [statusValue, setStatusValue] = useState("");

  if (!selectedIds.length) return null;

  const apply = async (patch, label) => {
    setBusy(true);
    try {
      const { data } = await api.post("/users/batch", {
        user_ids: selectedIds,
        patch,
      });
      onApplied(data.results);
      toast.success(`${label} (${data.updated} updated${data.skipped ? `, ${data.skipped} skipped` : ""})`);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Batch failed");
    } finally {
      setBusy(false);
    }
  };

  const removeAll = async () => {
    setBusy(true);
    let removed = [];
    try {
      for (const id of selectedIds) {
        try {
          await api.delete(`/users/${id}`);
          removed.push(id);
        } catch {
          // ignore (e.g. Hero protection)
        }
      }
      onRemoved(removed);
      toast.success(`Removed ${removed.length}`);
    } finally {
      setBusy(false);
      setConfirmRemove(false);
    }
  };

  return (
    <div
      data-testid="admin-batch-bar"
      className="sticky bottom-3 z-10 mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 backdrop-blur-md"
    >
      <span className="text-sm font-medium text-indigo-100">
        {selectedIds.length} selected
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="admin-batch-ban"
          disabled={busy}
          onClick={() => apply({ is_banned: true }, "Banned")}
          className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2.5 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/25"
        >
          <Ban className="h-3.5 w-3.5" /> Ban
        </button>
        <button
          type="button"
          data-testid="admin-batch-unban"
          disabled={busy}
          onClick={() => apply({ is_banned: false }, "Unbanned")}
          className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
        >
          <CheckCircle2 className="h-3.5 w-3.5" /> Unban
        </button>
        <button
          type="button"
          data-testid="admin-batch-mute"
          disabled={busy}
          onClick={() => apply({ is_muted: true }, "Muted")}
          className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
        >
          <MicOff className="h-3.5 w-3.5" /> Mute
        </button>
        <button
          type="button"
          data-testid="admin-batch-unmute"
          disabled={busy}
          onClick={() => apply({ is_muted: false }, "Unmuted")}
          className="inline-flex items-center gap-1 rounded-md bg-neutral-800 px-2.5 py-1.5 text-xs font-medium text-neutral-200 hover:bg-neutral-700"
        >
          Unmute
        </button>
        <select
          data-testid="admin-batch-status"
          value={statusValue}
          onChange={(e) => {
            const v = e.target.value;
            setStatusValue(v);
            if (v) apply({ status: v }, `Status → ${v}`).then(() => setStatusValue(""));
          }}
          disabled={busy}
          className="h-8 rounded-md border border-neutral-700 bg-neutral-900 px-2 text-xs text-neutral-200"
        >
          <option value="">Set status…</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {!confirmRemove ? (
          <button
            type="button"
            data-testid="admin-batch-remove"
            disabled={busy}
            onClick={() => setConfirmRemove(true)}
            className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2.5 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/25"
          >
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/15 px-2 py-1 text-xs">
            <span className="text-red-200">Remove all?</span>
            <button
              type="button"
              data-testid="admin-batch-remove-confirm"
              onClick={removeAll}
              disabled={busy}
              className="rounded bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-400"
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : "Yes"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmRemove(false)}
              className="rounded p-0.5 text-neutral-200 hover:bg-neutral-800"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        )}
        <button
          type="button"
          data-testid="admin-batch-clear"
          onClick={onClear}
          disabled={busy}
          className="ml-1 rounded-md p-1 text-neutral-300 hover:bg-neutral-800 hover:text-white"
          aria-label="clear selection"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
