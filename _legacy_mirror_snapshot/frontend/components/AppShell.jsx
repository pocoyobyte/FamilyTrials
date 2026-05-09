import React, { useEffect, useState, useCallback } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { KeyRound, Server, LogOut, Plug, Users, Hash, Radio, Settings } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { StatusIndicator } from "./StatusIndicator";

const NAV = [
  { to: "/dashboard/token", label: "TOKEN", icon: KeyRound, testid: "nav-token" },
  { to: "/dashboard/guilds", label: "GUILDS", icon: Server, testid: "nav-guilds" },
  { to: "/dashboard/ghosts", label: "GHOSTS", icon: Users, testid: "nav-ghosts" },
  { to: "/dashboard/channels", label: "CHANNELS", icon: Hash, testid: "nav-channels" },
  { to: "/dashboard/live", label: "LIVE", icon: Radio, testid: "nav-live" },
  { to: "/dashboard/settings", label: "SETTINGS", icon: Settings, testid: "nav-settings" },
];

export const AppShell = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [status, setStatus] = useState({ is_set: false, connected: false, user: null });
  const [loadingStatus, setLoadingStatus] = useState(true);

  const fetchStatus = useCallback(async () => {
    try {
      const { data } = await api.get("/discord/token/status");
      setStatus(data);
    } catch {
      setStatus({ is_set: false, connected: false, user: null });
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
    const id = setInterval(fetchStatus, 8000);
    return () => clearInterval(id);
  }, [fetchStatus, location.pathname]);

  const state = loadingStatus
    ? "connecting"
    : status.connected
    ? "connected"
    : status.is_set
    ? "connecting"
    : "idle";

  return (
    <div className="min-h-screen h-screen bg-zinc-950 text-zinc-50 flex">
      {/* Sidebar */}
      <aside
        className="w-16 md:w-64 border-r border-zinc-800 bg-zinc-950 flex flex-col gap-6 p-4 md:p-6 shrink-0"
        data-testid="app-sidebar"
      >
        <Link to="/dashboard" className="flex items-center gap-2" data-testid="sidebar-logo">
          <Plug size={18} strokeWidth={1.5} className="text-emerald-500" />
          <span className="hidden md:inline font-mono text-sm tracking-[0.25em] uppercase text-zinc-100">
            GHOST<span className="text-emerald-500">.</span>MIRROR
          </span>
        </Link>

        <div className="hidden md:block h-px bg-zinc-800" />

        <nav className="flex flex-col gap-1">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              data-testid={item.testid}
              className={({ isActive }) =>
                [
                  "flex items-center gap-3 px-3 py-2 font-mono text-xs uppercase tracking-widest transition-colors",
                  isActive
                    ? "bg-zinc-900 text-zinc-50 border-l-2 border-emerald-500"
                    : "text-zinc-500 hover:text-zinc-100 border-l-2 border-transparent",
                ].join(" ")
              }
            >
              <item.icon size={16} strokeWidth={1.5} />
              <span className="hidden md:inline">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto flex flex-col gap-3">
          <div className="hidden md:block">
            <p className="font-mono text-[10px] tracking-[0.25em] text-zinc-600 uppercase mb-1">
              Operator
            </p>
            <p className="font-mono text-xs text-zinc-300" data-testid="sidebar-username">
              {user?.username || "—"}
            </p>
          </div>
          <button
            onClick={logout}
            data-testid="logout-button"
            className="flex items-center gap-2 px-3 py-2 font-mono text-xs uppercase tracking-widest text-zinc-500 hover:text-rose-500 transition-colors"
          >
            <LogOut size={14} strokeWidth={1.5} />
            <span className="hidden md:inline">LOGOUT</span>
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <header className="h-16 border-b border-zinc-800 bg-zinc-950 flex items-center px-6 lg:px-8 justify-between shrink-0">
          <div className="flex items-baseline gap-4">
            <h1
              className="font-mono text-sm tracking-[0.3em] uppercase text-zinc-300"
              data-testid="topbar-title"
            >
              ADMIN <span className="text-zinc-600">/</span>{" "}
              <span className="text-zinc-100">{location.pathname.split("/").pop().toUpperCase() || "DASHBOARD"}</span>
            </h1>
          </div>
          <div className="flex items-center gap-6">
            {status.user?.avatar_url && (
              <img
                src={status.user.avatar_url}
                alt=""
                className="w-7 h-7 border border-zinc-800"
                data-testid="topbar-self-avatar"
              />
            )}
            {status.user?.username && (
              <span className="font-mono text-xs text-zinc-400" data-testid="topbar-self-username">
                {status.user.username}
              </span>
            )}
            <StatusIndicator state={state} />
          </div>
        </header>

        <main className="p-6 lg:p-8 overflow-y-auto flex-1 bg-zinc-950" data-testid="app-main">
          <Outlet context={{ status, refreshStatus: fetchStatus }} />
        </main>
      </div>
    </div>
  );
};
