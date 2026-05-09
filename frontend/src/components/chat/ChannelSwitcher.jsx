import React, { useEffect, useState } from "react";
import { Check, ChevronDown, Hash, Lock, Plus } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { toast } from "sonner";

export default function ChannelSwitcher({
  channels,
  activeId,
  onSwitch,
  isAdmin,
  unreadCounts = {},
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [readonly, setReadonly] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const active = channels.find((c) => c.id === activeId) || channels[0];
  const totalUnread = Object.entries(unreadCounts).reduce(
    (sum, [id, count]) => (id === activeId ? sum : sum + (count || 0)),
    0,
  );

  useEffect(() => {
    if (!open) {
      setCreating(false);
      setName("");
      setReadonly(false);
    }
  }, [open]);

  const submit = async (e) => {
    e?.preventDefault?.();
    const trimmed = name.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      const { data } = await api.post("/channels", {
        name: trimmed,
        is_readonly: readonly,
      });
      toast.success(`# ${data.name} created`);
      setOpen(false);
      onSwitch?.(data.id);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not create channel");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="chat-channel-switcher"
          className="group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <Hash className="h-5 w-5 text-neutral-400" />
          <span
            data-testid="chat-header-channel-name"
            className="text-lg font-bold tracking-tight text-neutral-50"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            {active?.name || "Main"}
          </span>
          {active?.is_readonly && (
            <Lock
              data-testid="chat-channel-readonly-icon"
              className="ml-1 h-3.5 w-3.5 text-amber-400"
            />
          )}
          {totalUnread > 0 && (
            <span
              data-testid="chat-channel-unread-total"
              className="ml-1 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-indigo-500 px-1 text-[10px] font-bold text-white"
            >
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
          <ChevronDown className="ml-0.5 h-4 w-4 text-neutral-500 transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        data-testid="chat-channel-switcher-menu"
        className="w-72 border-neutral-800 bg-neutral-900 text-neutral-100"
      >
        <DropdownMenuLabel className="text-xs uppercase tracking-[0.2em] text-neutral-500">
          Channels
        </DropdownMenuLabel>
        {channels.map((c) => {
          const isActive = c.id === active?.id;
          const unread = unreadCounts[c.id] || 0;
          return (
            <DropdownMenuItem
              key={c.id}
              data-testid="chat-channel-switcher-item"
              data-channel-name={c.name}
              data-active={isActive ? "true" : "false"}
              onSelect={(e) => {
                e.preventDefault();
                onSwitch?.(c.id);
                setOpen(false);
              }}
              className={`flex cursor-pointer items-center gap-2 px-2 py-2 focus:bg-neutral-800 focus:text-white ${
                isActive
                  ? "bg-indigo-500/10 text-neutral-50"
                  : "text-neutral-300"
              }`}
            >
              <Hash
                className={`h-4 w-4 ${isActive ? "text-indigo-300" : "text-neutral-500"}`}
              />
              <span
                className={`flex-1 truncate text-sm ${isActive ? "font-semibold" : ""}`}
              >
                {c.name}
              </span>
              {unread > 0 && !isActive && (
                <span
                  data-testid="chat-channel-unread-badge"
                  className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-indigo-500 px-1 text-[10px] font-bold text-white"
                >
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
              {c.is_readonly && <Lock className="h-3.5 w-3.5 text-amber-400" />}
              {isActive && <Check className="h-4 w-4 text-indigo-400" />}
            </DropdownMenuItem>
          );
        })}
        {isAdmin && <DropdownMenuSeparator className="bg-neutral-800" />}
        {isAdmin && !creating && (
          <DropdownMenuItem
            data-testid="chat-channel-create-btn"
            onSelect={(e) => {
              e.preventDefault();
              setCreating(true);
            }}
            className="flex cursor-pointer items-center gap-2 px-2 py-2 text-indigo-300 focus:bg-neutral-800 focus:text-indigo-200"
          >
            <Plus className="h-4 w-4" />
            <span className="text-sm">Create channel</span>
          </DropdownMenuItem>
        )}
        {isAdmin && creating && (
          <form
            onSubmit={submit}
            data-testid="chat-channel-create-form"
            className="flex flex-col gap-2 p-2"
          >
            <Input
              autoFocus
              data-testid="chat-channel-create-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="channel-name"
              className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
            />
            <label className="flex items-center justify-between rounded-md border border-neutral-800 bg-neutral-950 px-2 py-1.5 text-xs text-neutral-300">
              <span>Read-only</span>
              <Switch
                data-testid="chat-channel-create-readonly"
                checked={readonly}
                onCheckedChange={setReadonly}
              />
            </label>
            <div className="flex gap-2">
              <Button
                type="submit"
                size="sm"
                data-testid="chat-channel-create-submit"
                disabled={submitting}
                className="h-8 flex-1 bg-indigo-500 text-xs hover:bg-indigo-400"
              >
                Create
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setCreating(false)}
                className="h-8 text-xs text-neutral-400 hover:text-neutral-100"
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
