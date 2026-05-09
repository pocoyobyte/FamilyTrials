import React, { useRef, useState } from "react";
import { ArrowLeft, Check, Loader2, Upload } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AVATAR_PALETTE, avatarBgClass } from "@/lib/colors";
import Avatar from "@/components/chat/Avatar";
import AvatarCropper from "@/components/chat/AvatarCropper";
import { API_BASE } from "@/lib/api";
import { toast } from "sonner";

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
        className="cursor-pointer rounded-md p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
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
            className={`cursor-pointer flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-sm transition-colors ${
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
      <div className="border-t border-neutral-800 p-3 pb-14">
        <Button
          data-testid="profile-status-save-btn"
          onClick={submit}
          disabled={busy}
          className="cursor-pointer h-9 w-full bg-indigo-500 hover:bg-indigo-400"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
        </Button>
      </div>
    </div>
  );
}

export function EditProfilePanel({ user, onBack, onSave, onAfterAvatarUpload, mode = "full" }) {
  const [username, setUsername] = useState(user?.username || "");
  const [tag, setTag] = useState(user?.tag || "");
  const [letter, setLetter] = useState(user?.avatar_letter || "?");
  const [color, setColor] = useState(user?.avatar_color || "indigo");
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || "");
  const [bio, setBio] = useState(user?.bio || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pendingFile, setPendingFile] = useState(null);
  const fileRef = useRef(null);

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
      patch.bio = bio;
      patch.avatar_url = avatarUrl;
    }
    if (mode === "full" || mode === "avatar") {
      patch.avatar_letter = (letter || "?").trim().slice(0, 1).toUpperCase() || "?";
      patch.avatar_color = color;
      if (mode === "avatar") patch.avatar_url = avatarUrl;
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

  const removeAvatarNow = async () => {
    if (uploading) return;
    setUploading(true);
    try {
      // null tells the backend to clear the field. The patched validator
      // treats null and "" as "revert to letter avatar".
      await onSave({ avatar_url: null });
      setAvatarUrl("");
      onAfterAvatarUpload?.();
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not remove avatar");
    } finally {
      setUploading(false);
    }
  };

  const onFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("File is too large (max 10 MB)");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    // GIF: skip cropper (preserve animation), upload directly.
    if (file.type === "image/gif") {
      await uploadBlob(file, "image/gif");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setPendingFile(file);
  };

  const uploadBlob = async (blob, contentType) => {
    setUploading(true);
    try {
      const fd = new FormData();
      const filename =
        contentType === "image/gif" ? "avatar.gif" : "avatar.png";
      const safeBlob =
        blob instanceof File ? blob : new File([blob], filename, { type: contentType });
      fd.append("file", safeBlob);
      const res = await fetch(`${API_BASE}/users/me/avatar`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Upload failed (${res.status})`);
      }
      const data = await res.json();
      setAvatarUrl(data.avatar_url || "");
      toast.success("Avatar uploaded");
      onAfterAvatarUpload?.();
    } catch (err) {
      toast.error(err.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const titles = {
    full: "Edit Profile",
    avatar: "Change Avatar",
    username: "Change Username",
  };

  return (
    <div data-testid="profile-edit-panel" data-mode={mode} className="flex h-full flex-col">
      {pendingFile && (
        <AvatarCropper
          file={pendingFile}
          onCancel={() => {
            setPendingFile(null);
            if (fileRef.current) fileRef.current.value = "";
          }}
          onSave={async (blob) => {
            setPendingFile(null);
            if (fileRef.current) fileRef.current.value = "";
            await uploadBlob(blob, "image/png");
          }}
        />
      )}
      <PanelHeader title={titles[mode]} onBack={onBack} />
      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className="mb-4 flex items-center gap-3">
          <Avatar
            letter={(letter || "?").slice(0, 1).toUpperCase()}
            color={color}
            url={avatarUrl}
            size="lg"
          />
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
                Avatar Image
              </label>
              <div className="flex flex-col gap-2">
                <Input
                  data-testid="profile-edit-avatar-url-input"
                  value={avatarUrl}
                  onChange={(e) => setAvatarUrl(e.target.value)}
                  placeholder="https://… or paste a URL"
                  className="h-9 border-neutral-800 bg-neutral-950 text-xs text-neutral-50"
                />
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={onFileChange}
                  data-testid="profile-edit-avatar-file"
                  className="hidden"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="profile-edit-avatar-upload-btn"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  className="cursor-pointer h-9 border-neutral-800 bg-neutral-900 text-xs text-neutral-200 hover:bg-neutral-800"
                >
                  {uploading ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Upload PNG / JPEG / WEBP / GIF (≤ 10 MB)
                </Button>
                {avatarUrl && (
                  <button
                    type="button"
                    data-testid="profile-edit-avatar-remove-btn"
                    onClick={removeAvatarNow}
                    disabled={uploading}
                    className="cursor-pointer self-start rounded-md border border-red-500/30 bg-red-500/5 px-2 py-1 text-[11px] text-red-300 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Remove avatar
                  </button>
                )}
              </div>
            </div>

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
            <div className="mb-3">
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
                    className={`cursor-pointer h-9 w-full rounded-md ring-offset-2 ring-offset-neutral-950 transition ${avatarBgClass(
                      p.name,
                    )} ${color === p.name ? "ring-2 ring-white" : "hover:scale-105"}`}
                    aria-label={p.name}
                  />
                ))}
              </div>
            </div>
          </>
        )}

        {mode === "full" && (
          <div className="mb-3">
            <label className="mb-1 flex items-center justify-between text-xs uppercase tracking-[0.18em] text-neutral-500">
              <span>Bio</span>
              <span className="text-[10px] text-neutral-600">{bio.length}/280</span>
            </label>
            <textarea
              data-testid="profile-edit-bio-input"
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 280))}
              rows={3}
              maxLength={280}
              placeholder="A short bio shown when people click your name…"
              className="w-full resize-none rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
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
      <div className="border-t border-neutral-800 p-3 pb-14">
        <Button
          data-testid="profile-edit-save-btn"
          onClick={submit}
          disabled={busy}
          className="cursor-pointer h-9 w-full bg-indigo-500 hover:bg-indigo-400"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
        </Button>
      </div>
    </div>
  );
}

export { Avatar };
