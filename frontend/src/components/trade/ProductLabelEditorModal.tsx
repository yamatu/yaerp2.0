"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Grid2X2,
  Layers,
  Loader2,
  Pencil,
  Printer,
  RotateCcw,
  Save,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { labelPartNumber } from "@/lib/trade/parts";
import type { TradeOrder, TradeOrderItem } from "@/types";
import { A4SheetLayoutEditor, type A4PrintJob } from "./A4SheetLayoutEditor";
import {
  VisualLabelEditor,
  VisualLabelStaticRenderer,
} from "./VisualLabelEditor";
import {
  A4_GRID_PRESETS,
  BUILTIN_CANVAS_PRESETS,
  DEFAULT_A4_LAYOUT,
  buildOrderBindContext,
  buildStandardTradeLabelScene,
  computeA4GridMetrics,
  computeA4SizeForGrid,
  expandLabelRows,
  isReusableDynamicLabelScene,
  labelItems,
  normalizeA4Layout,
  orderItemLabelQty,
  resizeSceneProportionally,
  resolveOrderCountryAndCustomer,
  syncSceneWithOrderItems,
  templatizeSceneForReuse,
  type A4LayoutConfig,
  type LabelSceneDoc,
  type LabelTemplateCategory,
  type RemoteLabelTemplate,
} from "./labelCanvasModel";

const DEFAULT_TEMPLATE_KEY = "yaerp:default-sku-label-template-id";
const QUICK_SIZES: Array<{ label: string; w: number; h: number }> = [
  { label: "95×53", w: 95, h: 53 },
  { label: "95×68", w: 95, h: 68 },
  { label: "100×40", w: 100, h: 40 },
  { label: "100×60", w: 100, h: 60 },
  { label: "70×40", w: 70, h: 40 },
];

function isValidLabelScene(raw: unknown): raw is LabelSceneDoc {
  if (!raw || typeof raw !== "object") return false;
  const candidate = raw as Partial<LabelSceneDoc>;
  return (
    typeof candidate.widthMM === "number" &&
    candidate.widthMM >= 15 &&
    typeof candidate.heightMM === "number" &&
    candidate.heightMM >= 15 &&
    Array.isArray(candidate.elements)
  );
}

function cloneScene(scene: LabelSceneDoc): LabelSceneDoc {
  return JSON.parse(JSON.stringify(scene)) as LabelSceneDoc;
}

