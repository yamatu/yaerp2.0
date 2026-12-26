"use client";

export type NativePhotoCategory =
  | "product"
  | "packing"
  | "inspection"
  | "payment"
  | "chat"
  | "avatar"
  | "gallery";

export interface PickNativePhotosOptions {
  title?: string;
  subtitle?: string;
  category?: NativePhotoCategory;
  multiple?: boolean;
  maxCount?: number;
}

export interface NativePickedPhotoPayload {
  name?: string;
  mimeType?: string;
  base64?: string;
}

export interface NativePhotoPickerResult {
  cancelled?: boolean;
  files?: NativePickedPhotoPayload[];
}

interface FlutterPhotoBridge {
  callHandler?: (name: string, ...args: unknown[]) => Promise<unknown>;
}

function getFlutterBridge(): FlutterPhotoBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { flutter_inappwebview?: FlutterPhotoBridge })
    .flutter_inappwebview;
  if (!bridge || typeof bridge.callHandler !== "function") return null;
  return bridge;
}

/**
 * Returns true when running inside the YaERP Flutter APK InAppWebView shell.
 */
export function isFlutterApkBridgeAvailable(): boolean {
  return getFlutterBridge() !== null;
}

function extensionFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("heic")) return "heic";
  if (lower.includes("heif")) return "heif";
  return "jpg";
}

function decodeBase64Bytes(rawBase64: string): Uint8Array {
  const commaIdx = rawBase64.indexOf(",");
  const cleaned = (commaIdx >= 0 ? rawBase64.slice(commaIdx + 1) : rawBase64)
    .replace(/\s+/g, "")
    .trim();
  if (!cleaned) return new Uint8Array(0);

  if (typeof atob === "function") {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  // Node.js fallback (unit tests / SSR)
  const buf = Buffer.from(cleaned, "base64");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * Converts a base64 photo payload returned by Flutter's `yaerpPickPhotos`
 * handler into a standard browser File object ready for FormData upload.
 */
export function base64PhotoToFile(
  payload: NativePickedPhotoPayload,
  fallbackIndex = 0,
): File | null {
  const rawBase64 = typeof payload.base64 === "string" ? payload.base64 : "";
  if (!rawBase64.trim()) return null;

  const bytes = decodeBase64Bytes(rawBase64);
  if (bytes.byteLength === 0) return null;

  const mimeType =
    typeof payload.mimeType === "string" && payload.mimeType.trim()
      ? payload.mimeType.trim()
      : "image/jpeg";
  const rawName = typeof payload.name === "string" ? payload.name.trim() : "";
  const ext = extensionFromMime(mimeType);
  const safeName = rawName || `photo_${Date.now()}_${fallbackIndex + 1}.${ext}`;

  return new File([bytes.slice()], safeName, {
    type: mimeType,
    lastModified: Date.now(),
  });
}

/**
 * Invokes Flutter's unified native photo picker (`UnifiedPhotoPickerSheet`)
 * via `window.flutter_inappwebview.callHandler('yaerpPickPhotos', ...)`.
 *
 * Return semantics:
 * - `File[]` (non-empty): user picked and confirmed one or more photos natively.
 * - `[]` (empty array): user dismissed / cancelled the native picker — callers
 *   MUST NOT fall back to browser `<input type="file">`.
 * - `null`: Flutter bridge is unavailable or rejected — callers should
 *   gracefully fall back to standard browser `<input type="file">`.
 */
export async function pickNativePhotos(
  opts: PickNativePhotosOptions = {},
): Promise<File[] | null> {
  const bridge = getFlutterBridge();
  if (!bridge?.callHandler) return null;

  const multiple = opts.multiple ?? true;
  const payload = {
    title: opts.title ?? "上传照片",
    subtitle: opts.subtitle ?? "",
    category: opts.category ?? "product",
    multiple,
    maxCount: opts.maxCount ?? (multiple ? 9 : 1),
  };

  try {
    const raw = await bridge.callHandler("yaerpPickPhotos", payload);
    if (!raw || typeof raw !== "object") return null;

    const result = raw as NativePhotoPickerResult;
    if (result.cancelled) return [];

    const items = Array.isArray(result.files) ? result.files : [];
    const files: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const entry = items[i];
      if (!entry || typeof entry !== "object") continue;
      const file = base64PhotoToFile(entry, i);
      if (file) files.push(file);
    }
    return files;
  } catch {
    return null;
  }
}

/**
 * Unified helper for photo upload triggers:
 * 1. If Flutter APK bridge is available, opens native `UnifiedPhotoPickerSheet`.
 * 2. If user cancels natively (`[]`), does nothing (no duplicate file dialog).
 * 3. If user confirms photos (`File[]`), runs `onPicked(files)`.
 * 4. If bridge is unavailable or throws (`null`), runs `onFallback()` (e.g. `<input>.click()`).
 */
export async function pickPhotosOrFallback(
  opts: PickNativePhotosOptions,
  onPicked: (files: File[]) => void | Promise<void>,
  onFallback: () => void,
): Promise<void> {
  const nativeFiles = await pickNativePhotos(opts);
  if (nativeFiles === null) {
    onFallback();
    return;
  }
  if (nativeFiles.length > 0) {
    await onPicked(nativeFiles);
  }
}
