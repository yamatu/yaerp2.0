import type { RefObject } from "react";

interface FlutterInAppWebViewBridge {
  callHandler?: (name: string, ...args: unknown[]) => Promise<unknown>;
}

declare global {
  interface Window {
    flutter_inappwebview?: FlutterInAppWebViewBridge;
  }
}

export function isOrdoroOrder(
  order?: { source?: string; ordoro_order_number?: string; import_key?: string } | null,
): boolean {
  if (!order) return false;
  return (
    order.source === "ordoro" ||
    Boolean(order.ordoro_order_number?.trim()) ||
    Boolean(order.import_key?.startsWith("ordoro:"))
  );
}

export function canPrintOrderPackingList(
  order?: {
    access?: {
      can_view_shipment?: boolean;
      can_view_packing?: boolean;
      can_view_customer?: boolean;
    };
  } | null,
): boolean {
  if (!order?.access) return true;
  return Boolean(
    order.access.can_view_shipment ||
      order.access.can_view_packing ||
      order.access.can_view_customer,
  );
}

export function isFlutterWebView(): boolean {
  if (typeof window === "undefined") return false;
  return typeof window.flutter_inappwebview?.callHandler === "function";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取 PDF 数据失败"));
    reader.readAsDataURL(blob);
  });
}

export async function saveOrDownloadBlob(
  blob: Blob,
  filename: string,
  mimeType = blob.type || "application/octet-stream",
  action: "save" | "open" | "print" = "save",
): Promise<boolean> {
  if (isFlutterWebView()) {
    try {
      const base64 = await blobToBase64(blob);
      await window.flutter_inappwebview!.callHandler!("yaerpSaveFile", {
        filename,
        mimeType,
        base64,
        action,
      });
      return true;
    } catch {
      // Fall through to standard browser download if bridge rejects
    }
  }
  const url = window.URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 15_000);
  return true;
}

export async function saveOrDownloadPDFBlob(
  blob: Blob,
  filename: string,
  action: "save" | "open" | "print" = "save",
): Promise<boolean> {
  const safeName = filename.endsWith(".pdf") ? filename : `${filename}.pdf`;
  return saveOrDownloadBlob(blob, safeName, "application/pdf", action);
}

export async function printOrOpenPDFBlob(
  blob: Blob | null,
  pdfUrl: string,
  iframeRef: RefObject<HTMLIFrameElement | null>,
  filename: string,
): Promise<void> {
  if (blob && isFlutterWebView()) {
    await saveOrDownloadPDFBlob(blob, filename, "print");
    return;
  }
  if (!pdfUrl) return;
  try {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.focus();
      win.print();
      return;
    }
  } catch {
    // cross-origin or browser viewer fallback
  }
  window.open(pdfUrl, "_blank", "noopener");
}
