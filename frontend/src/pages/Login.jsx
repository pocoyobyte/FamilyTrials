import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";

function loginErrorMessage(err) {
  if (!err?.response) {
    return "Cannot reach the server. Make sure the backend is running.";
  }
  return err?.response?.data?.detail || "Login failed";
}

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(username.trim(), password);
      navigate("/chat", { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      data-testid="login-page"
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-base px-5 py-8 text-text-primary"
    >
      {/* Single ambient emerald glow centered behind the card. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[600px] w-[800px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-30 blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(16,185,129,0.4) 0%, rgba(16,185,129,0) 70%)",
        }}
      />

      <div className="relative z-10 w-full max-w-[420px]">
        <Link
          to="/"
          data-testid="login-back-link"
          className="mb-5 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] text-text-secondary transition-colors hover:bg-hover hover:text-text-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Back
        </Link>

        <div className="rounded-2xl border border-white/[0.06] bg-elevated/80 p-8 shadow-card-glow backdrop-blur">
          <div className="mb-6 flex items-center gap-2.5 text-[14px] font-semibold tracking-tight">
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
            <span>InviteChat</span>
          </div>

          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary">
            Sign in
          </h1>
          <p className="mt-1.5 text-[14px] text-text-secondary">
            Welcome back. Use your invite-only account.
          </p>

          <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="username"
                className="text-[12px] text-text-secondary"
              >
                Username
              </Label>
              <Input
                id="username"
                name="username"
                data-testid="login-username-input"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={loading}
                required
                className="h-10 rounded-lg border-white/[0.08] bg-sunken text-[14px] text-text-primary placeholder:text-text-muted focus-visible:border-emerald-500 focus-visible:ring-emerald-500/30"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="password"
                className="text-[12px] text-text-secondary"
              >
                Password
              </Label>
              <Input
                id="password"
                name="password"
                data-testid="login-password-input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                required
                className="h-10 rounded-lg border-white/[0.08] bg-sunken text-[14px] text-text-primary placeholder:text-text-muted focus-visible:border-emerald-500 focus-visible:ring-emerald-500/30"
              />
            </div>

            {error && (
              <p
                data-testid="login-error"
                className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-[13px] text-red-300"
              >
                {error}
              </p>
            )}

            <Button
              type="submit"
              data-testid="login-submit-btn"
              disabled={loading}
              className="mt-1 h-10 w-full rounded-lg bg-emerald-500 text-[14px] font-medium text-zinc-950 shadow-card-soft transition-colors hover:bg-emerald-400 disabled:opacity-60"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sign in"}
            </Button>
          </form>

          <p className="mt-6 text-center text-[13px] text-text-secondary">
            Need access?{" "}
            <Link
              to="/redeem"
              data-testid="login-redeem-link"
              className="font-medium text-emerald-400 hover:text-emerald-300"
            >
              Redeem an invite
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
