"use client";

import type { TradeOrder, TradeOrderItem } from "@/types";
import { labelPartNumber } from "@/lib/trade/parts";
import { tradeActiveItems } from "@/lib/tradeItems";

export type CanvasFontKey = "songti" | "yahei" | "heiti" | "arial" | "times" | "mono";
export type CanvasAlign = "left" | "center" | "right";
export type CanvasVAlign = "top" | "middle" | "bottom";
export type CanvasLineStyle = "solid" | "dashed" | "dotted" | "double";
export type CanvasTool = "select" | "line" | "rect" | "text" | "table" | "barcode" | "qrcode";
export type LabelTemplateCategory = "sku" | "packing" | "custom";

export interface A4LayoutConfig {
  orientation: "portrait" | "landscape";
  marginTopMM: number;
  marginRightMM: number;
  marginBottomMM: number;
  marginLeftMM: number;
  gapXMM: number;
  gapYMM: number;
  startSlot: number;
  showCutLines: boolean;
}

export const DEFAULT_A4_LAYOUT: A4LayoutConfig = {
  orientation: "portrait",
  marginTopMM: 8,
  marginRightMM: 8,
  marginBottomMM: 8,
  marginLeftMM: 8,
  gapXMM: 3,
  gapYMM: 3,
  startSlot: 0,
  showCutLines: true,
};

export function normalizeA4Layout(raw?: Partial<A4LayoutConfig> | null): A4LayoutConfig {
  const clampNum = (v: unknown, fallback: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    orientation: raw?.orientation === "landscape" ? "landscape" : "portrait",
    marginTopMM: clampNum(raw?.marginTopMM, DEFAULT_A4_LAYOUT.marginTopMM, 0, 50),
    marginRightMM: clampNum(raw?.marginRightMM, DEFAULT_A4_LAYOUT.marginRightMM, 0, 50),
    marginBottomMM: clampNum(raw?.marginBottomMM, DEFAULT_A4_LAYOUT.marginBottomMM, 0, 50),
    marginLeftMM: clampNum(raw?.marginLeftMM, DEFAULT_A4_LAYOUT.marginLeftMM, 0, 50),
    gapXMM: clampNum(raw?.gapXMM, DEFAULT_A4_LAYOUT.gapXMM, 0, 30),
    gapYMM: clampNum(raw?.gapYMM, DEFAULT_A4_LAYOUT.gapYMM, 0, 30),
    startSlot: Math.max(0, Math.round(clampNum(raw?.startSlot, 0, 0, 200))),
    showCutLines: raw?.showCutLines !== false,
  };
}

export function computeA4GridMetrics(
  labelWMM: number,
  labelHMM: number,
  layout: A4LayoutConfig,
) {
  const pageWMM = layout.orientation === "landscape" ? 297 : 210;
  const pageHMM = layout.orientation === "landscape" ? 210 : 297;
  const usableW = Math.max(10, pageWMM - layout.marginLeftMM - layout.marginRightMM);
  const usableH = Math.max(10, pageHMM - layout.marginTopMM - layout.marginBottomMM);
  const safeW = Math.max(15, labelWMM);
  const safeH = Math.max(15, labelHMM);
  const cols = Math.max(1, Math.floor((usableW + layout.gapXMM + 0.01) / (safeW + layout.gapXMM)));
  const rows = Math.max(1, Math.floor((usableH + layout.gapYMM + 0.01) / (safeH + layout.gapYMM)));
  const perPage = cols * rows;
  return { pageWMM, pageHMM, usableW, usableH, cols, rows, perPage };
}

export interface A4GridPreset {
  key: string;
  cols: number;
  rows: number;
  label: string;
  sub: string;
  recommended?: boolean;
}

/** Intuitive A4 sheet presets ("how many labels per A4 page") — zero mm memorization needed. */
export const A4_GRID_PRESETS: A4GridPreset[] = [
  { key: "1x1", cols: 1, rows: 1, label: "1张/页", sub: "整纸超大箱贴" },
  { key: "1x2", cols: 1, rows: 2, label: "2张/页", sub: "半张A4大贴" },
  { key: "2x2", cols: 2, rows: 2, label: "4张/页", sub: "大号 2×2" },
  { key: "2x3", cols: 2, rows: 3, label: "6张/页", sub: "中大号 2×3" },
  { key: "2x4", cols: 2, rows: 4, label: "8张/页", sub: "常用推荐", recommended: true },
  { key: "2x5", cols: 2, rows: 5, label: "10张/页", sub: "标准 2×5" },
  { key: "2x6", cols: 2, rows: 6, label: "12张/页", sub: "紧凑省纸" },
  { key: "3x5", cols: 3, rows: 5, label: "15张/页", sub: "小号 3×5" },
  { key: "3x7", cols: 3, rows: 7, label: "21张/页", sub: "迷你贴纸" },
];

/** Calculates exact label width/height (mm) that fits cols×rows cleanly onto the current A4 sheet. */
export function computeA4SizeForGrid(
  cols: number,
  rows: number,
  layout: A4LayoutConfig,
): { widthMM: number; heightMM: number } {
  const pageWMM = layout.orientation === "landscape" ? 297 : 210;
  const pageHMM = layout.orientation === "landscape" ? 210 : 297;
  const usableW = Math.max(20, pageWMM - layout.marginLeftMM - layout.marginRightMM);
  const usableH = Math.max(20, pageHMM - layout.marginTopMM - layout.marginBottomMM);
  const safeCols = Math.max(1, Math.round(cols));
  const safeRows = Math.max(1, Math.round(rows));
  // Slight 0.2mm safety floor avoids floating-point wrap onto a new page
  const rawW = (usableW - layout.gapXMM * (safeCols - 1) - 0.2) / safeCols;
  const rawH = (usableH - layout.gapYMM * (safeRows - 1) - 0.2) / safeRows;
  const widthMM = Math.max(20, Math.min(pageWMM - 4, Math.floor(rawW * 2) / 2));
  const heightMM = Math.max(15, Math.min(pageHMM - 4, Math.floor(rawH * 2) / 2));
  return { widthMM, heightMM };
}

function roundHalf(v: number): number {
  return Math.round(v * 2) / 2;
}

