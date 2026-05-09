// Single source of truth for the role/status label shown under a user's
// name in the popover and in the right-sidebar "Your profile" section.
// Pure data — no JSX — so it can be consumed by any view without coupling.
export function userRoleLine(user) {
  if (!user) return { text: "", className: "text-neutral-500" };
  if (user.is_banned) {
    return { text: "Banned", className: "text-red-400" };
  }
  if (user.role === "admin") {
    return { text: "Administrator", className: "text-indigo-300" };
  }
  if (user.is_muted) {
    return {
      text: "Member",
      muted: true,
      className: "text-neutral-500",
      mutedClassName: "text-amber-400",
    };
  }
  return { text: "Member", className: "text-neutral-500" };
}
