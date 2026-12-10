"use client";

import type { TradeOrder, TradeOrderItem } from "@/types";
import { tradeActiveItems } from "@/lib/tradeItems";

export type CanvasFontKey = "songti" | "yahei" | "heiti" | "arial" | "times" | "mono";
export type CanvasAlign = "left" | "center" | "right";
export type CanvasVAlign = "top" | "middle" | "bottom";
export type CanvasLineStyle = "solid" | "dashed" | "dotted" | "double";
export type CanvasTool = "select" | "line" | "rect" | "text" | "table" | "barcode";
export type LabelTemplateCategory = "sku" | "packing" | "custom";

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

export type CanvasElement =
  | CanvasTableElement
  | CanvasLineElement
  | CanvasRectElement
  | CanvasTextElement
  | CanvasBarcodeElement;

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
}

export interface LabelBindContext {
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
    .replace(/\{\{\s*date\s*\}\}/gi, ctx.date);
}

export function buildOrderBindContext(
  order: TradeOrder | null,
  activeItem?: TradeOrderItem | null,
  cartonNo = "1/1",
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
      items: [
        { sku: "A660-2005-T506#L14R03", productName: "", spec: "", qty: 4, unit: "PCS" },
        { sku: "A90L-0001-0510", productName: "", spec: "", qty: 2, unit: "PCS" },
      ],
    };
  }
  const active = tradeActiveItems(order.items || []);
  const item = activeItem || active[0];
  const country = (order.destination_country || "").trim();
  const customer = (order.customer_name || "").trim();
  const countryCustomer = `${country}${customer}`.trim() || order.order_no;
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
    sku: (item?.sku || item?.product_name || order.order_no).trim(),
    productName: (item?.product_name || item?.sku || "").trim(),
    spec: (item?.specification || "").trim(),
    qty: formatQtyNumber(item?.packed_quantity || item?.quantity || 1),
    unit: (item?.unit || "PCS").trim(),
    items: active.map((it) => ({
      sku: (it.sku || it.product_name || `LINE-${it.line_no}`).trim(),
      productName: (it.product_name || "").trim(),
      spec: (it.specification || "").trim(),
      qty: it.packed_quantity || it.quantity || 1,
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

export function buildSkuCompactPreset(): LabelSceneDoc {
  return {
    version: 2,
    category: "sku",
    widthMM: 70,
    heightMM: 40,
    backgroundColor: "#ffffff",
    borderColor: "#000000",
    borderWidth: 0,
    borderStyle: "none",
    borderRadiusMM: 0,
    elements: [
      {
        id: "tbl-sku-main",
        type: "table",
        x: 2.5,
        y: 2.5,
        w: 65,
        h: 22,
        colWidths: [0.24, 0.56, 0.2],
        rowHeights: [0.55, 0.45],
        borderColor: "#000000",
        borderWidth: 1.4,
        borderStyle: "solid",
        cells: {
          "0:0": { text: "SKU", fontFamily: "arial", fontSizePt: 9, bold: true, align: "center", vAlign: "middle", bgColor: "#f8fafc" },
          "0:1": { text: "{{sku}}", fontFamily: "mono", fontSizePt: 11, bold: true, align: "center", vAlign: "middle" },
          "0:2": { text: "QTY\n{{qty}}", fontFamily: "arial", fontSizePt: 9, bold: true, align: "center", vAlign: "middle", rowSpan: 2 },
          "1:0": { text: "品名", fontFamily: "yahei", fontSizePt: 8, bold: true, align: "center", vAlign: "middle", bgColor: "#f8fafc" },
          "1:1": { text: "{{product_name}}", fontFamily: "yahei", fontSizePt: 8, bold: false, align: "center", vAlign: "middle" },
        },
      },
      {
        id: "bc-sku-main",
        type: "barcode",
        x: 6,
        y: 25.5,
        w: 58,
        h: 12.5,
        value: "{{sku}}",
        showText: true,
        fontSizePt: 7.5,
        color: "#000000",
      },
    ],
  };
}

export function buildSkuDetailedPreset(): LabelSceneDoc {
  return {
    version: 2,
    category: "sku",
    widthMM: 100,
    heightMM: 60,
    backgroundColor: "#ffffff",
    borderColor: "#000000",
    borderWidth: 0,
    borderStyle: "none",
    borderRadiusMM: 0,
    elements: [
      {
        id: "tbl-sku-100x60",
        type: "table",
        x: 3.5,
        y: 3.5,
        w: 93,
        h: 35,
        colWidths: [0.22, 0.56, 0.22],
        rowHeights: [0.34, 0.34, 0.32],
        borderColor: "#000000",
        borderWidth: 1.5,
        borderStyle: "solid",
        cells: {
          "0:0": { text: "Part No.", fontFamily: "arial", fontSizePt: 10, bold: true, align: "center", vAlign: "middle", bgColor: "#f1f5f9" },
          "0:1": { text: "{{sku}}", fontFamily: "mono", fontSizePt: 13, bold: true, align: "center", vAlign: "middle", colSpan: 2 },
          "1:0": { text: "品名/规格", fontFamily: "yahei", fontSizePt: 9.5, bold: true, align: "center", vAlign: "middle", bgColor: "#f1f5f9" },
          "1:1": { text: "{{product_name}}", fontFamily: "yahei", fontSizePt: 10, bold: false, align: "center", vAlign: "middle" },
          "1:2": { text: "QTY: {{qty}}", fontFamily: "arial", fontSizePt: 11, bold: true, align: "center", vAlign: "middle" },
          "2:0": { text: "订单 / 客户", fontFamily: "yahei", fontSizePt: 9, bold: true, align: "center", vAlign: "middle", bgColor: "#f1f5f9" },
          "2:1": { text: "{{order_no}} · {{country_customer}}", fontFamily: "yahei", fontSizePt: 9.5, bold: false, align: "center", vAlign: "middle" },
          "2:2": { text: "QC PASS", fontFamily: "arial", fontSizePt: 9, bold: true, align: "center", vAlign: "middle" },
        },
      },
      {
        id: "bc-sku-100x60",
        type: "barcode",
        x: 10,
        y: 41,
        w: 80,
        h: 16,
        value: "{{sku}}",
        showText: true,
        fontSizePt: 8.5,
        color: "#000000",
      },
    ],
  };
}

export function buildPhotoPackingPreset(ctx: LabelBindContext): LabelSceneDoc {
  const items = ctx.items.length > 0
    ? ctx.items.slice(0, 8)
    : [{ sku: ctx.sku, productName: ctx.productName, spec: ctx.spec, qty: Number(ctx.qty) || 1, unit: ctx.unit }];

  const totalRows = 2 + items.length;
  const bannerFrac = 0.28;
  const headerFrac = 0.14;
  const bodyEachFrac = (1 - bannerFrac - headerFrac) / Math.max(1, items.length);
  const rowHeights = [bannerFrac, headerFrac, ...items.map(() => bodyEachFrac)];

  const cells: Record<string, CanvasTableCell> = {
    "0:0": {
      text: "国家：",
      fontFamily: "songti",
      fontSizePt: 16,
      bold: false,
      align: "center",
      vAlign: "middle",
    },
    "0:1": {
      text: ctx.countryCustomer || "{{country_customer}}",
      colSpan: 2,
      fontFamily: "songti",
      fontSizePt: 28,
      bold: false,
      align: "center",
      vAlign: "middle",
    },
    "1:0": { text: "No.", fontFamily: "yahei", fontSizePt: 13, bold: true, align: "center", vAlign: "middle" },
    "1:1": { text: "Part number", fontFamily: "yahei", fontSizePt: 13, bold: true, align: "center", vAlign: "middle" },
    "1:2": { text: "QTY", fontFamily: "yahei", fontSizePt: 13, bold: true, align: "center", vAlign: "middle" },
  };

  items.forEach((it, idx) => {
    const r = 2 + idx;
    const partText =
      it.productName && it.productName.toLowerCase() !== it.sku.toLowerCase()
        ? `${it.sku}\n${it.productName}`
        : it.sku;
    cells[cellKey(r, 0)] = {
      text: String(idx + 1),
      fontFamily: "yahei",
      fontSizePt: 13,
      bold: false,
      align: "center",
      vAlign: "middle",
    };
    cells[cellKey(r, 1)] = {
      text: partText,
      fontFamily: "yahei",
      fontSizePt: 12.5,
      bold: true,
      align: "center",
      vAlign: "middle",
    };
    cells[cellKey(r, 2)] = {
      text: formatQtyNumber(it.qty),
      fontFamily: "yahei",
      fontSizePt: 13,
      bold: false,
      align: "center",
      vAlign: "middle",
    };
  });

  return {
    version: 2,
    category: "packing",
    widthMM: 150,
    heightMM: 100,
    backgroundColor: "#ffffff",
    borderColor: "#000000",
    borderWidth: 0,
    borderStyle: "none",
    borderRadiusMM: 0,
    elements: [
      {
        id: "tbl-packing-photo",
        type: "table",
        x: 6,
        y: 6,
        w: 138,
        h: 88,
        colWidths: [0.16, 0.67, 0.17],
        rowHeights: normalizeFractions(rowHeights),
        borderColor: "#000000",
        borderWidth: 1.8,
        borderStyle: "solid",
        cells,
        autoBindItems: true,
        dataStartRow: 2,
      },
    ],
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

export const BUILTIN_CANVAS_PRESETS: BuiltinCanvasPreset[] = [
  {
    key: "sku-compact-70x40",
    name: "SKU 精简网格标签 (70×40mm)",
    description: "带 SKU、品名、数量与条码，支持手动画线改格子",
    category: "sku",
    build: () => buildSkuCompactPreset(),
  },
  {
    key: "sku-detailed-100x60",
    name: "SKU 大号定制标签 (100×60mm)",
    description: "大字号型号 + 客户订单 + QC 栏 + 条码",
    category: "sku",
    build: () => buildSkuDetailedPreset(),
  },
  {
    key: "packing-photo-150x100",
    name: "外贸装箱单 · 实拍图同款 (150×100mm)",
    description: "宋体国家+客户合并表头，黑框三列，直接拖线改格与双击改字",
    category: "packing",
    build: (ctx) => buildPhotoPackingPreset(ctx),
  },
  {
    key: "blank-free-100x60",
    name: "空白自由画板 (100×60mm)",
    description: "从零手动画直线、画方框、拖表格与文本框",
    category: "custom",
    build: () => buildBlankCanvasPreset(),
  },
];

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
