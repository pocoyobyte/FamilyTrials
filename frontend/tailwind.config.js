/** @type {import('tailwindcss').Config} */
//
// Modern-sleek dark aesthetic (Bug 18 pivot).
//
// References: Linear, Raycast, Vercel — dark, clean, minimal, very deliberate
// use of color, generous whitespace, sans-serif everywhere, gentle shadows.
//
// We expose two layers of color tokens:
//
// 1. Semantic CSS-var-backed tokens (`bg-base`, `bg-elevated`, `text-primary`,
//    `accent`, `accent-2`, …). These are the *recommended* surface for new
//    code. They map to a soft zinc + emerald + indigo palette via the CSS
//    custom properties set in `src/index.css`.
//
// 2. The shadcn/ui `--background`, `--primary`, etc. tokens. These continue
//    to work for any shadcn primitives we reuse; they're tuned to the same
//    palette so radix popovers, dropdowns, etc. read as part of the same
//    aesthetic.
//
// `darkMode: ["class"]` + `<html class="dark">` (set in App.js) means the
// app is dark-mode-only with no light variant.
module.exports = {
  darkMode: ["class"],
  content: ["./src/**/*.{js,jsx,ts,tsx}", "./public/index.html"],
  theme: {
    extend: {
      fontFamily: {
        // Single sans family across body, headings, UI chrome — pairing two
        // non-mono families produces an inconsistent feel. Inter Variable
        // is loaded once in src/index.css.
        sans: [
          '"Inter Variable"',
          "Inter",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Helvetica",
          "Arial",
          "sans-serif",
        ],
        // Mono is reserved for: code blocks, inline code, structured IDs /
        // timestamps where mono helps readability. Headings + UI use sans.
        mono: [
          '"JetBrains Mono Variable"',
          '"JetBrains Mono"',
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
      borderRadius: {
        // Slightly larger defaults — modern social apps lean into 12-16px.
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      boxShadow: {
        // Gentle elevated shadow used on cards and hovered controls. Black
        // alpha rather than zinc keeps it neutral against any surface.
        "card-soft": "0 4px 24px rgba(0, 0, 0, 0.35)",
        "card-glow": "0 8px 32px rgba(0, 0, 0, 0.5)",
      },
      colors: {
        // ---------- Semantic tokens (preferred for new code) ----------
        base: "var(--bg-base)",
        elevated: "var(--bg-elevated)",
        hover: "var(--bg-hover)",
        sunken: "var(--bg-input)",
        "subtle-border": "var(--border-subtle)",
        "default-border": "var(--border-default)",
        "text-primary": "var(--text-primary)",
        "text-secondary": "var(--text-secondary)",
        "text-muted": "var(--text-muted)",
        // Primary accent (emerald) — used for primary buttons, focus rings,
        // active state. Used SPARINGLY.
        accent: {
          DEFAULT: "var(--accent)",
          hover: "var(--accent-hover)",
          soft: "var(--accent-soft)",
          foreground: "hsl(var(--accent-foreground))",
        },
        // Secondary accent (indigo/violet) — used for mention chips, tag
        // pills, subtle highlights. Adds variety without it being loud.
        accent2: {
          DEFAULT: "var(--accent2)",
          soft: "var(--accent2-soft)",
        },
        danger: "var(--danger)",
        warning: "var(--warning)",
        success: "var(--success)",

        // ---------- shadcn tokens (kept for primitives) ----------
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        chart: {
          1: "hsl(var(--chart-1))",
          2: "hsl(var(--chart-2))",
          3: "hsl(var(--chart-3))",
          4: "hsl(var(--chart-4))",
          5: "hsl(var(--chart-5))",
        },
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
};
