// Avatar palette — must mirror backend AVATAR_COLORS.
// We map the symbolic name to a tailwind class so designs stay synced.
export const AVATAR_BG = {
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
  return AVATAR_BG[color] || "bg-indigo-500";
}
