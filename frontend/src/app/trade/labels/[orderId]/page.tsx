"use client";

import {
  useEffect,
  useMemo,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useParams, useRouter } from "next/navigation";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  Check,
  FileSpreadsheet,
  LayoutGrid,
  Loader2,
  Move,
  Palette,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Table2,
  Tag,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { OrdoroLabelModal } from "@/components/trade/OrdoroLabelModal";
import {
  PackingLabelCanvas,
  type PrintableCustomLabel,
} from "@/components/trade/PackingLabelCanvas";
import {
  BUILTIN_LABEL_PRESETS,
  COLUMN_FIELD_OPTIONS,
  LABEL_FONT_OPTIONS,
  PHOTO_CLASSIC_DESIGN,
  loadSavedTemplates,
  loadStoredDesign,
  persistSavedTemplates,
  saveStoredDesign,
  type LabelAlign,
  type LabelBorderStyle,
  type LabelColumnField,
  type LabelCustomRow,
  type LabelFontKey,
  type LabelShapePreset,
  type PackingLabelDesign,
  type SavedLabelTemplate,
} from "@/components/trade/packingLabelConfig";
import api from "@/lib/api";
import { consumeReturnTarget } from "@/lib/returnNavigation";
import { tradeActiveItems } from "@/lib/tradeItems";
import type { TradeOrder, TradeOrderItem } from "@/types";

type PaperPreset = "A4" | "A5" | "LETTER" | "CUSTOM";
type Orientation = "portrait" | "landscape";
type EditorTab = "preset" | "shape" | "structure" | "columns" | "content";

const MM_TO_PX = 96 / 25.4;

const PAPER_PRESETS: Record<
  Exclude<PaperPreset, "CUSTOM">,
  { label: string; width: number; height: number }
> = {
  A4: { label: "A4", width: 210, height: 297 },
  A5: { label: "A5", width: 148, height: 210 },
  LETTER: { label: "Letter", width: 215.9, height: 279.4 },
};

const LABEL_SIZE_PRESETS: Array<{ w: number; h: number; tag: string }> = [
  { w: 150, h: 100, tag: "箱贴横版(推荐)" },
  { w: 100, h: 150, tag: "4×6 竖版" },
  { w: 140, h: 100, tag: "140×100" },
  { w: 100, h: 100, tag: "方贴" },
  { w: 100, h: 70, tag: "100×70" },
  { w: 210, h: 148, tag: "A5 半页" },
  { w: 80, h: 50, tag: "小标" },
];

const SHAPE_PRESETS: Array<{ key: LabelShapePreset; label: string; radius: number }> = [
  { key: "rect", label: "直角矩形", radius: 0 },
  { key: "rounded_sm", label: "小圆角", radius: 3 },
  { key: "rounded_lg", label: "大圆角", radius: 8 },
  { key: "pill", label: "胶囊圆角", radius: 14 },
];