function roundTenth(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Resizes a LabelSceneDoc to (nextWMM × nextHMM) while proportionally scaling
 * every table, rectangle, text box, line, barcode, QR code, and (by default)
 * font sizes so the entire label grows/shrinks as one cohesive unit instead of
 * getting clipped or leaving blank margins.
 */
export function resizeSceneProportionally(
  baseScene: LabelSceneDoc,
  nextWMM: number,
  nextHMM: number,
  options?: { scaleFonts?: boolean },
): LabelSceneDoc {
  const safeW = Math.max(20, Math.min(297, roundHalf(nextWMM)));
  const safeH = Math.max(15, Math.min(297, roundHalf(nextHMM)));
  const prevW = Math.max(15, baseScene.widthMM || 95);
  const prevH = Math.max(15, baseScene.heightMM || 45);
  const sx = safeW / prevW;
  const sy = safeH / prevH;
  const scaleFonts = options?.scaleFonts !== false;
  // Use a balanced scale factor so extreme aspect changes keep text crisp and readable
  const fontScale = Math.min(Math.max(Math.sqrt(sx * sy), Math.min(sx, sy) * 0.92), Math.max(sx, sy) * 1.08);
  const scaleFontPt = (pt: number | undefined, fallback: number) => {
    const base = pt && Number.isFinite(pt) ? pt : fallback;
    if (!scaleFonts) return base;
    return Math.max(6, Math.min(48, roundHalf(base * fontScale)));
  };

  const elements: CanvasElement[] = baseScene.elements.map((el) => {
    if (el.type === "line") {
      return {
        ...el,
        x1: roundTenth(el.x1 * sx),
        y1: roundTenth(el.y1 * sy),
        x2: roundTenth(el.x2 * sx),
        y2: roundTenth(el.y2 * sy),
      };
    }
    if (el.type === "table") {
      const nextCells: Record<string, CanvasTableCell> = {};
      Object.entries(el.cells).forEach(([k, cell]) => {
        nextCells[k] = {
          ...cell,
          fontSizePt: scaleFontPt(cell.fontSizePt, 10),
        };
      });
      return {
        ...el,
        x: roundTenth(el.x * sx),
        y: roundTenth(el.y * sy),
        w: Math.max(10, roundTenth(el.w * sx)),
        h: Math.max(8, roundTenth(el.h * sy)),
        cells: nextCells,
      };
    }
    if (el.type === "text") {
      return {
        ...el,
        x: roundTenth(el.x * sx),
        y: roundTenth(el.y * sy),
        w: Math.max(6, roundTenth(el.w * sx)),
        h: Math.max(5, roundTenth(el.h * sy)),
        fontSizePt: scaleFontPt(el.fontSizePt, 10),
      };
    }
    if (el.type === "barcode") {
      return {
        ...el,
        x: roundTenth(el.x * sx),
        y: roundTenth(el.y * sy),
        w: Math.max(10, roundTenth(el.w * sx)),
        h: Math.max(6, roundTenth(el.h * sy)),
        fontSizePt: scaleFontPt(el.fontSizePt, 8),
      };
    }
    // rect / qrcode
    return {
      ...el,
      x: roundTenth(el.x * sx),
      y: roundTenth(el.y * sy),
      w: Math.max(6, roundTenth(el.w * sx)),
      h: Math.max(6, roundTenth(el.h * sy)),
    };
  });

  return {
    ...baseScene,
    widthMM: safeW,
    heightMM: safeH,
    elements,
  };
}

/** Uniformly adjusts font sizes across every cell & text box in a label scene. */
export function adjustAllSceneFonts(scene: LabelSceneDoc, deltaPt: number): LabelSceneDoc {
  const bump = (pt: number | undefined, fallback: number) =>
    Math.max(6, Math.min(48, roundHalf((pt && Number.isFinite(pt) ? pt : fallback) + deltaPt)));

  return {
    ...scene,
    elements: scene.elements.map((el) => {
      if (el.type === "text") {
        return { ...el, fontSizePt: bump(el.fontSizePt, 10) };
      }
      if (el.type === "barcode") {
        return { ...el, fontSizePt: bump(el.fontSizePt, 8) };
      }
      if (el.type === "table") {
        const nextCells: Record<string, CanvasTableCell> = {};
        const rows = el.rowHeights.length;
        const cols = el.colWidths.length;
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            const k = cellKey(r, c);
            if (el.cells[k]) {
              nextCells[k] = { ...el.cells[k], fontSizePt: bump(el.cells[k].fontSizePt, 10) };
            }
          }
        }
        return { ...el, cells: nextCells };
      }
      return el;
    }),
  };
}

/** Resizes a single table element to cleanly fill the entire label canvas with tidy padding. */
export function fitTableToLabelCanvas(scene: LabelSceneDoc, tableId: string, padX = 2.5, padY = 2): LabelSceneDoc {
  const safePadX = Math.min(padX, scene.widthMM * 0.06);
  const safePadY = Math.min(padY, scene.heightMM * 0.06);
  return {
    ...scene,
    elements: scene.elements.map((el) => {
      if (el.id !== tableId || el.type !== "table") return el;
      return {
        ...el,
        x: roundTenth(safePadX),
        y: roundTenth(safePadY),
        w: Math.max(12, roundTenth(scene.widthMM - safePadX * 2)),
        h: Math.max(10, roundTenth(scene.heightMM - safePadY * 2)),
      };
    }),
  };
}

