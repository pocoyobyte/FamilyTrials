// SettingsPanel — mirror auto-create-ghosts toggle.
import React, { useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { api } from "@/lib/api";


export default function SettingsPanel() {
  const [auto, setAuto] = useState(true);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const { data } = await api.get("/discord/settings");
        setAuto(!!data?.auto_create_ghosts);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const onToggle = async (next) => {
    setPending(true);
    setAuto(next);
    try {
      await api.patch("/discord/settings", { auto_create_ghosts: next });
      toast.success(
        next ? "Auto-creation enabled." : "Auto-creation disabled.",
      );
    } catch (err) {
      setAuto(!next);
      toast.error(err?.response?.data?.detail || "Could not save");
    } finally {
      setPending(false);
    }
  };

  return (
    <div data-testid="mirror-settings-panel" className="max-w-xl space-y-4">
      <div className="rounded-lg border border-neutral-800 bg-neutral-900/40 p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-medium text-neutral-100">
              Auto-create mirror ghosts
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              When ON, an unknown Discord author posting a message in a linked
              channel automatically becomes a mirror ghost. When OFF, those
              messages are silently dropped (counted in <em>drops · empty</em>).
              Mention placeholders still resolve users on demand regardless of
              this toggle.
            </p>
          </div>
          <Switch
            data-testid="mirror-settings-auto-toggle"
            checked={auto}
            disabled={loading || pending}
            onCheckedChange={onToggle}
          />
        </div>
      </div>
    </div>
  );
}
