import React, { useState } from "react";
import { ArrowLeft, Check, Loader2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AVATAR_PALETTE, avatarBgClass } from "@/lib/colors";
import Avatar from "@/components/chat/Avatar";

const STATUS_OPTIONS = [
  { value: "online", label: "Online", color: "bg-green-500" },
  { value: "idle", label: "Idle", color: "bg-amber-500" },
  { value: "dnd", label: "Do Not Disturb", color: "bg-red-500" },
  { value: "invisible", label: "Invisible", color: "bg-neutral-500" },
];

export function PanelHeader({ title, onBack }) {
  return (
    <div className="flex items-center gap-2 border-b border-neutral-800 px-4 py-3">
      <button
        type="button"
        data-testid="profile-panel-back-btn"
        onClick={onBack}
        className="rounded-md p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
      >
        <ArrowLeft className="h-4 w-4" />
      </button>
      <h3
        className="text-sm font-semibold text-neutral-100"
        style={{ fontFamily: "'Manrope', sans-serif" }}
      >
        {title}
      </h3>
    </div>
  );
}

export function StatusPanel({ user, onBack, onSave }) {
  const [value, setValue] = useState(user?.status || "online");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    await onSave({ status: value });
    setBusy(false);
    onBack();
  };

  return (
    <div data-testid="profile-status-panel" className="flex h-full flex-col">
      <PanelHeader title="Set Status" onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-3 py-3">
        {STATUS_OPTIONS.map((s) => (
          <button
            key={s.value}
            type="button"
            data-testid={`profile-status-option-${s.value}`}
            onClick={() => setValue(s.value)}
            className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors ${
              value === s.value
                ? "bg-neutral-800 text-neutral-50"
                : "text-neutral-300 hover:bg-neutral-800/60"
            }`}
          >
            <span className={`h-2.5 w-2.5 rounded-full ${s.color}`} />
            <span className="flex-1 text-left">{s.label}</span>
            {value === s.value && <Check className="h-4 w-4 text-indigo-400" />}
          </button>
        ))}
      </div>
      <div className="border-t border-neutral-800 p-3">
        <Button
          data-testid="profile-status-save-btn"
          onClick={submit}
          disabled={busy}
          className="h-9 w-full bg-indigo-500 hover:bg-indigo-400"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
        </Button>
      </div>
    </div>
  );
}

export function EditProfilePanel({ user, onBack, onSave, mode = "full" }) {
  // mode: "full" | "avatar" | "username"
  const [username, setUsername] = useState(user?.username || "");
  const [tag, setTag] = useState(user?.tag || "");
  const [letter, setLetter] = useState(user?.avatar_letter || "?");
  const [color, setColor] = useState(user?.avatar_color || "indigo");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError("");
    const patch = {};
    if (mode === "full" || mode === "username") {
      const u = username.trim();
      if (u.length < 2 || u.length > 24) {
        setError("Username must be 2-24 chars");
        return;
      }
      patch.username = u;
    }
    if (mode === "full") {
      patch.tag = tag.trim().slice(0, 8);
    }
    if (mode === "full" || mode === "avatar") {
      patch.avatar_letter = (letter || "?").trim().slice(0, 1).toUpperCase() || "?";
      patch.avatar_color = color;
    }
    setBusy(true);
    try {
      await onSave(patch);
      onBack();
    } catch (err) {
      setError(err?.response?.data?.detail || "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const titles = { full: "Edit Profile", avatar: "Change Avatar", username: "Change Username" };

  return (
    <div data-testid="profile-edit-panel" data-mode={mode} className="flex h-full flex-col">
      <PanelHeader title={titles[mode]} onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className="mb-4 flex items-center gap-3">
          <div
            data-testid="profile-edit-avatar-preview"
            className={`flex h-14 w-14 items-center justify-center rounded-full text-xl font-semibold text-white ${avatarBgClass(
              color,
            )}`}
          >
            {(letter || "?").slice(0, 1).toUpperCase()}
          </div>
          <div className="text-sm text-neutral-300">
            <div className="font-semibold text-neutral-50">
              {(mode === "full" || mode === "username" ? username : user?.username) || "—"}
              {tag && <span className="ml-1 text-xs font-normal text-neutral-500">#{tag}</span>}
            </div>
            <div className="text-xs text-neutral-500">Preview</div>
          </div>
        </div>

        {(mode === "full" || mode === "username") && (
          <div className="mb-3">
            <label className="mb-1 block text-xs uppercase tracking-[0.18em] text-neutral-500">
              Username
            </label>
            <Input
              data-testid="profile-edit-username-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={24}
              minLength={2}
              className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
            />
          </div>
        )}

        {mode === "full" && (
          <div className="mb-3">
            <label className="mb-1 block text-xs uppercase tracking-[0.18em] text-neutral-500">
              Tag
            </label>
            <Input
              data-testid="profile-edit-tag-input"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              maxLength={8}
              className="h-9 border-neutral-800 bg-neutral-950 text-sm text-neutral-50"
            />
          </div>
        )}

        {(mode === "full" || mode === "avatar") && (
          <>
            <div className="mb-3">
              <label className="mb-1 block text-xs uppercase tracking-[0.18em] text-neutral-500">
                Avatar Letter
              </label>
              <Input
                data-testid="profile-edit-letter-input"
                value={letter}
                onChange={(e) => setLetter(e.target.value.slice(0, 1).toUpperCase())}
                maxLength={1}
                className="h-9 border-neutral-800 bg-neutral-950 text-center text-base font-bold text-neutral-50"
              />
            </div>
            <div>
              <label className="mb-2 block text-xs uppercase tracking-[0.18em] text-neutral-500">
                Avatar Color
              </label>
              <div className="grid grid-cols-6 gap-2">
                {AVATAR_PALETTE.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    data-testid={`profile-edit-color-${p.name}`}
                    onClick={() => setColor(p.name)}
                    className={`h-9 w-full rounded-md ring-offset-2 ring-offset-neutral-950 transition ${avatarBgClass(
                      p.name,
                    )} ${color === p.name ? "ring-2 ring-white" : "hover:scale-105"}`}
                    aria-label={p.name}
                  />
                ))}
              </div>
            </div>
          </>
        )}

        {error && (
          <p
            data-testid="profile-edit-error"
            className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
          >
            {error}
          </p>
        )}
      </div>
      <div className="border-t border-neutral-800 p-3">
        <Button
          data-testid="profile-edit-save-btn"
          onClick={submit}
          disabled={busy}
          className="h-9 w-full bg-indigo-500 hover:bg-indigo-400"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
        </Button>
      </div>
    </div>
  );
}

export { Avatar };
