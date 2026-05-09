// Avatar palette — must mirror backend AVATAR_COLORS list.
// Color name → tailwind class for bg + a swatch hex preview for the picker UI.
export const AVATAR_PALETTE = [
  { name: "indigo", hex: "#6366f1" },
  { name: "rose", hex: "#f43f5e" },
  { name: "emerald", hex: "#10b981" },
  { name: "amber", hex: "#f59e0b" },
  { name: "sky", hex: "#0ea5e9" },
  { name: "violet", hex: "#8b5cf6" },
  { name: "pink", hex: "#ec4899" },
  { name: "orange", hex: "#f97316" },
  { name: "lime", hex: "#84cc16" },
  { name: "cyan", hex: "#06b6d4" },
  { name: "fuchsia", hex: "#d946ef" },
  { name: "teal", hex: "#14b8a6" },
];

const BG_BY_NAME = {
  indigo: "bg-indigo-500",
  rose: "bg-rose-500",
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  sky: "bg-sky-500",
  violet: "bg-violet-500",
  pink: "bg-pink-500",
  orange: "bg-orange-500",
  lime: "bg-lime-500",
  cyan: "bg-cyan-500",
  fuchsia: "bg-fuchsia-500",
  teal: "bg-teal-500",
};

export function avatarBgClass(color) {
  return BG_BY_NAME[color] || "bg-indigo-500";
}

// Backwards-compat for older imports
export const AVATAR_BG = BG_BY_NAME;
