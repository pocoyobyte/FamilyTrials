// DiscordTab — entrypoint for /admin "Discord Mirror" section.
// Sticky HealthBar at top, sub-tab navigation below (Token | Links | Ghosts | Settings).
import React, { useState } from "react";
import { Cable, Link as LinkIcon, Ghost, Settings as SettingsIcon } from "lucide-react";
import HealthBar from "@/components/admin/discord/HealthBar";
import TokenPanel from "@/components/admin/discord/TokenPanel";
import LinksPanel from "@/components/admin/discord/LinksPanel";
import GhostsPanel from "@/components/admin/discord/GhostsPanel";
import SettingsPanel from "@/components/admin/discord/SettingsPanel";


const SUB_TABS = [
  { id: "token", label: "Token", icon: Cable },
  { id: "links", label: "Channel Links", icon: LinkIcon },
  { id: "ghosts", label: "Mirror Ghosts", icon: Ghost },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];


export default function DiscordTab() {
  const [sub, setSub] = useState("token");

  return (
    <div data-testid="admin-discord-tab" className="space-y-4">
      <HealthBar />

      <div
        data-testid="mirror-subtabs"
        className="flex flex-wrap gap-1 rounded-md border border-neutral-800 bg-neutral-900/40 p-1"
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
              className={`flex items-center gap-2 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? "bg-indigo-500/15 text-indigo-200"
                  : "text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-200"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      <div className="rounded-lg border border-neutral-800 bg-neutral-900/30 p-4">
        {sub === "token" && <TokenPanel />}
        {sub === "links" && <LinksPanel />}
        {sub === "ghosts" && <GhostsPanel />}
        {sub === "settings" && <SettingsPanel />}
      </div>
    </div>
  );
}