export const CANVAS_FONT_OPTIONS: Array<{ key: CanvasFontKey; label: string; css: string }> = [
  { key: "yahei", label: "微软雅黑 / 黑体", css: '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", Arial, sans-serif' },
  { key: "songti", label: "宋体（外贸经典）", css: '"SimSun", "Songti SC", "STSong", "Noto Serif SC", Georgia, serif' },
  { key: "heiti", label: "粗黑体", css: '"SimHei", "PingFang SC", "Noto Sans SC", sans-serif' },
  { key: "arial", label: "Arial / Helvetica", css: 'Arial, Helvetica, "Microsoft YaHei", sans-serif' },
  { key: "times", label: "Times New Roman", css: '"Times New Roman", Georgia, "SimSun", serif' },
  { key: "mono", label: "等宽编码体", css: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace' },
];

export function resolveCanvasFontCSS(key?: CanvasFontKey): string {
  return CANVAS_FONT_OPTIONS.find((item) => item.key === key)?.css || CANVAS_FONT_OPTIONS[0].css;
}

export const DYNAMIC_PLACEHOLDERS: Array<{ token: string; label: string }> = [
  { token: "{{sku}}", label: "SKU / 型号" },
  { token: "{{product_name}}", label: "产品名称" },
  { token: "{{spec}}", label: "规格参数" },
  { token: "{{qty}}", label: "数量" },
  { token: "{{unit}}", label: "单位" },
  { token: "{{country}}", label: "国家" },
  { token: "{{customer}}", label: "客户名" },
  { token: "{{country_customer}}", label: "国家+客户" },
  { token: "{{order_no}}", label: "订单号" },
  { token: "{{tracking_no}}", label: "运单号" },
  { token: "{{carton_no}}", label: "箱号 C/NO" },
  { token: "{{date}}", label: "日期" },
];

export interface CanvasTableCell {
  text: string;
  colSpan?: number;
  rowSpan?: number;
  fontFamily?: CanvasFontKey;
  fontSizePt?: number;
  bold?: boolean;
  align?: CanvasAlign;
  vAlign?: CanvasVAlign;
  color?: string;
  bgColor?: string;
}

export interface CanvasTableElement {
  id: string;
  type: "table";
  x: number;
  y: number;
  w: number;
  h: number;
  colWidths: number[]; // relative fractions summing to 1
  rowHeights: number[]; // relative fractions summing to 1
  borderColor: string;
  borderWidth: number;
  borderStyle: CanvasLineStyle;
  cells: Record<string, CanvasTableCell>; // key = `${row}:${col}`
  /** Optional: when true, rows >= dataStartRow auto-bind from order items if template is applied to another order. */
  autoBindItems?: boolean;
  dataStartRow?: number;
}

export interface CanvasLineElement {
  id: string;
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strokeColor: string;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
}

export interface CanvasRectElement {
  id: string;
  type: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  borderColor: string;
  borderWidth: number;
  borderStyle: CanvasLineStyle;
  radiusMM: number;
  fillColor: string;
}

export interface CanvasTextElement {
  id: string;
  type: "text";
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  fontFamily: CanvasFontKey;
  fontSizePt: number;
  bold: boolean;
  align: CanvasAlign;
  vAlign: CanvasVAlign;
  color: string;
  bgColor: string;
}

export interface CanvasBarcodeElement {
  id: string;
  type: "barcode";
  x: number;
  y: number;
  w: number;
  h: number;
  value: string;
  showText: boolean;
  fontSizePt: number;
  color: string;
}

export interface CanvasQRCodeElement {
  id: string;
  type: "qrcode";
  x: number;
  y: number;
  w: number;
  h: number;
  /** "encrypted": server AES-256-GCM proprietary QR readable only by YaERP; "custom": custom plain content */
  mode: "encrypted" | "custom";
  value: string;
  caption?: string;
  showCaption: boolean;
  color: string;
}

export type CanvasElement =
  | CanvasTableElement
  | CanvasLineElement
  | CanvasRectElement
  | CanvasTextElement
  | CanvasBarcodeElement
  | CanvasQRCodeElement;

export interface LabelSceneDoc {
  version: 2;
  category: LabelTemplateCategory;
  widthMM: number;
  heightMM: number;
  backgroundColor: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: CanvasLineStyle | "none";
  borderRadiusMM: number;
  elements: CanvasElement[];
  a4Layout?: A4LayoutConfig;
}

export interface LabelBindContext {
  rowOffset?: number;
  orderNo: string;
  country: string;
  customer: string;
  countryCustomer: string;
  trackingNo: string;
  cartonNo: string;
  date: string;
  sku: string;
  productName: string;
  spec: string;
  qty: string;
  unit: string;
  encryptedQR?: string;
  items: Array<{
    sku: string;
    productName: string;
    spec: string;
    qty: number;
    unit: string;
  }>;
}

export interface RemoteLabelTemplate {
  id: number;
  name: string;
  category: LabelTemplateCategory;
  width_mm: number;
  height_mm: number;
  scene_json: LabelSceneDoc;
  is_shared: boolean;
  created_by?: number;
  creator_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface BuiltinCanvasPreset {
  key: string;
  name: string;
  description: string;
  category: LabelTemplateCategory;
  build: (ctx: LabelBindContext) => LabelSceneDoc;
}

export function uid(prefix = "el"): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function cellKey(r: number, c: number): string {
  return `${r}:${c}`;
}

export function normalizeFractions(values: number[]): number[] {
  if (!values.length) return [1];
  const safe = values.map((v) => (Number.isFinite(v) && v > 0.02 ? v : 0.05));
  const sum = safe.reduce((acc, v) => acc + v, 0);
  if (sum <= 0) return safe.map(() => 1 / safe.length);
  return safe.map((v) => v / sum);
}

export function formatQtyNumber(q: number): string {
  const s = Number.isFinite(q) ? String(Number(q.toFixed(2))) : "1";
  return s;
}

export function resolveTemplateText(raw: string, ctx: LabelBindContext): string {
  if (!raw || !raw.includes("{{")) return raw;
  return raw
    .replace(/\{\{\s*sku\s*\}\}/gi, ctx.sku)
    .replace(/\{\{\s*product_name\s*\}\}/gi, ctx.productName)
    .replace(/\{\{\s*spec\s*\}\}/gi, ctx.spec)
    .replace(/\{\{\s*qty\s*\}\}/gi, ctx.qty)
    .replace(/\{\{\s*unit\s*\}\}/gi, ctx.unit)
    .replace(/\{\{\s*country\s*\}\}/gi, ctx.country)
    .replace(/\{\{\s*customer\s*\}\}/gi, ctx.customer)
    .replace(/\{\{\s*country_customer\s*\}\}/gi, ctx.countryCustomer)
    .replace(/\{\{\s*order_no\s*\}\}/gi, ctx.orderNo)
    .replace(/\{\{\s*tracking_no\s*\}\}/gi, ctx.trackingNo)
    .replace(/\{\{\s*carton_no\s*\}\}/gi, ctx.cartonNo)
    .replace(/\{\{\s*date\s*\}\}/gi, ctx.date)
    .replace(/\{\{\s*index\s*\}\}/gi, "1")
    .replace(/\{\{\s*qr_encrypted\s*\}\}/gi, ctx.encryptedQR || "");
}

const COUNTRY_NAME_MAP: Record<string, string> = {
  us: "美国", usa: "美国", "united states": "美国", "united states of america": "美国", america: "美国",
  mx: "墨西哥", mexico: "墨西哥", "méxico": "墨西哥",
  ca: "加拿大", canada: "加拿大",
  gb: "英国", uk: "英国", "united kingdom": "英国", england: "英国", britain: "英国",
  de: "德国", germany: "德国", deutschland: "德国",
  fr: "法国", france: "法国",
  it: "意大利", italy: "意大利", italia: "意大利",
  es: "西班牙", spain: "西班牙", "españa": "西班牙",
  nl: "荷兰", netherlands: "荷兰", holland: "荷兰",
  ru: "俄罗斯", russia: "俄罗斯", "russian federation": "俄罗斯",
  br: "巴西", brazil: "巴西", brasil: "巴西",
  ar: "阿根廷", argentina: "阿根廷",
  kr: "韩国", korea: "韩国", "south korea": "韩国", "republic of korea": "韩国",
  pe: "秘鲁", peru: "秘鲁", "perú": "秘鲁",
  py: "巴拉圭", paraguay: "巴拉圭",
  in: "印度", india: "印度",
  ir: "伊朗", iran: "伊朗",
  tw: "台湾", taiwan: "台湾",
  au: "澳大利亚", australia: "澳大利亚",
  vn: "越南", vietnam: "越南",
  pk: "巴基斯坦", pakistan: "巴基斯坦",
  dk: "丹麦", denmark: "丹麦",
  ec: "厄瓜多尔", ecuador: "厄瓜多尔",
  cn: "中国", china: "中国",
  jp: "日本", japan: "日本",
  cl: "智利", chile: "智利",
  co: "哥伦比亚", colombia: "哥伦比亚",
  pl: "波兰", poland: "波兰",
  tr: "土耳其", turkey: "土耳其", "türkiye": "土耳其",
  sa: "沙特", "saudi arabia": "沙特",
  ae: "阿联酋", uae: "阿联酋",
  sg: "新加坡", singapore: "新加坡",
  my: "马来西亚", malaysia: "马来西亚",
  th: "泰国", thailand: "泰国",
  id: "印度尼西亚", indonesia: "印度尼西亚",
  be: "比利时", belgium: "比利时",
  ch: "瑞士", switzerland: "瑞士",
  se: "瑞典", sweden: "瑞典",
  no: "挪威", norway: "挪威",
  at: "奥地利", austria: "奥地利",
  cz: "捷克", czech: "捷克", "czech republic": "捷克",
  pt: "葡萄牙", portugal: "葡萄牙",
  za: "南非", "south africa": "南非",
  nz: "新西兰", "new zealand": "新西兰",
  il: "以色列", israel: "以色列",
  ph: "菲律宾", philippines: "菲律宾",
  eg: "埃及", egypt: "埃及",
};

const CHINESE_COUNTRIES = Array.from(new Set(Object.values(COUNTRY_NAME_MAP))).sort(
  (a, b) => b.length - a.length,
);

const US_STATE_ZIP_RE = /\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+\d{5}(?:-\d{4})?\b/;
const RESELLER_CUSTOMER_RE = /^(?:plc\s*direct(?:\s*llc)?|ordoro|ebay|amazon|shopify|aliexpress|渠道客户|代发客户)$/i;

function normalizeCountryToChinese(raw?: string | null): string {
  const clean = (raw || "").trim();
  if (!clean) return "";
  const lower = clean.toLowerCase().replace(/[.,]/g, "").trim();
  if (COUNTRY_NAME_MAP[lower]) return COUNTRY_NAME_MAP[lower];
  for (const cn of CHINESE_COUNTRIES) {
    if (clean === cn || clean.startsWith(cn)) return cn;
  }
  return clean;
}

function detectCountryFromAddress(address?: string | null): string {
  const clean = (address || "").trim();
  if (!clean) return "";
  const tokens = clean
    .split(/[\r\n,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const mapped = COUNTRY_NAME_MAP[tokens[i].toLowerCase().replace(/[.]/g, "")];
    if (mapped) return mapped;
  }
  if (US_STATE_ZIP_RE.test(clean)) return "美国";
  for (const cn of CHINESE_COUNTRIES) {
    if (clean.includes(cn)) return cn;
  }
  return "";
}

function extractRecipientFromShippingAddress(address?: string | null): string {
  const lines = (address || "")
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines.slice(0, 3)) {
    // Skip phone lines, pure zip codes, pure street addresses starting with numbers
    if (/^(?:tel|phone|fax|attn|zip|postal)\s*[:：]/i.test(line)) continue;
    if (/^\+?\d[\d\s\-()]{5,}$/.test(line)) continue;
    if (/^\d{1,6}\s+[A-Za-z]/.test(line)) continue;
    if (COUNTRY_NAME_MAP[line.toLowerCase().replace(/[.]/g, "")]) continue;
    const cleaned = line
      .replace(/^收货人[:：]\s*/i, "")
      .replace(/[,，]\s*$/, "")
      .trim();
    if (cleaned.length >= 2) return cleaned;
  }
  return "";
}

function cleanOrdoroOrderTitleToCustomer(title?: string | null, ordoroNo?: string | null): string {
  let text = (title || "").trim();
  if (!text) return "";
  if (ordoroNo) {
    const escaped = ordoroNo.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`[·\\-|/\\s]*${escaped}\\b`, "gi"), "").trim();
  }
  // Remove trailing Ordoro pattern like "· 1-1-32390", "· M-1234", dates, "成交订单"
  text = text
    .replace(/\s*[·•|/]\s*\d+-\d+-[A-Za-z0-9-]+\s*$/i, "")
    .replace(/\s+\d+-\d+-\d+\s*$/i, "")
    .replace(/\s*\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b.*$/g, "")
    .replace(/\s*成交订单\s*$/g, "")
    .replace(/[·•\-|/\s]+$/g, "")
    .trim();
  // Reject pure PO numbers, Order prefixes, reseller channel titles, or pure numeric IDs
  if (
    !text ||
    /^(PO|Order|Ordoro|SO|INV)\s*#?\s*[\d-]*$/i.test(text) ||
    /^#[\d-]*$/.test(text) ||
    /^[\d-]+$/.test(text) ||
    /^FT-\d+/i.test(text) ||
    RESELLER_CUSTOMER_RE.test(text)
  ) {
    return "";
  }
  return text;
}

