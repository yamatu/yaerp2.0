"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookmarkPlus,
  Check,
  FileSpreadsheet,
  FolderOpen,
  Layers,
  Loader2,
  Package,
  Printer,
  Save,
  Settings2,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { A4SheetLayoutEditor, type A4PrintJob } from "@/components/trade/A4SheetLayoutEditor";
import { CartonSheetEditor } from "@/components/trade/CartonSheetEditor";
import { CompanyPackingListModal } from "@/components/trade/CompanyPackingListModal";
import { OrdoroLabelModal } from "@/components/trade/OrdoroLabelModal";
import { labelPartNumber } from "@/lib/trade/parts";
import { canPrintOrderPackingList, isOrdoroOrder } from "@/lib/trade/pdfBridge";
import {
  BUILTIN_CANVAS_PRESETS,
  DEFAULT_A4_LAYOUT,
  buildOrderBindContext,
  buildPhotoPackingPreset,
  computeA4GridMetrics,
  isReusableDynamicLabelScene,
  labelItems,
  expandLabelRows,
  loadLastScene,
  loadLocalTemplates,
  normalizeA4Layout,
  orderItemLabelQty,
  saveLastScene,
  saveLocalTemplates,
  templatizeSceneForReuse,
  type A4LayoutConfig,
  type LabelBindContext,
  type LabelSceneDoc,
  type LabelTemplateCategory,
  type RemoteLabelTemplate,
} from "@/components/trade/labelCanvasModel";
import {
  VisualLabelEditor,
  VisualLabelStaticRenderer,
} from "@/components/trade/VisualLabelEditor";
import api from "@/lib/api";
import { consumeReturnTarget } from "@/lib/returnNavigation";

import type { TradeOrder, TradeOrderItem } from "@/types";

type PrintBatchMode = "sku" | "whole_order" | "packing_groups";
type PrintPaperMode = "thermal" | "a4" | "a5";

interface PrintableJob {
  key: string;
  title: string;
  ctx: LabelBindContext;
}

const MAX_HISTORY = 40;