function readDefaultTemplateId(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DEFAULT_TEMPLATE_KEY);
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function writeDefaultTemplateId(id: number | null) {
  if (typeof window === "undefined") return;
  try {
    if (id && id > 0) {
      window.localStorage.setItem(DEFAULT_TEMPLATE_KEY, String(id));
    } else {
      window.localStorage.removeItem(DEFAULT_TEMPLATE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export interface ProductLabelEditorModalProps {
  order: TradeOrder;
  onClose: () => void;
  onOrderUpdated?: (updated: TradeOrder) => void;
  onTestScanToken?: (token: string) => void;
}

export function ProductLabelEditorModal({
  order,
  onClose,
  onOrderUpdated,
}: ProductLabelEditorModalProps) {
  const [fullOrder, setFullOrder] = useState<TradeOrder>(order);
  const [loading, setLoading] = useState(true);
  const [templates, setTemplates] = useState<RemoteLabelTemplate[]>([]);
  const [defaultTemplateId, setDefaultTemplateId] = useState<number | null>(() =>
    readDefaultTemplateId(),
  );
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [hasSavedOrderScene, setHasSavedOrderScene] = useState<boolean>(
    isValidLabelScene(order.sku_label_scene),
  );

  // Scene & undo/redo stacks
  const [scene, setScene] = useState<LabelSceneDoc>(() =>
    isValidLabelScene(order.sku_label_scene)
      ? cloneScene(order.sku_label_scene)
      : buildStandardTradeLabelScene(buildOrderBindContext(order)),
  );
  const [past, setPast] = useState<LabelSceneDoc[]>([]);
  const [future, setFuture] = useState<LabelSceneDoc[]>([]);
  const [dirty, setDirty] = useState(false);

  // Product grouping & print configuration:
  // "combined" = put all order SKUs in one clean No./Part number/QTY table (exact Excel warehouse style)
  // "single"   = one clean table per SKU
  const [labelMode, setLabelMode] = useState<"combined" | "single">("combined");
  const [activeItemIndex, setActiveItemIndex] = useState(0);
  const [copiesCount, setCopiesCount] = useState(1);
  const [copiesByItem, setCopiesByItem] = useState<Record<number, number>>({});
  const [paperMode, setPaperMode] = useState<"thermal" | "a4">("a4");
  const [workspaceView, setWorkspaceView] = useState<"label" | "a4">("a4");
  const [a4Layout, setA4Layout] = useState<A4LayoutConfig>(() =>
    normalizeA4Layout(
      isValidLabelScene(order.sku_label_scene)
        ? order.sku_label_scene.a4Layout
        : DEFAULT_A4_LAYOUT,
    ),
  );

  // UI popovers & feedback
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [saveTplOpen, setSaveTplOpen] = useState(false);
  const [tplName, setTplName] = useState("");
  const [tplCategory, setTplCategory] = useState<LabelTemplateCategory>("sku");
  const [tplShared, setTplShared] = useState(true);

  const [savingOrder, setSavingOrder] = useState(false);
  const [savingTpl, setSavingTpl] = useState(false);
  const [deletingTplId, setDeletingTplId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "err";
    text: string;
  } | null>(null);
  const [printing, setPrinting] = useState(false);

  const templateMenuRef = useRef<HTMLDivElement>(null);
  const saveTplRef = useRef<HTMLDivElement>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const pastRef = useRef(past);
  pastRef.current = past;
  const futureRef = useRef(future);
  futureRef.current = future;
  const dragBaseSceneRef = useRef<LabelSceneDoc | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const flash = useCallback((tone: "ok" | "err", text: string) => {
    setFeedback({ tone, text });
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setFeedback(null);
    }, 3600);
  }, []);

  // Load full order (items, shipping address, destination country, saved scene) & user templates
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api
        .get<TradeOrder>(`/trade/orders/${order.id}`)
        .then((res) => (res.code === 0 && res.data ? res.data : order))
        .catch(() => order),
      api
        .get<RemoteLabelTemplate[]>("/trade/label-templates")
        .then((res) => (res.code === 0 && Array.isArray(res.data) ? res.data : []))
        .catch(() => [] as RemoteLabelTemplate[]),
    ])
      .then(([loadedOrder, loadedTemplates]) => {
        if (cancelled) return;
        const resolvedOrder = loadedOrder || order;
        const tplList = Array.isArray(loadedTemplates) ? loadedTemplates : [];
        setFullOrder(resolvedOrder);
        setTemplates(tplList);

        const active = labelItems(resolvedOrder);
        const initCopies: Record<number, number> = {};
        active.forEach((it, idx) => {
          initCopies[it.id || idx] = 1;
        });
        setCopiesByItem(initCopies);
        setCopiesCount(1);
        setActiveItemIndex(0);
        setLabelMode("combined");

        const initialCtx = buildOrderBindContext(resolvedOrder, active[0] || null);
        const pinnedId = readDefaultTemplateId();
        let initialScene: LabelSceneDoc;
        let nextMode: "combined" | "single" = "combined";
        let nextActiveIdx = 0;
        let syncedFromOrder = false;
        if (isValidLabelScene(resolvedOrder.sku_label_scene)) {
          const synced = syncSceneWithOrderItems(
            cloneScene(resolvedOrder.sku_label_scene),
            initialCtx,
            { mode: "saved_order" },
          );
          initialScene = synced.scene;
          syncedFromOrder = synced.changed;
          if (synced.detectedSingleItemIndex !== null && active.length > 1) {
            nextMode = "single";
            nextActiveIdx = synced.detectedSingleItemIndex;
          }
          setHasSavedOrderScene(true);
          setActiveTemplateId(null);
        } else {
          setHasSavedOrderScene(false);
          const pinned = pinnedId
            ? tplList.find(
                (t) => t.id === pinnedId && isValidLabelScene(t.scene_json),
              )
            : undefined;
          if (pinned && isValidLabelScene(pinned.scene_json)) {
            const rawPinned = cloneScene(pinned.scene_json);
            initialScene = isReusableDynamicLabelScene(rawPinned)
              ? rawPinned
              : syncSceneWithOrderItems(rawPinned, initialCtx, {
                  mode: "template",
                }).scene;
            setActiveTemplateId(pinned.id);
          } else {
            // Default directly to the clean 3-column warehouse label (国家+客户 / No. / Part number / QTY)
            // with NO barcode and NO encrypted QR clutter.
            initialScene = buildStandardTradeLabelScene(initialCtx);
            setActiveTemplateId(null);
          }
        }
        setLabelMode(nextMode);
        setActiveItemIndex(nextActiveIdx);
        setScene(initialScene);
        setA4Layout(normalizeA4Layout(initialScene.a4Layout));
        setPast([]);
        setFuture([]);
        setDirty(false);
        if (syncedFromOrder) {
          flash("ok", "已自动同步本单最新产品与数量");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [flash, order.id]);

  // Close dropdown popovers on outside click
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (
        templateMenuRef.current &&
        !templateMenuRef.current.contains(e.target as Node)
      ) {
        setTemplateMenuOpen(false);
      }
      if (
        saveTplRef.current &&
        !saveTplRef.current.contains(e.target as Node)
      ) {
        setSaveTplOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const items = useMemo(() => labelItems(fullOrder), [fullOrder]);
  const activeItem: TradeOrderItem | null =
    items[activeItemIndex] || items[0] || null;
  const recognizedIdentity = useMemo(
    () => resolveOrderCountryAndCustomer(fullOrder),
    [fullOrder],
  );

  const bindCtx = useMemo(
    () =>
      buildOrderBindContext(
        fullOrder,
        activeItem,
        `${Math.min(activeItemIndex + 1, Math.max(1, items.length))}/${Math.max(1, items.length)}`,
      ),
    [fullOrder, activeItem, activeItemIndex, items.length],
  );

  const handleSceneChange = useCallback(
    (next: LabelSceneDoc, pushHistory = true) => {
      if (pushHistory) {
        const base = dragBaseSceneRef.current ?? sceneRef.current;
        dragBaseSceneRef.current = null;
        const nextPast = [...pastRef.current.slice(-49), base];
        pastRef.current = nextPast;
        futureRef.current = [];
        setPast(nextPast);
        setFuture([]);
      } else if (dragBaseSceneRef.current === null) {
        dragBaseSceneRef.current = sceneRef.current;
      }
      sceneRef.current = next;
      setScene(next);
      setDirty(true);
    },
    [],
  );

  const handleA4LayoutChange = useCallback((nextLayout: A4LayoutConfig) => {
    setA4Layout(nextLayout);
    setScene((prev) => {
      const updated = { ...prev, a4Layout: nextLayout };
      sceneRef.current = updated;
      return updated;
    });
    setDirty(true);
  }, []);

  const handleUndo = useCallback(() => {
    const prevPast = pastRef.current;
    if (prevPast.length === 0) return;
    dragBaseSceneRef.current = null;
    const previous = prevPast[prevPast.length - 1];
    const nextPast = prevPast.slice(0, -1);
    const nextFuture = [sceneRef.current, ...futureRef.current.slice(0, 49)];
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    sceneRef.current = previous;
    setPast(nextPast);
    setFuture(nextFuture);
    setScene(previous);
    setDirty(true);
  }, []);

  const handleRedo = useCallback(() => {
    const prevFuture = futureRef.current;
    if (prevFuture.length === 0) return;
    dragBaseSceneRef.current = null;
    const next = prevFuture[0];
    const nextFuture = prevFuture.slice(1);
    const nextPast = [...pastRef.current.slice(-49), sceneRef.current];
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    sceneRef.current = next;
    setPast(nextPast);
    setFuture(nextFuture);
    setScene(next);
    setDirty(true);
  }, []);

  const materializeDynamicSceneForEdit = useCallback(
    (
      source: LabelSceneDoc,
      modeOverride?: "combined" | "single",
      idxOverride?: number,
    ): LabelSceneDoc => {
      if (!isReusableDynamicLabelScene(source)) return source;
      const mode = modeOverride ?? labelMode;
      const idx = idxOverride ?? activeItemIndex;
      const targetItem = items[idx] || items[0] || null;
      const editCtx =
        mode === "single" && targetItem
          ? buildOrderBindContext(
              { ...fullOrder, items: [targetItem] },
              targetItem,
              `${Math.min(idx + 1, Math.max(1, items.length))}/${Math.max(1, items.length)}`,
            )
          : bindCtx;
      const expanded = expandLabelRows(source, editCtx);
      return {
        ...expanded,
        elements: expanded.elements.map((el) =>
          el.type === "table" && el.autoBindItems
            ? { ...el, autoBindItems: false }
            : el,
        ),
      };
    },
    [activeItemIndex, bindCtx, fullOrder, items, labelMode],
  );

  const handleSwitchLabelMode = useCallback(
    (nextMode: "combined" | "single", nextIdx?: number) => {
      const idx = nextIdx ?? activeItemIndex;
      setLabelMode(nextMode);
      if (nextIdx !== undefined) setActiveItemIndex(nextIdx);
      const targetItem = items[idx] || items[0] || null;
      const nextCtx =
        nextMode === "single" && targetItem
          ? buildOrderBindContext(
              { ...fullOrder, items: [targetItem] },
              targetItem,
              `${Math.min(idx + 1, Math.max(1, items.length))}/${Math.max(1, items.length)}`,
            )
          : buildOrderBindContext(fullOrder, targetItem);
      if (isReusableDynamicLabelScene(scene)) {
        if (workspaceView === "label") {
          const materialized = materializeDynamicSceneForEdit(scene, nextMode, idx);
          setPast((p) => [...p.slice(-49), scene]);
          setFuture([]);
          setScene(materialized);
        }
        return;
      }
      const synced = syncSceneWithOrderItems(scene, nextCtx, {
        mode: "template",
        singleItemOnly: nextMode === "single",
      });
      const rebuilt = synced.changed
        ? synced.scene
        : buildStandardTradeLabelScene(nextCtx, {
            widthMM: scene.widthMM,
            singleItemOnly: nextMode === "single",
          });
      rebuilt.a4Layout = a4Layout;
      setPast((p) => [...p.slice(-49), scene]);
      setFuture([]);
      setScene(rebuilt);
      setDirty(true);
    },
    [
      a4Layout,
      activeItemIndex,
      fullOrder,
      items,
      materializeDynamicSceneForEdit,
      scene,
      workspaceView,
    ],
  );

  const handleSaveOrderScene = useCallback(async () => {
    setSavingOrder(true);
    try {
      const scenePayload: LabelSceneDoc = { ...scene, a4Layout };
      const res = await api.put<TradeOrder>(
        `/trade/orders/${fullOrder.id}/sku-label-scene`,
        { scene_json: scenePayload },
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存产品标签失败");
      }
      const updated = res.data;
      setFullOrder(updated);
      setHasSavedOrderScene(true);
      setDirty(false);
      onOrderUpdated?.(updated);
      flash("ok", "本单标签与排版已保存，下次打开自动还原");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "保存产品标签失败");
    } finally {
      setSavingOrder(false);
    }
  }, [a4Layout, flash, fullOrder.id, onOrderUpdated, scene]);

  const handleClearOrderCustomScene = useCallback(async () => {
    setSavingOrder(true);
    try {
      const res = await api.put<TradeOrder>(
        `/trade/orders/${fullOrder.id}/sku-label-scene`,
        { scene_json: null },
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "恢复默认失败");
      }
      const updated = res.data;
      setFullOrder(updated);
      setHasSavedOrderScene(false);
      const fallback = buildStandardTradeLabelScene(bindCtx);
      setScene(fallback);
      setA4Layout(DEFAULT_A4_LAYOUT);
      setLabelMode("combined");
      setActiveTemplateId(null);
      setPast([]);
      setFuture([]);
      setDirty(false);
      onOrderUpdated?.(updated);
      setTemplateMenuOpen(false);
      flash("ok", "已恢复为外贸标准标签（国家+客户 / No. / Part number / QTY）");
    } catch (err) {
      flash("err", err instanceof Error ? err.message : "恢复默认失败");
    } finally {
      setSavingOrder(false);
    }
  }, [bindCtx, flash, fullOrder.id, onOrderUpdated]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditingInput =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        (e.target as HTMLElement | null)?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveOrderScene();
        return;
      }
      // VisualLabelEditor handles Ctrl+Z/Ctrl+Y itself when active; avoid double undo/redo.
      if (workspaceView !== "label" && !isEditingInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (workspaceView !== "label" && !isEditingInput && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === "Escape" && !isEditingInput) {
        if (saveTplOpen) {
          setSaveTplOpen(false);
        } else if (templateMenuOpen) {
          setTemplateMenuOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleRedo, handleSaveOrderScene, handleUndo, onClose, saveTplOpen, templateMenuOpen, workspaceView]);

  const applyScenePreset = useCallback(
    (nextScene: LabelSceneDoc, templateId: number | null, toastMsg: string) => {
      setPast((p) => [...p.slice(-49), scene]);
      setFuture([]);
      const cloned = cloneScene(nextScene);
      const modeCtx =
        labelMode === "single" && activeItem
          ? buildOrderBindContext(
              { ...fullOrder, items: [activeItem] },
              activeItem,
              `${Math.min(activeItemIndex + 1, Math.max(1, items.length))}/${Math.max(1, items.length)}`,
            )
          : bindCtx;
      let prepared = isReusableDynamicLabelScene(cloned)
        ? cloned
        : syncSceneWithOrderItems(cloned, modeCtx, {
            mode: "template",
            singleItemOnly: labelMode === "single",
          }).scene;
      if (workspaceView === "label" && isReusableDynamicLabelScene(prepared)) {
        prepared = materializeDynamicSceneForEdit(prepared);
      }
      setScene(prepared);
      if (prepared.a4Layout) {
        setA4Layout(normalizeA4Layout(prepared.a4Layout));
      }
      setActiveTemplateId(templateId);
      setDirty(true);
      setTemplateMenuOpen(false);
      flash("ok", toastMsg);
    },
    [
      activeItem,
      activeItemIndex,
      bindCtx,
      flash,
      fullOrder,
      items.length,
      labelMode,
      materializeDynamicSceneForEdit,
      scene,
      workspaceView,
    ],
  );

  const handleSaveTemplate = useCallback(
    async (overwriteId: number | null) => {
      const cleanName = tplName.trim();
      if (!cleanName) {
        flash("err", "请输入模板名称");
        return;
      }
      setSavingTpl(true);
      try {
        const reusableScene = templatizeSceneForReuse({
          ...scene,
          category: tplCategory,
          a4Layout,
        });
        const payload = {
          name: cleanName,
          category: tplCategory,
          width_mm: reusableScene.widthMM,
          height_mm: reusableScene.heightMM,
          scene_json: reusableScene,
          is_shared: tplShared,
        };
        let saved: RemoteLabelTemplate;
        if (overwriteId) {
          const res = await api.put<RemoteLabelTemplate>(
            `/trade/label-templates/${overwriteId}`,
            payload,
          );
          if (res.code !== 0 || !res.data) {
            throw new Error(res.message || "更新模板失败");
          }
          saved = res.data;
          setTemplates((prev) =>
            prev.map((t) => (t.id === saved.id ? saved : t)),
          );
          flash("ok", `模板「${saved.name}」已更新`);
        } else {
          const res = await api.post<RemoteLabelTemplate>(
            "/trade/label-templates",
            payload,
          );
          if (res.code !== 0 || !res.data) {
            throw new Error(res.message || "保存新模板失败");
          }
          saved = res.data;
          setTemplates((prev) => [saved, ...prev]);
          flash("ok", `已保存为新模板「${saved.name}」`);
        }
        setActiveTemplateId(saved.id);
        setSaveTplOpen(false);
      } catch (err) {
        flash("err", err instanceof Error ? err.message : "保存模板失败");
      } finally {
        setSavingTpl(false);
      }
    },
    [a4Layout, flash, scene, tplCategory, tplName, tplShared],
  );

  const handleDeleteTemplate = useCallback(
    async (tpl: RemoteLabelTemplate) => {
      setDeletingTplId(tpl.id);
      try {
        const res = await api.delete(`/trade/label-templates/${tpl.id}`);
        if (res.code !== 0) {
          throw new Error(res.message || "删除模板失败");
        }
        setTemplates((prev) => prev.filter((item) => item.id !== tpl.id));
        if (activeTemplateId === tpl.id) setActiveTemplateId(null);
        if (defaultTemplateId === tpl.id) {
          setDefaultTemplateId(null);
          writeDefaultTemplateId(null);
        }
        flash("ok", `已删除模板「${tpl.name}」`);
      } catch (err) {
        flash("err", err instanceof Error ? err.message : "删除模板失败");
      } finally {
        setDeletingTplId(null);
      }
    },
    [activeTemplateId, defaultTemplateId, flash],
  );

  const toggleDefaultTemplate = useCallback(
    (tpl: RemoteLabelTemplate) => {
      if (defaultTemplateId === tpl.id) {
        setDefaultTemplateId(null);
        writeDefaultTemplateId(null);
        flash("ok", `已取消「${tpl.name}」的默认标记`);
      } else {
        setDefaultTemplateId(tpl.id);
        writeDefaultTemplateId(tpl.id);
        flash("ok", `已将「${tpl.name}」设为新建标签默认模板`);
      }
    },
    [defaultTemplateId, flash],
  );

  const openSaveTemplatePopover = useCallback(() => {
    const activeTpl = templates.find((t) => t.id === activeTemplateId);
    setTplName(
      activeTpl
        ? activeTpl.name
        : `标准标签 ${Math.round(scene.widthMM)}×${Math.round(scene.heightMM)}mm`,
    );
    setTplCategory(scene.category || "sku");
    setTplShared(activeTpl ? activeTpl.is_shared : true);
    setTemplateMenuOpen(false);
    setSaveTplOpen((v) => !v);
  }, [activeTemplateId, scene.category, scene.heightMM, scene.widthMM, templates]);

  // Build exact print queue
  const printJobs: A4PrintJob[] = useMemo(() => {
    if (labelMode === "combined" || items.length <= 1) {
      const copies = Math.max(1, Math.min(120, copiesCount));
      const renderedScene = expandLabelRows(scene, bindCtx);
      const labelTitle = recognizedIdentity.countryCustomer || bindCtx.sku || fullOrder.order_no;
      return Array.from({ length: copies }, (_, c) => ({
        key: `combined-${c}`,
        skuLabel: labelTitle,
        scene: renderedScene,
        ctx: bindCtx,
      }));
    }

    const jobs: A4PrintJob[] = [];
    const dynamicScene = isReusableDynamicLabelScene(scene);
    items.forEach((item, idx) => {
      const copies = Math.max(1, Math.min(120, copiesByItem[item.id || idx] ?? 1));
      const itemCtx = buildOrderBindContext(
        { ...fullOrder, items: [item] },
        item,
        `${idx + 1}/${items.length}`,
      );
      let itemScene: LabelSceneDoc;
      if (dynamicScene) {
        itemScene = expandLabelRows(scene, itemCtx);
      } else if (idx === activeItemIndex) {
        itemScene = expandLabelRows(scene, itemCtx);
      } else {
        const synced = syncSceneWithOrderItems(scene, itemCtx, {
          mode: "template",
          singleItemOnly: true,
        });
        itemScene = synced.changed
          ? synced.scene
          : buildStandardTradeLabelScene(itemCtx, {
              widthMM: scene.widthMM,
              heightMM: scene.heightMM,
              singleItemOnly: true,
            });
      }
      const skuLabel = labelPartNumber(item.sku || item.product_name || fullOrder.order_no);
      for (let c = 0; c < copies; c += 1) {
        jobs.push({
          key: `${item.id || idx}-${c}`,
          skuLabel,
          scene: itemScene,
          ctx: itemCtx,
        });
      }
    });
    return jobs;
  }, [
    activeItemIndex,
    bindCtx,
    copiesByItem,
    copiesCount,
    fullOrder,
    items,
    labelMode,
    recognizedIdentity.countryCustomer,
    scene,
  ]);

  const a4Metrics = useMemo(
    () => computeA4GridMetrics(scene.widthMM, scene.heightMM, a4Layout),
    [scene.widthMM, scene.heightMM, a4Layout],
  );

  const a4PrintPages = useMemo(() => {
    if (!printing) return [];
    const startSlot = Math.min(a4Layout.startSlot, Math.max(0, a4Metrics.perPage - 1));
    const totalPages = Math.max(
      1,
      Math.ceil((startSlot + Math.max(1, printJobs.length)) / a4Metrics.perPage),
    );
    const result: Array<Array<A4PrintJob | null>> = [];
    let cursor = 0;
    for (let p = 0; p < totalPages; p += 1) {
      const slots: Array<A4PrintJob | null> = new Array(a4Metrics.perPage).fill(null);
      const startAt = p === 0 ? startSlot : 0;
      for (let s = startAt; s < a4Metrics.perPage && cursor < printJobs.length; s += 1) {
        slots[s] = printJobs[cursor];
        cursor += 1;
      }
      result.push(slots);
    }
    return result;
  }, [a4Layout.startSlot, a4Metrics.perPage, printJobs, printing]);

  const handlePrint = useCallback(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    setPrinting(true);

    const styleId = "yaerp-product-label-print-style";
    document.getElementById(styleId)?.remove();
    const styleEl = document.createElement("style");
    styleEl.id = styleId;
    const pageRule =
      paperMode === "thermal"
        ? `@page { size: ${scene.widthMM}mm ${scene.heightMM}mm; margin: 0; }`
        : `@page { size: A4 ${a4Layout.orientation}; margin: 0; }`;
    styleEl.textContent = `
      ${pageRule}
      @media print {
        body.yaerp-printing-product-label > *:not(#yaerp-product-label-print-root) {
          display: none !important;
        }
        body.yaerp-printing-product-label {
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        #yaerp-product-label-print-root {
          display: block !important;
          position: static !important;
          width: auto !important;
          height: auto !important;
          overflow: visible !important;
          background: #ffffff !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
    document.body.classList.add("yaerp-printing-product-label");

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove("yaerp-printing-product-label");
      document.getElementById(styleId)?.remove();
      window.removeEventListener("afterprint", cleanup);
      if (mountedRef.current) setPrinting(false);
    };

    const flutterBridge = (
      window as unknown as {
        flutter_inappwebview?: {
          callHandler?: (name: string, payload?: unknown) => Promise<unknown>;
        };
      }
    ).flutter_inappwebview;

    window.addEventListener("afterprint", cleanup);
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        if (flutterBridge?.callHandler) {
          void flutterBridge
            .callHandler("yaerpPrint", {
              jobName: `YaERP-${fullOrder.order_no || "Label"}-${paperMode === "a4" ? "A4" : "Thermal"}`,
              paperMode,
              orientation: a4Layout.orientation,
            })
            .catch(() => {
              window.print();
            })
            .finally(() => {
              // Give Android PrintManager a moment to snapshot the print DOM before restoring modal UI
              window.setTimeout(cleanup, 2600);
            });
          return;
        }
        window.print();
        window.setTimeout(cleanup, 1500);
      }, 80);
    });
  }, [a4Layout.orientation, fullOrder.order_no, paperMode, scene.heightMM, scene.widthMM]);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId) || null,
    [activeTemplateId, templates],
  );

  const activeItemKey = activeItem?.id || activeItemIndex;
  const currentCopies =
    labelMode === "combined" ? copiesCount : copiesByItem[activeItemKey] ?? 1;

  const setCurrentCopies = (next: number) => {
    const safe = Math.max(1, Math.min(120, Math.round(next) || 1));
    if (labelMode === "combined") {
      setCopiesCount(safe);
    } else {
      setCopiesByItem((prev) => ({ ...prev, [activeItemKey]: safe }));
    }
  };

  const enterSingleLabelEdit = useCallback(() => {
    if (isReusableDynamicLabelScene(sceneRef.current)) {
      const expanded = materializeDynamicSceneForEdit(sceneRef.current);
      sceneRef.current = expanded;
      setScene(expanded);
    }
    setWorkspaceView("label");
  }, [materializeDynamicSceneForEdit]);

  const handleSelectPaperMode = (mode: "thermal" | "a4") => {
    setPaperMode(mode);
    if (mode === "a4") {
      setWorkspaceView("a4");
    } else {
      enterSingleLabelEdit();
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="产品标签自由编辑与打印"
        className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:p-4 print:hidden"
      >
        <div className="flex h-[100dvh] w-full max-w-[1400px] flex-col overflow-hidden bg-white shadow-2xl shadow-slate-900/25 sm:h-[94dvh] sm:max-h-[920px] sm:rounded-2xl sm:border sm:border-slate-200/90">
          {/* Top Executive Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 sm:px-4 sm:py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
                <Tag className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-sm font-bold text-slate-900">
                    产品标签编辑
                  </h2>
                  {recognizedIdentity.countryCustomer && (
                    <span className="rounded-md bg-[#2F567E]/10 px-2 py-0.5 text-xs font-semibold text-[#2F567E]">
                      {recognizedIdentity.countryCustomer}
                    </span>
                  )}
                  <span className="hidden rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-500 sm:inline">
                    {fullOrder.order_no}
                  </span>
                  {dirty ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 ring-1 ring-amber-200/80">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      未保存
                    </span>
                  ) : hasSavedOrderScene ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-[#2F567E] ring-1 ring-sky-200/80">
                      <Check className="h-3 w-3" />
                      本单已保存
                    </span>
                  ) : null}
                </div>
                <p className="hidden text-[11px] text-slate-400 md:block">
                  默认 A4 纸直接排版 · 选中标签拖蓝点整体调大小，无需记毫米尺寸 · 切「单张改字」可整表统一调字体或双击改内容
                </p>
              </div>
            </div>

            {/* Right Action Controls */}
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Template & Preset Picker */}
              <div ref={templateMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setSaveTplOpen(false);
                    setTemplateMenuOpen((v) => !v);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                >
                  <Layers className="h-3.5 w-3.5 text-[#2F567E]" />
                  <span className="max-w-[120px] truncate">
                    {activeTemplate ? activeTemplate.name : "模板与预设"}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>

                {templateMenuOpen && (
                  <div className="absolute right-0 top-full z-50 mt-1.5 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl shadow-slate-900/12">
                    <div className="max-h-[65vh] overflow-y-auto p-2">
                      <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                        已保存模板（{templates.length}）
                      </div>
                      {templates.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-center text-[11px] text-slate-400">
                          暂无自定义模板，编辑后点「存为模板」即可复用
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {templates.map((tpl) => {
                            const isDefault = defaultTemplateId === tpl.id;
                            const isActive = activeTemplateId === tpl.id;
                            return (
                              <div
                                key={tpl.id}
                                className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition ${
                                  isActive
                                    ? "bg-[#2F567E]/10 text-[#2F567E]"
                                    : "hover:bg-slate-50"
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isValidLabelScene(tpl.scene_json)) {
                                      applyScenePreset(
                                        tpl.scene_json,
                                        tpl.id,
                                        `已加载模板「${tpl.name}」`,
                                      );
                                    }
                                  }}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-semibold text-slate-800">
                                      {tpl.name}
                                    </span>
                                    {isDefault && (
                                      <span className="shrink-0 rounded bg-amber-100 px-1 py-0.2 text-[10px] font-semibold text-amber-800">
                                        默认
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 text-[10px] text-slate-400">
                                    {Math.round(tpl.width_mm)}×
                                    {Math.round(tpl.height_mm)}mm ·{" "}
                                    {tpl.is_shared ? "团队共享" : "个人模板"}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleDefaultTemplate(tpl)}
                                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition ${
                                    isDefault
                                      ? "bg-amber-50 text-amber-500"
                                      : "text-slate-400 hover:bg-slate-100 hover:text-amber-500"
                                  }`}
                                  title={
                                    isDefault
                                      ? "取消默认模板"
                                      : "设为新订单默认标签模板"
                                  }
                                >
                                  <Star
                                    className={`h-3.5 w-3.5 ${isDefault ? "fill-current" : ""}`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingTplId === tpl.id}
                                  onClick={() => void handleDeleteTemplate(tpl)}
                                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                                  title="删除此模板"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="mt-3 border-t border-slate-100 pt-2">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          内置外贸标准预设
                        </div>
                        <div className="space-y-1">
                          {BUILTIN_CANVAS_PRESETS.map((preset) => (
                            <button
                              key={preset.key}
                              type="button"
                              onClick={() =>
                                applyScenePreset(
                                  preset.build(bindCtx),
                                  null,
                                  `已切换预设「${preset.name}」`,
                                )
                              }
                              className="flex w-full flex-col rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-50"
                            >
                              <span className="text-xs font-semibold text-slate-800">
                                {preset.name}
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {preset.description}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>

                      {hasSavedOrderScene && (
                        <div className="mt-2 border-t border-slate-100 pt-2">
                          <button
                            type="button"
                            disabled={savingOrder}
                            onClick={() => void handleClearOrderCustomScene()}
                            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-rose-600"
                          >
                            <RotateCcw className="h-3 w-3" />
                            清空本单自定义，恢复标准标签
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Save as Reusable Template Popover */}
              <div ref={saveTplRef} className="relative">
                <button
                  type="button"
                  onClick={openSaveTemplatePopover}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-[#2F567E]" />
                  <span>存为模板</span>
                </button>

                {saveTplOpen && (
                  <div className="absolute right-0 top-full z-50 mt-1.5 w-76 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl shadow-slate-900/12">
                    <div className="text-xs font-bold text-slate-900">
                      保存为可复用标签模板
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      同时记住当前表格尺寸与 A4 排版参数
                    </p>
                    <div className="mt-2.5 space-y-2.5">
                      <div>
                        <label className="mb-1 block text-[11px] font-medium text-slate-600">
                          模板名称
                        </label>
                        <input
                          type="text"
                          value={tplName}
                          onChange={(e) => setTplName(e.target.value)}
                          placeholder="例如：标准外贸贴纸 100×40"
                          className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 outline-none focus:border-[#2F567E]"
                          autoFocus
                        />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <select
                          value={tplCategory}
                          onChange={(e) =>
                            setTplCategory(
                              e.target.value as LabelTemplateCategory,
                            )
                          }
                          className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none"
                        >
                          <option value="sku">产品标签</option>
                          <option value="packing">外箱/唛头标签</option>
                          <option value="custom">自定义标签</option>
                        </select>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
                          <input
                            type="checkbox"
                            checked={tplShared}
                            onChange={(e) => setTplShared(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-[#2F567E]"
                          />
                          团队共享
                        </label>
                      </div>
                      <div className="flex items-center justify-end gap-1.5 pt-1">
                        {activeTemplate && (
                          <button
                            type="button"
                            disabled={savingTpl}
                            onClick={() =>
                              void handleSaveTemplate(activeTemplate.id)
                            }
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/5 px-2.5 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/10 disabled:opacity-50"
                          >
                            覆盖原模板
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={savingTpl}
                          onClick={() => void handleSaveTemplate(null)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254668] disabled:opacity-50"
                        >
                          {savingTpl && (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          )}
                          保存新模板
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Save to THIS order */}
              <button
                type="button"
                disabled={savingOrder || loading}
                onClick={() => void handleSaveOrderScene()}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                  dirty
                    ? "border-emerald-600 bg-emerald-600 text-white shadow-2xs hover:bg-emerald-700"
                    : "border-[#2F567E]/30 bg-[#2F567E]/[0.06] text-[#2F567E] hover:bg-[#2F567E]/[0.12]"
                }`}
                title="保存当前编辑到本订单 (Ctrl+S)"
              >
                {savingOrder ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>保存本单标签</span>
              </button>

              {/* Print */}
              <button
                type="button"
                disabled={printing || loading}
                onClick={handlePrint}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668] disabled:opacity-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>
                  {paperMode === "a4"
                    ? `打印 A4 (${a4PrintPages.length}页/${printJobs.length}张)`
                    : `立即打印${printJobs.length > 1 ? ` (${printJobs.length}张)` : ""}`}
                </span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                title="关闭窗口"
                aria-label="关闭产品标签编辑窗口"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Feedback Toast Strip */}
          {feedback && (
            <div
              className={`flex shrink-0 items-center justify-between border-b px-4 py-1.5 text-xs font-medium ${
                feedback.tone === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-rose-200 bg-rose-50 text-rose-700"
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={() => setFeedback(null)}
                className="ml-3 text-current opacity-60 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Sub-bar: Product SKU Selector + Combined/Single Mode + Quick Size + Paper Mode */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/85 px-4 py-2 text-xs">
            {/* Left: Order Products Strip */}
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
              <span className="shrink-0 text-[11px] font-semibold text-slate-500">
                本单型号 ({items.length})：
              </span>
              {items.length > 1 && (
                <div className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => handleSwitchLabelMode("combined")}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      labelMode === "combined"
                        ? "bg-[#2F567E] text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    整单合表
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchLabelMode("single")}
                    className={`rounded-md px-2 py-0.5 font-medium transition ${
                      labelMode === "single"
                        ? "bg-[#2F567E] text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    按型号分张
                  </button>
                </div>
              )}
              {items.length === 0 ? (
                <span className="rounded-md bg-white px-2 py-1 text-[11px] text-slate-400 ring-1 ring-slate-200">
                  {fullOrder.sku_preview || "暂无型号"}
                </span>
              ) : (
                items.map((it, idx) => {
                  const selected = labelMode === "single" && idx === activeItemIndex;
                  const code = labelPartNumber(
                    it.sku || it.product_name || `#${idx + 1}`,
                  );
                  const qty = orderItemLabelQty(it);
                  return (
                    <button
                      key={it.id || idx}
                      type="button"
                      onClick={() => {
                        if (items.length > 1) {
                          handleSwitchLabelMode("single", idx);
                        } else {
                          setActiveItemIndex(idx);
                        }
                      }}
                      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition ${
                        selected
                          ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                      }`}
                      title={
                        items.length > 1
                          ? "点击单独编辑此型号标签"
                          : code
                      }
                    >
                      <span className="max-w-[160px] truncate font-mono">
                        {code}
                      </span>
                      <span
                        className={`rounded px-1 text-[10px] ${
                          selected
                            ? "bg-white/20 text-white"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        ×{qty}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Right: Quick sizes + Copies + Paper mode + View Switch */}
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
              {workspaceView === "label" && paperMode === "a4" && (
                <div className="hidden items-center gap-1 xl:flex">
                  <span className="text-[11px] text-slate-400">A4 快捷大小:</span>
                  {A4_GRID_PRESETS.filter((p) => ["1x2", "2x2", "2x4", "2x5", "2x6"].includes(p.key)).map((preset) => {
                    const target = computeA4SizeForGrid(preset.cols, preset.rows, a4Layout);
                    const active =
                      Math.abs(scene.widthMM - target.widthMM) <= 3 &&
                      Math.abs(scene.heightMM - target.heightMM) <= 3;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() =>
                          handleSceneChange(
                            resizeSceneProportionally(scene, target.widthMM, target.heightMM, { scaleFonts: true }),
                            true,
                          )
                        }
                        className={`h-6 rounded border px-1.5 text-[10.5px] font-medium transition ${
                          active
                            ? "border-[#2F567E] bg-[#2F567E]/10 font-semibold text-[#2F567E]"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              )}
              {workspaceView === "label" && paperMode === "thermal" && (
                <div className="hidden items-center gap-1 xl:flex">
                  <span className="text-[11px] text-slate-400">快捷尺寸:</span>
                  {QUICK_SIZES.map((preset) => {
                    const active =
                      Math.round(scene.widthMM) === preset.w &&
                      Math.round(scene.heightMM) === preset.h;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          handleSceneChange(
                            resizeSceneProportionally(scene, preset.w, preset.h, { scaleFonts: true }),
                            true,
                          )
                        }
                        className={`h-6 rounded border px-1.5 font-mono text-[10px] transition ${
                          active
                            ? "border-[#2F567E] bg-[#2F567E]/10 font-semibold text-[#2F567E]"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Copies */}
              <div className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                <span>份数</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={currentCopies}
                  onChange={(e) => setCurrentCopies(Number(e.target.value))}
                  className="h-6 w-12 rounded border border-slate-200 bg-white px-1.5 text-center font-mono text-xs text-slate-800 outline-none focus:border-[#2F567E]"
                />
              </div>

              {/* Paper Mode (A4 FIRST as default!) */}
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => handleSelectPaperMode("a4")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                    paperMode === "a4"
                      ? "bg-[#2F567E] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Grid2X2 className="h-3 w-3" />
                  A4 纸
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectPaperMode("thermal")}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    paperMode === "thermal"
                      ? "bg-[#2F567E] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  热敏纸
                </button>
              </div>

              {paperMode === "a4" && (
                <div className="inline-flex rounded-lg border border-[#2F567E]/30 bg-sky-50/70 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setWorkspaceView("a4")}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                      workspaceView === "a4"
                        ? "bg-white text-[#2F567E] shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Grid2X2 className="h-3 w-3" />
                    A4 调大小
                  </button>
                  <button
                    type="button"
                    onClick={enterSingleLabelEdit}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold transition ${
                      workspaceView === "label"
                        ? "bg-white text-[#2F567E] shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Pencil className="h-3 w-3" />
                    单张改字
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Main Studio Body */}
          {loading ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-slate-50 text-xs text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-[#2F567E]" />
              <span>正在加载订单国家、客户名与产品明细...</span>
            </div>
          ) : paperMode === "a4" && workspaceView === "a4" ? (
            <A4SheetLayoutEditor
              scene={scene}
              layout={a4Layout}
              jobs={printJobs}
              onChangeLayout={handleA4LayoutChange}
              onChangeScene={handleSceneChange}
              onFillFullPage={(count) => {
                setCurrentCopies(count);
                flash("ok", `已将份数设为 ${count} 张，正好铺满当前 A4 纸`);
              }}
              onEditSingleLabel={enterSingleLabelEdit}
            />
          ) : (
            <VisualLabelEditor
              scene={scene}
              ctx={bindCtx}
              onChange={handleSceneChange}
              canUndo={past.length > 0}
              canRedo={future.length > 0}
              onUndo={handleUndo}
              onRedo={handleRedo}
              plainTextMode
            />
          )}
        </div>
      </div>

      {/* Dedicated Portal for Unclipped Thermal / Exact-Grid A4 Printing (mounted only during active print) */}
      {printing &&
        typeof document !== "undefined" &&
        createPortal(
          <div id="yaerp-product-label-print-root" className="hidden print:block">
            {paperMode === "thermal" ? (
              <div>
                {printJobs.map((job, idx) => (
                  <div
                    key={job.key}
                    style={{
                      pageBreakAfter:
                        idx < printJobs.length - 1 ? "always" : "auto",
                      breakAfter:
                        idx < printJobs.length - 1 ? "page" : "auto",
                    }}
                  >
                    <VisualLabelStaticRenderer
                      scene={job.scene}
                      ctx={job.ctx}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div>
                {a4PrintPages.map((slots, pIdx) => (
                  <div
                    key={`a4-page-${pIdx}`}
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
                      pageBreakAfter:
                        pIdx < a4PrintPages.length - 1 ? "always" : "auto",
                      breakAfter:
                        pIdx < a4PrintPages.length - 1 ? "page" : "auto",
                      overflow: "hidden",
                    }}
                  >
                    {slots.map((job, sIdx) => (
                      <div
                        key={`p${pIdx}-s${sIdx}`}
                        style={{
                          width: `${scene.widthMM}mm`,
                          height: `${scene.heightMM}mm`,
                          boxSizing: "border-box",
                          border:
                            job && a4Layout.showCutLines
                              ? "0.2mm dashed #cbd5e1"
                              : "none",
                          overflow: "hidden",
                        }}
                      >
                        {job ? (
                          <VisualLabelStaticRenderer
                            scene={job.scene}
                            ctx={job.ctx}
                          />
                        ) : null}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