/**
 * Automatically recognizes clean Chinese country + real recipient customer name
 * for both Ordoro drop-ship orders (ignoring reseller channel names like
 * "PLC Direct LLC") and normal trade orders, without order numbers or junk text.
 */
export function resolveOrderCountryAndCustomer(order: TradeOrder | null): {
  country: string;
  customer: string;
  countryCustomer: string;
} {
  if (!order) {
    return { country: "美国", customer: "Dustie Ball", countryCustomer: "美国Dustie Ball" };
  }

  let country =
    normalizeCountryToChinese(order.destination_country) ||
    detectCountryFromAddress(order.shipping_address);

  const rawCustomer = (order.customer_name || "").trim();
  const isOrdoro =
    order.source === "ordoro" ||
    Boolean((order.ordoro_order_number || "").trim()) ||
    RESELLER_CUSTOMER_RE.test(rawCustomer);

  let customer = rawCustomer;
  if (isOrdoro && (!customer || RESELLER_CUSTOMER_RE.test(customer))) {
    const fromTitle = cleanOrdoroOrderTitleToCustomer(order.title, order.ordoro_order_number);
    const fromAddr = extractRecipientFromShippingAddress(order.shipping_address);
    customer = fromTitle || fromAddr || rawCustomer;
  } else if (!customer) {
    customer =
      cleanOrdoroOrderTitleToCustomer(order.title, order.ordoro_order_number) ||
      extractRecipientFromShippingAddress(order.shipping_address);
  }

  // Clean trailing date / junk suffix from customer name if present
  customer = customer
    .replace(/\s*\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b.*$/g, "")
    .replace(/\s*成交订单\s*$/g, "")
    .trim();

  // If country is still empty, check if customer already starts with a Chinese country name
  if (!country) {
    for (const cn of CHINESE_COUNTRIES) {
      if (customer.startsWith(cn)) {
        country = cn;
        break;
      }
    }
  }

  // Avoid duplicate country prefix (e.g. "美国" + "美国Dustie Ball" -> "美国Dustie Ball")
  let strippedCustomer = customer;
  if (country && strippedCustomer.startsWith(country)) {
    strippedCustomer = strippedCustomer.slice(country.length).replace(/^[\s:：·-]+/, "").trim();
  }

  const countryCustomer =
    country && strippedCustomer
      ? `${country}${strippedCustomer}`
      : country || strippedCustomer || "";

  return {
    country,
    customer: strippedCustomer || customer,
    countryCustomer,
  };
}

export function orderItemLabelQty(item?: TradeOrderItem | null): number {
  if (!item) return 0;
  const rawQty = Number(item.quantity);
  const cancelled = Math.max(0, Number(item.cancelled_quantity) || 0);
  if (!Number.isFinite(rawQty)) return 0;
  return Math.max(0, rawQty - cancelled);
}

export function labelItems(order?: TradeOrder | null) {
  return tradeActiveItems(order?.items || []).filter((it) => orderItemLabelQty(it) > 0);
}

function labelQty(item?: TradeOrderItem | null) {
  return orderItemLabelQty(item);
}

export function buildOrderBindContext(
  order: TradeOrder | null,
  activeItem?: TradeOrderItem | null,
  cartonNo = "1/1",
  encryptedQR = "",
): LabelBindContext {
  const today = new Date().toISOString().slice(0, 10);
  if (!order) {
    return {
      orderNo: "ORD-0001",
      country: "墨西哥",
      customer: "Cristian",
      countryCustomer: "墨西哥Cristian",
      trackingNo: "",
      cartonNo,
      date: today,
      sku: "A660-2005-T506#L14R03",
      productName: "Teach Pendant Touch Screen",
      spec: "",
      qty: "1",
      unit: "PCS",
      encryptedQR: encryptedQR || "YAERP1:PREVIEW_ENCRYPTED_QR",
      items: [
        { sku: "A660-2005-T506#L14R03", productName: "", spec: "", qty: 4, unit: "PCS" },
        { sku: "A90L-0001-0510", productName: "", spec: "", qty: 2, unit: "PCS" },
      ],
    };
  }
  const active = labelItems(order);
  const item = activeItem || active[0];
  const { country, customer, countryCustomer } = resolveOrderCountryAndCustomer(order);
  const trackingNo =
    (order.parcels || []).find((p) => (p.tracking_no || "").trim())?.tracking_no?.trim() ||
    order.ordoro_order_number ||
    order.order_no;

  return {
    orderNo: order.order_no,
    country,
    customer,
    countryCustomer,
    trackingNo,
    cartonNo,
    date: today,
    sku: labelPartNumber(item?.sku || item?.product_name || ""),
    productName: (item?.product_name || item?.sku || "").trim(),
    spec: (item?.specification || "").trim(),
    qty: formatQtyNumber(labelQty(item)),
    unit: (item?.unit || "PCS").trim(),
    encryptedQR: encryptedQR || "",
    items: active.map((it) => ({
      sku: labelPartNumber(it.sku || it.product_name || ""),
      productName: (it.product_name || "").trim(),
      spec: (it.specification || "").trim(),
      qty: labelQty(it),
      unit: (it.unit || "PCS").trim(),
    })),
  };
}

