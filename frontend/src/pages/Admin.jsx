import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, BarChart3, Cable, Ghost, Hash, Mail, MessagesSquare, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import UsersTab from "@/components/admin/UsersTab";
import ChannelsTab from "@/components/admin/ChannelsTab";
import InvitesTab from "@/components/admin/InvitesTab";
import GhostsTab from "@/components/admin/GhostsTab";
import StatsTab from "@/components/admin/StatsTab";
import AuditTab from "@/components/admin/AuditTab";
import DiscordTab from "@/components/admin/DiscordTab";
import { toast } from "sonner";

const TABS = [
  { id: "users", label: "Users", icon: Users },
  { id: "channels", label: "Channels", icon: Hash },
  { id: "invites", label: "Invites", icon: Mail },
  { id: "ghosts", label: "Ghosts", icon: Ghost },
  { id: "stats", label: "Stats", icon: BarChart3 },
  { id: "audit", label: "Audit", icon: MessagesSquare },
  { id: "discord", label: "Discord", icon: Cable },
];

export default function Admin() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState("users");

  useEffect(() => {
    if (loading) return;
    if (!user) {
      navigate("/", { replace: true });
      return;
    }
    if (user.role !== "admin") {
      toast.error("Admin only.");
      navigate("/chat", { replace: true });
    }
  }, [user, loading, navigate]);

  const isAdmin = useMemo(() => user?.role === "admin", [user]);

  if (loading || !user || !isAdmin) {
    return (
      <div className="flex h-screen items-center justify-center bg-neutral-950 text-sm text-neutral-400">
        Loading…
      </div>
    );
  }

  return (
    <div
      data-testid="admin-page"
      className="flex h-screen w-full flex-col bg-neutral-950 text-neutral-50"
      style={{ fontFamily: "'IBM Plex Sans', sans-serif" }}
    >
      <header className="flex items-center justify-between border-b border-neutral-800 bg-neutral-900 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Button
            data-testid="admin-back-btn"
            variant="ghost"
            size="sm"
            onClick={() => navigate("/chat")}
            className="h-9 gap-2 text-neutral-300 hover:bg-neutral-800 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Back to chat</span>
          </Button>
          <div className="h-5 w-px bg-neutral-800" />
          <h1
            className="text-lg font-bold tracking-tight"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            Admin
          </h1>
        </div>
        <div className="text-xs text-neutral-500">
          Signed in as <span className="text-neutral-200">{user.username}</span>
        </div>
      </header>

      <nav
        data-testid="admin-tabs"
        className="flex gap-1 overflow-x-auto border-b border-neutral-800 bg-neutral-950 px-2 sm:px-4"
      >
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`admin-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`relative flex items-center gap-2 px-4 py-3 text-sm font-medium transition-colors ${
                active
                  ? "text-white"
                  : "text-neutral-500 hover:text-neutral-200"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
              {active && (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-indigo-400" />
              )}
            </button>
          );
        })}
      </nav>

      <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-4 sm:px-6">
        {tab === "users" && <UsersTab />}
        {tab === "channels" && <ChannelsTab />}
        {tab === "invites" && <InvitesTab />}
        {tab === "ghosts" && <GhostsTab />}
        {tab === "stats" && <StatsTab />}
        {tab === "audit" && <AuditTab />}
        {tab === "discord" && <DiscordTab />}
      </main>
    </div>
  );
}
