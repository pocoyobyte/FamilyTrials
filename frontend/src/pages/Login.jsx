import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";

const LOGIN_BG =
  "https://static.prod-images.emergentagent.com/jobs/277f98f9-17d5-4474-9dc4-4273f9b0c0d5/images/7a5c9607f9d63a50bc5fe327903ba996bc08ea176fadaef856bbd9ec21fc6e3d.png";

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
      setError(err?.response?.data?.detail || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      data-testid="login-page"
      className="relative flex min-h-screen items-center justify-center bg-neutral-950 px-6 text-neutral-50"
    >
      <img
        src={LOGIN_BG}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-50"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-neutral-950/60 via-neutral-950/80 to-neutral-950" />

      <div className="relative z-10 w-full max-w-md">
        <Link
          to="/"
          data-testid="login-back-link"
          className="mb-6 inline-flex items-center gap-2 text-sm text-neutral-400 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          back
        </Link>

        <div className="rounded-2xl border border-white/10 bg-black/60 p-8 shadow-2xl backdrop-blur-xl">
          <h1
            className="text-3xl font-bold tracking-tight text-white sm:text-4xl"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            Welcome back.
          </h1>
          <p className="mt-2 text-sm text-neutral-400">Sign in to your InviteChat account.</p>

          <form onSubmit={submit} className="mt-8 flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="username" className="text-xs uppercase tracking-[0.2em] text-neutral-400">
                Username
              </Label>
              <Input
                id="username"
                data-testid="login-username-input"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={loading}
                required
                className="h-11 rounded-md border-neutral-800 bg-neutral-900 text-neutral-50 focus:border-indigo-500 focus-visible:ring-indigo-500"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password" className="text-xs uppercase tracking-[0.2em] text-neutral-400">
                Password
              </Label>
              <Input
                id="password"
                data-testid="login-password-input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                required
                className="h-11 rounded-md border-neutral-800 bg-neutral-900 text-neutral-50 focus:border-indigo-500 focus-visible:ring-indigo-500"
              />
            </div>

            {error && (
              <p
                data-testid="login-error"
                className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300"
              >
                {error}
              </p>
            )}

            <Button
              type="submit"
              data-testid="login-submit-btn"
              disabled={loading}
              className="mt-2 h-11 w-full rounded-xl bg-indigo-500 text-base font-semibold text-white hover:bg-indigo-400 disabled:opacity-60"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Sign in"}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-neutral-400">
            New here?{" "}
            <Link
              to="/redeem"
              data-testid="login-redeem-link"
              className="font-medium text-indigo-300 hover:text-indigo-200"
            >
              Redeem an invite
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
