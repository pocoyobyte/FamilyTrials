// DiscordTab — entrypoint for /admin "Discord Mirror" section.
//
// Modern-sleek treatment (Bug 18 pivot):
//   - HealthBar at top renders as soft stats cards (rounded-xl).
//   - Pill-style sub-tabs with an emerald-soft active pill — matches the
//     primary admin tab strip and the channel-switcher in chat for a
//     consistent navigation idiom across the whole app.
//   - Panel container uses subtle white-alpha border + bg-elevated/30 so
//     the surface reads as one card without a hard zinc line.
import React, { useState } from "react";
import {
  Cable,
  Link as LinkIcon,
  Ghost,
  Settings as SettingsIcon,
} from "lucide-react";
import HealthBar from "@/components/admin/discord/HealthBar";
import TokenPanel from "@/components/admin/discord/TokenPanel";
import LinksPanel from "@/components/admin/discord/LinksPanel";
import GhostsPanel from "@/components/admin/discord/GhostsPanel";
import SettingsPanel from "@/components/admin/discord/SettingsPanel";

const SUB_TABS = [
  { id: "token", label: "Token", icon: Cable },
  { id: "links", label: "Channel links", icon: LinkIcon },
  { id: "ghosts", label: "Mirror ghosts", icon: Ghost },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

export default function DiscordTab() {
  const [sub, setSub] = useState("token");

  return (
    <div data-testid="admin-discord-tab" className="space-y-5">
      <HealthBar />

      <div
        data-testid="mirror-subtabs"
        className="flex flex-wrap gap-1 rounded-lg border border-white/[0.06] bg-elevated/60 p-1"
      >
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = sub === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`mirror-subtab-${t.id}`}
              onClick={() => setSub(t.id)}
              className={`cursor-pointer flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors ${
                active
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-text-muted hover:bg-hover hover:text-text-primary"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="rounded-2xl border border-white/[0.06] bg-elevated/60 p-6 shadow-card-soft backdrop-blur">
        {sub === "token" && <TokenPanel />}
        {sub === "links" && <LinksPanel />}
        {sub === "ghosts" && <GhostsPanel />}
        {sub === "settings" && <SettingsPanel />}
      </div>
    </div>
  );
}
