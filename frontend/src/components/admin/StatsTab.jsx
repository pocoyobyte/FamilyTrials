import React, { useEffect, useState } from "react";
import { Save, RotateCcw } from "lucide-react";
import { api } from "@/lib/api";
import { toast } from "sonner";

/**
 * Admin Stats tab — controls the (possibly faked) online and total-member
 * numbers shown to all users. Live preview at the top compares the real
 * counts to the visible counts so the admin can see the deception live.
 */
export default function StatsTab() {
  const [snapshot, setSnapshot] = useState(null);
  const [onlineInput, setOnlineInput] = useState("");
  const [totalInput, setTotalInput] = useState("");
  const [saving, setSaving] = useState(false);

  const refresh = async () => {
    try {
      const { data } = await api.get("/settings/public");
      setSnapshot(data);
      setOnlineInput(
        data.online_count_override == null ? "" : String(data.online_count_override),
      );
      setTotalInput(
        data.total_members_count_override == null
          ? ""
          : String(data.total_members_count_override),
      );
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not load stats");
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const saveOnline = async () => {
    setSaving(true);
    try {
      const body = onlineInput.trim()
        ? { online_count_override: Number(onlineInput) }
        : { clear_online: true };
      const { data } = await api.patch("/settings", body);
      setSnapshot(data);
      toast.success("Online count saved");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const saveTotal = async () => {
    setSaving(true);
    try {
      const body = totalInput.trim()
        ? { total_members_count_override: Number(totalInput) }
        : { clear_total: true };
      const { data } = await api.patch("/settings", body);
      setSnapshot(data);
      toast.success("Total members count saved");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const resetOnline = async () => {
    setOnlineInput("");
    setSaving(true);
    try {
      const { data } = await api.patch("/settings", { clear_online: true });
      setSnapshot(data);
      toast.success("Online override cleared");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Reset failed");
    } finally {
      setSaving(false);
    }
  };

  const resetTotal = async () => {
    setTotalInput("");
    setSaving(true);
    try {
      const { data } = await api.patch("/settings", { clear_total: true });
      setSnapshot(data);
      toast.success("Total override cleared");
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Reset failed");
    } finally {
      setSaving(false);
    }
  };

  if (!snapshot) {
    return (
      <div className="text-sm text-neutral-500">Loading…</div>
    );
  }

  return (
    <div data-testid="stats-tab" className="mx-auto max-w-3xl space-y-6">
      <section
        data-testid="stats-preview"
        className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5"
      >
        <h2
          className="text-base font-semibold text-neutral-100"
          style={{ fontFamily: "'Manrope', sans-serif" }}
        >
          Live preview
        </h2>
        <p className="mt-1 text-xs text-neutral-500">
          What every connected user sees right now.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Online
            </div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-neutral-100">
                Real: {snapshot.online_count_real}
              </span>
            </div>
            <div className="mt-1 text-sm text-amber-300" data-testid="stats-visible-online">
              Visible: {snapshot.online_count}
              {snapshot.online_count_override != null && (
                <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-200">
                  faked
                </span>
              )}
            </div>
          </div>
          <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 px-4 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
              Total members
            </div>
            <div className="mt-1 text-2xl font-bold text-neutral-100">
              Real: {snapshot.total_members_count_real}
            </div>
            <div className="mt-1 text-sm text-amber-300" data-testid="stats-visible-total">
              Visible: {snapshot.total_members_count}
              {snapshot.total_members_count_override != null && (
                <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-amber-200">
                  faked
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
        <h3 className="text-sm font-semibold text-neutral-100">
          Online count override
        </h3>
        <p className="mt-1 text-xs text-neutral-500">
          Leave blank to use the real number.
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            data-testid="stats-online-input"
            type="number"
            min="0"
            max="100000"
            value={onlineInput}
            onChange={(e) => setOnlineInput(e.target.value)}
            placeholder="real"
            className="w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-500/60 focus:outline-none sm:w-40"
          />
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="stats-online-save"
              onClick={saveOnline}
              disabled={saving}
              className="cursor-pointer flex items-center gap-2 rounded-md bg-indigo-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
            >
              <Save className="h-4 w-4" /> Save
            </button>
            <button
              type="button"
              data-testid="stats-online-reset"
              onClick={resetOnline}
              disabled={saving}
              className="cursor-pointer flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" /> Reset
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-5">
        <h3 className="text-sm font-semibold text-neutral-100">
          Total members count override
        </h3>
        <p className="mt-1 text-xs text-neutral-500">
          Leave blank to use the real number (real users + persistent ghosts).
        </p>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            data-testid="stats-total-input"
            type="number"
            min="0"
            max="100000"
            value={totalInput}
            onChange={(e) => setTotalInput(e.target.value)}
            placeholder="real"
            className="w-full rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-indigo-500/60 focus:outline-none sm:w-40"
          />
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="stats-total-save"
              onClick={saveTotal}
              disabled={saving}
              className="cursor-pointer flex items-center gap-2 rounded-md bg-indigo-500 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-400 disabled:opacity-50"
            >
              <Save className="h-4 w-4" /> Save
            </button>
            <button
              type="button"
              data-testid="stats-total-reset"
              onClick={resetTotal}
              disabled={saving}
              className="cursor-pointer flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" /> Reset
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
