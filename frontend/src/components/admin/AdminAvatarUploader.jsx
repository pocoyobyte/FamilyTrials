import React, { useRef, useState } from "react";
import { ImagePlus, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, API_BASE } from "@/lib/api";
import AvatarCropper from "@/components/chat/AvatarCropper";

/**
 * Reusable admin avatar uploader. Drops into any inline-edit row (real users
 * or ghosts). Same validation pipeline as the self-upload:
 *   - 10 MB cap
 *   - PNG/JPEG/WEBP → cropper → 256x256 webp
 *   - GIF → skip cropper, preserve animation, 512x512 + frame cap on server
 *
 * `onUpdated(user)` fires after a successful upload OR a successful avatar
 * clear, so the parent can refresh its local row state.
 */
export default function AdminAvatarUploader({
  userId,
  hasAvatar,
  onUpdated,
  size = "sm",
}) {
  const [pendingFile, setPendingFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const onPickFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("File is too large (max 10 MB)");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    if (file.type === "image/gif") {
      uploadBlob(file, "image/gif");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setPendingFile(file);
  };

  const uploadBlob = async (blob, contentType) => {
    setBusy(true);
    try {
      const fd = new FormData();
      const filename = contentType === "image/gif" ? "avatar.gif" : "avatar.png";
      const safeBlob =
        blob instanceof File
          ? blob
          : new File([blob], filename, { type: contentType });
      fd.append("file", safeBlob);
      const res = await fetch(`${API_BASE}/users/${userId}/avatar`, {
        method: "POST",
        credentials: "include",
        body: fd,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Upload failed (${res.status})`);
      }
      const data = await res.json();
      toast.success("Avatar uploaded");
      onUpdated?.(data);
    } catch (err) {
      toast.error(err.message || "Upload failed");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const removeAvatar = async () => {
    setBusy(true);
    try {
      const { data } = await api.patch(`/users/${userId}`, { avatar_url: null });
      toast.success("Avatar removed");
      onUpdated?.(data);
    } catch (err) {
      toast.error(err?.response?.data?.detail || "Could not remove avatar");
    } finally {
      setBusy(false);
    }
  };

  const padding = size === "xs" ? "px-1.5 py-1 text-[11px]" : "px-2 py-1 text-[12px]";

  return (
    <>
      {pendingFile && (
        <AvatarCropper
          file={pendingFile}
          onCancel={() => setPendingFile(null)}
          onSave={async (blob) => {
            setPendingFile(null);
            await uploadBlob(blob, "image/png");
          }}
        />
      )}
      <div className="flex items-center gap-1">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={onPickFile}
          data-testid="admin-avatar-upload-input"
          className="hidden"
        />
        <button
          type="button"
          data-testid="admin-avatar-upload-btn"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          title="Upload avatar"
          className={`cursor-pointer flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-900 ${padding} text-neutral-200 transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50`}
        >
          {busy ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <ImagePlus className="h-3 w-3" />
          )}
          <span>Upload</span>
        </button>
        {hasAvatar && (
          <button
            type="button"
            data-testid="admin-avatar-remove-btn"
            onClick={removeAvatar}
            disabled={busy}
            title="Remove avatar"
            className={`cursor-pointer flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/10 ${padding} text-red-300 transition-colors hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <Trash2 className="h-3 w-3" />
            <span>Remove</span>
          </button>
        )}
      </div>
    </>
  );
}
