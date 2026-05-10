import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Ban, LogOut } from "lucide-react";
import { api } from "@/lib/api";

/**
 * Full-screen "you have been banned" page. No chat UI, no sidebar, no way
 * back into the app — only a logout button.
 *
 * Modern-sleek treatment (Bug 18 pivot): single rounded-2xl card on a soft
 * dark base, red glow purposeful but restrained. Sentence-case copy.
 */
export default function Banned() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  // Defensive: kill any lingering session cookie on mount.
  useEffect(() => {
    api.post("/auth/logout").catch(() => {});
  }, []);

  const onLogout = async () => {
    setBusy(true);
    try {
      await api.post("/auth/logout").catch(() => {});
    } finally {
      navigate("/", { replace: true });
    }
  };

  return (
    <div
      data-testid="banned-page"
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-base px-4 text-text-primary"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[500px] w-[700px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-25 blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(239,68,68,0.4) 0%, rgba(239,68,68,0) 70%)",
        }}
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-red-500/20 bg-elevated/80 p-8 text-center shadow-card-glow backdrop-blur">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-red-500/20 bg-red-500/10 text-red-400">
          <Ban className="h-6 w-6" aria-hidden />
        </div>

        <h1 className="mt-5 text-[22px] font-semibold leading-tight text-text-primary">
          Your account has been banned.
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-text-secondary">
          You no longer have access to this server. If you think this is a
          mistake, contact the server administrator.
        </p>
        <button
          type="button"
          data-testid="banned-logout-btn"
          onClick={onLogout}
          disabled={busy}
          className="cursor-pointer mt-7 inline-flex items-center gap-2 rounded-lg bg-red-500 px-5 py-2.5 text-[14px] font-medium text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Log out
        </button>
      </div>
    </div>
  );
}
