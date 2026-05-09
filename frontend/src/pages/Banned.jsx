import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Ban, LogOut } from "lucide-react";
import { api } from "@/lib/api";

/**
 * Full-screen "you have been banned" page. No chat UI, no sidebar, no way
 * back into the app — only a logout button. Reachable by:
 *  - explicit `<Navigate to="/banned" />` from the auth/WS layer
 *  - the global axios interceptor when any API call returns 403 with
 *    `detail` containing "banned"
 *  - the WS `user_banned` event (handled in Chat.jsx)
 */
export default function Banned() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  // Defensive: if the user is somehow still authenticated, kill the cookie
  // by trying logout silently on mount. Intentional best-effort, not awaited.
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
      className="flex min-h-screen items-center justify-center bg-neutral-950 px-4 text-neutral-100"
    >
      <div className="w-full max-w-md rounded-2xl border border-red-500/30 bg-neutral-900 p-8 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-red-500/15 text-red-400">
          <Ban className="h-7 w-7" aria-hidden />
        </div>
        <h1
          className="mt-5 text-2xl font-bold text-neutral-50"
          style={{ fontFamily: "'Manrope', sans-serif" }}
        >
          Your account has been banned.
        </h1>
        <p className="mt-3 text-sm text-neutral-400">
          You no longer have access to this server. If you think this is a
          mistake, contact the server administrator.
        </p>
        <button
          type="button"
          data-testid="banned-logout-btn"
          onClick={onLogout}
          disabled={busy}
          className="cursor-pointer mt-6 inline-flex items-center gap-2 rounded-md bg-red-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Log out
        </button>
      </div>
    </div>
  );
}
