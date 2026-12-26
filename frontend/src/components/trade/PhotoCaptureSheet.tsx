"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { Camera, ImagePlus, Images, Loader2, RotateCcw, RotateCw, Trash2, UploadCloud, X } from "lucide-react";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import {
  isFlutterApkBridgeAvailable,
  pickNativePhotos,
  pickPhotosOrFallback,
  type NativePhotoCategory,
} from "@/lib/nativePhotoBridge";
import { preparePhoto } from "@/lib/photoPrepare";

interface PendingPhoto {
  id: string;
  file: File;
  preview: string;
  rotation: number;
}

export interface PhotoCaptureItemOption {
  id: number;
  label: string;
}

interface PhotoCaptureSheetProps {
  title: string;
  description?: string;
  category?: NativePhotoCategory;
  items: PhotoCaptureItemOption[];
  initialItemID?: number | null;
  allowWholeOrder?: boolean;
  allowNote?: boolean;
  onUpload: (files: File[], itemID: number | null, note: string, onProgress: (done: number) => void) => Promise<void>;
  onPickFromGallery?: (itemID: number | null, note: string) => void;
  onClose: () => void;
}

// Bottom sheet on phones, dialog on desktop: take photos with the camera or pick
// from the album, fix orientation per photo, then upload them in one go.
export function PhotoCaptureSheet({
  title,
  description,
  category = "inspection",
  items,
  initialItemID = null,
  allowWholeOrder = true,
  allowNote = true,
  onUpload,
  onPickFromGallery,
  onClose,
}: PhotoCaptureSheetProps) {
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [itemID, setItemID] = useState<number | null>(initialItemID ?? (allowWholeOrder ? null : items[0]?.id ?? null));
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [totalNativeUploading, setTotalNativeUploading] = useState(0);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [nativeFlowState, setNativeFlowState] = useState<"idle" | "picking" | "uploading" | "error">(() =>
    isFlutterApkBridgeAvailable() ? "picking" : "idle",
  );
  const nativeLaunchedRef = useRef(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);
  const photosRef = useRef<PendingPhoto[]>([]);
  photosRef.current = photos;

  useEffect(() => () => photosRef.current.forEach((photo) => URL.revokeObjectURL(photo.preview)), []);

  // In Flutter APK, immediately delegate to the unified native UnifiedPhotoPickerSheet
  // instead of displaying a redundant web photo picker dialog.
  useEffect(() => {
    if (!isFlutterApkBridgeAvailable() || nativeLaunchedRef.current) return;
    nativeLaunchedRef.current = true;
    let active = true;
    const targetItem = initialItemID ?? (allowWholeOrder ? null : items[0]?.id ?? null);
    void (async () => {
      const picked = await pickNativePhotos({
        title,
        subtitle: description,
        category,
        multiple: true,
        maxCount: 9,
      });
      if (!active) return;
      if (picked === null) {
        // Bridge unavailable / rejected: fall back seamlessly to web sheet
        setNativeFlowState("idle");
        return;
      }
      if (picked.length === 0) {
        onClose();
        return;
      }
      if (!allowWholeOrder && !targetItem) {
        setError("请选择对应的产品 SKU");
        setNativeFlowState("error");
        return;
      }
      setNativeFlowState("uploading");
      setUploading(true);
      setTotalNativeUploading(picked.length);
      setProgress(0);
      setError("");
      try {
        await onUpload(picked, targetItem, "", setProgress);
        if (active) onClose();
      } catch (uploadError) {
        if (!active) return;
        setError(uploadError instanceof Error ? uploadError.message : "上传失败");
        setNativeFlowState("error");
      } finally {
        if (active) setUploading(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addFileList = (files: File[]) => {
    const images = files.filter((file) => file.type.toLowerCase().startsWith("image/"));
    if (images.length === 0) return;
    setPhotos((current) => [
      ...current,
      ...images.map((file, index) => ({
        id: `${Date.now()}-${index}-${file.name || "pasted.png"}`,
        file,
        preview: URL.createObjectURL(file),
        rotation: 0,
      })),
    ]);
    setError("");
  };

  const addFiles = (files: FileList | null) => {
    if (!files) return;
    addFileList(Array.from(files));
  };

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (uploading) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      const pastedImages: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length > 0) {
        addFileList(pastedImages);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [uploading]);

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (uploading) return;
    addFiles(event.dataTransfer.files);
  };

  const rotate = (id: string, delta: number) =>
    setPhotos((current) =>
      current.map((photo) => (photo.id === id ? { ...photo, rotation: (photo.rotation + delta + 360) % 360 } : photo)),
    );

  const remove = (id: string) =>
    setPhotos((current) => {
      const target = current.find((photo) => photo.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return current.filter((photo) => photo.id !== id);
    });

  const submit = async () => {
    if (photos.length === 0 || uploading) return;
    if (!allowWholeOrder && !itemID) {
      setError("请选择对应的产品 SKU");
      return;
    }
    setUploading(true);
    setProgress(0);
    setError("");
    try {
      const prepared: File[] = [];
      for (const photo of photos) prepared.push(await preparePhoto(photo.file, photo.rotation));
      await onUpload(prepared, itemID, note.trim(), setProgress);
      photos.forEach((photo) => URL.revokeObjectURL(photo.preview));
      setPhotos([]);
      onClose();
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "上传失败");
    } finally {
      setUploading(false);
    }
  };

  if (nativeFlowState === "picking") {
    return null;
  }

  if (nativeFlowState === "uploading" || nativeFlowState === "error") {
    return (
      <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
        <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-center shadow-2xl">
          {nativeFlowState === "uploading" ? (
            <>
              <Loader2 className="mx-auto h-7 w-7 animate-spin text-[#2F567E]" />
              <div className="mt-3 text-sm font-semibold text-slate-900">
                正在上传照片 ({progress}/{Math.max(1, totalNativeUploading)})
              </div>
              <p className="mt-1 text-xs text-slate-500">请稍候，上传完成后自动同步</p>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold text-rose-700">上传失败</div>
              <p className="mt-1.5 text-xs text-slate-600">{error || "请重试"}</p>
              <button
                type="button"
                onClick={onClose}
                className="mt-4 inline-flex h-9 w-full items-center justify-center rounded-xl bg-[#2F567E] text-xs font-semibold text-white"
              >
                知道了
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      data-movable-dialog className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !uploading) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-lg">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={uploading}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {(items.length > 0 || allowNote) && (
            <div className="grid gap-3 sm:grid-cols-2">
              {items.length > 0 && (
                <div className="text-xs font-medium text-slate-600">
                  <div className="mb-1">对应产品型号</div>
                  <SelectDropdown
                    value={itemID !== null ? String(itemID) : ""}
                    onChange={(next) => setItemID(next ? Number(next) : null)}
                    ariaLabel="对应产品型号"
                    className="h-10 w-full"
                    options={[
                      ...(allowWholeOrder
                        ? [{ value: "", label: "整单装箱 / 质检图（不指定 SKU）" }]
                        : []),
                      ...items.map((item) => ({
                        value: String(item.id),
                        label: item.label,
                      })),
                    ]}
                  />
                </div>
              )}
              {allowNote && (
                <label className="text-xs font-medium text-slate-600">
                  <div className="mb-1">照片说明</div>
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/10"
                    placeholder="如：外箱封箱、称重磅单、细节核对（可选）"
                  />
                </label>
              )}
            </div>
          )}

          {/* Prominent Drag-and-Drop / Paste / Multi-Action Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed p-4 transition ${
              dragging
                ? "border-[#2F567E] bg-[#2F567E]/[0.08]"
                : "border-[#2F567E]/30 bg-slate-50/70"
            }`}
          >
            <div className="flex flex-col items-center text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="mt-2 text-sm font-semibold text-slate-800">
                {dragging ? "松开鼠标即可添加到上传列表" : "拖拽照片到此处，或直接 Ctrl+V 粘贴截图"}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                支持连续添加多张高清图片，上传前可逐张旋转纠偏
              </p>
              <div className={`mt-3 grid w-full gap-2 ${onPickFromGallery ? "grid-cols-3" : "grid-cols-2"}`}>
                <button
                  type="button"
                  onClick={() =>
                    void pickPhotosOrFallback(
                      { title, subtitle: description, category, multiple: true, maxCount: 9 },
                      addFileList,
                      () => albumRef.current?.click(),
                    )
                  }
                  disabled={uploading}
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668] active:scale-[0.98] disabled:opacity-40 sm:text-sm"
                >
                  <ImagePlus className="h-4 w-4 shrink-0" />
                  <span>选择图片</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void pickPhotosOrFallback(
                      { title, subtitle: description, category, multiple: true, maxCount: 9 },
                      addFileList,
                      () => cameraRef.current?.click(),
                    )
                  }
                  disabled={uploading}
                  className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 text-xs font-semibold text-teal-800 transition hover:bg-teal-100/80 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
                >
                  <Camera className="h-4 w-4 shrink-0" />
                  <span>拍照上传</span>
                </button>
                {onPickFromGallery && (
                  <button
                    type="button"
                    onClick={() => onPickFromGallery(itemID, note.trim())}
                    disabled={uploading}
                    className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-[#2F567E] transition hover:bg-sky-100/80 active:scale-[0.98] disabled:opacity-40 sm:text-sm"
                  >
                    <Images className="h-4 w-4 shrink-0" />
                    <span>系统图库</span>
                  </button>
                )}
              </div>
            </div>
          </div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <input
            ref={albumRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => {
              addFiles(event.target.files);
              event.target.value = "";
            }}
          />

          {photos.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-400">
              拍照或从相册选择，可连续添加多张；方向不对可在上传前旋转。
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {photos.map((photo) => (
                <div key={photo.id} className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                  <div className="flex aspect-square items-center justify-center overflow-hidden bg-slate-900">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.preview}
                      alt=""
                      className="max-h-full max-w-full object-contain transition-transform"
                      style={{
                        transform: `rotate(${photo.rotation}deg)${photo.rotation % 180 ? " scale(0.75)" : ""}`,
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-3 border-t border-slate-200 bg-white">
                    <button
                      type="button"
                      onClick={() => rotate(photo.id, -90)}
                      className="flex h-10 items-center justify-center text-slate-600 active:bg-slate-100"
                      aria-label="向左旋转"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => rotate(photo.id, 90)}
                      className="flex h-10 items-center justify-center border-x border-slate-200 text-slate-600 active:bg-slate-100"
                      aria-label="向右旋转"
                    >
                      <RotateCw className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(photo.id)}
                      className="flex h-10 items-center justify-center text-rose-600 active:bg-rose-50"
                      aria-label="移除"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        </div>

        <div className="border-t border-slate-200 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => void submit()}
            disabled={photos.length === 0 || uploading}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#2F567E] text-sm font-semibold text-white transition hover:bg-[#254668] disabled:opacity-40"
          >
            {uploading && <Loader2 className="h-4 w-4 animate-spin" />}
            {uploading ? `上传中 ${progress}/${photos.length}` : `上传 ${photos.length} 张照片`}
          </button>
        </div>
      </div>
    </div>
  );
}
