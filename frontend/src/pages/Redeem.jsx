import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";

function redeemErrorMessage(err) {
  if (!err?.response) {
    return "Cannot reach the server. Make sure the backend is running.";
  }
  return err?.response?.data?.detail || "Redeem failed";
}

export default function Redeem() {
  const { redeem } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const initialCode = (params.get("code") || "").trim().toUpperCase();
  const [code, setCode] = useState(initialCode);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await redeem(code.trim().toUpperCase(), username.trim(), password);
      navigate("/chat", { replace: true });
    } catch (err) {
      setError(redeemErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      data-testid="redeem-page"
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-base px-5 py-8 text-text-primary"
    >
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
          data-testid="redeem-back-link"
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
            Redeem invite
          </h1>
          <p className="mt-1.5 text-[14px] text-text-secondary">
            {initialCode
              ? "Your invite is ready. Pick a username + password."
              : "Use your invite code to enter the room."}
          </p>

          <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="code"
                className="text-[12px] text-text-secondary"
              >
                Invite code
              </Label>
              <Input
                id="code"
                data-testid="redeem-code-input"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                disabled={loading}
                placeholder="ABCD2345"
                required
                className="h-10 rounded-lg border-white/[0.08] bg-sunken text-[15px] uppercase tracking-[0.18em] text-emerald-300 placeholder:tracking-[0.08em] placeholder:text-text-muted focus-visible:border-emerald-500 focus-visible:ring-emerald-500/30"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="r-username"
                className="text-[12px] text-text-secondary"
              >
                Username
              </Label>
              <Input
                id="r-username"
                data-testid="redeem-username-input"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={loading}
                required
                minLength={2}
                maxLength={24}
                className="h-10 rounded-lg border-white/[0.08] bg-sunken text-[14px] text-text-primary placeholder:text-text-muted focus-visible:border-emerald-500 focus-visible:ring-emerald-500/30"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label
                htmlFor="r-password"
                className="text-[12px] text-text-secondary"
              >
                Password
              </Label>
              <Input
                id="r-password"
                data-testid="redeem-password-input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                required
                minLength={6}
                className="h-10 rounded-lg border-white/[0.08] bg-sunken text-[14px] text-text-primary placeholder:text-text-muted focus-visible:border-emerald-500 focus-visible:ring-emerald-500/30"
              />
            </div>

            {error && (
              <p
                data-testid="redeem-error"
                className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-[13px] text-red-300"
              >
                {error}
              </p>
            )}

            <Button
              type="submit"
              data-testid="redeem-submit-btn"
              disabled={loading}
              className="mt-1 h-10 w-full rounded-lg bg-emerald-500 text-[14px] font-medium text-zinc-950 shadow-card-soft transition-colors hover:bg-emerald-400 disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Create account"
              )}
            </Button>
          </form>

          <p className="mt-6 text-center text-[13px] text-text-secondary">
            Already a member?{" "}
            <Link
              to="/login"
              data-testid="redeem-login-link"
              className="font-medium text-emerald-400 hover:text-emerald-300"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