/**
 * Instantiates a scene for printing a specific SKU/box context while
 * replacing {{variables}} and preserving every hand-drawn line, box, and table.
 */
export function instantiateSceneForContext(scene: LabelSceneDoc, ctx: LabelBindContext): LabelSceneDoc {
  return {
    ...scene,
    elements: scene.elements.map((el) => {
      if (el.type === "text") {
        return { ...el, text: resolveTemplateText(el.text, ctx) };
      }
      if (el.type === "barcode") {
        return { ...el, value: resolveTemplateText(el.value, ctx) };
      }
      if (el.type === "qrcode") {
        const val =
          el.mode === "encrypted"
            ? ctx.encryptedQR || resolveTemplateText(el.value, ctx)
            : resolveTemplateText(el.value, ctx);
        return { ...el, value: val };
      }
      if (el.type === "table") {
        const nextCells: Record<string, CanvasTableCell> = {};
        Object.entries(el.cells).forEach(([k, cell]) => {
          nextCells[k] = { ...cell, text: resolveTemplateText(cell.text, ctx) };
        });
        return { ...el, cells: nextCells };
      }
      return { ...el };
    }),
  };
}

/** Computes covered cells map for rowSpan/colSpan inside a CanvasTableElement. */
export function computeTableCoverage(table: CanvasTableElement): Set<string> {
  const covered = new Set<string>();
  const rows = table.rowHeights.length;
  const cols = table.colWidths.length;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const k = cellKey(r, c);
      if (covered.has(k)) continue;
      const cell = table.cells[k];
      const rs = Math.max(1, Math.min(rows - r, cell?.rowSpan || 1));
      const cs = Math.max(1, Math.min(cols - c, cell?.colSpan || 1));
      for (let dr = 0; dr < rs; dr += 1) {
        for (let dc = 0; dc < cs; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          covered.add(cellKey(r + dr, c + dc));
        }
      }
    }
  }
  return covered;
}

/**
 * Standard clean 3-column trade/Ordoro warehouse label (matching real Excel sheets):
 * Row 0: 国家： | <国家+客户名> (merged B1:C1)
 * Row 1: No.   | Part number | QTY
 * Row 2+: 1..N | <Part No>   | <Qty>
 * Zero barcode / zero QR / zero order-number clutter by default.
 */
export function buildStandardTradeLabelScene(
  ctx?: LabelBindContext,
  options?: {
    widthMM?: number;
    heightMM?: number;
    includeMarkRow?: boolean;
    markText?: string;
    singleItemOnly?: boolean;
  },
): LabelSceneDoc {
  const includeMark = Boolean(options?.includeMarkRow);
  const itemsToRender =
    ctx && !options?.singleItemOnly && ctx.items.length > 0
      ? ctx.items
      : ctx
        ? [{ sku: ctx.sku, productName: ctx.productName, spec: ctx.spec, qty: Number(ctx.qty) || 1, unit: ctx.unit }]
        : [{ sku: "{{sku}}", productName: "", spec: "", qty: 1, unit: "PCS" }];

  // Default 95mm width cleanly fits 2 columns on standard A4 paper (210mm - 16mm margins - 3mm gap = 191mm / 2 = 95.5mm)
  const widthMM = options?.widthMM ?? 95;
  const autoHeight = includeMark
    ? Math.max(54, Math.min(135, 28 + itemsToRender.length * 11))
    : itemsToRender.length <= 1
      ? 53
      : Math.max(54, Math.min(135, 24 + itemsToRender.length * 11));
  const heightMM = options?.heightMM ?? autoHeight;

  const countryCustomerText = ctx ? ctx.countryCustomer || "" : "{{country_customer}}";
  const makeCell = (
    text: string,
    fontSizePt: number,
    bold: boolean,
    fontFamily: CanvasFontKey = "arial",
    extra?: Partial<CanvasTableCell>,
  ): CanvasTableCell => ({
    text,
    fontFamily,
    fontSizePt,
    bold,
    align: "center",
    vAlign: "middle",
    ...extra,
  });

  const cells: Record<string, CanvasTableCell> = {};
  const rowHeights: number[] = [];
  let rowIdx = 0;

  if (includeMark) {
    cells[cellKey(rowIdx, 0)] = makeCell("唛头：", 10.5, false, "songti");
    cells[cellKey(rowIdx, 1)] = makeCell(options?.markText || "", 11, true, "arial", { colSpan: 2 });
    rowHeights.push(0.22);
    rowIdx += 1;
  }

  cells[cellKey(rowIdx, 0)] = makeCell("国家：", 11, false, "songti");
  cells[cellKey(rowIdx, 1)] = makeCell(countryCustomerText, 12, false, "songti", { colSpan: 2 });
  rowHeights.push(itemsToRender.length <= 2 ? 0.36 : 0.24);
  rowIdx += 1;

  cells[cellKey(rowIdx, 0)] = makeCell("No.", 10, true, "arial");
  cells[cellKey(rowIdx, 1)] = makeCell("Part number", 10, true, "arial");
  cells[cellKey(rowIdx, 2)] = makeCell("QTY", 10, true, "arial");
  rowHeights.push(itemsToRender.length <= 2 ? 0.28 : 0.18);
  rowIdx += 1;

  const remainingWeight = Math.max(0.3, 1 - rowHeights.reduce((a, b) => a + b, 0));
  const perItemWeight = remainingWeight / Math.max(1, itemsToRender.length);
  const skuFontPt = itemsToRender.length >= 6 ? 9 : itemsToRender.length >= 3 ? 10 : 11;

  itemsToRender.forEach((it, idx) => {
    const skuText = ctx ? it.sku : "{{sku}}";
    const qtyText = ctx ? formatQtyNumber(it.qty) : "{{qty}}";
    cells[cellKey(rowIdx, 0)] = makeCell(ctx ? String(idx + 1) : "{{index}}", skuFontPt, true, "arial");
    cells[cellKey(rowIdx, 1)] = makeCell(skuText, skuFontPt, true, "arial");
    cells[cellKey(rowIdx, 2)] = makeCell(qtyText, skuFontPt, true, "arial");
    rowHeights.push(perItemWeight);
    rowIdx += 1;
  });

  const padX = 2.5;
  const padY = 2;
  return {
    version: 2,
    category: "sku",
    widthMM,
    heightMM,
    backgroundColor: "#ffffff",
    borderColor: "#000000",
    borderWidth: 0,
    borderStyle: "none",
    borderRadiusMM: 0,
    elements: [
      {
        id: "carton-grid",
        type: "table",
        x: padX,
        y: padY,
        w: widthMM - padX * 2,
        h: heightMM - padY * 2,
        colWidths: [0.18, 0.66, 0.16],
        rowHeights: normalizeFractions(rowHeights),
        borderColor: "#000000",
        borderWidth: 1.35,
        borderStyle: "solid",
        cells,
        autoBindItems: !ctx,
        dataStartRow: includeMark ? 3 : 2,
      },
    ],
  };
}

