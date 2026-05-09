import React from "react";

const variants = {
  connected: {
    label: "CONNECTED",
    cls: "text-emerald-500",
    dot: "bg-emerald-500",
  },
  connecting: {
    label: "CONNECTING",
    cls: "text-amber-500",
    dot: "bg-amber-500 dot-pulse",
  },
  disconnected: {
    label: "DISCONNECTED",
    cls: "text-rose-500",
    dot: "bg-rose-500",
  },
  idle: {
    label: "NOT CONNECTED",
    cls: "text-zinc-500",
    dot: "bg-zinc-600",
  },
};

export const StatusIndicator = ({ state = "idle", label, testid = "connection-status-indicator" }) => {
  const v = variants[state] || variants.idle;
  return (
    <div
      data-testid={testid}
      className={`flex items-center gap-2 font-mono text-xs uppercase tracking-[0.2em] ${v.cls}`}
    >
      <span className={`w-2 h-2 rounded-full ${v.dot}`} aria-hidden />
      <span>{label || v.label}</span>
    </div>
  );
};
