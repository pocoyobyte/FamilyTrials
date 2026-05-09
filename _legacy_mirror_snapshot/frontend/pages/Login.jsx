import React, { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Shield, Loader2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export default function Login() {
  const { login, isAuthenticated, loading } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  if (!loading && isAuthenticated) {
    return <Navigate to="/dashboard" replace />;
  }

  const onSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err?.response?.data?.detail || "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center p-6 selection:bg-emerald-500/30">
      <div className="w-full max-w-md">
        <div className="mb-10 flex items-center gap-3">
          <Shield size={20} strokeWidth={1.5} className="text-emerald-500" />
          <p className="font-mono text-xs tracking-[0.4em] uppercase text-zinc-500">
            GHOST<span className="text-emerald-500">.</span>MIRROR
          </p>
        </div>

        <h1
          className="font-mono text-2xl sm:text-3xl tracking-tighter uppercase text-zinc-100 mb-2"
          data-testid="login-title"
        >
          AUTH REQUIRED
        </h1>
        <p className="font-sans text-sm text-zinc-500 leading-relaxed mb-10">
          Operator credentials only. Single-admin POC.
        </p>

        <form onSubmit={onSubmit} className="flex flex-col gap-5" data-testid="login-form">
          <div className="flex flex-col gap-2">
            <label
              htmlFor="username"
              className="font-mono text-xs tracking-[0.2em] uppercase text-zinc-500"
            >
              USERNAME
            </label>
            <input
              id="username"
              name="username"
              autoComplete="username"
              autoFocus
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              data-testid="login-username-input"
              className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono px-4 py-3 focus:outline-none focus:ring-1 focus:ring-zinc-500 focus:border-zinc-500 placeholder:text-zinc-700 w-full"
            />
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="password"
              className="font-mono text-xs tracking-[0.2em] uppercase text-zinc-500"
            >
              PASSWORD
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              data-testid="login-password-input"
              className="bg-zinc-950 border border-zinc-800 text-zinc-100 font-mono px-4 py-3 focus:outline-none focus:ring-1 focus:ring-zinc-500 focus:border-zinc-500 placeholder:text-zinc-700 w-full"
            />
          </div>

          {error && (
            <div
              data-testid="login-error"
              className="border border-rose-500/30 bg-rose-500/5 text-rose-400 font-mono text-xs uppercase tracking-wider px-3 py-2"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            data-testid="login-submit-button"
            className="bg-zinc-100 text-zinc-950 hover:bg-white disabled:bg-zinc-800 disabled:text-zinc-500 font-mono uppercase text-xs tracking-[0.25em] px-4 py-3 transition-colors flex items-center justify-center gap-2 mt-2"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : null}
            {submitting ? "AUTHENTICATING…" : "AUTHENTICATE"}
          </button>
        </form>

        <p className="font-mono text-[10px] tracking-[0.25em] uppercase text-zinc-700 mt-12">
          ▌ READ-ONLY ▌ INTERNAL ▌ POC
        </p>
      </div>
    </div>
  );
}
