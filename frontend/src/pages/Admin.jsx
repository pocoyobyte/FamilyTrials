import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BarChart3,
  Cable,
  Ghost,
  Hash,
  Mail,
  MessagesSquare,
  Users,
} from "lucide-react";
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
  { id: "discord", label: "Discord Mirror", icon: Cable },
];

/**
 * Admin shell — modern-sleek dark aesthetic (Bug 18 pivot).
 *
 * Layout:
 *   - Top bar: back-to-chat affordance, brand mark, signed-in identity.
 *   - Pill-style tab strip with an emerald-soft active pill (matches the
 *     channel-switcher idiom in chat). Sentence-case labels.
 *   - The `<main>` owns the page scrollbar so the tab strip stays anchored
 *     while a long Users / Audit table scrolls beneath it.
 */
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
      <div className="flex h-screen items-center justify-center bg-base text-[13px] text-text-muted">
        Loading…
      </div>
    );
  }

  return (
    <div
      data-testid="admin-page"
      className="flex h-screen w-full flex-col bg-base text-text-primary"
    >
      <header className="flex items-center justify-between border-b border-white/[0.06] bg-elevated/60 px-4 py-3 backdrop-blur sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="admin-back-btn"
            onClick={() => navigate("/chat")}
            className="cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[13px] text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Back to chat</span>
            <span className="sm:hidden">Back</span>
          </button>
          <div className="h-5 w-px bg-white/[0.08]" />
          <div className="flex items-center gap-2 text-[14px] font-semibold tracking-tight">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4" aria-hidden>
                <path
                  d="M5 7l7 5-7 5M13 17h6"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <h1 className="text-[14px] font-semibold">Admin</h1>
          </div>
        </div>
        <div className="text-[13px] text-text-muted">
          Signed in as{" "}
          <span className="text-text-primary">{user.username}</span>
        </div>
      </header>

      <nav
        data-testid="admin-tabs"
        className="flex gap-1 overflow-x-auto border-b border-white/[0.06] bg-base px-3 py-2 sm:px-5"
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
              className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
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
      </nav>

      <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-3 py-5 sm:px-6">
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