export function buildSkuCompactPreset(ctx?: LabelBindContext): LabelSceneDoc {
  return buildStandardTradeLabelScene(ctx, { widthMM: 100, heightMM: 40 });
}

export function buildSkuDetailedPreset(ctx?: LabelBindContext): LabelSceneDoc {
  return buildStandardTradeLabelScene(ctx, { widthMM: 100, heightMM: 60 });
}

export function buildShippingMarkPreset(ctx?: LabelBindContext): LabelSceneDoc {
  return buildStandardTradeLabelScene(ctx, {
    widthMM: 100,
    heightMM: 52,
    includeMarkRow: true,
    markText: "",
  });
}

// The row template stays editable. Expand only at preview/print time so
// saving a layout never binds the next order to today's customer or SKUs.
export function buildPhotoPackingPreset(_ctx?: LabelBindContext): LabelSceneDoc {
  const cell=(text:string,size=11,bold=true):CanvasTableCell=>({text,fontFamily:"arial",fontSizePt:size,bold,align:"center",vAlign:"middle"});
  return {
    version:2,category:"packing",widthMM:95,heightMM:53,backgroundColor:"#ffffff",
    borderColor:"#000000",borderWidth:0,borderStyle:"none",borderRadiusMM:0,
    elements:[{
      id:"carton-grid",type:"table",x:2.5,y:2,w:90,h:49,
      colWidths:[.18,.66,.16],rowHeights:[.40,.27,.33],
      borderColor:"#000000",borderWidth:1.3,borderStyle:"solid",
      cells:{
        "0:0":{...cell("国家",11,false),fontFamily:"songti"},
        "0:1":{...cell("{{country_customer}}",12,false),fontFamily:"songti",colSpan:2},
        "1:0":cell("No.",10),"1:1":cell("Part number",10),"1:2":cell("QTY",10),
        "2:0":cell("{{index}}"),"2:1":cell("{{sku}}"),"2:2":cell("{{qty}}")
      }, autoBindItems:true,dataStartRow:2,
    }],
  };
}

function rebalanceExpandedRowHeights(
  baseRowHeights: number[],
  startRow: number,
  repeatCount: number,
): number[] {
  const normalizedBase = normalizeFractions(baseRowHeights);
  const repeat = Math.max(1, repeatCount);
  const dataWeight = normalizedBase[startRow] ?? 0.34;
  const otherWeight = Math.max(0, 1 - dataWeight);

  // When a 1-row template expands into multiple SKUs, keep header rows compact
  // enough so item rows & QTY values stay clearly readable without clipping.
  const desiredDataTotal =
    repeat > 1 && otherWeight > 0.01
      ? Math.min(0.72, Math.max(dataWeight, repeat / (repeat + 1.6)))
      : dataWeight;
  const otherScale =
    otherWeight > 0.01 ? (1 - desiredDataTotal) / otherWeight : 1;

  const result: number[] = [];
  normalizedBase.forEach((weight, r) => {
    if (r === startRow) {
      for (let n = 0; n < repeat; n += 1) {
        result.push(desiredDataTotal / repeat);
      }
    } else {
      result.push(weight * otherScale);
    }
  });
  return normalizeFractions(result);
}

export function expandLabelRows(scene: LabelSceneDoc, ctx: LabelBindContext): LabelSceneDoc {
  return {
    ...scene,
    elements: scene.elements.map((el) => {
      if (el.type !== "table" || !el.autoBindItems || el.id !== "carton-grid" || !ctx.items.length) {
        return el;
      }
      const start = el.dataStartRow ?? 2;
      if (start >= el.rowHeights.length) return el;
      const cells: CanvasTableElement["cells"] = {};
      let rowCursor = 0;
      el.rowHeights.forEach((_, r) => {
        const repeat = r === start ? ctx.items.length : 1;
        for (let n = 0; n < repeat; n += 1) {
          const row = rowCursor;
          rowCursor += 1;
          el.colWidths.forEach((_, c) => {
            const cell = el.cells[cellKey(r, c)];
            if (!cell) return;
            const it = ctx.items[n];
            const binding = r === start ? { ...ctx, ...it, qty: formatQtyNumber(it.qty) } : ctx;
            cells[cellKey(row, c)] = {
              ...cell,
              text: resolveTemplateText(
                cell.text.replace(/\{\{\s*index\s*\}\}/gi, String((ctx.rowOffset || 0) + n + 1)),
                binding,
              ),
            };
          });
        }
      });
      return {
        ...el,
        cells,
        rowHeights: rebalanceExpandedRowHeights(el.rowHeights, start, ctx.items.length),
      };
    }),
  };
}

interface DetectedStandardTable {
  headerRow: number;
  dataStartRow: number;
  indexCol: number | null;
  skuCol: number;
  qtyCol: number;
  countryRow: number | null;
}