function numberOr(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function orderItemToRow(item: TradeOrderItem, quantityOverride?: number): LabelCustomRow {
  const sku = (item.sku || "").trim();
  const productName = (item.product_name || "").trim();
  return {
    id: `item-${item.id}`,
    sku: sku || productName || `LINE-${item.line_no}`,
    productName,
    specification: (item.specification || "").trim(),
    quantity: quantityOverride ?? (item.packed_quantity || item.quantity || 1),
    unit: (item.unit || "PCS").trim(),
    weightKg: item.gross_weight || 0,
    customText: "",
  };
}

export default function TradeLabelPrintPage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const orderID = Number(params.orderId);

  const [order, setOrder] = useState<TradeOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exportingSheet, setExportingSheet] = useState(false);
  const [activeTab, setActiveTab] = useState<EditorTab>("preset");
  const [design, setDesign] = useState<PackingLabelDesign>(PHOTO_CLASSIC_DESIGN);
  const [savedTemplates, setSavedTemplates] = useState<SavedLabelTemplate[]>([]);
  const [newTemplateName, setNewTemplateName] = useState("");

  // Paper & dimension state (synced with backend order label settings)
  const [paperPreset, setPaperPreset] = useState<PaperPreset>("A4");
  const [paperWidthMM, setPaperWidthMM] = useState(210);
  const [paperHeightMM, setPaperHeightMM] = useState(297);
  const [orientation, setOrientation] = useState<Orientation>("portrait");
  const [widthMM, setWidthMM] = useState(150);
  const [heightMM, setHeightMM] = useState(100);
  const [marginTopMM, setMarginTopMM] = useState(10);
  const [marginRightMM, setMarginRightMM] = useState(10);
  const [marginBottomMM, setMarginBottomMM] = useState(10);
  const [marginLeftMM, setMarginLeftMM] = useState(10);
  const [gapXMM, setGapXMM] = useState(4);
  const [gapYMM, setGapYMM] = useState(4);
  const [contentScale, setContentScale] = useState(1);
  const [startSlot, setStartSlot] = useState(0);
  const [offsetXMM, setOffsetXMM] = useState(10);
  const [offsetYMM, setOffsetYMM] = useState(10);

  // Content & selection state
  const [customRows, setCustomRows] = useState<LabelCustomRow[]>([]);
  const [wholeOrderCopies, setWholeOrderCopies] = useState(1);
  const [selectedItemIDs, setSelectedItemIDs] = useState<number[]>([]);
  const [copies, setCopies] = useState<Record<number, number>>({});
  const [selectedGroupIDs, setSelectedGroupIDs] = useState<number[]>([]);
  const [groupCopies, setGroupCopies] = useState<Record<number, number>>({});

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [ordoroModalOpen, setOrdoroModalOpen] = useState(false);

  useEffect(() => {
    setDesign(loadStoredDesign());
    setSavedTemplates(loadSavedTemplates());
  }, []);

  const updateDesign = (patch: Partial<PackingLabelDesign>) => {
    setDesign((current) => {
      const next = { ...current, ...patch };
      saveStoredDesign(next);
      return next;
    });
  };

  useEffect(() => {
    if (!Number.isInteger(orderID) || orderID <= 0) {
      setError("无效的业务单编号。");
      setLoading(false);
      return;
    }
    void (async () => {
      try {
        const response = await api.get<TradeOrder>(`/trade/orders/${orderID}`);
        if (response.code !== 0 || !response.data) {
          throw new Error(response.message || "加载装箱单数据失败");
        }
        const loaded = response.data;
        setOrder(loaded);
        // Use 150×100 when order still has legacy default 100×60 so the photo-style packing slip fits crisply
        const loadedW = numberOr(loaded.label_width_mm, 150);
        const loadedH = numberOr(loaded.label_height_mm, 100);
        if (loadedW === 100 && loadedH === 60) {
          setWidthMM(150);
          setHeightMM(100);
        } else {
          setWidthMM(loadedW);
          setHeightMM(loadedH);
        }
        setPaperWidthMM(numberOr(loaded.label_paper_width_mm, 210));
        setPaperHeightMM(numberOr(loaded.label_paper_height_mm, 297));
        setOrientation(
          loaded.label_orientation === "landscape" ? "landscape" : "portrait",
        );
        const loadedPreset = String(loaded.label_paper_size || "A4").toUpperCase();
        setPaperPreset(
          loadedPreset === "A4" || loadedPreset === "A5" || loadedPreset === "LETTER"
            ? loadedPreset
            : "CUSTOM",
        );
        setMarginTopMM(numberOr(loaded.label_margin_top_mm, 10));
        setMarginRightMM(numberOr(loaded.label_margin_right_mm, 10));
        setMarginBottomMM(numberOr(loaded.label_margin_bottom_mm, 10));
        setMarginLeftMM(numberOr(loaded.label_margin_left_mm, 10));
        setGapXMM(numberOr(loaded.label_gap_x_mm, 4));
        setGapYMM(numberOr(loaded.label_gap_y_mm, 4));
        setContentScale(clamp(numberOr(loaded.label_content_scale, 1), 0.5, 1.8));
        setStartSlot(Math.max(0, numberOr(loaded.label_start_slot, 0)));
        setOffsetXMM(numberOr(loaded.label_offset_x_mm, loaded.label_margin_left_mm || 10));
        setOffsetYMM(numberOr(loaded.label_offset_y_mm, loaded.label_margin_top_mm || 10));

        const items = tradeActiveItems(loaded.items || []);
        setCustomRows(items.map((item) => orderItemToRow(item)));
        setSelectedItemIDs(items.map((item) => item.id));
        setCopies(
          Object.fromEntries(
            (loaded.items || []).map((item) => [item.id, Math.max(1, item.carton_count || 1)]),
          ),
        );
        const groups = loaded.packing_groups || [];
        setSelectedGroupIDs(groups.map((group) => group.id));
        setGroupCopies(
          Object.fromEntries(
            groups.map((group) => [group.id, Math.max(1, group.copies || 1)]),
          ),
        );
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "加载装箱单数据失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [orderID]);

  const printerMode = design.printMode === "printer";
  const pageWidthMM = printerMode
    ? widthMM
    : orientation === "landscape"
      ? paperHeightMM
      : paperWidthMM;
  const pageHeightMM = printerMode
    ? heightMM
    : orientation === "landscape"
      ? paperWidthMM
      : paperHeightMM;
  const effectiveOffsetX = printerMode ? 0 : offsetXMM;
  const effectiveOffsetY = printerMode ? 0 : offsetYMM;
  const effectiveStartSlot = printerMode ? 0 : startSlot;

  const layout = useMemo(() => {
    if (printerMode) {
      return { usableWidth: widthMM, usableHeight: heightMM, columns: 1, rows: 1, capacity: 1 };
    }
    const usableWidth = pageWidthMM - offsetXMM - marginRightMM;
    const usableHeight = pageHeightMM - offsetYMM - marginBottomMM;
    const columns =
      usableWidth > 0 && widthMM > 0
        ? Math.floor((usableWidth + gapXMM) / (widthMM + gapXMM))
        : 0;
    const rows =
      usableHeight > 0 && heightMM > 0
        ? Math.floor((usableHeight + gapYMM) / (heightMM + gapYMM))
        : 0;
    return {
      usableWidth,
      usableHeight,
      columns: Math.max(0, columns),
      rows: Math.max(0, rows),
      capacity: Math.max(0, columns * rows),
    };
  }, [
    gapXMM,
    gapYMM,
    heightMM,
    marginBottomMM,
    marginRightMM,
    offsetXMM,
    offsetYMM,
    pageHeightMM,
    pageWidthMM,
    printerMode,
    widthMM,
  ]);

  useEffect(() => {
    if (printerMode || layout.capacity <= 0) return;
    setStartSlot((current) => clamp(current, 0, layout.capacity - 1));
  }, [layout.capacity, printerMode]);

  const hasGroups = (order?.packing_groups || []).length > 0;

  const printableLabels = useMemo<PrintableCustomLabel[]>(() => {
    if (!order) return [];
    const list: Array<Omit<PrintableCustomLabel, "cartonNo" | "cartonTotal">> = [];

    if (design.groupingMode === "whole_order") {
      if (customRows.length > 0) {
        const count = clamp(Math.round(wholeOrderCopies || 1), 1, 200);
        for (let copy = 0; copy < count; copy += 1) {
          list.push({ key: `whole-${copy}`, rows: customRows });
        }
      }
    } else if (design.groupingMode === "by_group" && hasGroups) {
      const itemByID = new Map((order.items || []).map((item) => [item.id, item]));
      for (const group of order.packing_groups || []) {
        if (!selectedGroupIDs.includes(group.id)) continue;
        const rows = (group.items || []).flatMap((entry) => {
          const item = itemByID.get(entry.order_item_id);
          return item ? [orderItemToRow(item, entry.quantity)] : [];
        });
        if (rows.length === 0) continue;
        const count = clamp(Math.round(groupCopies[group.id] || group.copies || 1), 1, 500);
        for (let copy = 0; copy < count; copy += 1) {
          list.push({ key: `group-${group.id}-${copy}`, rows, group });
        }
      }
    } else {
      for (const item of order.items || []) {
        if (!selectedItemIDs.includes(item.id)) continue;
        const count = clamp(Math.round(copies[item.id] || 1), 1, 500);
        const perCarton =
          item.carton_count > 0
            ? Math.round(((item.packed_quantity || item.quantity) / item.carton_count) * 100) / 100
            : item.packed_quantity || item.quantity;
        const matchedCustom = customRows.find((r) => r.id === `item-${item.id}`);
        const row = matchedCustom
          ? { ...matchedCustom, quantity: perCarton }
          : orderItemToRow(item, perCarton);
        for (let copy = 0; copy < count; copy += 1) {
          list.push({ key: `item-${item.id}-${copy}`, rows: [row] });
        }
      }
    }

    return list.map((entry, idx) => ({
      ...entry,
      cartonNo: idx + 1,
      cartonTotal: list.length,
    }));
  }, [
    copies,
    customRows,
    design.groupingMode,
    groupCopies,
    hasGroups,
    order,
    selectedGroupIDs,
    selectedItemIDs,
    wholeOrderCopies,
  ]);

  const printablePages = useMemo(() => {
    if (layout.capacity <= 0 || printableLabels.length === 0) return [];
    const pages: Array<Array<PrintableCustomLabel | null>> = [];
    let itemIndex = 0;
    let pageIndex = 0;
    while (itemIndex < printableLabels.length) {
      const slots = Array<PrintableCustomLabel | null>(layout.capacity).fill(null);
      const firstSlot = pageIndex === 0 ? effectiveStartSlot : 0;
      for (
        let slotIndex = firstSlot;
        slotIndex < layout.capacity && itemIndex < printableLabels.length;
        slotIndex += 1
      ) {
        slots[slotIndex] = printableLabels[itemIndex];
        itemIndex += 1;
      }
      pages.push(slots);
      pageIndex += 1;
    }
    return pages;
  }, [effectiveStartSlot, layout.capacity, printableLabels]);

  const previewScale = useMemo(() => {
    const rawWidth = pageWidthMM * MM_TO_PX;
    const rawHeight = pageHeightMM * MM_TO_PX;
    if (printerMode) return clamp(Math.min(720 / rawWidth, 520 / rawHeight), 0.35, 1.75);
    return clamp(Math.min(860 / rawWidth, 720 / rawHeight), 0.2, 1.05);
  }, [pageHeightMM, pageWidthMM, printerMode]);

  const layoutError = useMemo(() => {
    if (widthMM < 20 || heightMM < 15) return "标签宽度不能小于 20mm，高度不能小于 15mm。";
    if (printerMode) return "";
    if (paperWidthMM < 50 || paperHeightMM < 50) return "纸张宽高不能小于 50mm。";
    if (layout.usableWidth <= 0 || layout.usableHeight <= 0)
      return "标签起点或页边距超过了纸张可用范围。";
    if (layout.capacity <= 0) return "当前标签尺寸无法排入纸张，请缩小标签或边距。";
    return "";
  }, [heightMM, layout, paperHeightMM, paperWidthMM, printerMode, widthMM]);

  const choosePaperPreset = (preset: PaperPreset) => {
    setPaperPreset(preset);
    if (preset === "CUSTOM") return;
    const paper = PAPER_PRESETS[preset];
    setPaperWidthMM(paper.width);
    setPaperHeightMM(paper.height);
  };

  const applyPreset = (preset: (typeof BUILTIN_LABEL_PRESETS)[number]) => {
    setWidthMM(preset.widthMM);
    setHeightMM(preset.heightMM);
    setContentScale(1);
    const next = { ...preset.design, printMode: design.printMode };
    setDesign(next);
    saveStoredDesign(next);
    setNotice(`已套用模板「${preset.name}」`);
  };

  const saveAsCustomTemplate = () => {
    const name = newTemplateName.trim();
    if (!name) return;
    const entry: SavedLabelTemplate = {
      id: `tpl-${Date.now()}`,
      name,
      widthMM,
      heightMM,
      design: { ...design, templateId: `tpl-${Date.now()}`, templateName: name },
      createdAt: new Date().toISOString(),
    };
    const next = [entry, ...savedTemplates].slice(0, 20);
    setSavedTemplates(next);
    persistSavedTemplates(next);
    setNewTemplateName("");
    setNotice(`已保存自定义模板「${name}」`);
  };

  const deleteCustomTemplate = (id: string) => {
    const next = savedTemplates.filter((t) => t.id !== id);
    setSavedTemplates(next);
    persistSavedTemplates(next);
  };

  const resetToPhotoClassic = () => {
    applyPreset(BUILTIN_LABEL_PRESETS[0]);
    if (order) {
      setCustomRows(tradeActiveItems(order.items || []).map((item) => orderItemToRow(item)));
    }
    setNotice("已恢复为经典实拍图装箱单样式。");
  };

  const saveLayout = async () => {
    if (!order || layoutError) return;
    setSaving(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(`/trade/orders/${order.id}/label-settings`, {
        width_mm: widthMM,
        height_mm: heightMM,
        paper_size: paperPreset,
        paper_width_mm: paperWidthMM,
        paper_height_mm: paperHeightMM,
        orientation,
        margin_top_mm: marginTopMM,
        margin_right_mm: marginRightMM,
        margin_bottom_mm: marginBottomMM,
        margin_left_mm: marginLeftMM,
        gap_x_mm: gapXMM,
        gap_y_mm: gapYMM,
        content_scale: contentScale,
        start_slot: startSlot,
        offset_x_mm: offsetXMM,
        offset_y_mm: offsetYMM,
      });
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "保存排版失败");
      }
      setOrder(response.data);
      saveStoredDesign(design);
      setNotice("装箱单尺寸、结构样式与排版参数已保存。");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存排版失败");
    } finally {
      setSaving(false);
    }
  };

  const exportPackingListToOnlineSheet = async () => {
    if (!order) return;
    setExportingSheet(true);
    setError("");
    try {
      const res = await api.post<{ workbook_id: number; sheet_id: number; sheet_name: string }>(
        "/trade/export-to-sheet",
        {
          kind: "order_packing",
          order_id: order.id,
          title: `装箱单-${order.order_no}-${order.customer_name || "客户"}`,
        },
      );
      if (res.code !== 0 || !res.data?.sheet_id) {
        throw new Error(res.message || "导出到在线表格失败");
      }
      setNotice(`已同步生成在线工作表「${res.data.sheet_name}」，正在跳转…`);
      router.push(`/sheets/${res.data.workbook_id}/${res.data.sheet_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "导出到在线表格失败");
    } finally {
      setExportingSheet(false);
    }
  };

  const beginLabelResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = widthMM;
    const startHeight = heightMM;
    const ratio = startWidth / startHeight;
    const maxWidth = printerMode ? 300 : Math.max(20, layout.usableWidth);
    const maxHeight = printerMode ? 300 : Math.max(15, layout.usableHeight);
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "nwse-resize";
    document.body.style.userSelect = "none";

    const handleMove = (moveEvent: PointerEvent) => {
      const scale = Math.max(0.1, previewScale * MM_TO_PX);
      let nextWidth = clamp(startWidth + (moveEvent.clientX - startX) / scale, 20, maxWidth);
      let nextHeight = clamp(startHeight + (moveEvent.clientY - startY) / scale, 15, maxHeight);
      if (moveEvent.shiftKey && ratio > 0) {
        if (Math.abs(moveEvent.clientX - startX) >= Math.abs(moveEvent.clientY - startY)) {
          nextHeight = clamp(nextWidth / ratio, 15, maxHeight);
        } else {
          nextWidth = clamp(nextHeight * ratio, 20, maxWidth);
        }
      }
      setWidthMM(Math.round(nextWidth * 2) / 2);
      setHeightMM(Math.round(nextHeight * 2) / 2);
    };
    const handleEnd = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  };

  const beginLabelDrag = (event: ReactPointerEvent<HTMLElement>, slotIndex: number) => {
    if (printerMode) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startOffsetX = offsetXMM;
    const startOffsetY = offsetYMM;
    const column = slotIndex % Math.max(1, layout.columns);
    const row = Math.floor(slotIndex / Math.max(1, layout.columns));
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    const handleMove = (moveEvent: PointerEvent) => {
      const scale = Math.max(0.1, previewScale * MM_TO_PX);
      const maxX = Math.max(0, pageWidthMM - marginRightMM - widthMM - column * (widthMM + gapXMM));
      const maxY = Math.max(0, pageHeightMM - marginBottomMM - heightMM - row * (heightMM + gapYMM));
      setOffsetXMM(
        Math.round(clamp(startOffsetX + (moveEvent.clientX - startX) / scale, 0, maxX) * 2) / 2,
      );
      setOffsetYMM(
        Math.round(clamp(startOffsetY + (moveEvent.clientY - startY) / scale, 0, maxY) * 2) / 2,
      );
    };
    const handleEnd = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      setNotice("标签起始位置已调整，点击「保存排版」可持久保存。");
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  };

  const updateColumn = (id: string, patch: Partial<PackingLabelDesign["columns"][number]>) => {
    updateDesign({
      columns: design.columns.map((col) => (col.id === id ? { ...col, ...patch } : col)),
    });
  };

  const moveColumn = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= design.columns.length) return;
    const next = [...design.columns];
    [next[index], next[target]] = [next[target], next[index]];
    updateDesign({ columns: next });
  };

  const removeColumn = (id: string) => {
    if (design.columns.length <= 1) return;
    updateDesign({ columns: design.columns.filter((col) => col.id !== id) });
  };

  const addColumn = (field: LabelColumnField) => {
    const meta = COLUMN_FIELD_OPTIONS.find((item) => item.field === field);
    updateDesign({
      columns: [
        ...design.columns,
        {
          id: `col-${field}-${Date.now()}`,
          field,
          header: meta?.defaultHeader || "Column",
          widthPct: meta?.defaultWidth || 20,
          align: meta?.defaultAlign || "center",
          bold: true,
        },
      ],
    });
  };

  const renderSheet = (
    slots: Array<PrintableCustomLabel | null>,
    pageIndex: number,
    preview: boolean,
  ) => {
    const firstFilledSlot = slots.findIndex(Boolean);
    return (
      <div
        key={`${preview ? "preview" : "print"}-${pageIndex}`}
        className="trade-print-sheet bg-white"
        style={{
          width: `${pageWidthMM}mm`,
          height: `${pageHeightMM}mm`,
          boxSizing: "border-box",
          position: "relative",
          overflow: "hidden",
          breakAfter: !preview && pageIndex < printablePages.length - 1 ? "page" : "auto",
        }}
      >
        {slots.map((entry, slotIndex) => {
          if (!entry) return null;
          const column = slotIndex % layout.columns;
          const row = Math.floor(slotIndex / layout.columns);
          const isResizable =
            preview && pageIndex === 0 && slotIndex === firstFilledSlot;
          return (
            <div
              key={`${pageIndex}-${slotIndex}-${entry.key}`}
              style={{
                position: "absolute",
                left: `${effectiveOffsetX + column * (widthMM + gapXMM)}mm`,
                top: `${effectiveOffsetY + row * (heightMM + gapYMM)}mm`,
                width: `${widthMM}mm`,
                height: `${heightMM}mm`,
              }}
            >
              <PackingLabelCanvas
                order={order}
                entry={entry}
                design={design}
                contentScale={contentScale}
                preview={preview}
                resizable={isResizable}
                slotIndex={slotIndex}
                onBeginDrag={beginLabelDrag}
                onBeginResize={beginLabelResize}
              />
            </div>
          );
        })}
      </div>
    );
  };

  const previewPages = printablePages.slice(0, printerMode ? 12 : 6);
  const tabs: Array<{ key: EditorTab; label: string; icon: typeof Sliders }> = [
    { key: "preset", label: "模板尺寸", icon: Sliders },
    { key: "shape", label: "形状边框", icon: Palette },
    { key: "structure", label: "标题文字", icon: Type },
    { key: "columns", label: "表格列", icon: Table2 },
    { key: "content", label: "装箱内容", icon: Tag },
  ];

  return (
    <AuthGuard>
      <style>{`
        @page { size: ${pageWidthMM}mm ${pageHeightMM}mm; margin: 0; }
        #trade-label-print { display: none; }
        @media print {
          html, body { margin: 0 !important; padding: 0 !important; background: white !important; }
          .trade-label-screen { display: none !important; }
          #trade-label-print { display: block !important; }
          .trade-print-sheet { margin: 0 !important; box-shadow: none !important; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <div className="trade-label-screen min-h-screen bg-[#F5F7FA] text-slate-900">
        <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur">
          <div className="mx-auto flex min-h-14 max-w-[1640px] flex-wrap items-center justify-between gap-2 px-3 py-2 md:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => router.push(consumeReturnTarget("/trade"))}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
                title="返回外贸业务中心"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-base font-semibold text-slate-900">
                    全自定义装箱单与箱贴设计器
                  </h1>
                  <span className="hidden rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-[#2F567E] sm:inline-flex">
                    {widthMM} × {heightMM} mm
                  </span>
                </div>
                <p className="truncate text-xs text-slate-400">
                  {order ? `${order.order_no} · ${order.destination_country || ""} ${order.customer_name}` : "正在读取业务单"}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {order && (
                <>
                  <button
                    type="button"
                    onClick={() => void exportPackingListToOnlineSheet()}
                    disabled={exportingSheet}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E] disabled:opacity-50"
                  >
                    {exportingSheet ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
                    )}
                    同步到在线表格
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrdoroModalOpen(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Tag className="h-3.5 w-3.5 text-[#2F567E]" />
                    Ordoro 物流面单
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void saveLayout()}
                disabled={saving || Boolean(layoutError)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                保存排版
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                disabled={printableLabels.length === 0 || printablePages.length === 0 || Boolean(layoutError)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
              >
                <Printer className="h-3.5 w-3.5" />
                打印 {printableLabels.length} 张{!printerMode && ` / ${printablePages.length} 页`}
              </button>
            </div>
          </div>
        </header>

        {ordoroModalOpen && order && (
          <OrdoroLabelModal
            order={order}
            onClose={() => setOrdoroModalOpen(false)}
            onOrderUpdated={(updated) => setOrder(updated)}
          />
        )}

        <main className="mx-auto grid max-w-[1640px] gap-4 p-3 lg:grid-cols-[430px_minmax(0,1fr)] lg:p-5">
          {/* Left Studio Inspector */}
          <aside className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)]">
            <div className="grid grid-cols-5 border-b border-slate-200 bg-slate-50/80 p-1">
              {tabs.map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-semibold transition ${
                    activeTab === key
                      ? "bg-white text-[#2F567E] shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {/* TAB 1: Presets & Paper Dimensions */}
              {activeTab === "preset" && (
                <>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h2 className="text-xs font-semibold text-slate-800">内置装箱单模板</h2>
                      <button
                        type="button"
                        onClick={resetToPhotoClassic}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2F567E] hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" />
                        恢复实拍图默认
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {BUILTIN_LABEL_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyPreset(preset)}
                          className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                            design.templateId === preset.id
                              ? "border-[#2F567E] bg-sky-50/60"
                              : "border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{preset.name}</span>
                            <span className="font-mono text-[10.5px] text-slate-400">
                              {preset.widthMM}×{preset.heightMM}mm
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">{preset.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Save / Manage Custom Templates */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="font-semibold text-slate-700">我的自定义模板</div>
                    <div className="mt-2 flex gap-1.5">
                      <input
                        value={newTemplateName}
                        onChange={(e) => setNewTemplateName(e.target.value)}
                        placeholder="输入模板名称，如「墨西哥专用箱贴」"
                        className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                      />
                      <button
                        type="button"
                        onClick={saveAsCustomTemplate}
                        disabled={!newTemplateName.trim()}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-xs font-medium text-white hover:bg-[#254566] disabled:opacity-40"
                      >
                        <BookmarkPlus className="h-3.5 w-3.5" />
                        保存
                      </button>
                    </div>
                    {savedTemplates.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {savedTemplates.map((tpl) => (
                          <div
                            key={tpl.id}
                            className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setWidthMM(tpl.widthMM);
                                setHeightMM(tpl.heightMM);
                                setDesign(tpl.design);
                                saveStoredDesign(tpl.design);
                                setNotice(`已加载模板「${tpl.name}」`);
                              }}
                              className="min-w-0 flex-1 truncate text-left font-medium text-slate-700 hover:text-[#2F567E]"
                            >
                              {tpl.name} ({tpl.widthMM}×{tpl.heightMM}mm)
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteCustomTemplate(tpl.id)}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="删除模板"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Print Mode & Size */}
                  <div className="space-y-3 border-t border-slate-100 pt-3">
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ["printer", "单张标签/热敏纸", "一页一张箱贴或卷标"],
                          ["sheet", "A4 / A5 拼版打印", "普通纸多联排版"],
                        ] as const
                      ).map(([mode, title, hint]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateDesign({ printMode: mode })}
                          className={`rounded-lg border p-2.5 text-left ${
                            design.printMode === mode
                              ? "border-[#2F567E] bg-[#2F567E] text-white"
                              : "border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <div className="font-semibold">{title}</div>
                          <div className={`mt-0.5 text-[10.5px] ${design.printMode === mode ? "text-sky-100" : "text-slate-400"}`}>
                            {hint}
                          </div>
                        </button>
                      ))}
                    </div>

                    <div>
                      <div className="font-semibold text-slate-700">标签尺寸（宽 × 高 mm，也可在预览右下角拖拽）</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {LABEL_SIZE_PRESETS.map((p) => (
                          <button
                            key={`${p.w}x${p.h}`}
                            type="button"
                            onClick={() => {
                              setWidthMM(p.w);
                              setHeightMM(p.h);
                            }}
                            className={`h-7 rounded-md border px-2 text-[11px] tabular-nums ${
                              widthMM === p.w && heightMM === p.h
                                ? "border-[#2F567E] bg-sky-50 font-semibold text-[#2F567E]"
                                : "border-slate-200 text-slate-600 hover:bg-slate-50"
                            }`}
                          >
                            {p.w}×{p.h} · {p.tag}
                          </button>
                        ))}
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <label className="font-medium text-slate-600">
                          自定义宽度 (mm)
                          <input
                            type="number"
                            min="20"
                            max="300"
                            step="1"
                            value={widthMM}
                            onChange={(e) => setWidthMM(Number(e.target.value))}
                            className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2.5 text-xs"
                          />
                        </label>
                        <label className="font-medium text-slate-600">
                          自定义高度 (mm)
                          <input
                            type="number"
                            min="15"
                            max="300"
                            step="1"
                            value={heightMM}
                            onChange={(e) => setHeightMM(Number(e.target.value))}
                            className="mt-1 h-8 w-full rounded-md border border-slate-200 px-2.5 text-xs"
                          />
                        </label>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-slate-600">全局字号缩放</span>
                        <span className="tabular-nums text-slate-500">{Math.round(contentScale * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min="0.5"
                        max="1.8"
                        step="0.05"
                        value={contentScale}
                        onChange={(e) => setContentScale(Number(e.target.value))}
                        className="mt-1 w-full accent-[#2F567E]"
                      />
                    </div>

                    {!printerMode && (
                      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                        <div className="flex items-center justify-between font-semibold text-slate-700">
                          <span>A4 / 纸张拼版参数</span>
                          <Move className="h-3.5 w-3.5 text-[#2F567E]" />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[11px] text-slate-600">
                            纸张规格
                            <select
                              value={paperPreset}
                              onChange={(e) => choosePaperPreset(e.target.value as PaperPreset)}
                              className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                            >
                              <option value="A4">A4 (210×297)</option>
                              <option value="A5">A5 (148×210)</option>
                              <option value="LETTER">Letter</option>
                              <option value="CUSTOM">自定义纸张</option>
                            </select>
                          </label>
                          <label className="text-[11px] text-slate-600">
                            方向
                            <select
                              value={orientation}
                              onChange={(e) => setOrientation(e.target.value as Orientation)}
                              className="mt-1 h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                            >
                              <option value="portrait">纵向</option>
                              <option value="landscape">横向</option>
                            </select>
                          </label>
                        </div>
                        {paperPreset === "CUSTOM" && (
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="number"
                              value={paperWidthMM}
                              onChange={(e) => setPaperWidthMM(Number(e.target.value))}
                              className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                              placeholder="纸宽 mm"
                            />
                            <input
                              type="number"
                              value={paperHeightMM}
                              onChange={(e) => setPaperHeightMM(Number(e.target.value))}
                              className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs"
                              placeholder="纸高 mm"
                            />
                          </div>
                        )}
                        <div className="grid grid-cols-4 gap-1.5 text-[11px]">
                          <label>
                            上边距
                            <input type="number" step="0.5" value={marginTopMM} onChange={(e) => { const v = Number(e.target.value); setMarginTopMM(v); setOffsetYMM(v); }} className="mt-0.5 h-7 w-full rounded border border-slate-200 bg-white px-1.5" />
                          </label>
                          <label>
                            左边距
                            <input type="number" step="0.5" value={marginLeftMM} onChange={(e) => { const v = Number(e.target.value); setMarginLeftMM(v); setOffsetXMM(v); }} className="mt-0.5 h-7 w-full rounded border border-slate-200 bg-white px-1.5" />
                          </label>
                          <label>
                            横间距
                            <input type="number" step="0.5" value={gapXMM} onChange={(e) => setGapXMM(Number(e.target.value))} className="mt-0.5 h-7 w-full rounded border border-slate-200 bg-white px-1.5" />
                          </label>
                          <label>
                            纵间距
                            <input type="number" step="0.5" value={gapYMM} onChange={(e) => setGapYMM(Number(e.target.value))} className="mt-0.5 h-7 w-full rounded border border-slate-200 bg-white px-1.5" />
                          </label>
                        </div>
                        {layout.capacity > 1 && (
                          <div>
                            <div className="mb-1 text-[11px] text-slate-500">
                              起始打印格位（每页 {layout.columns}×{layout.rows} = {layout.capacity} 张）
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {Array.from({ length: Math.min(24, layout.capacity) }, (_, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => setStartSlot(idx)}
                                  className={`h-6 w-7 rounded border text-[10px] font-semibold ${
                                    startSlot === idx
                                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                                      : "border-slate-200 bg-white text-slate-600"
                                  }`}
                                >
                                  {idx + 1}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* TAB 2: Shape, Borders & Colors */}
              {activeTab === "shape" && (
                <div className="space-y-4">
                  <div>
                    <div className="font-semibold text-slate-800">外框形状（圆角）</div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {SHAPE_PRESETS.map((shape) => (
                        <button
                          key={shape.key}
                          type="button"
                          onClick={() =>
                            updateDesign({ shapePreset: shape.key, borderRadiusMM: shape.radius })
                          }
                          className={`h-8 rounded-md border px-2 font-medium ${
                            design.borderRadiusMM === shape.radius
                              ? "border-[#2F567E] bg-sky-50 text-[#2F567E]"
                              : "border-slate-200 text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {shape.label} ({shape.radius}mm)
                        </button>
                      ))}
                    </div>
                    <div className="mt-2.5">
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>自定义圆角半径</span>
                        <span className="tabular-nums">{design.borderRadiusMM} mm</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="20"
                        step="0.5"
                        value={design.borderRadiusMM}
                        onChange={(e) =>
                          updateDesign({ shapePreset: "custom", borderRadiusMM: Number(e.target.value) })
                        }
                        className="mt-1 w-full accent-[#2F567E]"
                      />
                    </div>
                  </div>

                  <div className="space-y-2.5 border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-800">边框线型与粗细</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          ["solid", "实线"],
                          ["dashed", "虚线"],
                          ["double", "双线"],
                          ["none", "无框"],
                        ] as Array<[LabelBorderStyle, string]>
                      ).map(([style, label]) => (
                        <button
                          key={style}
                          type="button"
                          onClick={() => updateDesign({ borderStyle: style })}
                          className={`h-8 rounded-md border font-medium ${
                            design.borderStyle === style
                              ? "border-[#2F567E] bg-sky-50 text-[#2F567E]"
                              : "border-slate-200 text-slate-600"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>外边框粗细</span>
                        <span className="tabular-nums">{design.outerBorderWidthMM} mm</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="2"
                        step="0.05"
                        value={design.outerBorderWidthMM}
                        onChange={(e) => updateDesign({ outerBorderWidthMM: Number(e.target.value) })}
                        className="mt-1 w-full accent-[#2F567E]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>内部表格线粗细</span>
                        <span className="tabular-nums">{design.innerBorderWidthMM} mm</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1.5"
                        step="0.05"
                        value={design.innerBorderWidthMM}
                        onChange={(e) => updateDesign({ innerBorderWidthMM: Number(e.target.value) })}
                        className="mt-1 w-full accent-[#2F567E]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-500">
                        <span>四周白边留白（贴纸边距）</span>
                        <span className="tabular-nums">{design.outerPaddingMM} mm</span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="16"
                        step="0.5"
                        value={design.outerPaddingMM}
                        onChange={(e) => updateDesign({ outerPaddingMM: Number(e.target.value) })}
                        className="mt-1 w-full accent-[#2F567E]"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <div className="font-semibold text-slate-800">配色（黑白热敏或彩打）</div>
                    <div className="grid grid-cols-3 gap-2">
                      <label className="flex flex-col gap-1 text-[11px] text-slate-600">
                        边框颜色
                        <input
                          type="color"
                          value={design.borderColor}
                          onChange={(e) => updateDesign({ borderColor: e.target.value })}
                          className="h-8 w-full cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-slate-600">
                        背景底色
                        <input
                          type="color"
                          value={design.backgroundColor}
                          onChange={(e) => updateDesign({ backgroundColor: e.target.value })}
                          className="h-8 w-full cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[11px] text-slate-600">
                        正文文字色
                        <input
                          type="color"
                          value={design.textColor}
                          onChange={(e) => updateDesign({ textColor: e.target.value })}
                          className="h-8 w-full cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: Structure, Banner, Meta, Barcode, Footer & Typography */}
              {activeTab === "structure" && (
                <div className="space-y-4">
                  {/* Top Banner Section */}
                  <div className="space-y-2.5 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">顶部标题栏（如：国家：墨西哥Cristian）</span>
                      <input
                        type="checkbox"
                        checked={design.showBanner}
                        onChange={(e) => updateDesign({ showBanner: e.target.checked })}
                        className="h-4 w-4 accent-[#2F567E]"
                      />
                    </div>
                    {design.showBanner && (
                      <div className="space-y-2.5 pt-1">
                        <label className="flex items-center gap-2 text-[11px] text-slate-600">
                          <input
                            type="checkbox"
                            checked={design.bannerShowLeftLabel}
                            onChange={(e) => updateDesign({ bannerShowLeftLabel: e.target.checked })}
                            className="accent-[#2F567E]"
                          />
                          显示左侧分栏标签（与首列垂直对齐）
                        </label>
                        {design.bannerShowLeftLabel && (
                          <div className="grid grid-cols-2 gap-2">
                            <label className="text-[11px] text-slate-600">
                              左侧标题文字
                              <input
                                value={design.bannerLeftLabel}
                                onChange={(e) => updateDesign({ bannerLeftLabel: e.target.value })}
                                className="mt-1 h-8 w-full rounded border border-slate-200 px-2 text-xs"
                                placeholder="国家："
                              />
                            </label>
                            <label className="text-[11px] text-slate-600">
                              左侧字号 ({design.bannerLabelFontMM}mm)
                              <input
                                type="range"
                                min="2.5"
                                max="12"
                                step="0.5"
                                value={design.bannerLabelFontMM}
                                onChange={(e) => updateDesign({ bannerLabelFontMM: Number(e.target.value) })}
                                className="mt-2.5 w-full accent-[#2F567E]"
                              />
                            </label>
                          </div>
                        )}
                        <label className="block text-[11px] text-slate-600">
                          主标题文字（留空自动取「目的国 + 客户名」）
                          <input
                            value={design.bannerCustomText}
                            onChange={(e) => updateDesign({ bannerCustomText: e.target.value })}
                            placeholder="例如：墨西哥Cristian"
                            className="mt-1 h-8 w-full rounded border border-slate-200 px-2.5 text-xs"
                          />
                        </label>
                        <label className="block text-[11px] text-slate-600">
                          顶部栏文字类型（字体）
                          <select
                            value={design.bannerFont}
                            onChange={(e) => updateDesign({ bannerFont: e.target.value as LabelFontKey })}
                            className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs"
                          >
                            {LABEL_FONT_OPTIONS.map((f) => (
                              <option key={f.key} value={f.key}>
                                {f.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[11px] text-slate-600">
                            主文字大小 ({design.bannerValueFontMM}mm)
                            <input
                              type="range"
                              min="4"
                              max="22"
                              step="0.5"
                              value={design.bannerValueFontMM}
                              onChange={(e) => updateDesign({ bannerValueFontMM: Number(e.target.value) })}
                              className="mt-1.5 w-full accent-[#2F567E]"
                            />
                          </label>
                          <label className="text-[11px] text-slate-600">
                            顶部栏高度 ({design.bannerHeightMM}mm)
                            <input
                              type="range"
                              min="10"
                              max="45"
                              step="1"
                              value={design.bannerHeightMM}
                              onChange={(e) => updateDesign({ bannerHeightMM: Number(e.target.value) })}
                              className="mt-1.5 w-full accent-[#2F567E]"
                            />
                          </label>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex rounded-md border border-slate-200 p-0.5">
                            {(
                              [
                                ["left", AlignLeft],
                                ["center", AlignCenter],
                                ["right", AlignRight],
                              ] as Array<[LabelAlign, typeof AlignLeft]>
                            ).map(([align, Icon]) => (
                              <button
                                key={align}
                                type="button"
                                onClick={() => updateDesign({ bannerAlign: align })}
                                className={`flex h-7 w-8 items-center justify-center rounded ${
                                  design.bannerAlign === align ? "bg-[#2F567E] text-white" : "text-slate-500"
                                }`}
                              >
                                <Icon className="h-3.5 w-3.5" />
                              </button>
                            ))}
                          </div>
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                            <input
                              type="checkbox"
                              checked={design.bannerValueBold}
                              onChange={(e) => updateDesign({ bannerValueBold: e.target.checked })}
                              className="accent-[#2F567E]"
                            />
                            加粗
                          </label>
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <input
                              type="color"
                              value={design.bannerBgColor}
                              onChange={(e) => updateDesign({ bannerBgColor: e.target.value })}
                              title="顶部栏底色"
                              className="h-7 w-7 cursor-pointer rounded border border-slate-200"
                            />
                            <input
                              type="color"
                              value={design.bannerTextColor}
                              onChange={(e) => updateDesign({ bannerTextColor: e.target.value })}
                              title="顶部栏字色"
                              className="h-7 w-7 cursor-pointer rounded border border-slate-200"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Optional Meta Strip */}
                  <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">单号 / 箱号信息栏</span>
                      <input
                        type="checkbox"
                        checked={design.showMetaStrip}
                        onChange={(e) => updateDesign({ showMetaStrip: e.target.checked })}
                        className="h-4 w-4 accent-[#2F567E]"
                      />
                    </div>
                    {design.showMetaStrip && (
                      <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                        {(
                          [
                            ["showOrderNo", "业务单号 PO"],
                            ["showCartonNo", "箱号 C/NO"],
                            ["showShipDate", "发货日期"],
                            ["showDestination", "目的港/国家"],
                          ] as const
                        ).map(([k, lbl]) => (
                          <label key={k} className="flex items-center gap-1.5 text-slate-600">
                            <input
                              type="checkbox"
                              checked={Boolean(design[k])}
                              onChange={(e) => updateDesign({ [k]: e.target.checked })}
                              className="accent-[#2F567E]"
                            />
                            {lbl}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Optional Barcode */}
                  <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">底部 Code128 条码区</span>
                      <input
                        type="checkbox"
                        checked={design.showBarcode}
                        onChange={(e) => updateDesign({ showBarcode: e.target.checked })}
                        className="h-4 w-4 accent-[#2F567E]"
                      />
                    </div>
                    {design.showBarcode && (
                      <div className="space-y-2 pt-1">
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={design.barcodeTarget}
                            onChange={(e) =>
                              updateDesign({
                                barcodeTarget: e.target.value as PackingLabelDesign["barcodeTarget"],
                              })
                            }
                            className="h-8 rounded border border-slate-200 bg-white px-2 text-xs"
                          >
                            <option value="order_no">订单号 / Ordoro 单号</option>
                            <option value="first_sku">首件产品 SKU</option>
                            <option value="custom">自定义条码内容</option>
                          </select>
                          <label className="text-[11px] text-slate-600">
                            高度 ({design.barcodeHeightMM}mm)
                            <input
                              type="range"
                              min="5"
                              max="22"
                              step="1"
                              value={design.barcodeHeightMM}
                              onChange={(e) => updateDesign({ barcodeHeightMM: Number(e.target.value) })}
                              className="mt-1 w-full accent-[#2F567E]"
                            />
                          </label>
                        </div>
                        {design.barcodeTarget === "custom" && (
                          <input
                            value={design.barcodeCustomValue}
                            onChange={(e) => updateDesign({ barcodeCustomValue: e.target.value })}
                            placeholder="输入条码数字/字母"
                            className="h-8 w-full rounded border border-slate-200 px-2 text-xs font-mono"
                          />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Optional Footer */}
                  <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">底部备注 / 箱规区</span>
                      <input
                        type="checkbox"
                        checked={design.showFooter}
                        onChange={(e) => updateDesign({ showFooter: e.target.checked })}
                        className="h-4 w-4 accent-[#2F567E]"
                      />
                    </div>
                    {design.showFooter && (
                      <div className="space-y-2 pt-1">
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                          <input
                            type="checkbox"
                            checked={design.showDimensions}
                            onChange={(e) => updateDesign({ showDimensions: e.target.checked })}
                            className="accent-[#2F567E]"
                          />
                          自动附加箱规与毛重
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            value={design.footerLeftText}
                            onChange={(e) => updateDesign({ footerLeftText: e.target.value })}
                            placeholder="左下文字 (MADE IN CHINA)"
                            className="h-8 rounded border border-slate-200 px-2 text-xs"
                          />
                          <input
                            value={design.footerRightText}
                            onChange={(e) => updateDesign({ footerRightText: e.target.value })}
                            placeholder="右下文字 (如易碎提醒)"
                            className="h-8 rounded border border-slate-200 px-2 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 4: Table Columns & Table Typography */}
              {activeTab === "columns" && (
                <div className="space-y-4">
                  <div className="space-y-2.5 rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">表头与正文文字样式</span>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                        <input
                          type="checkbox"
                          checked={design.showTableHeader}
                          onChange={(e) => updateDesign({ showTableHeader: e.target.checked })}
                          className="accent-[#2F567E]"
                        />
                        显示表头
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-600">
                        表头字体
                        <select
                          value={design.tableHeaderFont}
                          onChange={(e) => updateDesign({ tableHeaderFont: e.target.value as LabelFontKey })}
                          className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs"
                        >
                          {LABEL_FONT_OPTIONS.map((f) => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="text-[11px] text-slate-600">
                        正文字体
                        <select
                          value={design.tableBodyFont}
                          onChange={(e) => updateDesign({ tableBodyFont: e.target.value as LabelFontKey })}
                          className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs"
                        >
                          {LABEL_FONT_OPTIONS.map((f) => (
                            <option key={f.key} value={f.key}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-600">
                        表头字号 ({design.tableHeaderFontMM}mm)
                        <input
                          type="range"
                          min="2.5"
                          max="10"
                          step="0.2"
                          value={design.tableHeaderFontMM}
                          onChange={(e) => updateDesign({ tableHeaderFontMM: Number(e.target.value) })}
                          className="mt-1 w-full accent-[#2F567E]"
                        />
                      </label>
                      <label className="text-[11px] text-slate-600">
                        正文字号 ({design.tableBodyFontMM}mm)
                        <input
                          type="range"
                          min="2.5"
                          max="10"
                          step="0.2"
                          value={design.tableBodyFontMM}
                          onChange={(e) => updateDesign({ tableBodyFontMM: Number(e.target.value) })}
                          className="mt-1 w-full accent-[#2F567E]"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-slate-600">
                        表头行高 ({design.tableHeaderHeightMM}mm)
                        <input
                          type="range"
                          min="6"
                          max="22"
                          step="0.5"
                          value={design.tableHeaderHeightMM}
                          onChange={(e) => updateDesign({ tableHeaderHeightMM: Number(e.target.value) })}
                          className="mt-1 w-full accent-[#2F567E]"
                        />
                      </label>
                      <label className="text-[11px] text-slate-600">
                        行距 ({design.tableBodyLineHeight})
                        <input
                          type="range"
                          min="1.05"
                          max="1.8"
                          step="0.05"
                          value={design.tableBodyLineHeight}
                          onChange={(e) => updateDesign({ tableBodyLineHeight: Number(e.target.value) })}
                          className="mt-1 w-full accent-[#2F567E]"
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={design.partIncludeProductName}
                          onChange={(e) => updateDesign({ partIncludeProductName: e.target.checked })}
                          className="accent-[#2F567E]"
                        />
                        Part number 附品名第二行
                      </label>
                      <label className="inline-flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={design.partIncludeSpec}
                          onChange={(e) => updateDesign({ partIncludeSpec: e.target.checked })}
                          className="accent-[#2F567E]"
                        />
                        附规格
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="color"
                          value={design.tableHeaderBgColor}
                          onChange={(e) => updateDesign({ tableHeaderBgColor: e.target.value })}
                          title="表头底色"
                          className="h-6 w-6 cursor-pointer rounded border border-slate-200"
                        />
                        <input
                          type="color"
                          value={design.tableHeaderTextColor}
                          onChange={(e) => updateDesign({ tableHeaderTextColor: e.target.value })}
                          title="表头字色"
                          className="h-6 w-6 cursor-pointer rounded border border-slate-200"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Column Builder */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        表格列结构（{design.columns.length} 列，可自定义列宽与顺序）
                      </span>
                    </div>
                    <div className="space-y-2">
                      {design.columns.map((col, idx) => (
                        <div
                          key={col.id}
                          className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5"
                        >
                          <div className="flex items-center gap-1.5">
                            <input
                              value={col.header}
                              onChange={(e) => updateColumn(col.id, { header: e.target.value })}
                              className="h-7 min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 text-xs font-semibold"
                              placeholder="列标题"
                            />
                            <select
                              value={col.field}
                              onChange={(e) =>
                                updateColumn(col.id, { field: e.target.value as LabelColumnField })
                              }
                              className="h-7 rounded border border-slate-200 bg-white px-1.5 text-[11px]"
                            >
                              {COLUMN_FIELD_OPTIONS.map((opt) => (
                                <option key={opt.field} value={opt.field}>
                                  {opt.defaultHeader}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => moveColumn(idx, -1)}
                              disabled={idx === 0}
                              className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30"
                              title="上移"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveColumn(idx, 1)}
                              disabled={idx === design.columns.length - 1}
                              className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30"
                              title="下移"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeColumn(col.id)}
                              disabled={design.columns.length <= 1}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                              title="删除列"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="w-16 shrink-0 text-[11px] tabular-nums text-slate-500">
                              宽 {col.widthPct}%
                            </span>
                            <input
                              type="range"
                              min="8"
                              max="80"
                              step="1"
                              value={col.widthPct}
                              onChange={(e) => updateColumn(col.id, { widthPct: Number(e.target.value) })}
                              className="flex-1 accent-[#2F567E]"
                            />
                            <div className="inline-flex rounded border border-slate-200 bg-white p-0.5">
                              {(["left", "center", "right"] as LabelAlign[]).map((a) => (
                                <button
                                  key={a}
                                  type="button"
                                  onClick={() => updateColumn(col.id, { align: a })}
                                  className={`px-1.5 py-0.5 text-[10px] ${
                                    col.align === a ? "rounded bg-[#2F567E] text-white" : "text-slate-500"
                                  }`}
                                >
                                  {a === "left" ? "左" : a === "center" ? "中" : "右"}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="self-center text-[11px] text-slate-400">添加列：</span>
                      {(
                        [
                          ["part_number", "+ 型号"],
                          ["product_name", "+ 品名"],
                          ["specification", "+ 规格"],
                          ["qty", "+ 数量"],
                          ["weight", "+ 毛重"],
                          ["barcode", "+ 条码"],
                          ["custom", "+ 自定义"],
                        ] as Array<[LabelColumnField, string]>
                      ).map(([field, label]) => (
                        <button
                          key={field}
                          type="button"
                          onClick={() => addColumn(field)}
                          className="inline-flex h-6 items-center rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 5: Inline Content Editor & Grouping */}
              {activeTab === "content" && (
                <div className="space-y-4">
                  <div>
                    <div className="font-semibold text-slate-800">打印分组方式</div>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                      {(
                        [
                          ["whole_order", "整单合一(推荐)"],
                          ["by_group", "按箱组分箱"],
                          ["by_item", "按单品拆分"],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={mode === "by_group" && !hasGroups}
                          onClick={() => updateDesign({ groupingMode: mode })}
                          className={`h-8 rounded-md border px-1.5 text-[11px] font-semibold disabled:opacity-40 ${
                            design.groupingMode === mode
                              ? "border-[#2F567E] bg-sky-50 text-[#2F567E]"
                              : "border-slate-200 text-slate-600"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {design.groupingMode === "whole_order" && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800">
                          箱贴明细行（支持直接改写型号、换行加英文描述、增删行）
                        </span>
                        <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                          打印
                          <input
                            type="number"
                            min="1"
                            max="200"
                            value={wholeOrderCopies}
                            onChange={(e) => setWholeOrderCopies(clamp(Number(e.target.value) || 1, 1, 200))}
                            className="h-7 w-14 rounded border border-slate-200 px-1.5 text-center"
                          />
                          张
                        </label>
                      </div>
                      <div className="space-y-2">
                        {customRows.map((row, index) => (
                          <div
                            key={row.id}
                            className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] font-semibold text-[#2F567E]">
                                第 {index + 1} 行
                              </span>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[11px] text-slate-500">QTY</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={row.quantity}
                                  onChange={(e) =>
                                    setCustomRows((curr) =>
                                      curr.map((r) =>
                                        r.id === row.id ? { ...r, quantity: Number(e.target.value) } : r,
                                      ),
                                    )
                                  }
                                  className="h-7 w-16 rounded border border-slate-200 bg-white px-2 text-right font-semibold tabular-nums"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCustomRows((curr) => curr.filter((r) => r.id !== row.id))
                                  }
                                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                  title="删除该行"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <textarea
                              rows={2}
                              value={
                                row.partDisplay !== undefined
                                  ? row.partDisplay
                                  : [
                                      row.sku,
                                      design.partIncludeProductName &&
                                      row.productName &&
                                      row.productName !== row.sku
                                        ? row.productName
                                        : "",
                                    ]
                                      .filter(Boolean)
                                      .join("\n")
                              }
                              onChange={(e) =>
                                setCustomRows((curr) =>
                                  curr.map((r) =>
                                    r.id === row.id
                                      ? { ...r, partDisplay: e.target.value, sku: e.target.value.split("\n")[0] || r.sku }
                                      : r,
                                  ),
                                )
                              }
                              placeholder="Part number（支持按 Enter 换行写第二行描述，如 Teach Pendant Touch Screen）"
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs leading-4 outline-none focus:border-[#2F567E]"
                            />
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomRows((curr) => [
                            ...curr,
                            {
                              id: `custom-${Date.now()}`,
                              sku: "NEW-PART-NO",
                              productName: "",
                              specification: "",
                              quantity: 1,
                              unit: "PCS",
                              weightKg: 0,
                              customText: "",
                              partDisplay: "NEW-PART-NO",
                            },
                          ])
                        }
                        className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 text-xs font-medium text-slate-600 hover:border-[#2F567E] hover:text-[#2F567E]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        新增一行产品明细
                      </button>
                    </div>
                  )}

                  {design.groupingMode === "by_group" && hasGroups && (
                    <div className="space-y-1.5">
                      {(order?.packing_groups || []).map((group) => {
                        const selected = selectedGroupIDs.includes(group.id);
                        return (
                          <div
                            key={group.id}
                            className={`flex items-center gap-2 rounded-lg border p-2 ${
                              selected ? "border-sky-200 bg-sky-50/70" : "border-slate-200"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedGroupIDs((curr) =>
                                  selected ? curr.filter((id) => id !== group.id) : [...curr, group.id],
                                )
                              }
                              className="flex min-w-0 flex-1 items-start gap-2 text-left"
                            >
                              <span
                                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  selected ? "border-[#2F567E] bg-[#2F567E] text-white" : "border-slate-300"
                                }`}
                              >
                                {selected && <Check className="h-3 w-3" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">箱组 {group.group_no}</span>
                                <span className="block truncate text-[11px] text-slate-500">
                                  {(group.items || [])
                                    .map((i) => `${i.sku || i.product_name} × ${i.quantity}`)
                                    .join("、")}
                                </span>
                              </span>
                            </button>
                            <input
                              type="number"
                              min="1"
                              max="500"
                              value={groupCopies[group.id] || group.copies || 1}
                              onChange={(e) =>
                                setGroupCopies((curr) => ({
                                  ...curr,
                                  [group.id]: clamp(Number(e.target.value) || 1, 1, 500),
                                }))
                              }
                              className="h-7 w-14 rounded border border-slate-200 bg-white px-1.5 text-right"
                            />
                            <span className="text-[11px] text-slate-400">箱</span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {design.groupingMode === "by_item" && (
                    <div className="space-y-1.5">
                      {(order?.items || []).map((item) => {
                        const selected = selectedItemIDs.includes(item.id);
                        return (
                          <div
                            key={item.id}
                            className={`flex items-center gap-2 rounded-lg border p-2 ${
                              selected ? "border-sky-200 bg-sky-50/70" : "border-slate-200"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedItemIDs((curr) =>
                                  selected ? curr.filter((id) => id !== item.id) : [...curr, item.id],
                                )
                              }
                              className="flex min-w-0 flex-1 items-start gap-2 text-left"
                            >
                              <span
                                className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  selected ? "border-[#2F567E] bg-[#2F567E] text-white" : "border-slate-300"
                                }`}
                              >
                                {selected && <Check className="h-3 w-3" />}
                              </span>
                              <span className="min-w-0">
                                <span className="block truncate font-semibold">
                                  {item.sku || item.product_name}
                                </span>
                                <span className="block text-[11px] text-slate-500">
                                  {item.packed_quantity || item.quantity} {item.unit}
                                </span>
                              </span>
                            </button>
                            <input
                              type="number"
                              min="1"
                              max="500"
                              value={copies[item.id] || 1}
                              onChange={(e) =>
                                setCopies((curr) => ({
                                  ...curr,
                                  [item.id]: clamp(Number(e.target.value) || 1, 1, 500),
                                }))
                              }
                              className="h-7 w-14 rounded border border-slate-200 bg-white px-1.5 text-right"
                            />
                            <span className="text-[11px] text-slate-400">张</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>

          {/* Right Live WYSIWYG Preview Stage */}
          <section className="min-w-0">
            {(error || notice) && (
              <div
                className={`mb-3 flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium ${
                  error
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700"
                }`}
              >
                <span>{error || notice}</span>
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setNotice("");
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="flex items-center gap-2.5">
                {printerMode ? (
                  <Sparkles className="h-4 w-4 text-[#2F567E]" />
                ) : (
                  <LayoutGrid className="h-4 w-4 text-[#2F567E]" />
                )}
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">实时所见即所得打印预览</h2>
                  <p className="text-xs text-slate-400">
                    共 {printableLabels.length} 张 · {widthMM} × {heightMM} mm · 圆角 {design.borderRadiusMM}mm · 可直接拖拽右下角蓝色手柄自由缩放大小
                  </p>
                </div>
              </div>
              <span className="rounded-md bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                当前模板：{design.templateName}
              </span>
            </div>

            <div className="min-h-[600px] overflow-auto rounded-xl border border-slate-200 bg-slate-200/75 p-6">
              {loading ? (
                <div className="flex h-80 items-center justify-center text-sm text-slate-500">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  正在加载订单装箱单...
                </div>
              ) : printableLabels.length === 0 ? (
                <div className="flex h-80 items-center justify-center text-sm text-slate-500">
                  当前没有可打印的明细行，请切换到左侧「装箱内容」添加或勾选产品
                </div>
              ) : layoutError ? (
                <div className="flex h-80 items-center justify-center text-sm text-rose-600">
                  {layoutError}
                </div>
              ) : (
                <div
                  className={
                    printerMode
                      ? "flex flex-wrap items-start justify-center gap-6"
                      : "flex min-w-max flex-col items-center gap-6"
                  }
                >
                  {previewPages.map((slots, pageIndex) => (
                    <div key={pageIndex}>
                      <div className="mb-1.5 text-xs font-medium text-slate-500">
                        {printerMode ? `第 ${pageIndex + 1} 张装箱贴` : `第 ${pageIndex + 1} 页`}
                      </div>
                      <div
                        className="overflow-hidden rounded-xs shadow-xl ring-1 ring-slate-900/10"
                        style={{
                          width: `${pageWidthMM * MM_TO_PX * previewScale}px`,
                          height: `${pageHeightMM * MM_TO_PX * previewScale}px`,
                        }}
                      >
                        <div style={{ transform: `scale(${previewScale})`, transformOrigin: "top left" }}>
                          {renderSheet(slots, pageIndex, true)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </main>
      </div>

      <div id="trade-label-print">
        {printablePages.map((slots, pageIndex) => renderSheet(slots, pageIndex, false))}
      </div>
    </AuthGuard>
  );
}
