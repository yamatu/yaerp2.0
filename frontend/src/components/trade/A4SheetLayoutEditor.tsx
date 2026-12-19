"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Grid2X2,
  Maximize2,
  Minus,
  MoveDiagonal2,
  Pencil,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { VisualLabelStaticRenderer } from "./VisualLabelEditor";
import {
  A4_GRID_PRESETS,
  adjustAllSceneFonts,
  computeA4GridMetrics,
  computeA4SizeForGrid,
  resizeSceneProportionally,
  type A4LayoutConfig,
  type LabelBindContext,
  type LabelSceneDoc,
} from "./labelCanvasModel";

const MM_TO_PX = 96 / 25.4;

export interface A4PrintJob {
  key: string;
  skuLabel: string;
  scene: LabelSceneDoc;
  ctx: LabelBindContext;
}

export interface A4SheetLayoutEditorProps {
  scene: LabelSceneDoc;
  layout: A4LayoutConfig;
  jobs: A4PrintJob[];
  onChangeLayout: (next: A4LayoutConfig) => void;
  /** Resizes the full label scene (table + elements + optional fonts) smoothly. */
  onChangeScene: (next: LabelSceneDoc, pushHistory?: boolean) => void;
  onFillFullPage: (count: number) => void;
  onEditSingleLabel: () => void;
}

type A4DragState = {
  dir: "e" | "s" | "se";
  startClientX: number;
  startClientY: number;
  origScene: LabelSceneDoc;
  origW: number;
  origH: number;
};

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

/** Tiny visual schematic of cols×rows on an A4 mini-sheet so users pick by eye, not mm. */
function MiniGridGlyph({ cols, rows, active }: { cols: number; rows: number; active: boolean }) {
  const showCols = Math.min(cols, 3);
  const showRows = Math.min(rows, 5);
  return (
    <div
      className={`grid h-6 w-5 shrink-0 gap-[1.5px] rounded-[2px] border p-[2px] ${
        active ? "border-white/70 bg-white/15" : "border-slate-300 bg-white"
      }`}
      style={{
        gridTemplateColumns: `repeat(${showCols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${showRows}, minmax(0, 1fr))`,
      }}
    >
      {Array.from({ length: showCols * showRows }, (_, i) => (
        <span
          key={i}
          className={`rounded-[1px] ${active ? "bg-white/90" : "bg-[#2F567E]/45"}`}
        />
      ))}
    </div>
  );
}