const SKU_HEADER_RE = /^(?:part\s*number|part\s*no\.?|p\/n|sku|item|型号|品名|产品型号)$/i;
const QTY_HEADER_RE = /^(?:qty\.?|quantity|数量|件数)$/i;
const INDEX_HEADER_RE = /^(?:no\.?|#|序号|项次)$/i;
const COUNTRY_LABEL_RE = /^(?:国家|country)\s*[:：]?$/i;

function detectStandardItemTableStructure(table: CanvasTableElement): DetectedStandardTable | null {
  const rows = table.rowHeights.length;
  const cols = table.colWidths.length;
  if (rows < 2 || cols < 2) return null;

  for (let r = 0; r < rows; r += 1) {
    let skuCol = -1;
    let qtyCol = -1;
    let indexCol: number | null = null;
    for (let c = 0; c < cols; c += 1) {
      const txt = (table.cells[cellKey(r, c)]?.text || "").trim();
      if (!txt) continue;
      if (skuCol < 0 && SKU_HEADER_RE.test(txt)) skuCol = c;
      else if (qtyCol < 0 && QTY_HEADER_RE.test(txt)) qtyCol = c;
      else if (indexCol === null && INDEX_HEADER_RE.test(txt)) indexCol = c;
    }
    if (skuCol >= 0 && qtyCol >= 0 && r + 1 < rows) {
      let countryRow: number | null = null;
      for (let cr = 0; cr < r; cr += 1) {
        const leftTxt = (table.cells[cellKey(cr, 0)]?.text || "").trim();
        if (COUNTRY_LABEL_RE.test(leftTxt)) {
          countryRow = cr;
          break;
        }
      }
      return {
        headerRow: r,
        dataStartRow: r + 1,
        indexCol,
        skuCol,
        qtyCol,
        countryRow,
      };
    }
  }
  return null;
}

function normalizeSkuMatchKey(raw?: string | null): string {
  return labelPartNumber(raw || "").trim().toLowerCase();
}

function makeDefaultDataCellStyle(sample?: CanvasTableCell): Omit<CanvasTableCell, "text"> {
  return {
    fontFamily: sample?.fontFamily || "arial",
    fontSizePt: sample?.fontSizePt || 10,
    bold: sample?.bold ?? true,
    align: sample?.align || "center",
    vAlign: sample?.vAlign || "middle",
    color: sample?.color,
    bgColor: sample?.bgColor,
  };
}

/**
 * Synchronizes a saved order scene or legacy static template with the live
 * order item quantities (and added/removed items) while preserving all custom
 * dimensions, borders, fonts, column widths, headers, and A4 layout settings.
 */
export function syncSceneWithOrderItems(
  scene: LabelSceneDoc,
  ctx: LabelBindContext,
  options?: {
    mode?: "saved_order" | "template";
    singleItemOnly?: boolean;
  },
): {
  scene: LabelSceneDoc;
  detectedSingleItemIndex: number | null;
  changed: boolean;
} {
  const mode = options?.mode ?? "saved_order";
  const targetItems =
    options?.singleItemOnly
      ? [{ sku: ctx.sku, productName: ctx.productName, spec: ctx.spec, qty: Number(ctx.qty) || 0, unit: ctx.unit }]
      : ctx.items;

  if (!targetItems.length || !Array.isArray(scene.elements)) {
    return { scene, detectedSingleItemIndex: null, changed: false };
  }

  let detectedSingleItemIndex: number | null = null;
  let changed = false;

  const nextElements = scene.elements.map((el) => {
    if (el.type !== "table") return el;
    // Dynamic tables already bind live order items at render/print time via expandLabelRows.
    if (el.autoBindItems) return el;

    const structure = detectStandardItemTableStructure(el);
    if (!structure) return el;

    const { headerRow, dataStartRow, indexCol, skuCol, qtyCol, countryRow } = structure;
    const cols = el.colWidths.length;
    const rows = el.rowHeights.length;

    const nextCells: Record<string, CanvasTableCell> = {};
    Object.entries(el.cells).forEach(([k, cell]) => {
      nextCells[k] = { ...cell };
    });

    // Update country/customer row when applying a template or when saved order cell is blank
    if (countryRow !== null && cols > 1 && ctx.countryCustomer) {
      const ck = cellKey(countryRow, 1);
      const curCountryCell = nextCells[ck];
      const curText = (curCountryCell?.text || "").trim();
      if (mode === "template" || !curText) {
        if (curText !== ctx.countryCustomer) {
          nextCells[ck] = {
            ...(curCountryCell || {
              fontFamily: "songti",
              fontSizePt: 12,
              bold: false,
              align: "center",
              vAlign: "middle",
              colSpan: Math.max(1, cols - 1),
            }),
            text: ctx.countryCustomer,
          };
          changed = true;
        }
      }
    }

    const rebuildAllDataRows = (itemsToFill: typeof targetItems) => {
      const rebuiltCells: Record<string, CanvasTableCell> = {};
      for (let r = 0; r <= headerRow; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const k = cellKey(r, c);
          if (nextCells[k]) rebuiltCells[k] = { ...nextCells[k] };
        }
      }

      const indexStyle = makeDefaultDataCellStyle(
        indexCol !== null ? el.cells[cellKey(dataStartRow, indexCol)] : undefined,
      );
      const skuStyle = makeDefaultDataCellStyle(el.cells[cellKey(dataStartRow, skuCol)]);
      const qtyStyle = makeDefaultDataCellStyle(el.cells[cellKey(dataStartRow, qtyCol)]);

      itemsToFill.forEach((it, idx) => {
        const r = dataStartRow + idx;
        for (let c = 0; c < cols; c += 1) {
          const sample = el.cells[cellKey(dataStartRow, c)];
          if (c === indexCol) {
            rebuiltCells[cellKey(r, c)] = { ...indexStyle, text: String((ctx.rowOffset || 0) + idx + 1) };
          } else if (c === skuCol) {
            rebuiltCells[cellKey(r, c)] = { ...skuStyle, text: it.sku };
          } else if (c === qtyCol) {
            rebuiltCells[cellKey(r, c)] = { ...qtyStyle, text: formatQtyNumber(it.qty) };
          } else if (sample) {
            rebuiltCells[cellKey(r, c)] = { ...sample, text: resolveTemplateText(sample.text, { ...ctx, ...it, qty: formatQtyNumber(it.qty) }) };
          }
        }
      });

      const headerHeights = el.rowHeights.slice(0, dataStartRow);
      const dataTotal = Math.max(0.25, el.rowHeights.slice(dataStartRow).reduce((a, b) => a + b, 0));
      const collapsedBase = [...headerHeights, dataTotal];
      const nextRowHeights = rebalanceExpandedRowHeights(collapsedBase, dataStartRow, itemsToFill.length);

      changed = true;
      return {
        ...el,
        dataStartRow,
        cells: rebuiltCells,
        rowHeights: nextRowHeights,
      };
    };

    if (mode === "template") {
      return rebuildAllDataRows(targetItems);
    }

    // saved_order mode: inspect existing concrete data rows
    const existingDataRows: Array<{ row: number; skuKey: string }> = [];
    for (let r = dataStartRow; r < rows; r += 1) {
      const skuRaw = (el.cells[cellKey(r, skuCol)]?.text || "").trim();
      const qtyRaw = (el.cells[cellKey(r, qtyCol)]?.text || "").trim();
      if (skuRaw || qtyRaw) {
        existingDataRows.push({ row: r, skuKey: normalizeSkuMatchKey(skuRaw) });
      }
    }

    // Single-SKU saved label on a multi-SKU order: sync that matched item's QTY
    if (existingDataRows.length === 1 && targetItems.length > 1) {
      const onlyRow = existingDataRows[0];
      const matchedIdx = targetItems.findIndex(
        (it) => onlyRow.skuKey && normalizeSkuMatchKey(it.sku) === onlyRow.skuKey,
      );
      if (matchedIdx >= 0) {
        detectedSingleItemIndex = matchedIdx;
        const matchedItem = targetItems[matchedIdx];
        const sk = cellKey(onlyRow.row, skuCol);
        const curSku = (nextCells[sk]?.text || "").trim();
        if (curSku !== matchedItem.sku) {
          nextCells[sk] = {
            ...(nextCells[sk] || makeDefaultDataCellStyle(el.cells[cellKey(dataStartRow, skuCol)])),
            text: matchedItem.sku,
          };
          changed = true;
        }
        const expectedQty = formatQtyNumber(matchedItem.qty);
        const qk = cellKey(onlyRow.row, qtyCol);
        const curQty = (nextCells[qk]?.text || "").trim();
        if (curQty !== expectedQty) {
          nextCells[qk] = {
            ...(nextCells[qk] || makeDefaultDataCellStyle(el.cells[cellKey(dataStartRow, qtyCol)])),
            text: expectedQty,
          };
          changed = true;
        }
        return { ...el, cells: nextCells };
      }
    }

    // Check if existing rows match the current order items (exact multiset of SKUs)
    if (existingDataRows.length === targetItems.length) {
      const pool = new Map<string, number[]>();
      targetItems.forEach((it, idx) => {
        const k = normalizeSkuMatchKey(it.sku);
        const list = pool.get(k) || [];
        list.push(idx);
        pool.set(k, list);
      });

      const matchedOrderIndices: number[] = [];
      let allMatched = true;
      for (const rowInfo of existingDataRows) {
        const list = pool.get(rowInfo.skuKey);
        if (!list || list.length === 0) {
          allMatched = false;
          break;
        }
        matchedOrderIndices.push(list.shift()!);
      }

      if (allMatched) {
        existingDataRows.forEach((rowInfo, idx) => {
          const item = targetItems[matchedOrderIndices[idx]];
          const sk = cellKey(rowInfo.row, skuCol);
          const curSku = (nextCells[sk]?.text || "").trim();
          if (curSku !== item.sku) {
            nextCells[sk] = {
              ...(nextCells[sk] || makeDefaultDataCellStyle(el.cells[cellKey(dataStartRow, skuCol)])),
              text: item.sku,
            };
            changed = true;
          }
          const expectedQty = formatQtyNumber(item.qty);
          const qk = cellKey(rowInfo.row, qtyCol);
          const curQty = (nextCells[qk]?.text || "").trim();
          if (curQty !== expectedQty) {
            nextCells[qk] = {
              ...(nextCells[qk] || makeDefaultDataCellStyle(el.cells[cellKey(dataStartRow, qtyCol)])),
              text: expectedQty,
            };
            changed = true;
          }
        });
        return { ...el, cells: nextCells };
      }
    }

    // Order items were added, removed, or renamed since this label was saved -> resync rows
    return rebuildAllDataRows(targetItems);
  });

  return {
    scene: changed ? { ...scene, elements: nextElements } : scene,
    detectedSingleItemIndex,
    changed,
  };
}

