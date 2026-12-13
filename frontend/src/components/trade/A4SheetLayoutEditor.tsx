"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  Maximize2,
  Pencil,
  RotateCcw,
  Scissors,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { VisualLabelStaticRenderer } from "./VisualLabelEditor";
import {
  computeA4GridMetrics,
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
  onChangeLabelSize: (widthMM: number, heightMM: number) => void;
  onFillFullPage: (count: number) => void;
  onEditSingleLabel: () => void;
}

const A4_QUICK_SIZES: Array<{ label: string; w: number; h: number }> = [
  { label: "70×40", w: 70, h: 40 },
  { label: "63.5×38", w: 63.5, h: 38 },
  { label: "95×45", w: 95, h: 45 },
  { label: "100×60", w: 100, h: 60 },
  { label: "50×30", w: 50, h: 30 },
];

export function A4SheetLayoutEditor({
  scene,
  layout,
  jobs,
  onChangeLayout,
  onChangeLabelSize,
  onFillFullPage,
  onEditSingleLabel,
}: A4SheetLayoutEditorProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.58);
  const [pageIdx, setPageIdx] = useState(0);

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

  const fitPageToViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const availW = Math.max(240, vp.clientWidth - 68);
    const availH = Math.max(240, vp.clientHeight - 72);
    const pagePxW = metrics.pageWMM * MM_TO_PX;
    const pagePxH = metrics.pageHMM * MM_TO_PX;
    const fit = Math.min(availW / pagePxW, availH / pagePxH, 1.05);
    setScale(Math.max(0.28, Math.min(1.2, Math.round(fit * 100) / 100)));
  }, [metrics.pageHMM, metrics.pageWMM]);

  useEffect(() => {
    fitPageToViewport();
    const onResize = () => fitPageToViewport();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitPageToViewport]);

  const activePageSlots = pages[pageIdx] || [];
  const pagePxW = metrics.pageWMM * MM_TO_PX;
  const pagePxH = metrics.pageHMM * MM_TO_PX;
  const scaledW = pagePxW * scale;
  const scaledH = pagePxH * scale;
  const pxPerMM = MM_TO_PX * scale;

  const hTicks = useMemo(() => {
    const arr: number[] = [];
    for (let m = 0; m <= metrics.pageWMM; m += 20) arr.push(m);
    return arr;
  }, [metrics.pageWMM]);

  const vTicks = useMemo(() => {
    const arr: number[] = [];
    for (let m = 0; m <= metrics.pageHMM; m += 20) arr.push(m);
    return arr;
  }, [metrics.pageHMM]);

  const updateLayout = (patch: Partial<A4LayoutConfig>) => {
    onChangeLayout({ ...layout, ...patch });
  };

  const remainingOnFirstPage = Math.max(1, metrics.perPage - clampedStartSlot);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-100/90 lg:flex-row">
      {/* Left Interactive A4 Paper Workspace */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* A4 Top Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#2F567E]/10 px-2.5 py-1 text-xs font-semibold text-[#2F567E]">
              <Grid2X2 className="h-3.5 w-3.5" />
              A4 整纸排版（{metrics.pageWMM}×{metrics.pageHMM}mm）
            </span>
            <span className="text-[11px] font-medium text-slate-600">
              每页可排 <strong className="text-slate-900">{metrics.cols} 列 × {metrics.rows} 行 = {metrics.perPage} 张</strong>
              {" · "}待打 <strong className="text-[#2F567E]">{jobs.length} 张</strong>（共 {pages.length} 页）
            </span>
            <span className="hidden text-[11px] text-slate-400 xl:inline">
              · 点击第 1 页任意格子可设起始打印位置，双击贴纸编辑单张内容
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {pages.length > 1 && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11px]">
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
                  {pageIdx + 1} / {pages.length}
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

            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.28, Math.round((s - 0.1) * 100) / 100))}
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
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-[11px] font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.12]"
            >
              <Pencil className="h-3 w-3" />
              编辑单张内容
            </button>
          </div>
        </div>

        {/* Desk Canvas with Scaled Physical A4 Sheet & Rulers */}
        <div
          ref={viewportRef}
          className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-[radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:16px_16px] p-6"
        >
          <div className="relative select-none" style={{ paddingLeft: 24, paddingTop: 20 }}>
            {/* Top Horizontal mm Ruler */}
            <div
              className="pointer-events-none absolute top-0 overflow-hidden text-[9px] font-mono text-slate-500"
              style={{ left: 24, width: scaledW, height: 18 }}
            >
              {hTicks.map((mm) => (
                <div
                  key={mm}
                  className="absolute bottom-0 flex flex-col items-start"
                  style={{ left: mm * pxPerMM }}
                >
                  <span className="leading-none">{mm}</span>
                  <span className="mt-0.5 h-1.5 w-px bg-slate-400" />
                </div>
              ))}
            </div>

            {/* Left Vertical mm Ruler */}
            <div
              className="pointer-events-none absolute left-0 overflow-hidden text-[9px] font-mono text-slate-500"
              style={{ top: 20, width: 22, height: scaledH }}
            >
              {vTicks.map((mm) => (
                <div
                  key={mm}
                  className="absolute right-0 flex items-center"
                  style={{ top: mm * pxPerMM }}
                >
                  <span className="mr-0.5 leading-none">{mm}</span>
                  <span className="h-px w-1.5 bg-slate-400" />
                </div>
              ))}
            </div>

            {/* Physical A4 Paper Sheet */}
            <div
              className="relative overflow-hidden rounded-[2px] border border-slate-300 bg-white shadow-[0_14px_38px_-10px_rgba(15,23,42,0.28)]"
              style={{ width: scaledW, height: scaledH }}
            >
              {/* Printable Margin Area Guide */}
              <div
                className="pointer-events-none absolute border border-dashed border-sky-300/80"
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
                  return (
                    <div
                      key={slotIdx}
                      onClick={() => {
                        if (canPickStart) {
                          updateLayout({ startSlot: slotIdx });
                        }
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        if (job) onEditSingleLabel();
                      }}
                      title={
                        job
                          ? `第 ${slotIdx + 1} 格 (${job.skuLabel}) · 单击设为起始格，双击编辑单张标签`
                          : canPickStart
                            ? `第 ${slotIdx + 1} 格 · 单击从此处开始排版打印`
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
                            : "0.25mm solid rgba(203,213,225,0.6)"
                          : isSkipped
                            ? "0.35mm dashed rgba(245,158,11,0.55)"
                            : "0.3mm dashed rgba(148,163,184,0.45)",
                        background: isSkipped
                          ? "repeating-linear-gradient(135deg, rgba(254,243,199,0.65), rgba(254,243,199,0.65) 3mm, rgba(255,255,255,0.9) 3mm, rgba(255,255,255,0.9) 6mm)"
                          : job
                            ? "#ffffff"
                            : "rgba(248,250,252,0.7)",
                        cursor: canPickStart ? "pointer" : "default",
                        overflow: "hidden",
                      }}
                      className="group transition hover:ring-2 hover:ring-[#2F567E]"
                    >
                      {job ? (
                        <>
                          <VisualLabelStaticRenderer
                            scene={job.scene}
                            ctx={job.ctx}
                          />
                          <span className="pointer-events-none absolute right-0.5 top-0.5 rounded bg-[#2F567E]/85 px-1 py-0.5 text-[7pt] font-semibold leading-none text-white opacity-0 transition group-hover:opacity-100">
                            #{slotIdx + 1}
                          </span>
                        </>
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
                              {isSkipped ? "点此从此格起打" : "点此设为起始格"}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right A4 Layout Parameter Panel */}
      <aside className="app-scroll w-full shrink-0 overflow-y-auto border-t border-slate-200 bg-white p-3.5 text-xs lg:w-[278px] lg:border-l lg:border-t-0">
        <div className="space-y-4">
          {/* Paper Orientation */}
          <div>
            <div className="mb-1.5 text-[11px] font-bold text-slate-800">A4 纸张方向</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "portrait", label: "纵向 210×297" },
                  { id: "landscape", label: "横向 297×210" },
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
          </div>

          {/* Label Dimensions */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-800">单张贴纸尺寸 (mm)</span>
              <span className="font-mono text-[10px] text-slate-400">
                {metrics.cols}×{metrics.rows}={metrics.perPage}张/页
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] text-slate-400">宽 (mm)</span>
                <input
                  type="number"
                  min={20}
                  max={280}
                  step={0.5}
                  value={scene.widthMM}
                  onChange={(e) =>
                    onChangeLabelSize(
                      Math.max(20, Math.min(280, Number(e.target.value) || 70)),
                      scene.heightMM,
                    )
                  }
                  className="mt-0.5 h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">高 (mm)</span>
                <input
                  type="number"
                  min={15}
                  max={280}
                  step={0.5}
                  value={scene.heightMM}
                  onChange={(e) =>
                    onChangeLabelSize(
                      scene.widthMM,
                      Math.max(15, Math.min(280, Number(e.target.value) || 40)),
                    )
                  }
                  className="mt-0.5 h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                />
              </label>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {A4_QUICK_SIZES.map((sz) => (
                <button
                  key={sz.label}
                  type="button"
                  onClick={() => onChangeLabelSize(sz.w, sz.h)}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition ${
                    Math.abs(scene.widthMM - sz.w) < 0.2 && Math.abs(scene.heightMM - sz.h) < 0.2
                      ? "border-[#2F567E] bg-[#2F567E]/10 font-semibold text-[#2F567E]"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {sz.label}
                </button>
              ))}
            </div>
          </div>

          {/* Page Margins */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-800">A4 页边距 (mm)</span>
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
                    className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  >
                    {m}mm
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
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
                        [key]: Math.max(0, Math.min(45, Number(e.target.value) || 0)),
                      })
                    }
                    className="mt-0.5 h-7.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Gaps */}
          <div>
            <div className="mb-1.5 text-[11px] font-bold text-slate-800">标签间距 (mm)</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-[10px] text-slate-400">横向间距</span>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  value={layout.gapXMM}
                  onChange={(e) =>
                    updateLayout({ gapXMM: Math.max(0, Math.min(25, Number(e.target.value) || 0)) })
                  }
                  className="mt-0.5 h-7.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-slate-400">纵向间距</span>
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  value={layout.gapYMM}
                  onChange={(e) =>
                    updateLayout({ gapYMM: Math.max(0, Math.min(25, Number(e.target.value) || 0)) })
                  }
                  className="mt-0.5 h-7.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                />
              </label>
            </div>
          </div>

          {/* Start Slot (Partial Sheet Continuation) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-800">起始格（半张纸续打）</span>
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
            <p className="mt-0.5 text-[10px] text-slate-400">
              可直接在左侧 A4 纸上点击任意格子，跳过已撕掉的空位
            </p>
            <div className="mt-2 flex items-center gap-2">
              <span className="text-[11px] text-slate-600">跳过前</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, metrics.perPage - 1)}
                value={clampedStartSlot}
                onChange={(e) =>
                  updateLayout({
                    startSlot: Math.max(
                      0,
                      Math.min(metrics.perPage - 1, Math.round(Number(e.target.value) || 0)),
                    ),
                  })
                }
                className="h-7 w-14 rounded-md border border-slate-200 bg-white px-2 text-center font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E]"
              />
              <span className="text-[11px] text-slate-600">格（从第 {clampedStartSlot + 1} 格开始）</span>
            </div>
          </div>

          {/* Cut lines + Fill Page Quick Action */}
          <div className="space-y-2">
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 px-2.5 py-2 text-[11px] font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Scissors className="h-3.5 w-3.5 text-slate-400" />
                打印淡灰裁剪虚线框
              </span>
              <input
                type="checkbox"
                checked={layout.showCutLines}
                onChange={(e) => updateLayout({ showCutLines: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-slate-300 text-[#2F567E]"
              />
            </label>

            <button
              type="button"
              onClick={() => onFillFullPage(remainingOnFirstPage)}
              className="flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-[#2F567E]/35 bg-[#2F567E]/[0.07] px-3 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.14]"
            >
              <Grid2X2 className="h-3.5 w-3.5" />
              一键铺满整张 A4（设为 {remainingOnFirstPage} 张）
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
