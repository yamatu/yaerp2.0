export type LabelFontKey =
  | "songti"
  | "yahei"
  | "heiti"
  | "arial"
  | "times"
  | "mono";

export type LabelBorderStyle = "solid" | "dashed" | "double" | "none";
export type LabelShapePreset = "rect" | "rounded_sm" | "rounded_lg" | "pill" | "custom";
export type LabelAlign = "left" | "center" | "right";
export type LabelGroupingMode = "whole_order" | "by_group" | "by_item";

export type LabelColumnField =
  | "row_no"
  | "part_number"
  | "sku_only"
  | "product_name"
  | "specification"
  | "qty"
  | "qty_unit"
  | "unit"
  | "weight"
  | "carton"
  | "barcode"
  | "custom";

export interface LabelTableColumn {
  id: string;
  field: LabelColumnField;
  header: string;
  widthPct: number;
  align: LabelAlign;
  bold?: boolean;
  customValue?: string;
}

export interface LabelCustomRow {
  id: string;
  sku: string;
  productName: string;
  specification: string;
  quantity: number;
  unit: string;
  weightKg: number;
  customText: string;
  // Optional free-form display text for Part number cell (supports multi-line).
  partDisplay?: string;
}

export interface PackingLabelDesign {
  templateId: string;
  templateName: string;
  // Layout & grouping
  printMode: "printer" | "sheet";
  groupingMode: LabelGroupingMode;
  // Shape & Box frame
  shapePreset: LabelShapePreset;
  borderRadiusMM: number;
  outerPaddingMM: number;
  outerBorderWidthMM: number;
  innerBorderWidthMM: number;
  borderStyle: LabelBorderStyle;
  borderColor: string;
  backgroundColor: string;
  textColor: string;
  // Top Banner (e.g. "国家：" | "墨西哥Cristian")
  showBanner: boolean;
  bannerShowLeftLabel: boolean;
  bannerLeftLabel: string;
  bannerLeftWidthPct: number;
  bannerCustomText: string; // Empty = auto-fill Country + CustomerName
  bannerHeightMM: number;
  bannerFont: LabelFontKey;
  bannerLabelFontMM: number;
  bannerValueFontMM: number;
  bannerValueBold: boolean;
  bannerAlign: LabelAlign;
  bannerBgColor: string;
  bannerTextColor: string;
  // Optional Meta Strip (Order No / Carton No / Date / Destination)
  showMetaStrip: boolean;
  showOrderNo: boolean;
  showCartonNo: boolean;
  showShipDate: boolean;
  showDestination: boolean;
  metaFontMM: number;
  // Main Table
  showTable: boolean;
  showTableHeader: boolean;
  tableHeaderBgColor: string;
  tableHeaderTextColor: string;
  tableHeaderFont: LabelFontKey;
  tableHeaderFontMM: number;
  tableHeaderBold: boolean;
  tableHeaderHeightMM: number;
  tableBodyFont: LabelFontKey;
  tableBodyFontMM: number;
  tableBodyBold: boolean;
  tableBodyLineHeight: number;
  tableRowMinHeightMM: number;
  partIncludeProductName: boolean;
  partIncludeSpec: boolean;
  columns: LabelTableColumn[];
  // Optional Barcode Block
  showBarcode: boolean;
  barcodeTarget: "order_no" | "first_sku" | "custom";
  barcodeCustomValue: string;
  barcodeHeightMM: number;
  // Optional Footer Block
  showFooter: boolean;
  showDimensions: boolean;
  footerLeftText: string;
  footerRightText: string;
  footerFont: LabelFontKey;
  footerFontMM: number;
  footerAlign: LabelAlign;
}

export interface SavedLabelTemplate {
  id: string;
  name: string;
  widthMM: number;
  heightMM: number;
  design: PackingLabelDesign;
  createdAt: string;
}

export const LABEL_FONT_OPTIONS: Array<{
  key: LabelFontKey;
  label: string;
  css: string;
}> = [
  {
    key: "songti",
    label: "宋体 / 衬线（实拍图标题同款）",
    css: "'SimSun', 'Songti SC', 'Noto Serif SC', 'STSong', Georgia, serif",
  },
  {
    key: "yahei",
    label: "微软雅黑 / 苹方（清晰无衬线）",
    css: "'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', Arial, sans-serif",
  },
  {
    key: "heiti",
    label: "黑体 / 粗体工业风",
    css: "'SimHei', 'Heiti SC', 'Noto Sans SC', 'Arial Black', sans-serif",
  },
  {
    key: "arial",
    label: "Arial / Helvetica（英文标准）",
    css: "Arial, 'Helvetica Neue', Helvetica, 'PingFang SC', sans-serif",
  },
  {
    key: "times",
    label: "Times New Roman（外贸英文衬线）",
    css: "'Times New Roman', Times, 'SimSun', Georgia, serif",
  },
  {
    key: "mono",
    label: "等宽编码字体（SKU / 料号专用）",
    css: "'JetBrains Mono', 'SFMono-Regular', Consolas, 'Courier New', monospace",
  },
];

