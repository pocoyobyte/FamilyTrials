import React from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";

/**
 * Landing — minimal entry surface.
 *
 * Owner's spec for this iteration: "I just wanted a simple sign in, redeem
 * invite and that's it. Nothing crazy. Just a simple but modern sleek dark
 * chatting app UI."
 *
 * Layout: dark base, single subtle ambient glow for polish, centered
 * wordmark + two CTAs. No marketing copy, no feature pills, no big hero
 * statement. The rest of the modern-sleek aesthetic (Inter, rounded-2xl,
 * emerald accent) lives on through the chat / admin / login surfaces.
 */
export default function Landing() {
  return (
    <div
      data-testid="landing-page"
      className="relative flex min-h-screen items-center justify-center overflow-hidden bg-base px-6 text-text-primary"
    >
      {/* Single faint emerald glow centered behind the card. Just enough to
          give the dark base some depth; doesn't compete with the CTAs. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[480px] w-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-25 blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, rgba(16,185,129,0.4) 0%, rgba(16,185,129,0) 70%)",
        }}
      />

      <div className="relative z-10 flex flex-col items-center text-center">
        <div className="flex items-center gap-2.5 text-[18px] font-semibold tracking-tight">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden>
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

        <div className="mt-9 flex flex-col gap-3 sm:flex-row">
          <Link to="/login">
            <Button
              data-testid="landing-login-btn"
              className="h-11 rounded-lg bg-emerald-500 px-7 text-[14px] font-medium text-zinc-950 shadow-card-soft transition-colors hover:bg-emerald-400"
            >
              Sign in
            </Button>
          </Link>
          <Link to="/redeem">
            <Button
              data-testid="landing-redeem-btn"
              variant="outline"
              className="h-11 rounded-lg border-white/[0.08] bg-elevated/60 px-7 text-[14px] font-medium text-text-primary backdrop-blur hover:border-white/[0.16] hover:bg-hover"
            >
              Redeem invite
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