export default function TradeLabelStudioPage() {
  const params = useParams<{ orderId: string }>();
  const router = useRouter();
  const orderID = Number(params.orderId);

  const [order, setOrder] = useState<TradeOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Scene & Undo/Redo history
  const [scene, setScene] = useState<LabelSceneDoc>(() => buildPhotoPackingPreset());
  const historyRef = useRef<LabelSceneDoc[]>([]);
  const historyIdxRef = useRef(-1);
  const [historyTick, setHistoryTick] = useState(0);

  // Saved templates (synced with backend DB + localStorage fallback)
  const [templates, setTemplates] = useState<RemoteLabelTemplate[]>(() => loadLocalTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [activeTemplateName, setActiveTemplateName] = useState<string>("");
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveCategory, setSaveCategory] = useState<LabelTemplateCategory>("sku");
  const [saveShared, setSaveShared] = useState(true);
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Batch & print settings — default to A4 paper & visual A4 direct-resize mode!
  const [editorTab, setEditorTab] = useState<"a4" | "canvas" | "grid">("a4");
  const [batchMode, setBatchMode] = useState<PrintBatchMode>("sku");
  const [paperMode, setPaperMode] = useState<PrintPaperMode>("a4");
  const [a4Layout, setA4Layout] = useState<A4LayoutConfig>(() => DEFAULT_A4_LAYOUT);
  const [sheetGapMM, setSheetGapMM] = useState(3);
  const [sheetMarginMM, setSheetMarginMM] = useState(8);
  const [previewItemId, setPreviewItemId] = useState<number | null>(null);
  const [selectedItemIds, setSelectedItemIds] = useState<number[]>([]);
  const [itemCopies, setItemCopies] = useState<Record<number, number>>({});
  const [wholeCopies, setWholeCopies] = useState(1);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [ordoroModalOpen, setOrdoroModalOpen] = useState(false);
  const [exportingSheet, setExportingSheet] = useState(false);

  const pushSceneHistory = useCallback((doc: LabelSceneDoc) => {
    const snap = JSON.parse(JSON.stringify(doc)) as LabelSceneDoc;
    const base = historyRef.current.slice(0, historyIdxRef.current + 1);
    base.push(snap);
    if (base.length > MAX_HISTORY) base.shift();
    historyRef.current = base;
    historyIdxRef.current = base.length - 1;
    setHistoryTick((t) => t + 1);
  }, []);

  const handleSceneChange = useCallback(
    (next: LabelSceneDoc, pushHistory = true) => {
      setScene(next);
      if (pushHistory) {
        if (isReusableDynamicLabelScene(next)) {
          saveLastScene(next);
        }
        pushSceneHistory(next);
      }
    },
    [pushSceneHistory],
  );

  const canUndo = historyTick >= 0 && historyIdxRef.current > 0;
  const canRedo = historyTick >= 0 && historyIdxRef.current < historyRef.current.length - 1;

  const handleUndo = useCallback(() => {
    if (historyIdxRef.current <= 0) return;
    historyIdxRef.current -= 1;
    const prev = JSON.parse(JSON.stringify(historyRef.current[historyIdxRef.current])) as LabelSceneDoc;
    setScene(prev);
    saveLastScene(prev);
    setHistoryTick((t) => t + 1);
  }, []);

  const handleRedo = useCallback(() => {
    if (historyIdxRef.current >= historyRef.current.length - 1) return;
    historyIdxRef.current += 1;
    const next = JSON.parse(JSON.stringify(historyRef.current[historyIdxRef.current])) as LabelSceneDoc;
    setScene(next);
    saveLastScene(next);
    setHistoryTick((t) => t + 1);
  }, []);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await api.get<RemoteLabelTemplate[]>("/trade/label-templates");
      if (res.code === 0 && Array.isArray(res.data)) {
        setTemplates(res.data);
        saveLocalTemplates(res.data);
      }
    } catch {
      // keep local cached templates
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (!Number.isInteger(orderID) || orderID <= 0) {
      setError("无效的业务单编号");
      setLoading(false);
      return;
    }
    void (async () => {
      try {
        const res = await api.get<TradeOrder>(`/trade/orders/${orderID}`);
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || "加载订单数据失败");
        }
        const loaded = res.data;
        setOrder(loaded);
        const items = labelItems(loaded);
        setSelectedItemIds(items.map((it) => it.id));
        setPreviewItemId(items[0]?.id ?? null);
        setItemCopies(
          Object.fromEntries(items.map((it) => [it.id, Math.max(1, it.carton_count || 1)])),
        );

        // Initialize history with initial scene (only restore stored scene if it
        // uses dynamic placeholders so Order A's literal data never leaks onto Order B)
        const stored = loadLastScene();
        const initialScene = isReusableDynamicLabelScene(stored) ? stored! : buildPhotoPackingPreset();
        setBatchMode(loaded.packing_groups?.length?"packing_groups":"whole_order");
        setScene(initialScene);
        if (initialScene.a4Layout) {
          setA4Layout(normalizeA4Layout(initialScene.a4Layout));
        }
        historyRef.current = [JSON.parse(JSON.stringify(initialScene)) as LabelSceneDoc];
        historyIdxRef.current = 0;
        setHistoryTick((t) => t + 1);
      } catch (err) {
        setError(err instanceof Error ? err.message : "加载订单失败");
      } finally {
        setLoading(false);
      }
    })();
  }, [orderID]);

  const activeItems = useMemo(() => labelItems(order), [order]);

  const previewItem: TradeOrderItem | null = useMemo(() => {
    if (!activeItems.length) return null;
    return activeItems.find((it) => it.id === previewItemId) || activeItems[0];
  }, [activeItems, previewItemId]);

  const activeCtx = useMemo(
    () => buildOrderBindContext(order, previewItem, "1/1"),
    [order, previewItem],
  );

  // Build printable label jobs based on batchMode & selected copies
  const rawJobs: PrintableJob[] = useMemo(() => {
    if (!order || !activeItems.length) return [];
    if (batchMode === "whole_order") {
      const copies = Math.max(1, Math.min(200, wholeCopies));
      return Array.from({ length: copies }, (_, idx) => ({
        key: `whole-${idx}`,
        title: `${order.order_no} (${idx + 1}/${copies})`,
        ctx: buildOrderBindContext(order, activeItems[0] || null, `${idx + 1}/${copies}`),
      }));
    }
    if (batchMode === "packing_groups") {
      const jobs: PrintableJob[] = [];
      const groups = order.packing_groups || [];
      groups.forEach((grp, gIdx) => {
        const copies = Math.max(1, Math.min(100, grp.copies || 1));
        const grpItems = (grp.items || [])
          .map((gi) => {
            const matched = activeItems.find((it) => it.id === gi.order_item_id);
            return matched
              ? {
                  ...matched,
                  quantity: gi.quantity,
                  cancelled_quantity: 0,
                  packed_quantity: gi.quantity,
                }
              : null;
          })
          .filter(Boolean) as TradeOrderItem[];
        if (!grpItems.length) return;
        const baseOrder = { ...order, items: grpItems };
        for (let c = 0; c < copies; c += 1) {
          jobs.push({
            key: `grp-${grp.id}-${c}`,
            title: `第 ${grp.group_no || gIdx + 1} 箱`,
            ctx: buildOrderBindContext(baseOrder, grpItems[0] || null, `${gIdx + 1}/${groups.length}`),
          });
        }
      });
      return jobs;
    }
    // Per-SKU batch printing
    const chosen = activeItems.filter((it) => selectedItemIds.includes(it.id));
    const list = chosen;
    const jobs: PrintableJob[] = [];
    list.forEach((item) => {
      const count = Math.max(1, Math.min(200, itemCopies[item.id] || 1));
      for (let i = 0; i < count; i += 1) {
        jobs.push({
          key: `sku-${item.id}-${i}`,
          title: `${labelPartNumber(item.sku || item.product_name)} (${i + 1}/${count})`,
          ctx: buildOrderBindContext({...order, items:[item]}, item, `${i + 1}/${count}`),
        });
      }
    });
    return jobs;
  }, [activeItems, batchMode, itemCopies, order, selectedItemIds, wholeCopies]);
  const printableJobs=useMemo(()=>{
    const table=scene.elements.find(el=>el.type==="table" && el.id==="carton-grid");
    if(table?.type!=="table"||!table.autoBindItems)return rawJobs;
    const capacity=Math.max(1,Math.floor(table.h*(table.rowHeights[table.dataStartRow??2]||0)/7));
    return rawJobs.flatMap(job=>Array.from({length:Math.ceil(job.ctx.items.length/capacity)},(_,index)=>({
      ...job,key:job.key+"-"+index,ctx:{...job.ctx,rowOffset:index*capacity,items:job.ctx.items.slice(index*capacity,(index+1)*capacity)}
    })));
  },[scene,rawJobs]);
  const [previewIndex,setPreviewIndex]=useState(0);
  const shownIndex=Math.min(previewIndex,Math.max(0,printableJobs.length-1));


  const applyBuiltinPreset = (presetKey: string) => {
    const found = BUILTIN_CANVAS_PRESETS.find((p) => p.key === presetKey);
    if (!found) return;
    const built = found.build(activeCtx);
    handleSceneChange(built, true);
    setActiveTemplateId(null);
    setActiveTemplateName(found.name);
    if (found.category === "packing") setBatchMode("whole_order");
    else if (found.category === "sku") setBatchMode("sku");
    setTemplateMenuOpen(false);
    setNotice(`已切换模板「${found.name}」，可直接在 A4 纸上拖蓝点调大小或改字`);
  };

  const applySavedTemplate = (tpl: RemoteLabelTemplate) => {
    if (!tpl.scene_json || !Array.isArray(tpl.scene_json.elements)) return;
    const rawScene: LabelSceneDoc = {
      ...tpl.scene_json,
      widthMM: tpl.width_mm || tpl.scene_json.widthMM || 95,
      heightMM: tpl.height_mm || tpl.scene_json.heightMM || 53,
    };
    const loadedScene = templatizeSceneForReuse(rawScene);
    if (loadedScene.a4Layout) {
      setA4Layout(normalizeA4Layout(loadedScene.a4Layout));
    }
    handleSceneChange(loadedScene, true);
    setActiveTemplateId(tpl.id);
    setActiveTemplateName(tpl.name);
    if (tpl.category === "packing") setBatchMode("whole_order");
    else if (tpl.category === "sku") setBatchMode("sku");
    setTemplateMenuOpen(false);
    setNotice(`已套用已保存模板「${tpl.name}」`);
  };

  const openSaveTemplateModal = () => {
    setSaveName(activeTemplateName || (batchMode === "whole_order" ? "自定义装箱单模板" : "自定义外箱标签"));
    setSaveCategory(batchMode === "sku" ? "sku" : "packing");
    setSaveModalOpen(true);
  };

  const handleCreateTemplate = async () => {
    const trimmed = saveName.trim();
    if (!trimmed) {
      setError("请输入模板名称");
      return;
    }
    setSavingTemplate(true);
    setError("");
    try {
      const reusableScene = templatizeSceneForReuse({ ...scene, category: saveCategory });
      const payload = {
        name: trimmed,
        category: saveCategory,
        width_mm: Math.round(reusableScene.widthMM),
        height_mm: Math.round(reusableScene.heightMM),
        scene_json: reusableScene,
        is_shared: saveShared,
      };
      const res = await api.post<RemoteLabelTemplate>("/trade/label-templates", payload);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存模板失败");
      }
      const created = res.data;
      setTemplates((prev) => {
        const next = [created, ...prev.filter((t) => t.id !== created.id)];
        saveLocalTemplates(next);
        return next;
      });
      setActiveTemplateId(created.id);
      setActiveTemplateName(created.name);
      setSaveModalOpen(false);
      setNotice(`模板「${created.name}」已保存到模板库（跨设备同步）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存模板失败");
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleOverwriteActiveTemplate = async () => {
    if (!activeTemplateId) {
      openSaveTemplateModal();
      return;
    }
    setSavingTemplate(true);
    setError("");
    try {
      const reusableScene = templatizeSceneForReuse(scene);
      const res = await api.put<RemoteLabelTemplate>(`/trade/label-templates/${activeTemplateId}`, {
        name: activeTemplateName || "自定义模板",
        category: reusableScene.category || "sku",
        width_mm: Math.round(reusableScene.widthMM),
        height_mm: Math.round(reusableScene.heightMM),
        scene_json: reusableScene,
        is_shared: true,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "更新模板失败");
      }
      const updated = res.data;
      setTemplates((prev) => {
        const next = prev.map((t) => (t.id === updated.id ? updated : t));
        saveLocalTemplates(next);
        return next;
      });
      setNotice(`已覆盖更新模板「${updated.name}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新模板失败");
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (tpl: RemoteLabelTemplate) => {
    if (!window.confirm(`确定删除模板「${tpl.name}」？`)) return;
    try {
      const res = await api.delete(`/trade/label-templates/${tpl.id}`);
      if (res.code !== 0) throw new Error(res.message || "删除模板失败");
      setTemplates((prev) => {
        const next = prev.filter((t) => t.id !== tpl.id);
        saveLocalTemplates(next);
        return next;
      });
      if (activeTemplateId === tpl.id) {
        setActiveTemplateId(null);
        setActiveTemplateName("");
      }
      setNotice(`已删除模板「${tpl.name}」`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除模板失败");
    }
  };

  const handleExportToSheet = async () => {
    if (!order || exportingSheet) return;
    setExportingSheet(true);
    setError("");
    try {
      const res = await api.post<{ url?: string; workbook_name?: string }>("/trade/export-to-sheet", {
        kind: "order_packing",
        order_id: order.id,
      });
      if (res.code !== 0 || !res.data?.url) {
        throw new Error(res.message || "同步到在线表格失败");
      }
      setNotice(`已同步到在线表格「${res.data.workbook_name || "装箱单"}」`);
      router.push(res.data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "同步到在线表格失败");
    } finally {
      setExportingSheet(false);
    }
  };

  const handleBack = () => {
    const target = consumeReturnTarget();
    if (target) {
      router.push(target);
      return;
    }
    router.push("/trade");
  };

  const handleA4LayoutChange = useCallback(
    (nextLayout: A4LayoutConfig) => {
      setA4Layout(nextLayout);
      setSheetGapMM(nextLayout.gapXMM);
      setSheetMarginMM(nextLayout.marginLeftMM);
      setScene((prev) => {
        const updated = { ...prev, a4Layout: nextLayout };
        saveLastScene(updated);
        return updated;
      });
    },
    [],
  );

  // Multi-up sheet pages layout calculation for A4 / A5 printing
  const a4Metrics = useMemo(
    () => computeA4GridMetrics(scene.widthMM, scene.heightMM, a4Layout),
    [scene.widthMM, scene.heightMM, a4Layout],
  );

  const a4StudioJobs: A4PrintJob[] = useMemo(
    () =>
      printableJobs.map((job) => ({
        key: job.key,
        skuLabel: job.title,
        scene: expandLabelRows(scene, job.ctx),
        ctx: job.ctx,
      })),
    [printableJobs, scene],
  );

  const a4StudioPages = useMemo(() => {
    const startSlot = Math.min(a4Layout.startSlot, Math.max(0, a4Metrics.perPage - 1));
    const totalPages = Math.max(
      1,
      Math.ceil((startSlot + Math.max(1, a4StudioJobs.length)) / a4Metrics.perPage),
    );
    const result: Array<Array<A4PrintJob | null>> = [];
    let cursor = 0;
    for (let p = 0; p < totalPages; p += 1) {
      const slots: Array<A4PrintJob | null> = new Array(a4Metrics.perPage).fill(null);
      const startAt = p === 0 ? startSlot : 0;
      for (let s = startAt; s < a4Metrics.perPage && cursor < a4StudioJobs.length; s += 1) {
        slots[s] = a4StudioJobs[cursor];
        cursor += 1;
      }
      result.push(slots);
    }
    return result;
  }, [a4Layout.startSlot, a4Metrics.perPage, a4StudioJobs]);

  const sheetPageDims = useMemo(() => {
    if (paperMode === "a5") return { w: 148, h: 210 };
    if (paperMode === "a4") return { w: a4Metrics.pageWMM, h: a4Metrics.pageHMM };
    return { w: scene.widthMM, h: scene.heightMM };
  }, [a4Metrics.pageHMM, a4Metrics.pageWMM, paperMode, scene.heightMM, scene.widthMM]);

  const multiUpGrid = useMemo(() => {
    if (paperMode === "thermal") return { cols: 1, rows: 1, perPage: 1 };
    if (paperMode === "a4") return { cols: a4Metrics.cols, rows: a4Metrics.rows, perPage: a4Metrics.perPage };
    const usableW = Math.max(10, sheetPageDims.w - sheetMarginMM * 2);
    const usableH = Math.max(10, sheetPageDims.h - sheetMarginMM * 2);
    const cols = Math.max(1, Math.floor((usableW + sheetGapMM) / (scene.widthMM + sheetGapMM)));
    const rows = Math.max(1, Math.floor((usableH + sheetGapMM) / (scene.heightMM + sheetGapMM)));
    return { cols, rows, perPage: cols * rows };
  }, [a4Metrics.cols, a4Metrics.perPage, a4Metrics.rows, paperMode, scene.heightMM, scene.widthMM, sheetGapMM, sheetMarginMM, sheetPageDims.h, sheetPageDims.w]);

  const multiUpPages = useMemo(() => {
    const pages: PrintableJob[][] = [];
    for (let i = 0; i < printableJobs.length; i += multiUpGrid.perPage) {
      pages.push(printableJobs.slice(i, i + multiUpGrid.perPage));
    }
    return pages;
  }, [multiUpGrid.perPage, printableJobs]);

  const printPageCSS =
    paperMode === "thermal"
      ? `@page { size: ${scene.widthMM}mm ${scene.heightMM}mm; margin: 0; }`
      : paperMode === "a4"
        ? `@page { size: A4 ${a4Layout.orientation}; margin: 0; }`
        : `@page { size: A5 portrait; margin: 0; }`;

  const triggerStudioPrint = useCallback(() => {
    const flutterBridge = (
      window as unknown as {
        flutter_inappwebview?: {
          callHandler?: (name: string, payload?: unknown) => Promise<unknown>;
        };
      }
    ).flutter_inappwebview;
    if (flutterBridge?.callHandler) {
      void flutterBridge
        .callHandler("yaerpPrint", {
          jobName: `YaERP-${order?.order_no || orderID}-${paperMode.toUpperCase()}`,
          paperMode,
          orientation: paperMode === "a4" ? a4Layout.orientation : "portrait",
        })
        .catch(() => {
          window.print();
        });
      return;
    }
    window.print();
  }, [a4Layout.orientation, order?.order_no, orderID, paperMode]);

  return (
    <AuthGuard>
      <style>{`
        @media print {
          ${printPageCSS}
          html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
          .label-studio-screen { display: none !important; }
          .label-studio-print { display: block !important; }
        }
      `}</style>

      {/* SCREEN INTERACTIVE STUDIO */}
      <div className="label-studio-screen flex h-[100dvh] flex-col overflow-hidden bg-slate-100">
        {/* Top Studio Bar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 pt-[max(0.5rem,var(--safe-top))] shadow-2xs">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">返回</span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Tag className="h-4 w-4 shrink-0 text-[#2F567E]" />
                <h1 className="truncate text-sm font-bold text-slate-900">
                  外箱标签
                </h1>
                {order && (
                  <span className="hidden rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 md:inline">
                    {order.order_no}
                  </span>
                )}
              </div>
              {activeTemplateName && (
                <div className="truncate text-[11px] text-slate-400">
                  当前模板：{activeTemplateName}
                </div>
              )}
            </div>
          </div>

          {/* Center/Right Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-semibold">
              {(
                [
                  ["a4", "A4 调大小"],
                  ["canvas", "改字/画布"],
                  ["grid", "表格编辑"],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    if (tab === "a4") setPaperMode("a4");
                    if (tab === "grid" && (scene.elements.length !== 1 || scene.elements[0].type !== "table")) {
                      handleSceneChange(buildPhotoPackingPreset());
                      setActiveTemplateId(null);
                      setActiveTemplateName("");
                    }
                    setEditorTab(tab);
                  }}
                  className={`rounded-md px-2 py-1 transition ${
                    editorTab === tab ? "bg-white text-[#2F567E] shadow-2xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {/* Template Switcher Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setTemplateMenuOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#2F567E]" />
                <span>模板库</span>
                <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">
                  {templates.length + BUILTIN_CANVAS_PRESETS.length}
                </span>
              </button>

              {templateMenuOpen && (
                <div className="absolute right-0 top-full z-50 mt-1.5 w-[min(360px,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
                  <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                    <span className="text-xs font-bold text-slate-900">选择或管理模板</span>
                    <button
                      type="button"
                      onClick={() => setTemplateMenuOpen(false)}
                      className="rounded p-1 text-slate-400 hover:bg-slate-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="app-scroll max-h-96 overflow-y-auto p-2">
                    {templates.length > 0 && (
                      <div className="mb-3">
                        <div className="mb-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-[#2F567E]">
                          我保存的自定义模板 ({templates.length})
                        </div>
                        <div className="space-y-1">
                          {templates.map((tpl) => (
                            <div
                              key={tpl.id}
                              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
                                activeTemplateId === tpl.id
                                  ? "border-[#2F567E] bg-sky-50/70"
                                  : "border-slate-200/80 bg-white hover:bg-slate-50"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => applySavedTemplate(tpl)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="truncate text-xs font-semibold text-slate-900">
                                  {tpl.name}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {Math.round(tpl.width_mm)}×{Math.round(tpl.height_mm)}mm ·{" "}
                                  {tpl.category === "packing" ? "装箱单" : tpl.category === "sku" ? "外箱标签" : "自定义"}
                                  {tpl.creator_name ? ` · ${tpl.creator_name}` : ""}
                                </div>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTemplate(tpl)}
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                title="删除模板"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="mb-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      内置起手模板（均可自由画线改格）
                    </div>
                    <div className="space-y-1">
                      {BUILTIN_CANVAS_PRESETS.map((preset) => (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => applyBuiltinPreset(preset.key)}
                          className="w-full rounded-lg border border-slate-200/80 bg-slate-50/50 px-2.5 py-2 text-left transition hover:border-[#2F567E]/40 hover:bg-white"
                        >
                          <div className="text-xs font-semibold text-slate-800">{preset.name}</div>
                          <div className="mt-0.5 text-[10.5px] text-slate-500">{preset.description}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {activeTemplateId && (
              <button
                type="button"
                disabled={savingTemplate}
                onClick={() => void handleOverwriteActiveTemplate()}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                title="把当前修改覆盖保存到正在使用的模板"
              >
                <Save className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">更新模板</span>
              </button>
            )}

            <button
              type="button"
              onClick={openSaveTemplateModal}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <BookmarkPlus className="h-3.5 w-3.5 text-[#2F567E]" />
              <span>存为模板</span>
            </button>

            {order && canPrintOrderPackingList(order) && (
              <button
                type="button"
                onClick={() => setOrdoroModalOpen(true)}
                className="hidden h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 md:inline-flex"
              >
                <Package className="h-3.5 w-3.5 text-[#2F567E]" />
                {isOrdoroOrder(order) ? "Ordoro 装箱单" : "公司装箱单"}
              </button>
            )}

            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition ${
                drawerOpen
                  ? "border-[#2F567E] bg-sky-50 text-[#2F567E]"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span >批量与纸张</span>
              <span className="rounded bg-slate-100 px-1 font-mono text-[10px] text-slate-700">
                {printableJobs.length}张
              </span>
            </button>

            <button
              type="button"
              onClick={triggerStudioPrint}
              disabled={printableJobs.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-xs hover:bg-[#254566] disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>
                {paperMode === "a4"
                  ? `打印 A4 (${a4StudioPages.length}页)`
                  : `打印 (${printableJobs.length})`}
              </span>
            </button>
          </div>
        </header>

        {/* Status Feedback Strip */}
        {(error || notice) && (
          <div
            className={`flex shrink-0 items-center justify-between gap-2 px-3 py-1.5 text-xs ${
              error ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800"
            }`}
          >
            <div className="flex items-center gap-1.5">
              {!error && <Check className="h-3.5 w-3.5 shrink-0" />}
              <span>{error || notice}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setError("");
                setNotice("");
              }}
              className="rounded p-0.5 hover:bg-black/5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Main Body: Full-Screen Visual Editor + Optional Collapsible Batch/Paper Drawer */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {loading ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin text-[#2F567E]" />
              正在加载订单与画布模板...
            </div>
          ) : (
            <>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {editorTab === "a4" ? (
                  <A4SheetLayoutEditor
                    scene={scene}
                    layout={a4Layout}
                    jobs={a4StudioJobs}
                    onChangeLayout={handleA4LayoutChange}
                    onChangeScene={handleSceneChange}
                    onFillFullPage={(count) => {
                      setBatchMode("whole_order");
                      setWholeCopies(count);
                      setNotice(`已设为整单打印 ${count} 张，正好铺满当前 A4 纸`);
                    }}
                    onEditSingleLabel={() => setEditorTab("canvas")}
                  />
                ) : editorTab === "grid" && scene.elements.length === 1 && scene.elements[0]?.type === "table" ? (
                  <CartonSheetEditor
                    scene={scene}
                    table={scene.elements[0]}
                    ctx={printableJobs[shownIndex]?.ctx || activeCtx}
                    onChange={handleSceneChange}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    index={shownIndex}
                    count={printableJobs.length}
                    onIndex={setPreviewIndex}
                  />
                ) : (
                  <VisualLabelEditor
                    scene={scene}
                    ctx={activeCtx}
                    onChange={handleSceneChange}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                  />
                )}

                {/* Bottom SKU / Order Quick Switch Bar */}
                {editorTab === "canvas" && activeItems.length > 0 && (
                  <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-slate-200 bg-white px-3 py-1.5 pb-[max(0.4rem,env(safe-area-inset-bottom))] pr-16 text-xs [&::-webkit-scrollbar]:hidden [scrollbar-width:none] sm:pr-28">
                    <span className="shrink-0 text-[11px] font-semibold text-slate-500">
                      预览绑定 SKU：
                    </span>
                    {activeItems.map((item) => {
                      const active = previewItem?.id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setPreviewItemId(item.id)}
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                            active
                              ? "border-[#2F567E] bg-[#2F567E] text-white"
                              : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          <span className="font-mono font-semibold">{labelPartNumber(item.sku || item.product_name)}</span>
                          <span className={active ? "text-sky-100" : "text-slate-400"}>
                            ×{orderItemLabelQty(item)}
                          </span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => {
                        const photo = buildPhotoPackingPreset(activeCtx);
                        handleSceneChange(photo, true);
                        setBatchMode("whole_order");
                        setActiveTemplateId(null);
                        setActiveTemplateName("外贸装箱单 · 实拍图同款");
                      }}
                      className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      <Layers className="h-3 w-3" />
                      一键生成整单装箱单
                    </button>
                  </div>
                )}
              </div>

              {/* Collapsible Batch Print & Paper Settings Drawer */}
              {drawerOpen && (
                <aside className="app-scroll absolute inset-y-0 right-0 z-40 flex w-[min(340px,100vw)] flex-col gap-4 overflow-y-auto border-l border-slate-200 bg-white p-4 shadow-2xl lg:static lg:shadow-none">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">批量打印与纸张设置</h2>
                    <button
                      type="button"
                      onClick={() => setDrawerOpen(false)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Mode Selection */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-slate-700">打印数据模式</div>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 text-[11px] font-semibold">
                      {(
                        [
                          ["sku", "按 SKU 逐张"],
                          ["whole_order", "整单装箱单"],
                          ["packing_groups", "按箱组分箱"],
                        ] as const
                      ).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setBatchMode(m)}
                          className={`rounded-md py-1.5 transition ${
                            batchMode === m ? "bg-white text-[#2F567E] shadow-xs" : "text-slate-600"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Paper Mode */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700">打印机 / 纸张排版</div>
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1 text-[11px] font-semibold">
                      {(
                        [
                          ["a4", "A4 拼版"],
                          ["thermal", "热敏直打"],
                          ["a5", "A5 拼版"],
                        ] as const
                      ).map(([p, label]) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setPaperMode(p);
                            if (p === "a4") setEditorTab("a4");
                            else if (editorTab === "a4") setEditorTab("canvas");
                          }}
                          className={`rounded-md py-1.5 transition ${
                            paperMode === p ? "bg-white text-[#2F567E] shadow-xs" : "text-slate-600"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {paperMode !== "thermal" && (
                      <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                        <label className="block">
                          <span className="text-[11px] text-slate-500">页边距 (mm)</span>
                          <input
                            type="number"
                            min={0}
                            max={30}
                            value={sheetMarginMM}
                            onChange={(e) => setSheetMarginMM(Math.max(0, Number(e.target.value) || 0))}
                            className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs"
                          />
                        </label>
                        <label className="block">
                          <span className="text-[11px] text-slate-500">标签间距 (mm)</span>
                          <input
                            type="number"
                            min={0}
                            max={20}
                            value={sheetGapMM}
                            onChange={(e) => setSheetGapMM(Math.max(0, Number(e.target.value) || 0))}
                            className="mt-1 h-8 w-full rounded border border-slate-200 bg-white px-2 font-mono text-xs"
                          />
                        </label>
                        <div className="col-span-2 text-[11px] text-slate-500">
                          每页自动排版：{multiUpGrid.cols} 列 × {multiUpGrid.rows} 行 = {multiUpGrid.perPage} 张，共{" "}
                          {multiUpPages.length} 页
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Per-SKU copies or Whole Order copies */}
                  {batchMode === "whole_order" ? (
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
                      <span className="font-medium text-slate-700">整单打印份数</span>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        value={wholeCopies}
                        onChange={(e) => setWholeCopies(Math.max(1, Number(e.target.value) || 1))}
                        className="h-8 w-18 rounded-md border border-slate-200 bg-white px-2 text-center font-mono font-semibold"
                      />
                    </div>
                  ) : batchMode === "sku" ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-700">
                          选择要打印的 SKU 及份数
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setItemCopies(
                              Object.fromEntries(
                                activeItems.map((it) => [it.id, Math.max(1, Math.round(orderItemLabelQty(it) || 1))]),
                              ),
                            )
                          }
                          className="text-[11px] font-medium text-[#2F567E] hover:underline"
                        >
                          按件数设份数
                        </button>
                      </div>
                      <div className="max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
                        {activeItems.map((item) => {
                          const checked = selectedItemIds.includes(item.id);
                          return (
                            <div
                              key={item.id}
                              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setSelectedItemIds((prev) =>
                                    e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id),
                                  )
                                }
                                className="h-4 w-4 accent-[#2F567E]"
                              />
                              <button
                                type="button"
                                onClick={() => setPreviewItemId(item.id)}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="truncate font-mono font-semibold text-slate-900">
                                  {labelPartNumber(item.sku || item.product_name)}
                                </div>
                                <div className="truncate text-[10.5px] text-slate-500">
                                  数量 {orderItemLabelQty(item)} {item.unit || ""}
                                </div>
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={200}
                                value={itemCopies[item.id] || 1}
                                onChange={(e) =>
                                  setItemCopies((prev) => ({
                                    ...prev,
                                    [item.id]: Math.max(1, Number(e.target.value) || 1),
                                  }))
                                }
                                className="h-7 w-14 rounded border border-slate-200 bg-white px-1.5 text-center font-mono text-xs font-semibold"
                                title="打印张数"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                      {(order?.packing_groups || []).length === 0
                        ? "该订单尚未拆箱，可切回「按 SKU 逐张」或「整单装箱单」。"
                        : `已读取 ${order?.packing_groups?.length} 个箱组，共 ${printableJobs.length} 张箱贴。`}
                    </div>
                  )}

                  {/* Extra Actions */}
                  <div className="mt-auto space-y-2 border-t border-slate-100 pt-3">
                    {order && canPrintOrderPackingList(order) && (
                      <button
                        type="button"
                        onClick={() => setOrdoroModalOpen(true)}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Package className="h-3.5 w-3.5 text-[#2F567E]" />
                        {isOrdoroOrder(order) ? "打开 Ordoro 装箱单" : "打开公司装箱单"}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={exportingSheet || !order}
                      onClick={() => void handleExportToSheet()}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 text-xs font-semibold text-[#2F567E] hover:bg-sky-100 disabled:opacity-50"
                    >
                      {exportingSheet ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileSpreadsheet className="h-3.5 w-3.5" />
                      )}
                      同步装箱明细到在线表格
                    </button>
                  </div>
                </aside>
              )}
            </>
          )}
        </div>
      </div>

      {/* SAVE TEMPLATE MODAL */}
      {saveModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">保存当前画布为模板</h3>
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              将完整保存当前标签尺寸（{Math.round(scene.widthMM)}×{Math.round(scene.heightMM)}mm）、所有手绘线条、方框、表格列宽行高与文字，后续其他订单可直接套用。
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">模板名称</label>
                <input
                  autoFocus
                  value={saveName}
                  onChange={(e) => setSaveName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateTemplate();
                  }}
                  placeholder="例如：仓库 70×40 SKU 专属贴 / 墨西哥客户装箱单"
                  className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">模板分类</label>
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  {(
                    [
                      ["sku", "外箱标签"],
                      ["packing", "外贸装箱单"],
                      ["custom", "自由自定义"],
                    ] as const
                  ).map(([cat, label]) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSaveCategory(cat)}
                      className={`rounded-lg border py-2 font-medium transition ${
                        saveCategory === cat
                          ? "border-[#2F567E] bg-sky-50 text-[#2F567E]"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={saveShared}
                  onChange={(e) => setSaveShared(e.target.checked)}
                  className="h-4 w-4 accent-[#2F567E]"
                />
                共享给团队成员使用（所有人打开装箱单/外箱标签均可套用）
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSaveModalOpen(false)}
                className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                disabled={savingTemplate}
                onClick={() => void handleCreateTemplate()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
              >
                {savingTemplate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                确认保存模板
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PACKING LIST MODAL (Ordoro vs Company) */}
      {ordoroModalOpen && order && (
        isOrdoroOrder(order) ? (
          <OrdoroLabelModal
            order={order}
            onClose={() => setOrdoroModalOpen(false)}
            onOrderUpdated={(updated) => setOrder(updated)}
          />
        ) : (
          <CompanyPackingListModal
            order={order}
            onClose={() => setOrdoroModalOpen(false)}
          />
        )
      )}

      {/* DEDICATED PRINT OUTPUT (Thermal 1-per-page OR Exact A4 / A5 multi-up) */}
      <div className="label-studio-print hidden">
        {paperMode === "thermal"
          ? printableJobs.map((job, idx) => (
              <div
                key={job.key}
                style={{
                  pageBreakAfter: idx < printableJobs.length - 1 ? "always" : "auto",
                  breakAfter: idx < printableJobs.length - 1 ? "page" : "auto",
                }}
              >
                <VisualLabelStaticRenderer scene={expandLabelRows(scene, job.ctx)} ctx={job.ctx} />
              </div>
            ))
          : paperMode === "a4"
            ? a4StudioPages.map((slots, pIdx) => (
                <div
                  key={`a4-sheet-${pIdx}`}
                  style={{
                    width: `${a4Metrics.pageWMM}mm`,
                    height: `${a4Metrics.pageHMM}mm`,
                    paddingTop: `${a4Layout.marginTopMM}mm`,
                    paddingRight: `${a4Layout.marginRightMM}mm`,
                    paddingBottom: `${a4Layout.marginBottomMM}mm`,
                    paddingLeft: `${a4Layout.marginLeftMM}mm`,
                    boxSizing: "border-box",
                    display: "grid",
                    gridTemplateColumns: `repeat(${a4Metrics.cols}, ${scene.widthMM}mm)`,
                    gridTemplateRows: `repeat(${a4Metrics.rows}, ${scene.heightMM}mm)`,
                    columnGap: `${a4Layout.gapXMM}mm`,
                    rowGap: `${a4Layout.gapYMM}mm`,
                    alignContent: "start",
                    justifyContent: "start",
                    backgroundColor: "#ffffff",
                    pageBreakAfter: pIdx < a4StudioPages.length - 1 ? "always" : "auto",
                    breakAfter: pIdx < a4StudioPages.length - 1 ? "page" : "auto",
                    overflow: "hidden",
                  }}
                >
                  {slots.map((job, sIdx) => (
                    <div
                      key={`a4-p${pIdx}-s${sIdx}`}
                      style={{
                        width: `${scene.widthMM}mm`,
                        height: `${scene.heightMM}mm`,
                        boxSizing: "border-box",
                        border: job && a4Layout.showCutLines ? "0.2mm dashed #cbd5e1" : "none",
                        overflow: "hidden",
                      }}
                    >
                      {job ? <VisualLabelStaticRenderer scene={job.scene} ctx={job.ctx} /> : null}
                    </div>
                  ))}
                </div>
              ))
            : multiUpPages.map((pageJobs, pIdx) => (
                <div
                  key={`sheet-${pIdx}`}
                  style={{
                    width: `${sheetPageDims.w}mm`,
                    height: `${sheetPageDims.h}mm`,
                    padding: `${sheetMarginMM}mm`,
                    boxSizing: "border-box",
                    display: "grid",
                    gridTemplateColumns: `repeat(${multiUpGrid.cols}, ${scene.widthMM}mm)`,
                    gridAutoRows: `${scene.heightMM}mm`,
                    gap: `${sheetGapMM}mm`,
                    alignContent: "start",
                    justifyContent: "start",
                    pageBreakAfter: pIdx < multiUpPages.length - 1 ? "always" : "auto",
                    breakAfter: pIdx < multiUpPages.length - 1 ? "page" : "auto",
                    overflow: "hidden",
                  }}
                >
                  {pageJobs.map((job) => (
                    <VisualLabelStaticRenderer key={job.key} scene={expandLabelRows(scene, job.ctx)} ctx={job.ctx} />
                  ))}
                </div>
              ))}
      </div>
    </AuthGuard>
  );
}
