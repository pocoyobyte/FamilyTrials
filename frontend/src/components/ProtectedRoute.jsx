import React from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";

/**
 * Auth gate used by /chat and /admin routes. While `useAuth` is bootstrapping
 * (initial /api/auth/me round-trip) it shows a minimal loading line so the
 * dark aesthetic remains continuous from landing through to the first
 * protected paint. After the bootstrap settles, unauthenticated users are
 * bounced to "/" (Landing → HomeGate handles the actual redirect to login).
 */
export default function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) {
    return (
      <div
        data-testid="auth-loading"
        className="flex h-screen items-center justify-center bg-base text-[13px] text-text-muted"
      >
        Loading…
      </div>
    );
  }
  if (!isAuthenticated) return <Navigate to="/" replace />;
  return children;
}
