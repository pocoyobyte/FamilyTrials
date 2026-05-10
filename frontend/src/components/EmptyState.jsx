import React from "react";

/**
 * Friendly empty-state used across admin tables, the audit feed, the
 * notifications panel, etc. Keeps the visual language consistent and the
 * markup tiny.
 */
export default function EmptyState({ icon: Icon, title, hint, action, testid }) {
  return (
    <div
      data-testid={testid}
      className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center"
    >
      {Icon && (
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-800/70 text-zinc-500">
          <Icon className="h-6 w-6" aria-hidden />
        </div>
      )}
      <div
        className="mt-1 text-sm font-medium text-zinc-200"
       
      >
        {title}
      </div>
      {hint && <div className="max-w-sm text-xs text-zinc-500">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