export function fontCssFor(key: LabelFontKey): string {
  return (
    LABEL_FONT_OPTIONS.find((item) => item.key === key)?.css ||
    LABEL_FONT_OPTIONS[1].css
  );
}

export const COLUMN_FIELD_OPTIONS: Array<{
  field: LabelColumnField;
  defaultHeader: string;
  defaultWidth: number;
  defaultAlign: LabelAlign;
}> = [
  { field: "row_no", defaultHeader: "No.", defaultWidth: 16, defaultAlign: "center" },
  { field: "part_number", defaultHeader: "Part number", defaultWidth: 66, defaultAlign: "center" },
  { field: "sku_only", defaultHeader: "SKU", defaultWidth: 32, defaultAlign: "center" },
  { field: "product_name", defaultHeader: "Description", defaultWidth: 36, defaultAlign: "left" },
  { field: "specification", defaultHeader: "Spec", defaultWidth: 24, defaultAlign: "left" },
  { field: "qty", defaultHeader: "QTY", defaultWidth: 18, defaultAlign: "center" },
  { field: "qty_unit", defaultHeader: "QTY / Unit", defaultWidth: 20, defaultAlign: "center" },
  { field: "unit", defaultHeader: "Unit", defaultWidth: 12, defaultAlign: "center" },
  { field: "weight", defaultHeader: "G.W.(KG)", defaultWidth: 16, defaultAlign: "center" },
  { field: "carton", defaultHeader: "C/NO", defaultWidth: 14, defaultAlign: "center" },
  { field: "barcode", defaultHeader: "Barcode", defaultWidth: 30, defaultAlign: "center" },
  { field: "custom", defaultHeader: "Remark", defaultWidth: 20, defaultAlign: "center" },
];

// Preset 1: Exact replica of the user's real-world photo packing slip / box sticker!
export const PHOTO_CLASSIC_DESIGN: PackingLabelDesign = {
  templateId: "photo_classic",
  templateName: "经典装箱单（实拍图同款）",
  printMode: "printer",
  groupingMode: "whole_order",
  shapePreset: "rect",
  borderRadiusMM: 0,
  outerPaddingMM: 6,
  outerBorderWidthMM: 0.65,
  innerBorderWidthMM: 0.55,
  borderStyle: "solid",
  borderColor: "#000000",
  backgroundColor: "#ffffff",
  textColor: "#000000",
  showBanner: true,
  bannerShowLeftLabel: true,
  bannerLeftLabel: "国家：",
  bannerLeftWidthPct: 16,
  bannerCustomText: "",
  bannerHeightMM: 22,
  bannerFont: "songti",
  bannerLabelFontMM: 5.5,
  bannerValueFontMM: 13.5,
  bannerValueBold: false,
  bannerAlign: "center",
  bannerBgColor: "#ffffff",
  bannerTextColor: "#000000",
  showMetaStrip: false,
  showOrderNo: true,
  showCartonNo: true,
  showShipDate: false,
  showDestination: false,
  metaFontMM: 3.2,
  showTable: true,
  showTableHeader: true,
  tableHeaderBgColor: "#ffffff",
  tableHeaderTextColor: "#000000",
  tableHeaderFont: "arial",
  tableHeaderFontMM: 4.8,
  tableHeaderBold: true,
  tableHeaderHeightMM: 11,
  tableBodyFont: "arial",
  tableBodyFontMM: 4.7,
  tableBodyBold: true,
  tableBodyLineHeight: 1.32,
  tableRowMinHeightMM: 12,
  partIncludeProductName: true,
  partIncludeSpec: false,
  columns: [
    { id: "col-no", field: "row_no", header: "No.", widthPct: 16, align: "center", bold: true },
    { id: "col-part", field: "part_number", header: "Part number", widthPct: 66, align: "center", bold: true },
    { id: "col-qty", field: "qty", header: "QTY", widthPct: 18, align: "center", bold: true },
  ],
  showBarcode: false,
  barcodeTarget: "order_no",
  barcodeCustomValue: "",
  barcodeHeightMM: 10,
  showFooter: false,
  showDimensions: false,
  footerLeftText: "MADE IN CHINA",
  footerRightText: "",
  footerFont: "arial",
  footerFontMM: 3.2,
  footerAlign: "left",
};