export function A4SheetLayoutEditor({
  scene,
  layout,
  jobs,
  onChangeLayout,
  onChangeScene,
  onFillFullPage,
  onEditSingleLabel,
}: A4SheetLayoutEditorProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const sliderStartSceneRef = useRef<LabelSceneDoc | null>(null);

  const [scale, setScale] = useState(0.58);
  const [pageIdx, setPageIdx] = useState(0);
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [autoScaleFonts, setAutoScaleFonts] = useState(true);
  const [showAdvancedMM, setShowAdvancedMM] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(true);
  const [drag, setDrag] = useState<A4DragState | null>(null);

  const metrics = useMemo(
    () => computeA4GridMetrics(scene.widthMM, scene.heightMM, layout),
    [scene.widthMM, scene.heightMM, layout],
  );

  const clampedStartSlot = Math.min(layout.startSlot, Math.max(0, metrics.perPage - 1));

  // Paginate jobs across A4 sheets respecting startSlot on page 1
  const pages = useMemo(() => {
    const result: Array<Array<A4PrintJob | null>> = [];
    const totalSlotsNeeded = clampedStartSlot + Math.max(1, jobs.length);
    const totalPages = Math.max(1, Math.ceil(totalSlotsNeeded / metrics.perPage));
    let jobCursor = 0;

    for (let p = 0; p < totalPages; p += 1) {
      const slots: Array<A4PrintJob | null> = new Array(metrics.perPage).fill(null);
      const startAt = p === 0 ? clampedStartSlot : 0;
      for (let s = startAt; s < metrics.perPage && jobCursor < jobs.length; s += 1) {
        slots[s] = jobs[jobCursor];
        jobCursor += 1;
      }
      result.push(slots);
    }
    return result;
  }, [clampedStartSlot, jobs, metrics.perPage]);

  useEffect(() => {
    if (pageIdx >= pages.length) {
      setPageIdx(Math.max(0, pages.length - 1));
    }
  }, [pageIdx, pages.length]);

  const activePageSlots = useMemo(() => pages[pageIdx] || [], [pages, pageIdx]);

  // Keep a filled label selected automatically so the resize handles are ALWAYS immediately visible & ready!
  const effectiveSelectedSlot = useMemo(() => {
    if (
      selectedSlot !== null &&
      selectedSlot >= 0 &&
      selectedSlot < activePageSlots.length &&
      activePageSlots[selectedSlot] !== null
    ) {
      return selectedSlot;
    }
    const firstFilled = activePageSlots.findIndex((item) => item !== null);
    return firstFilled >= 0 ? firstFilled : 0;
  }, [activePageSlots, selectedSlot]);

  const fitPageToViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const isNarrow = vp.clientWidth < 640;
    const availW = Math.max(200, vp.clientWidth - (isNarrow ? 34 : 64));
    const availH = Math.max(200, vp.clientHeight - (isNarrow ? 34 : 64));
    const pagePxW = metrics.pageWMM * MM_TO_PX;
    const pagePxH = metrics.pageHMM * MM_TO_PX;
    const fit = Math.min(availW / pagePxW, availH / pagePxH, 1.08);
    setScale(Math.max(0.24, Math.min(1.2, Math.round(fit * 100) / 100)));
  }, [metrics.pageHMM, metrics.pageWMM]);

  useEffect(() => {
    fitPageToViewport();
    const onResize = () => fitPageToViewport();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitPageToViewport, mobileControlsOpen]);

  const pagePxW = metrics.pageWMM * MM_TO_PX;
  const pagePxH = metrics.pageHMM * MM_TO_PX;
  const scaledW = pagePxW * scale;
  const scaledH = pagePxH * scale;
  const pxPerMM = MM_TO_PX * scale;

  const maxLabelW = Math.max(30, Math.floor(metrics.usableW * 2) / 2);
  const maxLabelH = Math.max(25, Math.floor(metrics.usableH * 2) / 2);

  // Live silky direct-on-A4 drag resize (scales whole label + table + fonts proportionally from origScene!)
  useEffect(() => {
    if (!drag) return;
    const handleMove = (e: PointerEvent) => {
      const dxMM = (e.clientX - drag.startClientX) / pxPerMM;
      const dyMM = (e.clientY - drag.startClientY) / pxPerMM;
      let nextW = drag.origW;
      let nextH = drag.origH;
      if (drag.dir === "e" || drag.dir === "se") {
        nextW = clamp(Math.round((drag.origW + dxMM) * 2) / 2, 28, maxLabelW);
      }
      if (drag.dir === "s" || drag.dir === "se") {
        nextH = clamp(Math.round((drag.origH + dyMM) * 2) / 2, 20, maxLabelH);
      }
      const scaled = resizeSceneProportionally(drag.origScene, nextW, nextH, {
        scaleFonts: autoScaleFonts,
      });
      onChangeScene(scaled, false);
    };
    const handleUp = () => {
      onChangeScene({ ...sceneRef.current }, true);
      setDrag(null);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [autoScaleFonts, drag, maxLabelH, maxLabelW, onChangeScene, pxPerMM]);

  const startSlotDrag = (dir: "e" | "s" | "se", e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    setDrag({
      dir,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origScene: JSON.parse(JSON.stringify(scene)) as LabelSceneDoc,
      origW: scene.widthMM,
      origH: scene.heightMM,
    });
  };

  const applyLabelDimensions = (
    w: number,
    h: number,
    pushHistory = true,
    baseScene?: LabelSceneDoc | null,
  ) => {
    const safeW = clamp(w, 25, maxLabelW);
    const safeH = clamp(h, 18, maxLabelH);
    const next = resizeSceneProportionally(baseScene ?? sceneRef.current, safeW, safeH, {
      scaleFonts: autoScaleFonts,
    });
    onChangeScene(next, pushHistory);
  };

  const beginSliderResize = () => {
    sliderStartSceneRef.current = JSON.parse(JSON.stringify(sceneRef.current)) as LabelSceneDoc;
  };

  const commitSliderResize = () => {
    if (!sliderStartSceneRef.current) return;
    sliderStartSceneRef.current = null;
    onChangeScene({ ...sceneRef.current }, true);
  };

  const applyGridPreset = (cols: number, rows: number) => {
    const { widthMM, heightMM } = computeA4SizeForGrid(cols, rows, layout);
    applyLabelDimensions(widthMM, heightMM, true);
  };

  const scaleUniformBy = (factor: number) => {
    const aspect = scene.widthMM / Math.max(15, scene.heightMM);
    let nextW = scene.widthMM * factor;
    let nextH = scene.heightMM * factor;
    if (nextW > maxLabelW) {
      nextW = maxLabelW;
      nextH = nextW / aspect;
    }
    if (nextH > maxLabelH) {
      nextH = maxLabelH;
      nextW = nextH * aspect;
    }
    if (nextW < 30) {
      nextW = 30;
      nextH = nextW / aspect;
    }
    if (nextH < 20) {
      nextH = 20;
      nextW = nextH * aspect;
    }
    applyLabelDimensions(nextW, nextH, true);
  };

  const updateLayout = (patch: Partial<A4LayoutConfig>) => {
    onChangeLayout({ ...layout, ...patch });
  };

  const remainingOnFirstPage = Math.max(1, metrics.perPage - clampedStartSlot);

  // Compute screen-pixel overlay coordinates of the selected label on the A4 sheet
  const selectedOverlay = useMemo(() => {
    if (effectiveSelectedSlot < 0 || effectiveSelectedSlot >= metrics.perPage) return null;
    const col = effectiveSelectedSlot % metrics.cols;
    const row = Math.floor(effectiveSelectedSlot / metrics.cols);
    const leftMM = layout.marginLeftMM + col * (scene.widthMM + layout.gapXMM);
    const topMM = layout.marginTopMM + row * (scene.heightMM + layout.gapYMM);
    return {
      leftPx: leftMM * pxPerMM,
      topPx: topMM * pxPerMM,
      widthPx: scene.widthMM * pxPerMM,
      heightPx: scene.heightMM * pxPerMM,
    };
  }, [
    effectiveSelectedSlot,
    layout.gapXMM,
    layout.gapYMM,
    layout.marginLeftMM,
    layout.marginTopMM,
    metrics.cols,
    metrics.perPage,
    pxPerMM,
    scene.heightMM,
    scene.widthMM,
  ]);

  const activePresetKey = useMemo(() => {
    const matched = A4_GRID_PRESETS.find((p) => {
      if (p.cols !== metrics.cols || p.rows !== metrics.rows) return false;
      const target = computeA4SizeForGrid(p.cols, p.rows, layout);
      return (
        Math.abs(scene.widthMM - target.widthMM) <= 3 &&
        Math.abs(scene.heightMM - target.heightMM) <= 3
      );
    });
    return matched?.key ?? null;
  }, [layout, metrics.cols, metrics.rows, scene.heightMM, scene.widthMM]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-100/90 lg:flex-row">
      {/* Left Interactive A4 Paper Workspace */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Compact Actionable A4 Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#2F567E]/10 px-2.5 py-1 text-xs font-semibold text-[#2F567E]">
              <Grid2X2 className="h-3.5 w-3.5" />
              A4 纸直接调大小
            </span>
            <span className="text-[11px] font-medium text-slate-600">
              1页排 <strong className="text-slate-900">{metrics.perPage} 张</strong>
              <span className="text-slate-400">（{metrics.cols}列×{metrics.rows}行）</span>
              {" · "}共 <strong className="text-[#2F567E]">{pages.length} 页</strong>
            </span>
            <span className="hidden text-[11px] text-emerald-700 xl:inline">
              · 直接拖蓝色圆点即可整体缩放整个标签，双击贴纸改字
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {pages.length > 1 && (
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={pageIdx <= 0}
                  onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
                  className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-white disabled:opacity-35"
                  title="上一页"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono font-semibold text-slate-700">
                  {pageIdx + 1}/{pages.length}
                </span>
                <button
                  type="button"
                  disabled={pageIdx >= pages.length - 1}
                  onClick={() => setPageIdx((p) => Math.min(pages.length - 1, p + 1))}
                  className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-white disabled:opacity-35"
                  title="下一页"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="hidden items-center rounded-lg border border-slate-200 bg-white sm:inline-flex">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.24, Math.round((s - 0.1) * 100) / 100))}
                className="inline-flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-50"
                title="缩小 A4 预览"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={fitPageToViewport}
                className="inline-flex h-7 items-center gap-1 border-x border-slate-200 px-2 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                title="自适应整张 A4 纸"
              >
                <Maximize2 className="h-3 w-3" />
                {Math.round(scale * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(1.3, Math.round((s + 0.1) * 100) / 100))}
                className="inline-flex h-7 w-7 items-center justify-center text-slate-600 hover:bg-slate-50"
                title="放大 A4 预览"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={onEditSingleLabel}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.07] px-2.5 text-[11px] font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.14]"
            >
              <Pencil className="h-3 w-3" />
              改文字/表格
            </button>

            <button
              type="button"
              onClick={() => setMobileControlsOpen((v) => !v)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 lg:hidden"
            >
              <SlidersHorizontal className="h-3 w-3 text-[#2F567E]" />
              {mobileControlsOpen ? "收起调节" : "调大小"}
            </button>
          </div>
        </div>

        {/* Desk Canvas with Physical A4 Sheet + Direct Drag-to-Resize Handles */}
        <div
          ref={viewportRef}
          className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px] p-3 sm:p-5"
        >
          <div className="relative select-none pt-5">
            {/* Subtle A4 Header Hint */}
            <div
              className="mb-1 flex items-center justify-between text-[10px] font-medium text-slate-500"
              style={{ width: scaledW }}
            >
              <span>A4 {layout.orientation === "landscape" ? "横向" : "纵向"}纸张</span>
              <span className="font-mono text-slate-400">
                单张约 {(scene.widthMM / 10).toFixed(1)} × {(scene.heightMM / 10).toFixed(1)} cm
              </span>
            </div>

            {/* Physical A4 Paper Sheet */}
            <div
              className="relative overflow-visible rounded-[2px] border border-slate-300 bg-white shadow-[0_14px_38px_-10px_rgba(15,23,42,0.28)]"
              style={{ width: scaledW, height: scaledH }}
            >
              {/* Inner Clipping Container for Paper Content */}
              <div className="relative h-full w-full overflow-hidden">
                {/* Printable Margin Area Guide */}
                <div
                  className="pointer-events-none absolute border border-dashed border-sky-300/70"
                  style={{
                    left: layout.marginLeftMM * pxPerMM,
                    top: layout.marginTopMM * pxPerMM,
                    width: metrics.usableW * pxPerMM,
                    height: metrics.usableH * pxPerMM,
                  }}
                />

                {/* Exact Scaled Physical Grid Layer */}
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: `${metrics.pageWMM}mm`,
                    height: `${metrics.pageHMM}mm`,
                    transform: `scale(${scale})`,
                    transformOrigin: "top left",
                    paddingTop: `${layout.marginTopMM}mm`,
                    paddingRight: `${layout.marginRightMM}mm`,
                    paddingBottom: `${layout.marginBottomMM}mm`,
                    paddingLeft: `${layout.marginLeftMM}mm`,
                    boxSizing: "border-box",
                    display: "grid",
                    gridTemplateColumns: `repeat(${metrics.cols}, ${scene.widthMM}mm)`,
                    gridTemplateRows: `repeat(${metrics.rows}, ${scene.heightMM}mm)`,
                    columnGap: `${layout.gapXMM}mm`,
                    rowGap: `${layout.gapYMM}mm`,
                    alignContent: "start",
                    justifyContent: "start",
                  }}
                >
                  {activePageSlots.map((job, slotIdx) => {
                    const isSkipped = pageIdx === 0 && slotIdx < clampedStartSlot;
                    const canPickStart = pageIdx === 0;
                    const isSelectedSlot = slotIdx === effectiveSelectedSlot;
                    return (
                      <div
                        key={slotIdx}
                        onClick={() => {
                          if (job) {
                            setSelectedSlot(slotIdx);
                          } else if (canPickStart) {
                            updateLayout({ startSlot: slotIdx });
                            setSelectedSlot(slotIdx);
                          }
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          if (job) onEditSingleLabel();
                        }}
                        title={
                          job
                            ? `第 ${slotIdx + 1} 格 (${job.skuLabel}) · 选中后拖右下角蓝点直接缩放，双击改文字`
                            : canPickStart
                              ? `第 ${slotIdx + 1} 格 · 点击从这里开始打印（半张纸续打）`
                              : `第 ${slotIdx + 1} 格（空白）`
                        }
                        style={{
                          position: "relative",
                          width: `${scene.widthMM}mm`,
                          height: `${scene.heightMM}mm`,
                          boxSizing: "border-box",
                          border: job
                            ? layout.showCutLines
                              ? "0.35mm dashed rgba(100,116,139,0.55)"
                              : "0.25mm solid rgba(203,213,225,0.65)"
                            : isSkipped
                              ? "0.35mm dashed rgba(245,158,11,0.55)"
                              : "0.3mm dashed rgba(148,163,184,0.45)",
                          background: isSkipped
                            ? "repeating-linear-gradient(135deg, rgba(254,243,199,0.65), rgba(254,243,199,0.65) 3mm, rgba(255,255,255,0.9) 3mm, rgba(255,255,255,0.9) 6mm)"
                            : job
                              ? "#ffffff"
                              : "rgba(248,250,252,0.7)",
                          cursor: job || canPickStart ? "pointer" : "default",
                          overflow: "hidden",
                        }}
                        className={`group transition ${
                          isSelectedSlot ? "" : "hover:ring-2 hover:ring-[#2F567E]/45"
                        }`}
                      >
                        {job ? (
                          <VisualLabelStaticRenderer scene={job.scene} ctx={job.ctx} />
                        ) : (
                          <div className="flex h-full w-full flex-col items-center justify-center text-center">
                            <span
                              className={`text-[9pt] font-semibold ${
                                isSkipped ? "text-amber-700" : "text-slate-400"
                              }`}
                            >
                              {isSkipped ? `已跳过 #${slotIdx + 1}` : `空位 #${slotIdx + 1}`}
                            </span>
                            {canPickStart && (
                              <span className="mt-0.5 text-[7pt] text-slate-400">
                                点此从此格起打
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Screen-Pixel Interactive Selection Frame & Big Touch-Friendly Drag Handles */}
              {selectedOverlay && (
                <div
                  className="pointer-events-none absolute z-30 rounded-[2px] ring-2 ring-[#2F567E] shadow-[0_0_0_1px_rgba(255,255,255,0.9)]"
                  style={{
                    left: selectedOverlay.leftPx,
                    top: selectedOverlay.topPx,
                    width: selectedOverlay.widthPx,
                    height: selectedOverlay.heightPx,
                  }}
                >
                  {/* Floating Live Size Pill */}
                  <div className="pointer-events-auto absolute -top-7 left-0 flex items-center gap-1 whitespace-nowrap rounded-md bg-[#2F567E] px-2 py-0.5 text-[10px] font-semibold text-white shadow-md">
                    <span>
                      {drag
                        ? `正在调大小 · 1页排${metrics.perPage}张 (${(scene.widthMM / 10).toFixed(1)}×${(scene.heightMM / 10).toFixed(1)}cm)`
                        : `已选中 · 拖蓝点改大小`}
                    </span>
                    {!drag && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditSingleLabel();
                        }}
                        className="ml-1 rounded bg-white/20 px-1.5 py-0.2 text-[10px] hover:bg-white/30"
                      >
                        改字
                      </button>
                    )}
                  </div>

                  {/* Right Edge Width Handle (wide touch target) */}
                  <div
                    onPointerDown={(e) => startSlotDrag("e", e)}
                    title="左右拖动直接调整标签宽度"
                    style={{ touchAction: "none" }}
                    className="pointer-events-auto absolute -right-3.5 top-1/2 flex h-10 w-7 -translate-y-1/2 cursor-ew-resize items-center justify-center"
                  >
                    <span className="h-7 w-2.5 rounded-full border border-white bg-[#2F567E] shadow-md transition hover:scale-110" />
                  </div>

                  {/* Bottom Edge Height Handle (wide touch target) */}
                  <div
                    onPointerDown={(e) => startSlotDrag("s", e)}
                    title="上下拖动直接调整标签高度"
                    style={{ touchAction: "none" }}
                    className="pointer-events-auto absolute -bottom-3.5 left-1/2 flex h-7 w-10 -translate-x-1/2 cursor-ns-resize items-center justify-center"
                  >
                    <span className="h-2.5 w-7 rounded-full border border-white bg-[#2F567E] shadow-md transition hover:scale-110" />
                  </div>

                  {/* Bottom-Right Corner Free-Scale Handle (big circular touch-friendly knob!) */}
                  <div
                    onPointerDown={(e) => startSlotDrag("se", e)}
                    title="按住拖动，自由调节整个标签大小"
                    style={{ touchAction: "none" }}
                    className="pointer-events-auto absolute -bottom-4 -right-4 flex h-9 w-9 cursor-nwse-resize items-center justify-center"
                  >
                    <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-[#2F567E] text-white shadow-lg transition hover:scale-110 active:scale-105">
                      <MoveDiagonal2 className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right / Mobile-Bottom Intuitive A4 Controls (Zero Millimeter Memorization!) */}
      <aside
        className={`app-scroll w-full shrink-0 overflow-y-auto border-t border-slate-200 bg-white text-xs transition-all lg:block lg:w-[308px] lg:border-l lg:border-t-0 ${
          mobileControlsOpen ? "max-h-[44dvh] p-3 lg:max-h-none lg:p-3.5" : "hidden lg:block lg:p-3.5"
        }`}
      >
        <div className="space-y-3.5">
          {/* 1. Pick by how many stickers per A4 sheet */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">1. 一张 A4 纸排几张？（点选即改大小）</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {A4_GRID_PRESETS.map((preset) => {
                const isActive = activePresetKey === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => applyGridPreset(preset.cols, preset.rows)}
                    className={`flex items-center gap-1.5 rounded-xl border px-2 py-2 text-left transition ${
                      isActive
                        ? "border-[#2F567E] bg-[#2F567E] text-white shadow-xs"
                        : preset.recommended
                          ? "border-[#2F567E]/35 bg-sky-50/55 text-slate-800 hover:border-[#2F567E] hover:bg-sky-50"
                          : "border-slate-200 bg-slate-50/60 text-slate-700 hover:border-slate-300 hover:bg-white"
                    }`}
                  >
                    <MiniGridGlyph cols={preset.cols} rows={preset.rows} active={isActive} />
                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-[11px] font-bold">{preset.label}</div>
                      <div
                        className={`mt-0.5 truncate text-[9.5px] ${
                          isActive ? "text-sky-100" : "text-slate-400"
                        }`}
                      >
                        {preset.sub}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Intuitive Visual Sliders & Quick Scale Buttons */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/75 p-2.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">2. 自由微调大小与字号</span>
              <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500 ring-1 ring-slate-200">
                {(scene.widthMM / 10).toFixed(1)} × {(scene.heightMM / 10).toFixed(1)} cm
              </span>
            </div>

            {/* One-tap Uniform Scale + Whole-Label Font Size */}
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-1.5 py-1">
                <span className="text-[11px] font-medium text-slate-600">整张大小</span>
                <div className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => scaleUniformBy(0.9)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    title="整体缩小 10%"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scaleUniformBy(1.1)}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    title="整体放大 10%"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-1.5 py-1">
                <span className="text-[11px] font-medium text-slate-600">整张字号</span>
                <div className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeScene(adjustAllSceneFonts(scene, -1), true)}
                    className="inline-flex h-6 items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                    title="所有格子字体一起缩小"
                  >
                    A-
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeScene(adjustAllSceneFonts(scene, 1), true)}
                    className="inline-flex h-6 items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                    title="所有格子字体一起放大"
                  >
                    A+
                  </button>
                </div>
              </div>
            </div>

            {/* Width Slider */}
            <div>
              <div className="mb-0.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-600">左右宽度</span>
                <span className="font-mono text-[10.5px] text-slate-500">
                  占 A4 宽 {Math.min(100, Math.round((scene.widthMM / metrics.usableW) * 100))}%（排 {metrics.cols} 列）
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={maxLabelW}
                step={0.5}
                value={clamp(scene.widthMM, 30, maxLabelW)}
                onPointerDown={beginSliderResize}
                onChange={(e) => {
                  const base = sliderStartSceneRef.current;
                  applyLabelDimensions(
                    Number(e.target.value),
                    base ? base.heightMM : scene.heightMM,
                    !base,
                    base,
                  );
                }}
                onPointerUp={commitSliderResize}
                onPointerCancel={commitSliderResize}
                onBlur={commitSliderResize}
                className="h-2 w-full cursor-pointer accent-[#2F567E]"
              />
            </div>

            {/* Height Slider */}
            <div>
              <div className="mb-0.5 flex items-center justify-between text-[11px]">
                <span className="font-medium text-slate-600">上下高度</span>
                <span className="font-mono text-[10.5px] text-slate-500">
                  占 A4 高 {Math.min(100, Math.round((scene.heightMM / metrics.usableH) * 100))}%（排 {metrics.rows} 行）
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={maxLabelH}
                step={0.5}
                value={clamp(scene.heightMM, 20, maxLabelH)}
                onPointerDown={beginSliderResize}
                onChange={(e) => {
                  const base = sliderStartSceneRef.current;
                  applyLabelDimensions(
                    base ? base.widthMM : scene.widthMM,
                    Number(e.target.value),
                    !base,
                    base,
                  );
                }}
                onPointerUp={commitSliderResize}
                onPointerCancel={commitSliderResize}
                onBlur={commitSliderResize}
                className="h-2 w-full cursor-pointer accent-[#2F567E]"
              />
            </div>

            <label className="flex cursor-pointer items-center justify-between pt-0.5 text-[11px] text-slate-600">
              <span>调大小时自动同步放大/缩小文字</span>
              <input
                type="checkbox"
                checked={autoScaleFonts}
                onChange={(e) => setAutoScaleFonts(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#2F567E]"
              />
            </label>
          </div>

          {/* 3. Orientation & Fill Page */}
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "portrait", label: "A4 竖着打" },
                  { id: "landscape", label: "A4 横着打" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateLayout({ orientation: opt.id })}
                  className={`h-8 rounded-lg border text-[11px] font-semibold transition ${
                    layout.orientation === opt.id
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onFillFullPage(remainingOnFirstPage)}
              className="flex h-8.5 w-full items-center justify-center gap-1.5 rounded-lg border border-[#2F567E]/35 bg-[#2F567E]/[0.07] px-3 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.14]"
            >
              <Grid2X2 className="h-3.5 w-3.5" />
              一键铺满整张 A4（打 {remainingOnFirstPage} 张）
            </button>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-2.5 py-2 text-[11px] font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Scissors className="h-3.5 w-3.5 text-slate-400" />
                打印淡灰裁剪虚线框
              </span>
              <input
                type="checkbox"
                checked={layout.showCutLines}
                onChange={(e) => updateLayout({ showCutLines: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#2F567E]"
              />
            </label>
          </div>

          {/* 4. Partial Sheet Continuation */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-800">半张纸续打（跳过空位）</span>
              {clampedStartSlot > 0 && (
                <button
                  type="button"
                  onClick={() => updateLayout({ startSlot: 0 })}
                  className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#2F567E] hover:underline"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  归零
                </button>
              )}
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-600">
                从第 <strong>{clampedStartSlot + 1}</strong> 格开始打
              </span>
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={clampedStartSlot <= 0}
                  onClick={() => updateLayout({ startSlot: Math.max(0, clampedStartSlot - 1) })}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                >
                  <Minus className="h-3 w-3" />
                </button>
                <span className="w-7 text-center font-mono text-xs font-bold text-slate-800">
                  {clampedStartSlot}
                </span>
                <button
                  type="button"
                  disabled={clampedStartSlot >= Math.max(0, metrics.perPage - 1)}
                  onClick={() =>
                    updateLayout({
                      startSlot: Math.min(Math.max(0, metrics.perPage - 1), clampedStartSlot + 1),
                    })
                  }
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                >
                  <Plus className="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>

          {/* 5. Collapsible Advanced Millimeter Settings (Hidden by default so non-technical users stay clutter-free) */}
          <div className="rounded-xl border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setShowAdvancedMM((v) => !v)}
              className="flex w-full items-center justify-between px-2.5 py-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              <span>精确毫米参数（高级，一般不用调）</span>
              {showAdvancedMM ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>
            {showAdvancedMM && (
              <div className="space-y-3 border-t border-slate-100 p-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="text-[10px] text-slate-400">单张宽 (mm)</span>
                    <input
                      type="number"
                      min={20}
                      max={285}
                      step={0.5}
                      value={scene.widthMM}
                      onChange={(e) =>
                        applyLabelDimensions(
                          Number(e.target.value) || 95,
                          scene.heightMM,
                          true,
                        )
                      }
                      className="mt-0.5 h-7.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-400">单张高 (mm)</span>
                    <input
                      type="number"
                      min={15}
                      max={285}
                      step={0.5}
                      value={scene.heightMM}
                      onChange={(e) =>
                        applyLabelDimensions(
                          scene.widthMM,
                          Number(e.target.value) || 53,
                          true,
                        )
                      }
                      className="mt-0.5 h-7.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                    />
                  </label>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-slate-500">A4 页边距 (mm)</span>
                    <div className="flex gap-1">
                      {[5, 8, 12].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() =>
                            updateLayout({
                              marginTopMM: m,
                              marginRightMM: m,
                              marginBottomMM: m,
                              marginLeftMM: m,
                            })
                          }
                          className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-50"
                        >
                          {m}mm
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ["上边距", "marginTopMM"],
                        ["下边距", "marginBottomMM"],
                        ["左边距", "marginLeftMM"],
                        ["右边距", "marginRightMM"],
                      ] as const
                    ).map(([label, key]) => (
                      <label key={key} className="block">
                        <span className="text-[10px] text-slate-400">{label}</span>
                        <input
                          type="number"
                          min={0}
                          max={45}
                          step={0.5}
                          value={layout[key]}
                          onChange={(e) =>
                            updateLayout({
                              [key]: clamp(Number(e.target.value) || 0, 0, 45),
                            })
                          }
                          className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <label className="block">
                    <span className="text-[10px] text-slate-400">横向间距 (mm)</span>
                    <input
                      type="number"
                      min={0}
                      max={25}
                      step={0.5}
                      value={layout.gapXMM}
                      onChange={(e) =>
                        updateLayout({ gapXMM: clamp(Number(e.target.value) || 0, 0, 25) })
                      }
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-slate-400">纵向间距 (mm)</span>
                    <input
                      type="number"
                      min={0}
                      max={25}
                      step={0.5}
                      value={layout.gapYMM}
                      onChange={(e) =>
                        updateLayout({ gapYMM: clamp(Number(e.target.value) || 0, 0, 25) })
                      }
                      className="mt-0.5 h-7 w-full rounded-md border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
