// HealthBar — sticky observability strip atop the Discord Mirror tab.
// Polls /api/discord/health on a 10s interval while mounted. Five compact
// cells: gateway connect state, linked channels, mirror ghosts, dropped-
// message counters, server time. Read-only; no actions.
import React, { useEffect, useState } from "react";
import { Activity, Cable, Ghost, ShieldAlert } from "lucide-react";
import { api } from "@/lib/api";


function Cell({ icon: Icon, label, value, sub, ok }) {
  return (
    <div
      data-testid={`mirror-health-cell-${label.toLowerCase().replace(/\s+/g, "-")}`}
      className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-neutral-800 bg-neutral-900/60 px-3 py-2"
    >
      <Icon
        className={`h-4 w-4 shrink-0 ${
          ok === false ? "text-rose-400" : ok ? "text-emerald-400" : "text-neutral-400"
        }`}
      />
      <div className="min-w-0">
        <div className="truncate text-[11px] uppercase tracking-wide text-neutral-500">
          {label}
        </div>
        <div className="truncate text-sm font-medium text-neutral-100">
          {value}
        </div>
        {sub ? (
          <div className="truncate text-[11px] text-neutral-500">{sub}</div>
        ) : null}
      </div>
    </div>
  );
}

export default function HealthBar() {
  const [health, setHealth] = useState(null);

  useEffect(() => {
    let alive = true;
    let timer = null;
    const tick = async () => {
      try {
        const { data } = await api.get("/discord/health", {
          skipErrorToast: true,
        });
        if (alive) setHealth(data);
      } catch {
        // silent — banner falls back to "Disconnected" rendering below
      } finally {
        if (alive) timer = setTimeout(tick, 10_000);
      }
    };
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const gw = health?.gateway || { connected: false };
  const drops = health?.drops || { bot: 0, command: 0, empty: 0, head_failed: 0 };
  const dropsTotal =
    (drops.bot || 0) +
    (drops.command || 0) +
    (drops.empty || 0) +
    (drops.head_failed || 0);

  return (
    <div
      data-testid="mirror-health-bar"
      className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-4"
    >
      <Cell
        icon={Cable}
        label="Gateway"
        value={gw.connected ? `Connected as ${gw.username || "?"}` : "Disconnected"}
        ok={gw.connected}
        sub={gw.last_connect_at ? `set ${new Date(gw.last_connect_at).toLocaleString()}` : undefined}
      />
      <Cell
        icon={Activity}
        label="Linked channels"
        value={String(health?.links?.count ?? 0)}
        sub={
          health?.links?.items?.[0]?.last_message_at
            ? `last msg ${new Date(health.links.items[0].last_message_at).toLocaleTimeString()}`
            : undefined
        }
      />
      <Cell
        icon={Ghost}
        label="Mirror ghosts"
        value={String(health?.ghosts?.total ?? 0)}
        sub={
          health
            ? `${health.ghosts.auto_created} auto · ${health.ghosts.manual} manual`
            : undefined
        }
      />
      <Cell
        icon={ShieldAlert}
        label="Drops"
        value={String(dropsTotal)}
        sub={`bot ${drops.bot} · cmd ${drops.command} · empty ${drops.empty} · 4xx ${drops.head_failed}`}
      />
    </div>
  );
}
