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
    .replace(/\{\{\s*qr_encrypted\s*\}\}/gi, ctx.encryptedQR || "");
}

export function labelItems(order?:TradeOrder|null) {
  return tradeActiveItems(order?.items || []).filter(it=>it.quantity>(it.cancelled_quantity||0));
}

function labelQty(item?:TradeOrderItem|null) {
  if(!item)return 0;
  const effective=Math.max(0,item.quantity-(item.cancelled_quantity||0));
  return Math.min(item.packed_quantity || effective, effective);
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
    sku: labelPartNumber(item?.sku || item?.product_name || order.order_no),
    productName: (item?.product_name || item?.sku || "").trim(),
    spec: (item?.specification || "").trim(),
    qty: formatQtyNumber(labelQty(item)),
    unit: (item?.unit || "PCS").trim(),
    encryptedQR: encryptedQR || "",
    items: active.map((it) => ({
      sku: labelPartNumber(it.sku || it.product_name || `LINE-${it.line_no}`),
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
        x: 2,
        y: 2,
        w: 45,
        h: 23,
        colWidths: [0.24, 0.52, 0.24],
        rowHeights: [0.54, 0.46],
        borderColor: "#000000",
        borderWidth: 1.3,
        borderStyle: "solid",
        cells: {
          "0:0": { text: "SKU", fontFamily: "arial", fontSizePt: 8.5, bold: true, align: "center", vAlign: "middle", bgColor: "#f8fafc" },
          "0:1": { text: "{{sku}}", fontFamily: "mono", fontSizePt: 10.5, bold: true, align: "center", vAlign: "middle" },
          "0:2": { text: "QTY\n{{qty}}", fontFamily: "arial", fontSizePt: 8.5, bold: true, align: "center", vAlign: "middle", rowSpan: 2 },
          "1:0": { text: "品名", fontFamily: "yahei", fontSizePt: 8, bold: true, align: "center", vAlign: "middle", bgColor: "#f8fafc" },
          "1:1": { text: "{{product_name}}", fontFamily: "yahei", fontSizePt: 8, bold: false, align: "center", vAlign: "middle" },
        },
      },
      {
        id: "qr-sku-encrypted",
        type: "qrcode",
        x: 48.5,
        y: 2,
        w: 19.5,
        h: 23,
        mode: "encrypted",
        value: "{{qr_encrypted}}",
        caption: "YaERP 专属码",
        showCaption: true,
        color: "#000000",
      },
      {
        id: "bc-sku-main",
        type: "barcode",
        x: 4,
        y: 26.5,
        w: 62,
        h: 11.5,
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
        x: 3,
        y: 3,
        w: 66,
        h: 36,
        colWidths: [0.24, 0.52, 0.24],
        rowHeights: [0.34, 0.34, 0.32],
        borderColor: "#000000",
        borderWidth: 1.4,
        borderStyle: "solid",
        cells: {
          "0:0": { text: "Part No.", fontFamily: "arial", fontSizePt: 9.5, bold: true, align: "center", vAlign: "middle", bgColor: "#f1f5f9" },
          "0:1": { text: "{{sku}}", fontFamily: "mono", fontSizePt: 12, bold: true, align: "center", vAlign: "middle", colSpan: 2 },
          "1:0": { text: "品名/规格", fontFamily: "yahei", fontSizePt: 9, bold: true, align: "center", vAlign: "middle", bgColor: "#f1f5f9" },
          "1:1": { text: "{{product_name}}", fontFamily: "yahei", fontSizePt: 9.5, bold: false, align: "center", vAlign: "middle" },
          "1:2": { text: "QTY: {{qty}}", fontFamily: "arial", fontSizePt: 10.5, bold: true, align: "center", vAlign: "middle" },
          "2:0": { text: "订单", fontFamily: "yahei", fontSizePt: 9, bold: true, align: "center", vAlign: "middle", bgColor: "#f1f5f9" },
          "2:1": { text: "{{order_no}}", fontFamily: "mono", fontSizePt: 9, bold: false, align: "center", vAlign: "middle" },
          "2:2": { text: "QC PASS", fontFamily: "arial", fontSizePt: 9, bold: true, align: "center", vAlign: "middle" },
        },
      },
      {
        id: "qr-sku-100x60",
        type: "qrcode",
        x: 71,
        y: 3,
        w: 26,
        h: 36,
        mode: "encrypted",
        value: "{{qr_encrypted}}",
        caption: "YaERP 加密二维码",
        showCaption: true,
        color: "#000000",
      },
      {
        id: "bc-sku-100x60",
        type: "barcode",
        x: 6,
        y: 41.5,
        w: 88,
        h: 15.5,
        value: "{{sku}}",
        showText: true,
        fontSizePt: 8.5,
        color: "#000000",
      },
    ],
  };
}

// The row template stays editable. Expand only at preview/print time so
// saving a layout never binds the next order to today's customer or SKUs.
export function buildPhotoPackingPreset(_ctx?: LabelBindContext): LabelSceneDoc {
  const cell=(text:string,size=11,bold=true):CanvasTableCell=>({text,fontFamily:"arial",fontSizePt:size,bold,align:"center",vAlign:"middle"});
  return {
    version:2,category:"packing",widthMM:100,heightMM:40,backgroundColor:"#ffffff",
    borderColor:"#000000",borderWidth:0,borderStyle:"none",borderRadiusMM:0,
    elements:[{
      id:"carton-grid",type:"table",x:3,y:2,w:94,h:36,
      colWidths:[.18,.66,.16],rowHeights:[.42,.27,.31],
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

export function expandLabelRows(scene:LabelSceneDoc,ctx:LabelBindContext):LabelSceneDoc {
  return {...scene,elements:scene.elements.map(el=>{
    if(el.type!=="table" || !el.autoBindItems || el.id!=="carton-grid" || !ctx.items.length)return el;
    const start=el.dataStartRow??2;
    if(start>=el.rowHeights.length)return el;
    const cells:CanvasTableElement["cells"]={};
    const rowHeights:number[]=[];
    el.rowHeights.forEach((weight,r)=>{
      const repeat=r===start?ctx.items.length:1;
      for(let n=0;n<repeat;n++){
        const row=rowHeights.length;
        rowHeights.push(weight/repeat);
        el.colWidths.forEach((_,c)=>{
          const cell=el.cells[cellKey(r,c)];
          if(!cell)return;
          const it=ctx.items[n];
          const binding=r===start?{...ctx,...it,qty:formatQtyNumber(it.qty)}:ctx;
          cells[cellKey(row,c)]={...cell,text:resolveTemplateText(cell.text.replace(/\{\{index\}\}/g,String((ctx.rowOffset||0)+n+1)),binding)};
        });
      }
    });
    return {...el,cells,rowHeights};
  })};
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
    name: "外箱标签 (100×40mm)",
    description: "国家、客户、型号和每箱数量，随订单自动填充",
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
