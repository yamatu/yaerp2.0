import QRCode from "qrcode";

export interface QRVectorData {
  size: number;
  quiet: number;
  path: string;
}

/**
 * Generates an ISO/IEC 18004 vector QR code SVG path (single `<path>` for crisp
 * thermal & laser A4 printing with zero pixelation).
 */
export function encodeQRCodeVector(
  value: string,
  level: "L" | "M" | "Q" | "H" = "M",
): QRVectorData | null {
  const clean = (value || "").trim();
  if (!clean) return null;
  try {
    const qr = QRCode.create(clean, { errorCorrectionLevel: level });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const quiet = 2;
    const parts: string[] = [];
    for (let y = 0; y < size; y += 1) {
      let x = 0;
      while (x < size) {
        if (data[y * size + x]) {
          const startX = x;
          while (x < size && data[y * size + x]) {
            x += 1;
          }
          const runLen = x - startX;
          parts.push(`M${startX + quiet} ${y + quiet}h${runLen}v1h-${runLen}z`);
        } else {
          x += 1;
        }
      }
    }
    return {
      size: size + quiet * 2,
      quiet,
      path: parts.join(""),
    };
  } catch {
    return null;
  }
}
