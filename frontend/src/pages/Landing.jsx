import React from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { MessageCircle, KeyRound, LogIn } from "lucide-react";

const HERO_BG =
  "https://static.prod-images.emergentagent.com/jobs/277f98f9-17d5-4474-9dc4-4273f9b0c0d5/images/cf9ea76754911adc1838079f84ab68ba75bd9e5ff4e37f8aeea77a6be7aac084.png";

export default function Landing() {
  return (
    <div
      data-testid="landing-page"
      className="relative min-h-screen w-full overflow-hidden bg-neutral-950 text-neutral-50"
    >
      <img
        src={HERO_BG}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-60"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-neutral-950/40 via-neutral-950/70 to-neutral-950" />

      <div className="relative z-10 flex min-h-screen flex-col items-center justify-center px-6">
        <div className="mb-10 flex items-center gap-3 text-neutral-300">
          <div className="rounded-xl border border-white/10 bg-white/5 p-2 backdrop-blur-md">
            <MessageCircle className="h-5 w-5" />
          </div>
          <span
            className="text-xs font-medium uppercase tracking-[0.3em] text-neutral-400"
            style={{ fontFamily: "'IBM Plex Sans', sans-serif" }}
          >
            InviteChat
          </span>
        </div>

        <div
          className="w-full max-w-md rounded-2xl border border-white/10 bg-black/60 p-8 shadow-2xl backdrop-blur-xl"
          data-testid="landing-card"
        >
          <h1
            className="text-4xl font-bold tracking-tight text-white sm:text-5xl"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            Step inside the room.
          </h1>
          <p
            className="mt-4 text-base text-neutral-400"
            style={{ fontFamily: "'IBM Plex Sans', sans-serif" }}
          >
            A private, invite-only chat. Sign in if you have an account, or redeem an invite code
            to join.
          </p>

          <div className="mt-8 flex flex-col gap-3">
            <Link to="/login" className="block">
              <Button
                data-testid="landing-login-btn"
                className="h-12 w-full rounded-xl bg-indigo-500 text-base font-semibold text-white hover:bg-indigo-400"
              >
                <LogIn className="mr-2 h-5 w-5" />
                Login
              </Button>
            </Link>
            <Link to="/redeem" className="block">
              <Button
                data-testid="landing-redeem-btn"
                variant="outline"
                className="h-12 w-full rounded-xl border-white/15 bg-white/5 text-base font-semibold text-neutral-100 hover:bg-white/10 hover:text-white"
              >
                <KeyRound className="mr-2 h-5 w-5" />
                Redeem Invite Code
              </Button>
            </Link>
          </div>

          <p className="mt-6 text-center text-xs text-neutral-500">
            No public signup. New members join by invite only.
          </p>
        </div>
      </div>
    </div>
  );
}