// Preset 2: Warehouse Carton Mark + Barcode + C/NO
export const WAREHOUSE_BARCODE_DESIGN: PackingLabelDesign = {
  ...PHOTO_CLASSIC_DESIGN,
  templateId: "warehouse_barcode",
  templateName: "仓库箱唛 + 条码明细",
  groupingMode: "by_group",
  shapePreset: "rounded_sm",
  borderRadiusMM: 2.5,
  outerPaddingMM: 4,
  bannerHeightMM: 16,
  bannerValueFontMM: 9.5,
  bannerFont: "yahei",
  bannerValueBold: true,
  bannerBgColor: "#f8fafc",
  showMetaStrip: true,
  showOrderNo: true,
  showCartonNo: true,
  showShipDate: true,
  showDestination: true,
  tableHeaderBgColor: "#f1f5f9",
  tableHeaderFontMM: 3.8,
  tableBodyFontMM: 3.8,
  tableRowMinHeightMM: 9,
  showBarcode: true,
  barcodeTarget: "order_no",
  barcodeHeightMM: 10,
  showFooter: true,
  showDimensions: true,
  footerLeftText: "MADE IN CHINA",
  footerRightText: "HANDLE WITH CARE",
};

// Preset 3: Rounded Minimalist Shipping Mark
export const ROUNDED_MODERN_DESIGN: PackingLabelDesign = {
  ...PHOTO_CLASSIC_DESIGN,
  templateId: "rounded_modern",
  templateName: "圆角商务箱贴（含规格）",
  shapePreset: "rounded_lg",
  borderRadiusMM: 7,
  outerPaddingMM: 5,
  outerBorderWidthMM: 0.8,
  innerBorderWidthMM: 0.45,
  borderColor: "#1e293b",
  bannerFont: "yahei",
  bannerValueBold: true,
  bannerValueFontMM: 10,
  bannerHeightMM: 18,
  bannerBgColor: "#f1f5f9",
  tableHeaderBgColor: "#1e293b",
  tableHeaderTextColor: "#ffffff",
  tableHeaderFont: "yahei",
  tableHeaderFontMM: 4.0,
  tableBodyFont: "mono",
  tableBodyFontMM: 4.0,
  columns: [
    { id: "col-no", field: "row_no", header: "No.", widthPct: 12, align: "center", bold: true },
    { id: "col-sku", field: "sku_only", header: "SKU / Part No.", widthPct: 44, align: "left", bold: true },
    { id: "col-name", field: "product_name", header: "Description", widthPct: 28, align: "left", bold: false },
    { id: "col-qty", field: "qty_unit", header: "QTY", widthPct: 16, align: "center", bold: true },
  ],
  showMetaStrip: true,
  showOrderNo: true,
  showCartonNo: true,
  showFooter: true,
  footerLeftText: "MADE IN CHINA",
};

export const BUILTIN_LABEL_PRESETS: Array<{
  id: string;
  name: string;
  desc: string;
  widthMM: number;
  heightMM: number;
  design: PackingLabelDesign;
}> = [
  {
    id: "photo_classic",
    name: "经典装箱单（实拍图同款）",
    desc: "宋体「国家：墨西哥Cristian」+ No. / Part number / QTY 黑框标准箱贴",
    widthMM: 150,
    heightMM: 100,
    design: PHOTO_CLASSIC_DESIGN,
  },
  {
    id: "warehouse_barcode",
    name: "仓库箱唛 + 条码明细",
    desc: "含业务单号、箱号 C/NO、Code128 条码、箱规毛重与产品明细",
    widthMM: 150,
    heightMM: 100,
    design: WAREHOUSE_BARCODE_DESIGN,
  },
  {
    id: "rounded_modern",
    name: "圆角商务箱贴（四列表格）",
    desc: "圆角外框 + 深色表头 + SKU / 品名独立分列 + 数量单位",
    widthMM: 150,
    heightMM: 100,
    design: ROUNDED_MODERN_DESIGN,
  },
];

export const LABEL_DESIGN_STORAGE_KEY = "yaerp:trade:packing-label-design:v2";
export const SAVED_TEMPLATES_STORAGE_KEY = "yaerp:trade:packing-label-templates:v1";

export function loadStoredDesign(): PackingLabelDesign {
  if (typeof window === "undefined") return PHOTO_CLASSIC_DESIGN;
  try {
    const raw = window.localStorage.getItem(LABEL_DESIGN_STORAGE_KEY);
    if (!raw) return PHOTO_CLASSIC_DESIGN;
    const parsed = JSON.parse(raw) as Partial<PackingLabelDesign>;
    return {
      ...PHOTO_CLASSIC_DESIGN,
      ...parsed,
      columns:
        Array.isArray(parsed.columns) && parsed.columns.length > 0
          ? parsed.columns
          : PHOTO_CLASSIC_DESIGN.columns,
    };
  } catch {
    return PHOTO_CLASSIC_DESIGN;
  }
}

export function saveStoredDesign(design: PackingLabelDesign) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LABEL_DESIGN_STORAGE_KEY, JSON.stringify(design));
  } catch {
    // ignore private browsing quota errors
  }
}

export function loadSavedTemplates(): SavedLabelTemplate[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SAVED_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedLabelTemplate[]) : [];
  } catch {
    return [];
  }
}

export function persistSavedTemplates(templates: SavedLabelTemplate[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SAVED_TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // ignore
  }
}
