import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, KeyRound, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";

const AUTH_BG =
  "https://static.prod-images.emergentagent.com/jobs/277f98f9-17d5-4474-9dc4-4273f9b0c0d5/images/7a5c9607f9d63a50bc5fe327903ba996bc08ea176fadaef856bbd9ec21fc6e3d.png";

function redeemErrorMessage(err) {
  if (!err?.response) {
    return "Cannot reach the server. Make sure the backend is running on http://localhost:8000.";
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
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-neutral-950 px-5 py-8 text-neutral-50"
    >
      <img
        src={AUTH_BG}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-30"
      />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.08),transparent_42%),linear-gradient(180deg,rgba(10,10,10,0.78),rgba(10,10,10,0.98))]" />

      <div className="relative z-10 w-full max-w-[420px]">
        <Link
          to="/"
          data-testid="redeem-back-link"
          className="mb-5 inline-flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-neutral-400 transition-colors hover:bg-white/5 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Link>

        <div className="rounded-lg border border-white/10 bg-neutral-950/85 p-6 shadow-2xl backdrop-blur-xl sm:p-7">
          <div className="mb-7 flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-indigo-200">
              <KeyRound className="h-5 w-5" />
            </span>
            <div>
              <div className="text-sm font-semibold text-white">InviteChat</div>
              <div className="text-xs text-neutral-500">Invite redeem</div>
            </div>
          </div>

          <h1
            className="text-3xl font-bold tracking-tight text-white"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            Create your account
          </h1>
          <p className="mt-2 text-sm leading-6 text-neutral-400">
            {initialCode
              ? "Your invite is ready. Pick a username and password."
              : "Use your invite code to enter the room."}
          </p>

          <form onSubmit={submit} className="mt-7 flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="code" className="text-xs uppercase tracking-[0.18em] text-neutral-500">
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
                className="h-11 rounded-md border-neutral-800 bg-neutral-900 font-mono uppercase tracking-widest text-neutral-50 focus:border-neutral-600 focus-visible:ring-neutral-600"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="r-username" className="text-xs uppercase tracking-[0.18em] text-neutral-500">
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
                className="h-11 rounded-md border-neutral-800 bg-neutral-900 text-neutral-50 focus:border-neutral-600 focus-visible:ring-neutral-600"
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="r-password" className="text-xs uppercase tracking-[0.18em] text-neutral-500">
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
                className="h-11 rounded-md border-neutral-800 bg-neutral-900 text-neutral-50 focus:border-neutral-600 focus-visible:ring-neutral-600"
              />
            </div>

            {error && (
              <p
                data-testid="redeem-error"
                className="rounded-md border border-red-500/25 bg-red-500/10 px-3 py-2 text-sm text-red-300"
              >
                {error}
              </p>
            )}

            <Button
              type="submit"
              data-testid="redeem-submit-btn"
              disabled={loading}
              className="mt-1 h-11 w-full rounded-md bg-white text-sm font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-60"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create account"}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-neutral-500">
            Already a member?{" "}
            <Link
              to="/login"
              data-testid="redeem-login-link"
              className="font-medium text-neutral-200 hover:text-white"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
