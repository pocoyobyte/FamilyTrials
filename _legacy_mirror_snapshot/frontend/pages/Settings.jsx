import React, { useEffect, useState } from "react";
import { Loader2, ToggleLeft, ToggleRight } from "lucide-react";
import { api } from "../lib/api";

export default function Settings() {
  const [autoCreate, setAutoCreate] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/settings");
        setAutoCreate(data.auto_create_ghosts);
      } catch {
        /* handled */
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const toggle = async () => {
    const next = !autoCreate;
    setSaving(true);
    try {
      const { data } = await api.patch("/settings", {
        auto_create_ghosts: next,
      });
      setAutoCreate(data.auto_create_ghosts);
    } catch {
      /* handled */
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 max-w-2xl">
      <div>
        <p className="font-mono text-xs tracking-[0.3em] uppercase text-zinc-500 mb-2">
          /MIRROR/SETTINGS
        </p>
        <h2 className="font-mono text-2xl tracking-tighter uppercase text-zinc-100">
          GLOBAL SETTINGS
        </h2>
      </div>

      <div
        className="border border-zinc-800 bg-zinc-900/30 p-5 flex flex-col gap-3"
        data-testid="auto-create-card"
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="font-mono text-sm text-zinc-100">AUTO-CREATE GHOSTS</p>
            <p className="font-sans text-sm text-zinc-500 mt-1 max-w-md">
              When ON, an unknown message author triggers a new ghost record on
              the fly so the message can be mirrored. When OFF, messages from
              unknown authors are silently dropped.
            </p>
          </div>
          <button
            onClick={toggle}
            disabled={loading || saving}
            data-testid="auto-create-toggle"
            className="flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-zinc-100 px-3 py-2 border border-zinc-800 hover:border-zinc-600 transition-colors disabled:opacity-50"
          >
            {loading || saving ? (
              <Loader2 size={16} className="animate-spin" />
            ) : autoCreate ? (
              <ToggleRight size={20} className="text-emerald-500" strokeWidth={1.5} />
            ) : (
              <ToggleLeft size={20} className="text-zinc-500" strokeWidth={1.5} />
            )}
            <span data-testid="auto-create-state">
              {autoCreate ? "ON" : "OFF"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
