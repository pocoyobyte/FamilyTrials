import React, { useCallback, useEffect, useState } from "react";
import Cropper from "react-easy-crop";
import { Loader2, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";

/**
 * Read a File into a data URL we can pass to the Cropper.
 */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Crop the source image to the px area returned by react-easy-crop. Output a
 * Blob (PNG so we don't lose alpha; backend will turn it into webp anyway).
 */
async function cropToBlob(srcDataUrl, areaPx, outSize = 1024) {
  const img = await loadImage(srcDataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = outSize;
  canvas.height = outSize;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(
    img,
    Math.max(0, areaPx.x),
    Math.max(0, areaPx.y),
    areaPx.width,
    areaPx.height,
    0,
    0,
    outSize,
    outSize,
  );
  return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png", 0.92));
}

export default function AvatarCropper({ file, onCancel, onSave }) {
  const [src, setSrc] = useState(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [areaPx, setAreaPx] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    (async () => {
      const url = await readFileAsDataUrl(file);
      if (!cancelled) setSrc(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [file]);

  // Esc closes
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onCancel?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const onCropComplete = useCallback((_area, areaInPx) => {
    setAreaPx(areaInPx);
  }, []);

  const save = async () => {
    if (!src || !areaPx) return;
    setBusy(true);
    try {
      const blob = await cropToBlob(src, areaPx);
      onSave(blob);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="avatar-cropper"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-8 backdrop-blur-sm"
      onClick={(e) => {
        // click outside the modal closes
        if (e.target === e.currentTarget) onCancel?.();
      }}
    >
      <div className="flex w-full max-w-sm flex-col rounded-2xl border border-neutral-800 bg-neutral-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-3">
          <h3
            className="text-sm font-semibold text-neutral-50"
            style={{ fontFamily: "'Manrope', sans-serif" }}
          >
            Crop avatar
          </h3>
          <button
            type="button"
            data-testid="avatar-cropper-close"
            aria-label="close"
            onClick={onCancel}
            className="cursor-pointer rounded-md p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="relative h-72 w-full bg-neutral-950">
          {src ? (
            <Cropper
              image={src}
              crop={crop}
              zoom={zoom}
              aspect={1}
              cropShape="round"
              showGrid={false}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={onCropComplete}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-neutral-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Reading file…
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 border-t border-neutral-800 px-4 py-3">
          <ZoomOut className="h-4 w-4 text-neutral-500" />
          <Slider
            data-testid="avatar-cropper-zoom"
            value={[zoom]}
            min={1}
            max={3}
            step={0.05}
            onValueChange={(v) => setZoom(v[0])}
            className="flex-1"
          />
          <ZoomIn className="h-4 w-4 text-neutral-500" />
        </div>
        <div className="flex items-center gap-2 border-t border-neutral-800 px-4 py-3">
          <Button
            type="button"
            variant="ghost"
            data-testid="avatar-cropper-cancel"
            onClick={onCancel}
            disabled={busy}
            className="cursor-pointer flex-1 text-sm text-neutral-300 hover:text-neutral-50"
          >
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="avatar-cropper-save"
            onClick={save}
            disabled={busy || !src || !areaPx}
            className="cursor-pointer flex-1 bg-indigo-500 text-sm hover:bg-indigo-400"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );
}