/**
 * Converts a concrete order label scene into a reusable dynamic template
 * (autoBindItems: true, {{country_customer}}, {{index}}, {{sku}}, {{qty}})
 * so saving a template from any order never bakes that order's literal SKUs
 * or "1" quantities onto future orders.
 */
export function templatizeSceneForReuse(scene: LabelSceneDoc): LabelSceneDoc {
  const cloned = JSON.parse(JSON.stringify(scene)) as LabelSceneDoc;
  if (isReusableDynamicLabelScene(cloned)) return cloned;

  return {
    ...cloned,
    elements: cloned.elements.map((el) => {
      if (el.type !== "table") return el;
      const structure = detectStandardItemTableStructure(el);
      if (!structure) return el;

      const { headerRow, dataStartRow, indexCol, skuCol, qtyCol, countryRow } = structure;
      const cols = el.colWidths.length;
      const cells: Record<string, CanvasTableCell> = {};

      for (let r = 0; r <= headerRow; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const k = cellKey(r, c);
          if (!el.cells[k]) continue;
          const copied = { ...el.cells[k] };
          if (r === countryRow && c === 1 && !copied.text.includes("{{")) {
            copied.text = "{{country_customer}}";
          }
          cells[k] = copied;
        }
      }

      for (let c = 0; c < cols; c += 1) {
        const sample = el.cells[cellKey(dataStartRow, c)];
        const style = makeDefaultDataCellStyle(sample);
        if (c === indexCol) {
          cells[cellKey(dataStartRow, c)] = { ...style, text: "{{index}}" };
        } else if (c === skuCol) {
          cells[cellKey(dataStartRow, c)] = { ...style, text: "{{sku}}" };
        } else if (c === qtyCol) {
          cells[cellKey(dataStartRow, c)] = { ...style, text: "{{qty}}" };
        } else if (sample) {
          cells[cellKey(dataStartRow, c)] = { ...sample };
        }
      }

      const headerHeights = el.rowHeights.slice(0, dataStartRow);
      const dataTotal = Math.max(0.28, el.rowHeights.slice(dataStartRow).reduce((a, b) => a + b, 0));

      return {
        ...el,
        id: "carton-grid",
        autoBindItems: true,
        dataStartRow,
        cells,
        rowHeights: normalizeFractions([...headerHeights, dataTotal]),
      };
    }),
  };
}

export function buildBlankCanvasPreset(): LabelSceneDoc {
  return {
    version: 2,
    category: "custom",
    widthMM: 100,
    heightMM: 60,
    backgroundColor: "#ffffff",
    borderColor: "#000000",
    borderWidth: 1.4,
    borderStyle: "solid",
    borderRadiusMM: 0,
    elements: [
      {
        id: "txt-blank-title",
        type: "text",
        x: 6,
        y: 6,
        w: 88,
        h: 12,
        text: "双击修改标题，或选择上方工具直接画线 / 画框 / 加表格",
        fontFamily: "yahei",
        fontSizePt: 10,
        bold: true,
        align: "center",
        vAlign: "middle",
        color: "#0f172a",
        bgColor: "transparent",
      },
    ],
  };
}

// Built-in presets ALWAYS emit dynamic placeholder scenes (autoBindItems: true,
// {{country_customer}} / {{sku}} / {{qty}}) so saving/restoring them across
// orders never bakes Order A's literal customer or SKU text onto Order B.
export const BUILTIN_CANVAS_PRESETS: BuiltinCanvasPreset[] = [
  {
    key: "trade-standard-a4-10up",
    name: "A4 常用标准标签（10张/页 · 2×5）",
    description: "国家+客户 / No. / Part number / QTY，自动适配 A4 两列排版",
    category: "sku",
    build: () => buildStandardTradeLabelScene(undefined, { widthMM: 95, heightMM: 53 }),
  },
  {
    key: "trade-standard-a4-8up",
    name: "A4 中大号标签（8张/页 · 2×4）",
    description: "字号更清晰，适合多型号或大一点的包装袋/外箱",
    category: "sku",
    build: () => buildStandardTradeLabelScene(undefined, { widthMM: 95, heightMM: 67.5 }),
  },
  {
    key: "trade-half-a4",
    name: "半张 A4 大箱贴（2张/页）",
    description: "一张 A4 纸上下排 2 张大号外箱标签，远距离清晰可见",
    category: "packing",
    build: () =>
      resizeSceneProportionally(
        buildStandardTradeLabelScene(undefined, { widthMM: 95, heightMM: 67.5 }),
        193.5,
        138.5,
        { scaleFonts: true },
      ),
  },
  {
    key: "trade-mark-100x52",
    name: "带唛头标准标签（A4 8张/页）",
    description: "顶部带「唛头：」行（适合俄罗斯/货代专线唛头）+ 国家客户 + 型号数量",
    category: "packing",
    build: () =>
      buildStandardTradeLabelScene(undefined, {
        widthMM: 95,
        heightMM: 67.5,
        includeMarkRow: true,
        markText: "",
      }),
  },
  {
    key: "blank-free-100x60",
    name: "空白自由画板",
    description: "从零手动画直线、画方框、拖表格与文本框",
    category: "custom",
    build: () => buildBlankCanvasPreset(),
  },
];

// Checks whether a scene uses dynamic order placeholders (safe to reuse across orders)
// rather than baked single-order customer/SKU literals.
export function isReusableDynamicLabelScene(scene: LabelSceneDoc | null | undefined): boolean {
  if (!scene || !Array.isArray(scene.elements)) return false;
  const grid = scene.elements.find((el) => el.type === "table" && el.id === "carton-grid");
  if (!grid || grid.type !== "table") return false;
  if (!grid.autoBindItems) return false;
  const serialized = JSON.stringify(grid.cells || []);
  return serialized.includes("{{");
}

const LOCAL_TEMPLATES_KEY = "yaerp:visual-label-templates:v2";
const LOCAL_LAST_SCENE_KEY = "yaerp:visual-label-last-scene:v2";

export function loadLocalTemplates(): RemoteLabelTemplate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RemoteLabelTemplate[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalTemplates(list: RemoteLabelTemplate[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_TEMPLATES_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export function loadLastScene(): LabelSceneDoc | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_LAST_SCENE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LabelSceneDoc>;
    if (parsed && parsed.version === 2 && Array.isArray(parsed.elements)) {
      return parsed as LabelSceneDoc;
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLastScene(scene: LabelSceneDoc) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_LAST_SCENE_KEY, JSON.stringify(scene));
  } catch {
    // ignore
  }
}
