import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, KeyRound, LogIn, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

const HERO_BG =
  "https://static.prod-images.emergentagent.com/jobs/277f98f9-17d5-4474-9dc4-4273f9b0c0d5/images/cf9ea76754911adc1838079f84ab68ba75bd9e5ff4e37f8aeea77a6be7aac084.png";

export default function Landing() {
  return (
    <div
      data-testid="landing-page"
      className="relative min-h-screen overflow-hidden bg-neutral-950 text-neutral-50"
    >
      <img
        src={HERO_BG}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover opacity-45"
      />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(10,10,10,0.98),rgba(10,10,10,0.78),rgba(10,10,10,0.35))]" />
      <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-neutral-950 to-transparent" />

      <header className="relative z-10 flex items-center justify-between px-5 py-5 sm:px-8">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5">
            <MessageCircle className="h-4 w-4" />
          </span>
          <span className="text-xs font-semibold uppercase tracking-[0.24em] text-neutral-300">
            InviteChat
          </span>
        </div>
        <Link
          to="/login"
          className="inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm text-neutral-300 transition-colors hover:bg-white/5 hover:text-white"
        >
          Sign in
          <ArrowRight className="h-4 w-4" />
        </Link>
      </header>

      <main className="relative z-10 flex min-h-[calc(100vh-92px)] flex-col justify-center px-5 pb-20 sm:px-8 lg:px-16">
        <section className="max-w-2xl">
          <div className="mb-5 inline-flex items-center gap-2 rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-neutral-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Invite-only room
          </div>
          <h1
            className="text-5xl font-bold tracking-tight text-white sm:text-7xl"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            InviteChat
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-8 text-neutral-300">
            A private chat space with fast mentions, clean admin controls, and a calm interface
            built for small groups.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to="/login">
              <Button
                data-testid="landing-login-btn"
                className="h-11 rounded-md bg-white px-5 text-sm font-semibold text-neutral-950 hover:bg-neutral-200"
              >
                <LogIn className="mr-2 h-4 w-4" />
                Login
              </Button>
            </Link>
            <Link to="/redeem">
              <Button
                data-testid="landing-redeem-btn"
                variant="outline"
                className="h-11 rounded-md border-white/15 bg-white/5 px-5 text-sm font-semibold text-white hover:bg-white/10 hover:text-white"
              >
                <KeyRound className="mr-2 h-4 w-4" />
                Redeem invite
              </Button>
            </Link>
          </div>
        </section>

        <section className="absolute inset-x-5 bottom-5 grid gap-2 border-t border-white/10 pt-4 text-xs text-neutral-400 sm:inset-x-8 sm:grid-cols-3 lg:inset-x-16">
          <div>
            <div className="mb-1 font-medium text-neutral-200">Realtime</div>
            WebSocket chat with mention alerts.
          </div>
          <div>
            <div className="mb-1 font-medium text-neutral-200">Private</div>
            No public signup surface.
          </div>
          <div>
            <div className="mb-1 font-medium text-neutral-200">Controlled</div>
            Admin tools stay out of the way.
          </div>
        </section>
      </main>
    </div>
  );
}
