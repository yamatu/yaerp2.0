"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Barcode as BarcodeIcon,
  Bold,
  Columns3,
  Copy,
  Eye,
  Grid3X3,
  Lock,
  Minus,
  MousePointer2,
  MoveDown,
  MoveUp,
  Plus,
  QrCode,
  Redo2,
  Rows3,
  Square,
  Table2,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
  Merge,
  SplitSquareHorizontal,
  Code2,
} from "lucide-react";
import { encodeCode128B } from "@/lib/code128";
import { encodeQRCodeVector } from "@/lib/qrcodeSvg";
import {
  CANVAS_FONT_OPTIONS,
  DYNAMIC_PLACEHOLDERS,
  adjustAllSceneFonts,
  cellKey,
  computeTableCoverage,
  fitTableToLabelCanvas,
  normalizeFractions,
  resizeSceneProportionally,
  resolveCanvasFontCSS,
  resolveTemplateText,
  uid,
  type CanvasAlign,
  type CanvasBarcodeElement,
  type CanvasElement,
  type CanvasFontKey,
  type CanvasLineElement,
  type CanvasLineStyle,
  type CanvasQRCodeElement,
  type CanvasRectElement,
  type CanvasTableCell,
  type CanvasTableElement,
  type CanvasTextElement,
  type CanvasTool,
  type LabelBindContext,
  type LabelSceneDoc,
} from "./labelCanvasModel";

const MM_TO_PX = 96 / 25.4;

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

function round1(v: number) {
  return Math.round(v * 10) / 10;
}

function BarcodeSVG({ value, color = "#000000" }: { value: string; color?: string }) {
  const encoded = useMemo(() => encodeCode128B(value || "SKU-001"), [value]);
  if (!encoded) {
    return (
      <div className="flex h-full w-full items-center justify-center border border-dashed border-slate-300 text-[9px] text-slate-400">
        NO BARCODE
      </div>
    );
  }
  return (
    <svg
      viewBox={`0 0 ${encoded.modules} 44`}
      preserveAspectRatio="none"
      className="block h-full w-full"
    >
      {encoded.bars.map((bar, i) => (
        <rect key={i} x={bar.x} y={0} width={bar.width} height={44} fill={color} />
      ))}
    </svg>
  );
}

function QRCodeSVG({ value, color = "#000000" }: { value: string; color?: string }) {
  const vector = useMemo(() => encodeQRCodeVector(value || "YAERP1:PREVIEW", "M"), [value]);
  if (!vector) {
    return (
      <div className="flex h-full w-full items-center justify-center border border-dashed border-slate-300 text-[9px] text-slate-400">
        NO QR
      </div>
    );
  }
  return (
    <svg
      viewBox={`0 0 ${vector.size} ${vector.size}`}
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="crispEdges"
      className="block h-full w-full"
    >
      <rect x={0} y={0} width={vector.size} height={vector.size} fill="#ffffff" />
      <path d={vector.path} fill={color} />
    </svg>
  );
}

function resolveQRCodePayload(el: CanvasQRCodeElement, ctx: LabelBindContext): string {
  if (el.mode === "encrypted") {
    return (ctx.encryptedQR || "").trim() || `YAERP1:PENDING:${ctx.orderNo}:${ctx.sku}`;
  }
  return resolveTemplateText(el.value || "{{sku}}", ctx) || ctx.sku || ctx.orderNo;
}

/**
 * Pure print/preview renderer for a LabelSceneDoc. Renders exact physical mm
 * dimensions with zero editor chrome. Used both inside `@media print` and
 * inside multi-up preview sheets.
 */
export function VisualLabelStaticRenderer({
  scene,
  ctx,
  scale = 1,
}: {
  scene: LabelSceneDoc;
  ctx: LabelBindContext;
  scale?: number;
}) {
  const borderCSS =
    scene.borderStyle === "none" || scene.borderWidth <= 0
      ? "none"
      : `${scene.borderWidth}px ${scene.borderStyle} ${scene.borderColor}`;

  return (
    <div
      style={{
        position: "relative",
        width: `${scene.widthMM}mm`,
        height: `${scene.heightMM}mm`,
        backgroundColor: scene.backgroundColor || "#ffffff",
        border: borderCSS,
        borderRadius: `${scene.borderRadiusMM || 0}mm`,
        boxSizing: "border-box",
        overflow: "hidden",
        transform: scale !== 1 ? `scale(${scale})` : undefined,
        transformOrigin: "top left",
        WebkitPrintColorAdjust: "exact",
        printColorAdjust: "exact",
      }}
    >
      {scene.elements.map((el) => (
        <StaticElement key={el.id} el={el} ctx={ctx} canvasW={scene.widthMM} canvasH={scene.heightMM} />
      ))}
    </div>
  );
}

function StaticElement({
  el,
  ctx,
  canvasW,
  canvasH,
}: {
  el: CanvasElement;
  ctx: LabelBindContext;
  canvasW: number;
  canvasH: number;
}) {
  if (el.type === "line") {
    const dash =
      el.strokeStyle === "dashed"
        ? "4 2.5"
        : el.strokeStyle === "dotted"
          ? "1.2 1.8"
          : undefined;
    return (
      <svg
        viewBox={`0 0 ${canvasW} ${canvasH}`}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          pointerEvents: "none",
          overflow: "visible",
        }}
      >
        <line
          x1={el.x1}
          y1={el.y1}
          x2={el.x2}
          y2={el.y2}
          stroke={el.strokeColor || "#000000"}
          strokeWidth={Math.max(0.2, el.strokeWidth * 0.28)}
          strokeDasharray={dash}
          strokeLinecap="square"
        />
      </svg>
    );
  }

  if (el.type === "rect") {
    return (
      <div
        style={{
          position: "absolute",
          left: `${el.x}mm`,
          top: `${el.y}mm`,
          width: `${el.w}mm`,
          height: `${el.h}mm`,
          border: `${el.borderWidth}px ${el.borderStyle} ${el.borderColor}`,
          borderRadius: `${el.radiusMM || 0}mm`,
          backgroundColor: el.fillColor || "transparent",
          boxSizing: "border-box",
        }}
      />
    );
  }

  if (el.type === "text") {
    const alignItems = el.vAlign === "top" ? "flex-start" : el.vAlign === "bottom" ? "flex-end" : "center";
    const justifyContent = el.align === "left" ? "flex-start" : el.align === "right" ? "flex-end" : "center";
    return (
      <div
        style={{
          position: "absolute",
          left: `${el.x}mm`,
          top: `${el.y}mm`,
          width: `${el.w}mm`,
          height: `${el.h}mm`,
          display: "flex",
          alignItems,
          justifyContent,
          textAlign: el.align,
          fontFamily: resolveCanvasFontCSS(el.fontFamily),
          fontSize: `${el.fontSizePt}pt`,
          fontWeight: el.bold ? 700 : 400,
          color: el.color || "#000000",
          backgroundColor: el.bgColor || "transparent",
          padding: "0.5mm 1mm",
          lineHeight: 1.24,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          overflow: "hidden",
          boxSizing: "border-box",
        }}
      >
        {resolveTemplateText(el.text, ctx)}
      </div>
    );
  }

  if (el.type === "barcode") {
    const resolved = resolveTemplateText(el.value, ctx);
    return (
      <div
        style={{
          position: "absolute",
          left: `${el.x}mm`,
          top: `${el.y}mm`,
          width: `${el.w}mm`,
          height: `${el.h}mm`,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          overflow: "hidden",
          boxSizing: "border-box",
        }}
      >
        <div style={{ flex: 1, minHeight: 0, width: "100%" }}>
          <BarcodeSVG value={resolved} color={el.color || "#000000"} />
        </div>
        {el.showText && (
          <div
            style={{
              textAlign: "center",
              fontFamily: 'ui-monospace, "Courier New", monospace',
              fontSize: `${el.fontSizePt || 8}pt`,
              fontWeight: 700,
              color: el.color || "#000000",
              lineHeight: 1.15,
              marginTop: "0.4mm",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {resolved}
          </div>
        )}
      </div>
    );
  }

  if (el.type === "qrcode") {
    const payload = resolveQRCodePayload(el, ctx);
    const caption = (el.caption ?? (el.mode === "encrypted" ? "YaERP 专属码" : "")).trim();
    return (
      <div
        style={{
          position: "absolute",
          left: `${el.x}mm`,
          top: `${el.y}mm`,
          width: `${el.w}mm`,
          height: `${el.h}mm`,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          boxSizing: "border-box",
          backgroundColor: "#ffffff",
        }}
      >
        <div style={{ flex: 1, minHeight: 0, width: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <QRCodeSVG value={payload} color={el.color || "#000000"} />
        </div>
        {el.showCaption && caption && (
          <div
            style={{
              textAlign: "center",
              fontFamily: '"Microsoft YaHei", "PingFang SC", Arial, sans-serif',
              fontSize: "6.5pt",
              fontWeight: 700,
              color: el.color || "#000000",
              lineHeight: 1.1,
              marginTop: "0.3mm",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              width: "100%",
            }}
          >
            {caption}
          </div>
        )}
      </div>
    );
  }

  // Table element
  const covered = computeTableCoverage(el);
  const cols = normalizeFractions(el.colWidths);
  const rows = normalizeFractions(el.rowHeights);
  const bWidth = Math.max(0.5, el.borderWidth || 1.4);
  const bCSS = `${bWidth}px ${el.borderStyle || "solid"} ${el.borderColor || "#000000"}`;

  return (
    <div
      style={{
        position: "absolute",
        left: `${el.x}mm`,
        top: `${el.y}mm`,
        width: `${el.w}mm`,
        height: `${el.h}mm`,
        boxSizing: "border-box",
      }}
    >
      <table
        style={{
          width: "100%",
          height: "100%",
          borderCollapse: "collapse",
          tableLayout: "fixed",
          border: bCSS,
        }}
      >
        <colgroup>
          {cols.map((f, ci) => (
            <col key={ci} style={{ width: `${(f * 100).toFixed(4)}%` }} />
          ))}
        </colgroup>
        <tbody>
          {rows.map((rf, ri) => (
            <tr key={ri} style={{ height: `${(rf * 100).toFixed(4)}%` }}>
              {cols.map((_, ci) => {
                const k = cellKey(ri, ci);
                if (covered.has(k)) return null;
                const cell = el.cells[k] || { text: "" };
                const cs = Math.max(1, Math.min(cols.length - ci, cell.colSpan || 1));
                const rs = Math.max(1, Math.min(rows.length - ri, cell.rowSpan || 1));
                return (
                  <td
                    key={k}
                    colSpan={cs > 1 ? cs : undefined}
                    rowSpan={rs > 1 ? rs : undefined}
                    style={{
                      border: bCSS,
                      padding: "0.8mm 1.2mm",
                      fontFamily: resolveCanvasFontCSS(cell.fontFamily || "yahei"),
                      fontSize: `${cell.fontSizePt || 10}pt`,
                      fontWeight: cell.bold ? 700 : 400,
                      textAlign: cell.align || "center",
                      verticalAlign: cell.vAlign || "middle",
                      color: cell.color || "#000000",
                      backgroundColor: cell.bgColor || "transparent",
                      lineHeight: 1.22,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      overflow: "hidden",
                    }}
                  >
                    {resolveTemplateText(cell.text, ctx)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type HandleDir = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se";

type DragSession =
  | {
      kind: "move";
      elId: string;
      startClientX: number;
      startClientY: number;
      origEl: CanvasElement;
    }
  | {
      kind: "resize-el";
      elId: string;
      dir: HandleDir;
      startClientX: number;
      startClientY: number;
      orig: { x: number; y: number; w: number; h: number };
      origEl: CanvasElement;
    }
  | {
      kind: "resize-line";
      elId: string;
      end: "p1" | "p2";
      startClientX: number;
      startClientY: number;
      orig: { x1: number; y1: number; x2: number; y2: number };
    }
  | {
      kind: "resize-col";
      elId: string;
      colIndex: number;
      startClientX: number;
      origColWidths: number[];
      tableWMM: number;
    }
  | {
      kind: "resize-row";
      elId: string;
      rowIndex: number;
      startClientY: number;
      origRowHeights: number[];
      tableHMM: number;
    }
  | {
      kind: "resize-canvas";
      dir: "e" | "s" | "se";
      startClientX: number;
      startClientY: number;
      origW: number;
      origH: number;
      origScene: LabelSceneDoc;
    }
  | {
      kind: "draw";
      tool: Exclude<CanvasTool, "select">;
      startMMX: number;
      startMMY: number;
      currMMX: number;
      currMMY: number;
    };

export interface VisualLabelEditorProps {
  scene: LabelSceneDoc;
  ctx: LabelBindContext;
  onChange: (next: LabelSceneDoc, pushHistory?: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** When true, hides {{variable}} placeholders and lets users directly edit plain text on double-click. */
  plainTextMode?: boolean;
}

export function VisualLabelEditor({
  scene,
  ctx,
  onChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  plainTextMode = false,
}: VisualLabelEditorProps) {
  const [tool, setTool] = useState<CanvasTool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const firstTable = scene.elements.find((el) => el.type === "table");
    return firstTable?.id ?? scene.elements[0]?.id ?? null;
  });
  const [selectedCell, setSelectedCell] = useState<{ elId: string; row: number; col: number } | null>(null);
  // Default "all" so font size / font / bold / align edit the WHOLE table at once instead of cell-by-cell!
  const [tableStyleScope, setTableStyleScope] = useState<"all" | "cell">("all");
  const [editingTarget, setEditingTarget] = useState<
    | { kind: "text"; elId: string }
    | { kind: "barcode"; elId: string }
    | { kind: "cell"; elId: string; row: number; col: number }
    | null
  >(null);
  const [showGrid, setShowGrid] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [showBoundPreview, setShowBoundPreview] = useState(true);
  const [zoom, setZoom] = useState<number>(1.45);
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [varMenuOpen, setVarMenuOpen] = useState(false);

  const canvasRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  const dragRef = useRef(drag);
  dragRef.current = drag;

  const pxPerMM = MM_TO_PX * zoom;
  const snapMM = useCallback(
    (v: number) => (snapToGrid ? Math.round(v * 2) / 2 : round1(v)),
    [snapToGrid],
  );

  // Auto-fit zoom cleanly when label dimensions or viewport width change dramatically.
  const fitCanvasToViewport = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const availW = Math.max(240, vp.clientWidth - 64);
    const availH = Math.max(220, vp.clientHeight - 72);
    const baseW = sceneRef.current.widthMM * MM_TO_PX;
    const baseH = sceneRef.current.heightMM * MM_TO_PX;
    const fit = Math.min(availW / baseW, availH / baseH, 2.4);
    setZoom(clamp(Math.round(fit * 20) / 20, 0.5, 2.4));
  }, []);

  useEffect(() => {
    if (!dragRef.current) {
      fitCanvasToViewport();
    }
    const onResize = () => {
      if (!dragRef.current) fitCanvasToViewport();
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitCanvasToViewport, scene.widthMM, scene.heightMM]);

  const selectedEl = useMemo(
    () => scene.elements.find((el) => el.id === selectedId) || null,
    [scene.elements, selectedId],
  );

  const updateElement = useCallback(
    (elId: string, updater: (el: CanvasElement) => CanvasElement, pushHistory = true) => {
      const current = sceneRef.current;
      onChange(
        {
          ...current,
          elements: current.elements.map((el) => (el.id === elId ? updater(el) : el)),
        },
        pushHistory,
      );
    },
    [onChange],
  );

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    const current = sceneRef.current;
    onChange(
      {
        ...current,
        elements: current.elements.filter((el) => el.id !== selectedId),
      },
      true,
    );
    setSelectedId(null);
    setSelectedCell(null);
    setEditingTarget(null);
  }, [onChange, selectedId]);

  const duplicateSelected = useCallback(() => {
    if (!selectedEl) return;
    const copyId = uid(selectedEl.type);
    let cloned: CanvasElement;
    if (selectedEl.type === "line") {
      cloned = {
        ...selectedEl,
        id: copyId,
        x1: round1(selectedEl.x1 + 3),
        y1: round1(selectedEl.y1 + 3),
        x2: round1(selectedEl.x2 + 3),
        y2: round1(selectedEl.y2 + 3),
      };
    } else if (selectedEl.type === "table") {
      cloned = {
        ...selectedEl,
        id: copyId,
        x: round1(selectedEl.x + 3),
        y: round1(selectedEl.y + 3),
        colWidths: [...selectedEl.colWidths],
        rowHeights: [...selectedEl.rowHeights],
        cells: Object.fromEntries(Object.entries(selectedEl.cells).map(([k, v]) => [k, { ...v }])),
      };
    } else {
      cloned = {
        ...selectedEl,
        id: copyId,
        x: round1(selectedEl.x + 3),
        y: round1(selectedEl.y + 3),
      };
    }
    onChange({ ...sceneRef.current, elements: [...sceneRef.current.elements, cloned] }, true);
    setSelectedId(copyId);
    setSelectedCell(null);
  }, [onChange, selectedEl]);

  const reorderSelected = useCallback(
    (delta: 1 | -1) => {
      if (!selectedId) return;
      const list = [...sceneRef.current.elements];
      const idx = list.findIndex((e) => e.id === selectedId);
      if (idx < 0) return;
      const nextIdx = clamp(idx + delta, 0, list.length - 1);
      if (nextIdx === idx) return;
      const [item] = list.splice(idx, 1);
      list.splice(nextIdx, 0, item);
      onChange({ ...sceneRef.current, elements: list }, true);
    },
    [onChange, selectedId],
  );

  // Keyboard shortcuts (ignored while typing inside input/textarea)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        editingTarget !== null ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !isTyping) {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !isTyping) {
        e.preventDefault();
        onRedo();
        return;
      }
      if (isTyping) {
        if (e.key === "Escape") {
          setEditingTarget(null);
        }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedId) {
          e.preventDefault();
          deleteSelected();
        }
      } else if (e.key === "Escape") {
        setTool("select");
        setSelectedId(null);
        setSelectedCell(null);
      } else if (e.key.toLowerCase() === "v") {
        setTool("select");
      } else if (e.key.toLowerCase() === "l") {
        setTool("line");
      } else if (e.key.toLowerCase() === "r") {
        setTool("rect");
      } else if (e.key.toLowerCase() === "t") {
        setTool("text");
      } else if (
        selectedId &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 2 : 0.5;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        updateElement(
          selectedId,
          (el) =>
            el.type === "line"
              ? { ...el, x1: round1(el.x1 + dx), y1: round1(el.y1 + dy), x2: round1(el.x2 + dx), y2: round1(el.y2 + dy) }
              : { ...el, x: round1(el.x + dx), y: round1(el.y + dy) },
          true,
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteSelected, editingTarget, onRedo, onUndo, selectedId, updateElement]);

  // Global pointermove / pointerup for silky dragging, drawing & divider resizing
  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      const current = sceneRef.current;

      if (drag.kind === "draw") {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        let mx = clamp((e.clientX - rect.left) / pxPerMM, 0, current.widthMM);
        let my = clamp((e.clientY - rect.top) / pxPerMM, 0, current.heightMM);
        mx = snapMM(mx);
        my = snapMM(my);
        // Auto-snap line to horizontal / vertical when close or Shift held
        if (drag.tool === "line") {
          const adx = Math.abs(mx - drag.startMMX);
          const ady = Math.abs(my - drag.startMMY);
          if (e.shiftKey || (adx > 2 && ady < 2.2) || (ady > 2 && adx < 2.2)) {
            if (adx >= ady) my = drag.startMMY;
            else mx = drag.startMMX;
          }
        }
        setDrag((prev) => (prev && prev.kind === "draw" ? { ...prev, currMMX: mx, currMMY: my } : prev));
        return;
      }

      const dxMM = "startClientX" in drag ? (e.clientX - drag.startClientX) / pxPerMM : 0;
      const dyMM = "startClientY" in drag ? (e.clientY - drag.startClientY) / pxPerMM : 0;

      if (drag.kind === "move") {
        const orig = drag.origEl;
        if (orig.type === "line") {
          const x1 = snapMM(orig.x1 + dxMM);
          const y1 = snapMM(orig.y1 + dyMM);
          const sdx = x1 - orig.x1;
          const sdy = y1 - orig.y1;
          updateElement(
            drag.elId,
            (el) => (el.type === "line" ? { ...el, x1, y1, x2: round1(orig.x2 + sdx), y2: round1(orig.y2 + sdy) } : el),
            false,
          );
        } else {
          const nx = clamp(snapMM(orig.x + dxMM), -orig.w + 4, current.widthMM - 4);
          const ny = clamp(snapMM(orig.y + dyMM), -orig.h + 4, current.heightMM - 4);
          updateElement(drag.elId, (el) => (el.type === "line" ? el : { ...el, x: nx, y: ny }), false);
        }
        return;
      }

      if (drag.kind === "resize-el") {
        let { x, y, w, h } = drag.orig;
        if (drag.dir.includes("e")) w = Math.max(8, snapMM(drag.orig.w + dxMM));
        if (drag.dir.includes("s")) h = Math.max(6, snapMM(drag.orig.h + dyMM));
        if (drag.dir.includes("w")) {
          const nx = Math.min(drag.orig.x + drag.orig.w - 8, snapMM(drag.orig.x + dxMM));
          w = round1(drag.orig.w + (drag.orig.x - nx));
          x = nx;
        }
        if (drag.dir.includes("n")) {
          const ny = Math.min(drag.orig.y + drag.orig.h - 6, snapMM(drag.orig.y + dyMM));
          h = round1(drag.orig.h + (drag.orig.y - ny));
          y = ny;
        }
        const isCorner = drag.dir.length === 2;
        const scaleFactor = Math.sqrt((w / Math.max(6, drag.orig.w)) * (h / Math.max(5, drag.orig.h)));
        updateElement(
          drag.elId,
          (el) => {
            if (el.type === "line") return el;
            if (el.type === "table" && drag.origEl.type === "table" && isCorner) {
              const nextCells: Record<string, CanvasTableCell> = {};
              Object.entries(drag.origEl.cells).forEach(([k, cell]) => {
                const basePt = cell.fontSizePt || 10;
                nextCells[k] = {
                  ...cell,
                  fontSizePt: clamp(Math.round(basePt * scaleFactor * 2) / 2, 6, 48),
                };
              });
              return { ...el, x, y, w, h, cells: nextCells };
            }
            if (el.type === "text" && drag.origEl.type === "text" && isCorner) {
              return {
                ...el,
                x,
                y,
                w,
                h,
                fontSizePt: clamp(Math.round((drag.origEl.fontSizePt || 10) * scaleFactor * 2) / 2, 6, 48),
              };
            }
            return { ...el, x, y, w, h };
          },
          false,
        );
        return;
      }

      if (drag.kind === "resize-line") {
        const anchorX = drag.end === "p1" ? drag.orig.x2 : drag.orig.x1;
        const anchorY = drag.end === "p1" ? drag.orig.y2 : drag.orig.y1;
        let nx = clamp(snapMM((drag.end === "p1" ? drag.orig.x1 : drag.orig.x2) + dxMM), 0, current.widthMM);
        let ny = clamp(snapMM((drag.end === "p1" ? drag.orig.y1 : drag.orig.y2) + dyMM), 0, current.heightMM);
        const adx = Math.abs(nx - anchorX);
        const ady = Math.abs(ny - anchorY);
        if (e.shiftKey || (adx > 2 && ady < 1.8) || (ady > 2 && adx < 1.8)) {
          if (adx >= ady) ny = anchorY;
          else nx = anchorX;
        }
        updateElement(
          drag.elId,
          (el) =>
            el.type === "line"
              ? drag.end === "p1"
                ? { ...el, x1: nx, y1: ny }
                : { ...el, x2: nx, y2: ny }
              : el,
          false,
        );
        return;
      }

      if (drag.kind === "resize-col") {
        const idx = drag.colIndex;
        const nextCols = [...drag.origColWidths];
        const deltaFrac = dxMM / Math.max(10, drag.tableWMM);
        const combined = nextCols[idx] + nextCols[idx + 1];
        const minFrac = 0.06;
        const nextLeft = clamp(nextCols[idx] + deltaFrac, minFrac, combined - minFrac);
        nextCols[idx] = nextLeft;
        nextCols[idx + 1] = combined - nextLeft;
        updateElement(
          drag.elId,
          (el) => (el.type === "table" ? { ...el, colWidths: normalizeFractions(nextCols) } : el),
          false,
        );
        return;
      }

      if (drag.kind === "resize-row") {
        const idx = drag.rowIndex;
        const nextRows = [...drag.origRowHeights];
        const deltaFrac = dyMM / Math.max(10, drag.tableHMM);
        const combined = nextRows[idx] + nextRows[idx + 1];
        const minFrac = 0.06;
        const nextTop = clamp(nextRows[idx] + deltaFrac, minFrac, combined - minFrac);
        nextRows[idx] = nextTop;
        nextRows[idx + 1] = combined - nextTop;
        updateElement(
          drag.elId,
          (el) => (el.type === "table" ? { ...el, rowHeights: normalizeFractions(nextRows) } : el),
          false,
        );
        return;
      }

      if (drag.kind === "resize-canvas") {
        const nextW =
          drag.dir === "s" ? drag.origW : clamp(Math.round((drag.origW + dxMM) * 2) / 2, 25, 297);
        const nextH =
          drag.dir === "e" ? drag.origH : clamp(Math.round((drag.origH + dyMM) * 2) / 2, 20, 297);
        onChange(resizeSceneProportionally(drag.origScene, nextW, nextH, { scaleFonts: true }), false);
      }
    };

    const handleUp = () => {
      const current = sceneRef.current;
      if (drag.kind === "draw") {
        const x1 = drag.startMMX;
        const y1 = drag.startMMY;
        const x2 = drag.currMMX;
        const y2 = drag.currMMY;
        const left = Math.min(x1, x2);
        const top = Math.min(y1, y2);
        const w = Math.abs(x2 - x1);
        const h = Math.abs(y2 - y1);

        let created: CanvasElement | null = null;
        if (drag.tool === "line") {
          const len = Math.hypot(x2 - x1, y2 - y1);
          created = {
            id: uid("line"),
            type: "line",
            x1: round1(x1),
            y1: round1(y1),
            x2: round1(len < 2 ? Math.min(current.widthMM - 2, x1 + 30) : x2),
            y2: round1(len < 2 ? y1 : y2),
            strokeColor: "#000000",
            strokeWidth: 1.6,
            strokeStyle: "solid",
          };
        } else if (drag.tool === "rect") {
          created = {
            id: uid("rect"),
            type: "rect",
            x: round1(left),
            y: round1(top),
            w: round1(w < 4 ? 32 : w),
            h: round1(h < 4 ? 18 : h),
            borderColor: "#000000",
            borderWidth: 1.5,
            borderStyle: "solid",
            radiusMM: 0,
            fillColor: "transparent",
          };
        } else if (drag.tool === "text") {
          const txtEl: CanvasTextElement = {
            id: uid("txt"),
            type: "text",
            x: round1(left),
            y: round1(top),
            w: round1(w < 8 ? Math.min(48, current.widthMM - left - 2) : w),
            h: round1(h < 5 ? 10 : h),
            text: "双击输入文字",
            fontFamily: "yahei",
            fontSizePt: 11,
            bold: false,
            align: "center",
            vAlign: "middle",
            color: "#000000",
            bgColor: "transparent",
          };
          created = txtEl;
          onChange({ ...current, elements: [...current.elements, txtEl] }, true);
          setSelectedId(txtEl.id);
          setSelectedCell(null);
          setEditingTarget({ kind: "text", elId: txtEl.id });
          setTool("select");
          setDrag(null);
          return;
        } else if (drag.tool === "barcode") {
          created = {
            id: uid("bc"),
            type: "barcode",
            x: round1(left),
            y: round1(top),
            w: round1(w < 12 ? Math.min(54, current.widthMM - left - 2) : w),
            h: round1(h < 8 ? 14 : h),
            value: plainTextMode ? (ctx.sku || ctx.orderNo) : "{{sku}}",
            showText: true,
            fontSizePt: 8,
            color: "#000000",
          };
        } else if (drag.tool === "qrcode") {
          const side = round1(Math.max(14, Math.min(w < 10 ? 22 : w, h < 10 ? 22 : h, current.widthMM - left - 2, current.heightMM - top - 2)));
          created = {
            id: uid("qr"),
            type: "qrcode",
            x: round1(left),
            y: round1(top),
            w: side,
            h: round1(Math.min(current.heightMM - top - 1, side + 3.5)),
            mode: "encrypted",
            value: "{{qr_encrypted}}",
            caption: "YaERP 专属码",
            showCaption: true,
            color: "#000000",
          };
        } else if (drag.tool === "table") {
          const tw = round1(w < 16 ? Math.min(72, current.widthMM - left - 2) : w);
          const th = round1(h < 12 ? Math.min(34, current.heightMM - top - 2) : h);
          created = {
            id: uid("tbl"),
            type: "table",
            x: round1(left),
            y: round1(top),
            w: tw,
            h: th,
            colWidths: [0.22, 0.56, 0.22],
            rowHeights: [0.34, 0.33, 0.33],
            borderColor: "#000000",
            borderWidth: 1.5,
            borderStyle: "solid",
            cells: {
              "0:0": { text: "No.", fontFamily: "yahei", fontSizePt: 10, bold: true, align: "center", vAlign: "middle" },
              "0:1": { text: "Part number", fontFamily: "yahei", fontSizePt: 10, bold: true, align: "center", vAlign: "middle" },
              "0:2": { text: "QTY", fontFamily: "yahei", fontSizePt: 10, bold: true, align: "center", vAlign: "middle" },
              "1:0": { text: "1", fontFamily: "yahei", fontSizePt: 10, align: "center", vAlign: "middle" },
              "1:1": { text: plainTextMode ? (ctx.sku || "") : "{{sku}}", fontFamily: "yahei", fontSizePt: 10, bold: true, align: "center", vAlign: "middle" },
              "1:2": { text: plainTextMode ? (ctx.qty || "1") : "{{qty}}", fontFamily: "yahei", fontSizePt: 10, align: "center", vAlign: "middle" },
              "2:0": { text: "2", fontFamily: "yahei", fontSizePt: 10, align: "center", vAlign: "middle" },
              "2:1": { text: "", fontFamily: "yahei", fontSizePt: 10, align: "center", vAlign: "middle" },
              "2:2": { text: "", fontFamily: "yahei", fontSizePt: 10, align: "center", vAlign: "middle" },
            },
          };
        }

        if (created) {
          onChange({ ...current, elements: [...current.elements, created] }, true);
          setSelectedId(created.id);
          setSelectedCell(null);
          if (drag.tool !== "line") setTool("select");
        }
      } else {
        // Commit final dragged/resized geometry to undo history
        onChange({ ...current }, true);
      }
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
  }, [drag, onChange, pxPerMM, snapMM, updateElement]);

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = snapMM(clamp((e.clientX - rect.left) / pxPerMM, 0, scene.widthMM));
    const my = snapMM(clamp((e.clientY - rect.top) / pxPerMM, 0, scene.heightMM));

    if (tool !== "select") {
      e.preventDefault();
      setEditingTarget(null);
      setDrag({ kind: "draw", tool, startMMX: mx, startMMY: my, currMMX: mx, currMMY: my });
      return;
    }

    // Clicked empty background -> deselect
    if (e.target === e.currentTarget) {
      setSelectedId(null);
      setSelectedCell(null);
      setEditingTarget(null);
    }
  };

  // --- Table Structural Operations (add/remove row/col, merge/split) ---
  const activeTable = selectedEl?.type === "table" ? selectedEl : null;
  const activeCellCoords =
    activeTable && selectedCell?.elId === activeTable.id
      ? { row: selectedCell.row, col: selectedCell.col }
      : null;
  const activeCellObj: CanvasTableCell | null =
    activeTable && activeCellCoords
      ? activeTable.cells[cellKey(activeCellCoords.row, activeCellCoords.col)] || { text: "" }
      : null;

  const updateActiveCell = (patch: Partial<CanvasTableCell>) => {
    if (!activeTable || !activeCellCoords) return;
    const k = cellKey(activeCellCoords.row, activeCellCoords.col);
    updateElement(
      activeTable.id,
      (el) => {
        if (el.type !== "table") return el;
        return {
          ...el,
          cells: {
            ...el.cells,
            [k]: { ...(el.cells[k] || { text: "" }), ...patch },
          },
        };
      },
      true,
    );
  };

  const addTableRow = () => {
    if (!activeTable) return;
    const insertAt = activeCellCoords ? activeCellCoords.row + 1 : activeTable.rowHeights.length;
    const nextRows = [...activeTable.rowHeights];
    const avg = 1 / (nextRows.length + 1);
    nextRows.splice(insertAt, 0, avg);
    const nextCells: Record<string, CanvasTableCell> = {};
    Object.entries(activeTable.cells).forEach(([k, cell]) => {
      const [rStr, cStr] = k.split(":");
      const r = Number(rStr);
      const c = Number(cStr);
      if (r >= insertAt) {
        nextCells[cellKey(r + 1, c)] = { ...cell };
      } else {
        nextCells[k] = { ...cell };
      }
    });
    for (let c = 0; c < activeTable.colWidths.length; c += 1) {
      nextCells[cellKey(insertAt, c)] = {
        text: c === 0 ? String(insertAt) : "",
        fontFamily: "yahei",
        fontSizePt: 11,
        align: "center",
        vAlign: "middle",
      };
    }
    updateElement(
      activeTable.id,
      (el) => (el.type === "table" ? { ...el, rowHeights: normalizeFractions(nextRows), cells: nextCells } : el),
      true,
    );
  };

  const removeTableRow = () => {
    if (!activeTable || activeTable.rowHeights.length <= 1) return;
    const removeAt = activeCellCoords ? activeCellCoords.row : activeTable.rowHeights.length - 1;
    const nextRows = activeTable.rowHeights.filter((_, idx) => idx !== removeAt);
    const nextCells: Record<string, CanvasTableCell> = {};
    Object.entries(activeTable.cells).forEach(([k, cell]) => {
      const [rStr, cStr] = k.split(":");
      const r = Number(rStr);
      const c = Number(cStr);
      if (r === removeAt) return;
      if (r > removeAt) {
        nextCells[cellKey(r - 1, c)] = { ...cell };
      } else {
        nextCells[k] = { ...cell };
      }
    });
    updateElement(
      activeTable.id,
      (el) => (el.type === "table" ? { ...el, rowHeights: normalizeFractions(nextRows), cells: nextCells } : el),
      true,
    );
    setSelectedCell(null);
  };

  const addTableCol = () => {
    if (!activeTable) return;
    const insertAt = activeCellCoords ? activeCellCoords.col + 1 : activeTable.colWidths.length;
    const nextCols = [...activeTable.colWidths];
    nextCols.splice(insertAt, 0, 1 / (nextCols.length + 1));
    const nextCells: Record<string, CanvasTableCell> = {};
    Object.entries(activeTable.cells).forEach(([k, cell]) => {
      const [rStr, cStr] = k.split(":");
      const r = Number(rStr);
      const c = Number(cStr);
      if (c >= insertAt) {
        nextCells[cellKey(r, c + 1)] = { ...cell };
      } else {
        nextCells[k] = { ...cell };
      }
    });
    for (let r = 0; r < activeTable.rowHeights.length; r += 1) {
      nextCells[cellKey(r, insertAt)] = {
        text: r === 0 ? "新列" : "",
        fontFamily: "yahei",
        fontSizePt: 10,
        bold: r === 0,
        align: "center",
        vAlign: "middle",
      };
    }
    updateElement(
      activeTable.id,
      (el) => (el.type === "table" ? { ...el, colWidths: normalizeFractions(nextCols), cells: nextCells } : el),
      true,
    );
  };

  const removeTableCol = () => {
    if (!activeTable || activeTable.colWidths.length <= 1) return;
    const removeAt = activeCellCoords ? activeCellCoords.col : activeTable.colWidths.length - 1;
    const nextCols = activeTable.colWidths.filter((_, idx) => idx !== removeAt);
    const nextCells: Record<string, CanvasTableCell> = {};
    Object.entries(activeTable.cells).forEach(([k, cell]) => {
      const [rStr, cStr] = k.split(":");
      const r = Number(rStr);
      const c = Number(cStr);
      if (c === removeAt) return;
      if (c > removeAt) {
        nextCells[cellKey(r, c - 1)] = { ...cell };
      } else {
        nextCells[k] = { ...cell };
      }
    });
    updateElement(
      activeTable.id,
      (el) => (el.type === "table" ? { ...el, colWidths: normalizeFractions(nextCols), cells: nextCells } : el),
      true,
    );
    setSelectedCell(null);
  };

  const mergeCellRight = () => {
    if (!activeTable || !activeCellCoords) return;
    const { row, col } = activeCellCoords;
    const cur = activeTable.cells[cellKey(row, col)] || { text: "" };
    const span = cur.colSpan || 1;
    if (col + span >= activeTable.colWidths.length) return;
    updateActiveCell({ colSpan: span + 1 });
  };

  const splitActiveCell = () => {
    if (!activeTable || !activeCellCoords) return;
    updateActiveCell({ colSpan: 1, rowSpan: 1 });
  };

  const insertPlaceholderToken = (token: string) => {
    setVarMenuOpen(false);
    if (selectedEl?.type === "text") {
      updateElement(
        selectedEl.id,
        (el) => (el.type === "text" ? { ...el, text: `${el.text}${el.text ? " " : ""}${token}` } : el),
        true,
      );
      return;
    }
    if (selectedEl?.type === "barcode") {
      updateElement(
        selectedEl.id,
        (el) => (el.type === "barcode" ? { ...el, value: token } : el),
        true,
      );
      return;
    }
    if (activeTable && activeCellCoords) {
      const existing = activeCellObj?.text || "";
      updateActiveCell({ text: existing ? `${existing}${token}` : token });
      return;
    }
    // Otherwise create a new text element with that variable token
    const el: CanvasTextElement = {
      id: uid("txt"),
      type: "text",
      x: 6,
      y: 6,
      w: Math.min(46, scene.widthMM - 12),
      h: 10,
      text: token,
      fontFamily: "yahei",
      fontSizePt: 11,
      bold: true,
      align: "center",
      vAlign: "middle",
      color: "#000000",
      bgColor: "transparent",
    };
    onChange({ ...scene, elements: [...scene.elements, el] }, true);
    setSelectedId(el.id);
  };

  const updateAllTableCells = useCallback(
    (updater: (cell: CanvasTableCell) => Partial<CanvasTableCell>) => {
      if (!activeTable) return;
      updateElement(
        activeTable.id,
        (el) => {
          if (el.type !== "table") return el;
          const nextCells: Record<string, CanvasTableCell> = { ...el.cells };
          const rows = el.rowHeights.length;
          const cols = el.colWidths.length;
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              const k = cellKey(r, c);
              const existing = el.cells[k];
              if (!existing) continue;
              nextCells[k] = { ...existing, ...updater(existing) };
            }
          }
          return { ...el, cells: nextCells };
        },
        true,
      );
    },
    [activeTable, updateElement],
  );

  // Current font / text style target (text element, WHOLE table, or single cell)
  const sampleTableCell: CanvasTableCell | null = useMemo(() => {
    if (!activeTable) return null;
    if (activeCellObj) return activeCellObj;
    const firstKey = Object.keys(activeTable.cells)[0];
    return firstKey ? activeTable.cells[firstKey] : { text: "" };
  }, [activeCellObj, activeTable]);

  const effectiveTableScope: "all" | "cell" =
    activeTable && tableStyleScope === "cell" && activeCellCoords ? "cell" : "all";

  const textStyleSource =
    selectedEl?.type === "text"
      ? {
          fontFamily: selectedEl.fontFamily,
          fontSizePt: selectedEl.fontSizePt,
          bold: selectedEl.bold,
          align: selectedEl.align,
          color: selectedEl.color,
          bgColor: selectedEl.bgColor,
          apply: (patch: Partial<CanvasTextElement>) =>
            updateElement(selectedEl.id, (el) => (el.type === "text" ? { ...el, ...patch } : el), true),
          bumpFont: (delta: number) =>
            updateElement(
              selectedEl.id,
              (el) =>
                el.type === "text"
                  ? { ...el, fontSizePt: clamp(round1((el.fontSizePt || 10) + delta), 6, 48) }
                  : el,
              true,
            ),
        }
      : activeTable && sampleTableCell
        ? {
            fontFamily: sampleTableCell.fontFamily || ("yahei" as CanvasFontKey),
            fontSizePt: sampleTableCell.fontSizePt || 10,
            bold: Boolean(sampleTableCell.bold),
            align: sampleTableCell.align || ("center" as CanvasAlign),
            color: sampleTableCell.color || "#000000",
            bgColor: sampleTableCell.bgColor || "transparent",
            apply: (patch: Partial<CanvasTableCell>) => {
              if (effectiveTableScope === "cell" && activeCellCoords) {
                updateActiveCell(patch);
              } else {
                updateAllTableCells(() => patch);
              }
            },
            bumpFont: (delta: number) => {
              if (effectiveTableScope === "cell" && activeCellCoords) {
                updateActiveCell({
                  fontSizePt: clamp(round1((sampleTableCell.fontSizePt || 10) + delta), 6, 48),
                });
              } else {
                updateAllTableCells((cell) => ({
                  fontSizePt: clamp(round1((cell.fontSizePt || 10) + delta), 6, 48),
                }));
              }
            },
          }
        : null;

  const canvasWpx = scene.widthMM * pxPerMM;
  const canvasHpx = scene.heightMM * pxPerMM;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-100/80">
      {/* Row 1: Paint-Style Drawing Toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-white px-2.5 py-1.5 text-xs">
        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
          {(
            plainTextMode
              ? ([
                  { id: "select", label: "选择/改字", icon: MousePointer2, title: "选择移动、拖动表格线、双击直接改字 (V)" },
                  { id: "line", label: "画直线", icon: Minus, title: "按住拖拽手动画直线，靠近水平/垂直自动对齐 (L)" },
                  { id: "rect", label: "画方框", icon: Square, title: "按住拖拽画方框或圆角框 (R)" },
                  { id: "table", label: "画表格", icon: Table2, title: "按住拖拽画一个自由可调行列的表格" },
                  { id: "text", label: "加文字", icon: Type, title: "点一下画布直接输入文字 (T)" },
                ] as const)
              : ([
                  { id: "select", label: "选择/改字", icon: MousePointer2, title: "选择移动、拖动表格线、双击修改文字 (V)" },
                  { id: "line", label: "画直线", icon: Minus, title: "按住拖拽手动画直线，靠近水平/垂直自动对齐 (L)" },
                  { id: "rect", label: "画方框", icon: Square, title: "按住拖拽画方框或圆角框 (R)" },
                  { id: "table", label: "画表格", icon: Table2, title: "按住拖拽画一个自由可调行列的表格" },
                  { id: "text", label: "加文字", icon: Type, title: "点一下画布直接输入文字 (T)" },
                  { id: "barcode", label: "加条码", icon: BarcodeIcon, title: "拖拽放置 SKU/运单条码" },
                  { id: "qrcode", label: "二维码", icon: QrCode, title: "拖拽放置二维码" },
                ] as const)
          ).map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.title}
                onClick={() => {
                  setTool(item.id);
                  setEditingTarget(null);
                }}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-medium transition ${
                  active
                    ? "bg-[#2F567E] text-white shadow-xs"
                    : "text-slate-600 hover:bg-white hover:text-slate-900"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="h-5 w-px shrink-0 bg-slate-200" />

        {/* Undo / Redo */}
        <div className="inline-flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="撤销 (Ctrl+Z)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="重做 (Ctrl+Y)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Insert Dynamic Field Dropdown (hidden in plainTextMode so users never see {{keys}}) */}
        {!plainTextMode && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setVarMenuOpen((v) => !v)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 font-medium text-slate-700 hover:bg-slate-50"
              title="往当前选中格子或画布插入订单动态字段（换订单打印时自动填充）"
            >
              <Code2 className="h-3.5 w-3.5 text-[#2F567E]" />
              <span>插入订单字段</span>
            </button>
            {varMenuOpen && (
              <div className="absolute left-0 top-full z-50 mt-1 grid w-64 grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                {DYNAMIC_PLACEHOLDERS.map((p) => (
                  <button
                    key={p.token}
                    type="button"
                    onClick={() => insertPlaceholderToken(p.token)}
                    className="rounded-lg border border-slate-100 bg-slate-50 px-2 py-1.5 text-left transition hover:border-[#2F567E]/40 hover:bg-sky-50"
                  >
                    <div className="text-[11px] font-semibold text-slate-800">{p.label}</div>
                    <div className="font-mono text-[10px] text-slate-400">{p.token}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="h-5 w-px shrink-0 bg-slate-200" />

        {/* Label Dimensions & Whole-Label Quick Scale (proportionally scales table + text!) */}
        <div className="inline-flex shrink-0 items-center gap-1 text-[11px] text-slate-600">
          <span className="hidden text-slate-400 sm:inline">整张缩放</span>
          <button
            type="button"
            onClick={() =>
              onChange(
                resizeSceneProportionally(scene, scene.widthMM * 0.9, scene.heightMM * 0.9, { scaleFonts: true }),
                true,
              )
            }
            className="inline-flex h-7 items-center justify-center rounded-md border border-slate-200 bg-white px-1.5 font-semibold text-slate-700 hover:bg-slate-50"
            title="整张标签连同表格文字一起缩小 10%"
          >
            缩小
          </button>
          <button
            type="button"
            onClick={() =>
              onChange(
                resizeSceneProportionally(scene, scene.widthMM * 1.1, scene.heightMM * 1.1, { scaleFonts: true }),
                true,
              )
            }
            className="inline-flex h-7 items-center justify-center rounded-md border border-slate-200 bg-white px-1.5 font-semibold text-slate-700 hover:bg-slate-50"
            title="整张标签连同表格文字一起放大 10%"
          >
            放大
          </button>
          <button
            type="button"
            onClick={() => onChange(adjustAllSceneFonts(scene, -1), true)}
            className="inline-flex h-7 items-center justify-center rounded-md border border-slate-200 bg-white px-1.5 font-bold text-slate-700 hover:bg-slate-50"
            title="整张标签所有文字字号 -1"
          >
            A-
          </button>
          <button
            type="button"
            onClick={() => onChange(adjustAllSceneFonts(scene, 1), true)}
            className="inline-flex h-7 items-center justify-center rounded-md border border-slate-200 bg-white px-1.5 font-bold text-slate-700 hover:bg-slate-50"
            title="整张标签所有文字字号 +1"
          >
            A+
          </button>
          <span className="ml-1 hidden text-slate-400 md:inline">宽×高(mm)</span>
          <input
            type="number"
            min={25}
            max={297}
            value={Math.round(scene.widthMM)}
            onChange={(e) =>
              onChange(
                resizeSceneProportionally(
                  scene,
                  clamp(Number(e.target.value) || 95, 25, 297),
                  scene.heightMM,
                  { scaleFonts: true },
                ),
                true,
              )
            }
            className="hidden h-7 w-13 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-center font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white md:block"
            title="标签宽度 (mm)"
          />
          <span className="hidden text-slate-400 md:inline">×</span>
          <input
            type="number"
            min={20}
            max={297}
            value={Math.round(scene.heightMM)}
            onChange={(e) =>
              onChange(
                resizeSceneProportionally(
                  scene,
                  scene.widthMM,
                  clamp(Number(e.target.value) || 53, 20, 297),
                  { scaleFonts: true },
                ),
                true,
              )
            }
            className="hidden h-7 w-13 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-center font-mono text-xs font-semibold text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white md:block"
            title="标签高度 (mm)"
          />
        </div>

        {/* Grid / Snap / Preview toggle */}
        <div className="ml-auto inline-flex shrink-0 items-center gap-1">
          {!plainTextMode && (
            <button
              type="button"
              onClick={() => setShowBoundPreview((v) => !v)}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
                showBoundPreview
                  ? "border-sky-200 bg-sky-50 text-[#2F567E]"
                  : "border-slate-200 bg-white text-slate-600"
              }`}
              title="切换显示实时订单数据还是模板变量占位符"
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{showBoundPreview ? "实时数据" : "显示变量"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowGrid((v) => !v);
              setSnapToGrid((v) => !v);
            }}
            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
              showGrid
                ? "border-slate-300 bg-slate-100 text-slate-800"
                : "border-slate-200 bg-white text-slate-500"
            }`}
            title="显示/吸附辅助网格"
          >
            <Grid3X3 className="h-3.5 w-3.5" />
          </button>
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
            <button
              type="button"
              onClick={() => setZoom((z) => clamp(Math.round((z - 0.2) * 20) / 20, 0.5, 3))}
              className="inline-flex h-8 w-7 items-center justify-center text-slate-600 hover:bg-slate-50"
              title="缩小画布"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={fitCanvasToViewport}
              className="h-8 px-1.5 font-mono text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              title="自适应缩放"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => clamp(Math.round((z + 0.2) * 20) / 20, 0.5, 3))}
              className="inline-flex h-8 w-7 items-center justify-center text-slate-600 hover:bg-slate-50"
              title="放大画布"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Contextual Property Strip (adapts to selected element / table cell / canvas) */}
      <div className="flex min-h-10 shrink-0 items-center gap-2 overflow-x-auto border-b border-slate-200/80 bg-slate-50/90 px-3 py-1 text-xs">
        {!selectedEl ? (
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700">操作提示：</span>
            <span>① 双击任意文字或表格单元格直接改字</span>
            <span>② 鼠标移到表格黑线上直接拖动改列宽/行高</span>
            <span>③ 选「画直线 / 画方框」像画图一样自由画线</span>
            <span>④ 拖画布右下角蓝点直接缩放标签大小</span>
            <div className="ml-auto flex items-center gap-1.5">
              <span>外框:</span>
              <select
                value={scene.borderStyle}
                onChange={(e) =>
                  onChange(
                    {
                      ...scene,
                      borderStyle: e.target.value as LabelSceneDoc["borderStyle"],
                      borderWidth: e.target.value === "none" ? 0 : Math.max(1.2, scene.borderWidth || 1.4),
                    },
                    true,
                  )
                }
                className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px]"
              >
                <option value="none">无外框</option>
                <option value="solid">实线</option>
                <option value="dashed">虚线</option>
                <option value="double">双线</option>
              </select>
              <span>圆角(mm):</span>
              <input
                type="number"
                min={0}
                max={20}
                value={scene.borderRadiusMM}
                onChange={(e) =>
                  onChange({ ...scene, borderRadiusMM: clamp(Number(e.target.value) || 0, 0, 20) }, true)
                }
                className="h-6 w-11 rounded border border-slate-200 bg-white px-1 text-center font-mono text-[11px]"
              />
            </div>
          </div>
        ) : (
          <>
            {activeTable ? (
              <div className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setTableStyleScope("all")}
                  className={`rounded-md px-2 py-0.5 font-semibold transition ${
                    effectiveTableScope === "all"
                      ? "bg-[#2F567E] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="一次修改整张表格所有单元格的字号、字体、加粗与对齐"
                >
                  整表统一调
                </button>
                <button
                  type="button"
                  disabled={!activeCellCoords}
                  onClick={() => setTableStyleScope("cell")}
                  className={`rounded-md px-2 py-0.5 font-semibold transition disabled:opacity-40 ${
                    effectiveTableScope === "cell"
                      ? "bg-[#2F567E] text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                  title="只修改当前点中的这一个格子"
                >
                  {activeCellCoords
                    ? `仅第${activeCellCoords.row + 1}行${activeCellCoords.col + 1}列`
                    : "仅当前格"}
                </button>
              </div>
            ) : (
              <span className="shrink-0 rounded bg-[#2F567E]/10 px-2 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                {selectedEl.type === "line"
                  ? "手绘直线"
                  : selectedEl.type === "rect"
                    ? "自定义方框"
                    : selectedEl.type === "barcode"
                      ? "条码"
                      : selectedEl.type === "qrcode"
                        ? selectedEl.mode === "encrypted"
                          ? "加密二维码 · 仅本软件可扫"
                          : "自定义二维码"
                        : "文本框"}
              </span>
            )}

            {activeTable && activeCellCoords && (
              <button
                type="button"
                onClick={() =>
                  setEditingTarget({
                    kind: "cell",
                    elId: activeTable.id,
                    row: activeCellCoords.row,
                    col: activeCellCoords.col,
                  })
                }
                className="inline-flex h-7 shrink-0 items-center rounded-md border border-[#2F567E]/35 bg-[#2F567E]/10 px-2 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/20"
              >
                改此格文字
              </button>
            )}

            {/* Typography controls for text, WHOLE table, or single table cell */}
            {textStyleSource && (
              <>
                <select
                  value={textStyleSource.fontFamily}
                  onChange={(e) => textStyleSource.apply({ fontFamily: e.target.value as CanvasFontKey })}
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800 outline-none"
                >
                  {CANVAS_FONT_OPTIONS.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
                <div className="inline-flex items-center rounded-md border border-slate-200 bg-white">
                  <button
                    type="button"
                    onClick={() => textStyleSource.bumpFont(-1)}
                    className="inline-flex h-7 w-6 items-center justify-center hover:bg-slate-50"
                    title={effectiveTableScope === "all" && activeTable ? "整表字号一起缩小" : "字号缩小"}
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <input
                    type="number"
                    min={6}
                    max={48}
                    value={textStyleSource.fontSizePt}
                    onChange={(e) =>
                      textStyleSource.apply({ fontSizePt: clamp(Number(e.target.value) || 10, 6, 48) })
                    }
                    className="h-7 w-10 border-x border-slate-200 text-center font-mono text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => textStyleSource.bumpFont(1)}
                    className="inline-flex h-7 w-6 items-center justify-center hover:bg-slate-50"
                    title={effectiveTableScope === "all" && activeTable ? "整表字号一起放大" : "字号放大"}
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => textStyleSource.apply({ bold: !textStyleSource.bold })}
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-md border ${
                    textStyleSource.bold
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                  title="加粗"
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                  {(
                    [
                      ["left", AlignLeft],
                      ["center", AlignCenter],
                      ["right", AlignRight],
                    ] as const
                  ).map(([a, Icon]) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => textStyleSource.apply({ align: a })}
                      className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                        textStyleSource.align === a ? "bg-slate-200 text-slate-900" : "text-slate-500"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-500" title="文字颜色">
                  字色
                  <input
                    type="color"
                    value={textStyleSource.color || "#000000"}
                    onChange={(e) => textStyleSource.apply({ color: e.target.value })}
                    className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                  />
                </label>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-500" title="底色">
                  底色
                  <input
                    type="color"
                    value={
                      textStyleSource.bgColor && textStyleSource.bgColor !== "transparent"
                        ? textStyleSource.bgColor
                        : "#ffffff"
                    }
                    onChange={(e) => textStyleSource.apply({ bgColor: e.target.value })}
                    className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                  />
                </label>
              </>
            )}

            {/* Table row/col/merge & border controls */}
            {activeTable && (
              <>
                <div className="h-4 w-px shrink-0 bg-slate-200" />
                <button
                  type="button"
                  onClick={addTableRow}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Rows3 className="h-3.5 w-3.5 text-[#2F567E]" />
                  +行
                </button>
                <button
                  type="button"
                  onClick={removeTableRow}
                  disabled={activeTable.rowHeights.length <= 1}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                >
                  -行
                </button>
                <button
                  type="button"
                  onClick={addTableCol}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Columns3 className="h-3.5 w-3.5 text-[#2F567E]" />
                  +列
                </button>
                <button
                  type="button"
                  onClick={removeTableCol}
                  disabled={activeTable.colWidths.length <= 1}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                >
                  -列
                </button>
                {activeCellCoords && (
                  <>
                    <button
                      type="button"
                      onClick={mergeCellRight}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      title="向右合并单元格"
                    >
                      <Merge className="h-3.5 w-3.5" />
                      合并右格
                    </button>
                    {((activeCellObj?.colSpan || 1) > 1 || (activeCellObj?.rowSpan || 1) > 1) && (
                      <button
                        type="button"
                        onClick={splitActiveCell}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <SplitSquareHorizontal className="h-3.5 w-3.5" />
                        拆分
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => onChange(fitTableToLabelCanvas(scene, activeTable.id), true)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                  title="把表格一键撑满当前标签边界"
                >
                  铺满标签
                </button>
                <select
                  value={activeTable.borderWidth}
                  onChange={(e) =>
                    updateElement(
                      activeTable.id,
                      (el) => (el.type === "table" ? { ...el, borderWidth: Number(e.target.value) } : el),
                      true,
                    )
                  }
                  className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-[11px]"
                  title="表格框线粗细"
                >
                  <option value={0.8}>细线 0.8px</option>
                  <option value={1.4}>标准 1.4px</option>
                  <option value={1.8}>加粗 1.8px</option>
                  <option value={2.5}>特粗 2.5px</option>
                </select>
              </>
            )}

            {/* Line properties */}
            {selectedEl.type === "line" && (
              <>
                <select
                  value={selectedEl.strokeWidth}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "line" ? { ...el, strokeWidth: Number(e.target.value) } : el),
                      true,
                    )
                  }
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value={1}>细线 1px</option>
                  <option value={1.6}>标准 1.6px</option>
                  <option value={2.5}>粗线 2.5px</option>
                  <option value={4}>特粗 4px</option>
                </select>
                <select
                  value={selectedEl.strokeStyle}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) =>
                        el.type === "line"
                          ? { ...el, strokeStyle: e.target.value as CanvasLineElement["strokeStyle"] }
                          : el,
                      true,
                    )
                  }
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="solid">实线</option>
                  <option value="dashed">虚线</option>
                  <option value="dotted">点线</option>
                </select>
                <input
                  type="color"
                  value={selectedEl.strokeColor}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "line" ? { ...el, strokeColor: e.target.value } : el),
                      true,
                    )
                  }
                  className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                />
              </>
            )}

            {/* Rect properties */}
            {selectedEl.type === "rect" && (
              <>
                <select
                  value={selectedEl.borderWidth}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "rect" ? { ...el, borderWidth: Number(e.target.value) } : el),
                      true,
                    )
                  }
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value={1}>1px</option>
                  <option value={1.5}>1.5px</option>
                  <option value={2.5}>2.5px</option>
                  <option value={4}>4px</option>
                </select>
                <select
                  value={selectedEl.borderStyle}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "rect" ? { ...el, borderStyle: e.target.value as CanvasLineStyle } : el),
                      true,
                    )
                  }
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs"
                >
                  <option value="solid">实线</option>
                  <option value="dashed">虚线</option>
                  <option value="double">双线</option>
                </select>
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  圆角
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={selectedEl.radiusMM}
                    onChange={(e) =>
                      updateElement(
                        selectedEl.id,
                        (el) =>
                          el.type === "rect"
                            ? { ...el, radiusMM: clamp(Number(e.target.value) || 0, 0, 20) }
                            : el,
                        true,
                      )
                    }
                    className="h-7 w-12 rounded border border-slate-200 bg-white px-1 text-center font-mono text-xs"
                  />
                </label>
                <input
                  type="color"
                  value={selectedEl.borderColor}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "rect" ? { ...el, borderColor: e.target.value } : el),
                      true,
                    )
                  }
                  className="h-6 w-6 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
                />
              </>
            )}

            {/* Barcode properties */}
            {selectedEl.type === "barcode" && (
              <>
                <input
                  value={plainTextMode ? resolveTemplateText(selectedEl.value, ctx) : selectedEl.value}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "barcode" ? { ...el, value: e.target.value } : el),
                      true,
                    )
                  }
                  placeholder="输入条码文字（如 SKU 或单号）"
                  className="h-7 w-44 rounded-md border border-slate-200 bg-white px-2 font-mono text-xs"
                />
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                  <input
                    type="checkbox"
                    checked={selectedEl.showText}
                    onChange={(e) =>
                      updateElement(
                        selectedEl.id,
                        (el) => (el.type === "barcode" ? { ...el, showText: e.target.checked } : el),
                        true,
                      )
                    }
                  />
                  显示字符
                </label>
              </>
            )}

            {/* QR Code properties */}
            {selectedEl.type === "qrcode" && (
              <>
                <select
                  value={selectedEl.mode}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) =>
                        el.type === "qrcode"
                          ? {
                              ...el,
                              mode: e.target.value === "custom" ? "custom" : "encrypted",
                              caption:
                                e.target.value === "custom"
                                  ? el.caption === "YaERP 专属码"
                                    ? ""
                                    : el.caption
                                  : el.caption || "YaERP 专属码",
                            }
                          : el,
                      true,
                    )
                  }
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800"
                >
                  <option value="encrypted">AES-256 加密专属码（仅本软件可扫）</option>
                  <option value="custom">自定义普通二维码</option>
                </select>
                {selectedEl.mode === "custom" ? (
                  <input
                    value={plainTextMode ? resolveTemplateText(selectedEl.value, ctx) : selectedEl.value}
                    onChange={(e) =>
                      updateElement(
                        selectedEl.id,
                        (el) => (el.type === "qrcode" ? { ...el, value: e.target.value } : el),
                        true,
                      )
                    }
                    placeholder="输入自定义二维码内容"
                    className="h-7 w-40 rounded-md border border-slate-200 bg-white px-2 font-mono text-xs"
                  />
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700">
                    <Lock className="h-3 w-3" />
                    自动绑定本单产品密文，外部软件无法读取
                  </span>
                )}
                <input
                  value={selectedEl.caption ?? ""}
                  onChange={(e) =>
                    updateElement(
                      selectedEl.id,
                      (el) => (el.type === "qrcode" ? { ...el, caption: e.target.value } : el),
                      true,
                    )
                  }
                  placeholder="底部小字说明"
                  className="h-7 w-28 rounded-md border border-slate-200 bg-white px-2 text-xs"
                />
                <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                  <input
                    type="checkbox"
                    checked={selectedEl.showCaption}
                    onChange={(e) =>
                      updateElement(
                        selectedEl.id,
                        (el) => (el.type === "qrcode" ? { ...el, showCaption: e.target.checked } : el),
                        true,
                      )
                    }
                  />
                  显示说明
                </label>
              </>
            )}

            {/* Common Element Actions */}
            <div className="ml-auto inline-flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => reorderSelected(1)}
                title="上移一层"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              >
                <MoveUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => reorderSelected(-1)}
                title="下移一层"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              >
                <MoveDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={duplicateSelected}
                title="复制元素"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] text-slate-700 hover:bg-slate-100"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
              <button
                type="button"
                onClick={deleteSelected}
                title="删除元素 (Delete)"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 text-[11px] font-medium text-rose-600 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除
              </button>
            </div>
          </>
        )}
      </div>

      {/* Main Interactive Paint Canvas Viewport */}
      <div
        ref={viewportRef}
        className="app-scroll relative flex min-h-0 flex-1 items-center justify-center overflow-auto p-6 sm:p-10"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            setSelectedId(null);
            setSelectedCell(null);
            setEditingTarget(null);
          }
        }}
      >
        {/* Outer Ruler + Canvas Container */}
        <div className="relative inline-block select-none">
          {/* Top MM Ruler */}
          <div
            className="mb-1 flex items-end justify-between font-mono text-[10px] text-slate-400"
            style={{ width: canvasWpx }}
          >
            <span>0 mm</span>
            <span className="font-semibold text-slate-500">
              {Math.round(scene.widthMM)} × {Math.round(scene.heightMM)} mm
            </span>
            <span>{Math.round(scene.widthMM)} mm</span>
          </div>

          {/* Interactive Label Sheet */}
          <div
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            style={{
              position: "relative",
              width: canvasWpx,
              height: canvasHpx,
              backgroundColor: scene.backgroundColor || "#ffffff",
              border:
                scene.borderStyle === "none" || scene.borderWidth <= 0
                  ? "1px solid #cbd5e1"
                  : `${scene.borderWidth * zoom}px ${scene.borderStyle} ${scene.borderColor}`,
              borderRadius: scene.borderRadiusMM * pxPerMM,
              boxShadow: "0 12px 32px -10px rgba(15,23,42,0.18), 0 0 0 1px rgba(15,23,42,0.06)",
              backgroundImage: showGrid
                ? `linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)`
                : undefined,
              backgroundSize: showGrid ? `${5 * pxPerMM}px ${5 * pxPerMM}px` : undefined,
              cursor: tool === "select" ? "default" : "crosshair",
              touchAction: "none",
              boxSizing: "border-box",
            }}
          >
            {scene.elements.map((el) => {
              const isSelected = el.id === selectedId;
              return (
                <InteractiveElement
                  key={el.id}
                  el={el}
                  ctx={ctx}
                  showBoundPreview={plainTextMode ? true : showBoundPreview}
                  plainTextMode={plainTextMode}
                  pxPerMM={pxPerMM}
                  zoom={zoom}
                  canvasW={scene.widthMM}
                  canvasH={scene.heightMM}
                  tool={tool}
                  isSelected={isSelected}
                  selectedCell={selectedCell?.elId === el.id ? selectedCell : null}
                  editingTarget={editingTarget}
                  onSelect={(cellCoords) => {
                    if (tool !== "select") return;
                    setSelectedId(el.id);
                    if (cellCoords) {
                      setSelectedCell({ elId: el.id, row: cellCoords.row, col: cellCoords.col });
                    } else {
                      setSelectedCell(null);
                    }
                  }}
                  onStartEdit={(target) => {
                    setTool("select");
                    setSelectedId(el.id);
                    if (target.kind === "cell") {
                      setSelectedCell({ elId: el.id, row: target.row, col: target.col });
                    }
                    setEditingTarget(target);
                  }}
                  onStopEdit={() => setEditingTarget(null)}
                  onStartDrag={(session) => setDrag(session)}
                  onUpdateElement={(updater) => updateElement(el.id, updater, true)}
                />
              );
            })}

            {/* Live Drawing Preview Overlay */}
            {drag?.kind === "draw" && (
              <svg
                viewBox={`0 0 ${scene.widthMM} ${scene.heightMM}`}
                className="pointer-events-none absolute inset-0 z-40 h-full w-full overflow-visible"
              >
                {drag.tool === "line" ? (
                  <line
                    x1={drag.startMMX}
                    y1={drag.startMMY}
                    x2={drag.currMMX}
                    y2={drag.currMMY}
                    stroke="#2F567E"
                    strokeWidth={0.6}
                    strokeDasharray="1.5 1"
                  />
                ) : (
                  <rect
                    x={Math.min(drag.startMMX, drag.currMMX)}
                    y={Math.min(drag.startMMY, drag.currMMY)}
                    width={Math.max(1, Math.abs(drag.currMMX - drag.startMMX))}
                    height={Math.max(1, Math.abs(drag.currMMY - drag.startMMY))}
                    fill="rgba(47,86,126,0.08)"
                    stroke="#2F567E"
                    strokeWidth={0.45}
                    strokeDasharray="1.5 1"
                  />
                )}
              </svg>
            )}

            {/* Direct Canvas Sheet Resize Handles (Right / Bottom / Bottom-Right — proportionally scales whole label!) */}
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDrag({
                  kind: "resize-canvas",
                  dir: "e",
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origW: scene.widthMM,
                  origH: scene.heightMM,
                  origScene: JSON.parse(JSON.stringify(scene)) as LabelSceneDoc,
                });
              }}
              title="拖动调整整张标签宽度（自动同步表格大小）"
              style={{ touchAction: "none" }}
              className="absolute -right-3 top-1/2 z-30 flex h-12 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center"
            >
              <span className="h-9 w-2.5 rounded-full border border-white bg-[#2F567E]/85 shadow hover:bg-[#2F567E]" />
            </div>
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDrag({
                  kind: "resize-canvas",
                  dir: "s",
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origW: scene.widthMM,
                  origH: scene.heightMM,
                  origScene: JSON.parse(JSON.stringify(scene)) as LabelSceneDoc,
                });
              }}
              title="拖动调整整张标签高度（自动同步表格大小）"
              style={{ touchAction: "none" }}
              className="absolute -bottom-3 left-1/2 z-30 flex h-6 w-12 -translate-x-1/2 cursor-ns-resize items-center justify-center"
            >
              <span className="h-2.5 w-9 rounded-full border border-white bg-[#2F567E]/85 shadow hover:bg-[#2F567E]" />
            </div>
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                setDrag({
                  kind: "resize-canvas",
                  dir: "se",
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origW: scene.widthMM,
                  origH: scene.heightMM,
                  origScene: JSON.parse(JSON.stringify(scene)) as LabelSceneDoc,
                });
              }}
              title="按住拖动同时缩放整张标签、表格与文字大小"
              style={{ touchAction: "none" }}
              className="absolute -bottom-4 -right-4 z-30 flex h-9 w-9 cursor-nwse-resize items-center justify-center"
            >
              <span className="h-5 w-5 rounded-full border-2 border-white bg-[#2F567E] shadow-md transition hover:scale-110" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ResizeHandles({
  el,
  onStartResize,
}: {
  el: Exclude<CanvasElement, CanvasLineElement>;
  onStartResize: (dir: HandleDir, e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  const handles: Array<{ dir: HandleDir; style: CSSProperties; cursor: string; isCorner: boolean }> = [
    { dir: "nw", style: { top: -12, left: -12 }, cursor: "nwse-resize", isCorner: true },
    { dir: "n", style: { top: -12, left: "50%", transform: "translateX(-50%)" }, cursor: "ns-resize", isCorner: false },
    { dir: "ne", style: { top: -12, right: -12 }, cursor: "nesw-resize", isCorner: true },
    { dir: "e", style: { top: "50%", right: -12, transform: "translateY(-50%)" }, cursor: "ew-resize", isCorner: false },
    { dir: "se", style: { bottom: -12, right: -12 }, cursor: "nwse-resize", isCorner: true },
    { dir: "s", style: { bottom: -12, left: "50%", transform: "translateX(-50%)" }, cursor: "ns-resize", isCorner: false },
    { dir: "sw", style: { bottom: -12, left: -12 }, cursor: "nesw-resize", isCorner: true },
    { dir: "w", style: { top: "50%", left: -12, transform: "translateY(-50%)" }, cursor: "ew-resize", isCorner: false },
  ];
  return (
    <>
      {handles.map((h) => (
        <div
          key={h.dir}
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartResize(h.dir, e);
          }}
          title={h.isCorner ? "拖动四角等比放大/缩小整个元素与字号" : "拖动边线调整宽或高"}
          style={{
            position: "absolute",
            width: 24,
            height: 24,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: h.cursor,
            zIndex: 35,
            touchAction: "none",
            ...h.style,
          }}
        >
          <span
            style={{
              width: h.isCorner ? 12 : 10,
              height: h.isCorner ? 12 : 10,
              borderRadius: h.isCorner ? 999 : 3,
              backgroundColor: h.isCorner ? "#2F567E" : "#ffffff",
              border: h.isCorner ? "2px solid #ffffff" : "2px solid #2F567E",
              boxShadow: "0 1px 4px rgba(15,23,42,0.28)",
            }}
          />
        </div>
      ))}
      <div
        className="pointer-events-none absolute -top-6 left-0 rounded bg-[#2F567E] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-white shadow"
      >
        {(el.w / 10).toFixed(1)}×{(el.h / 10).toFixed(1)}cm
      </div>
    </>
  );
}

function InteractiveElement({
  el,
  ctx,
  showBoundPreview,
  plainTextMode = false,
  pxPerMM,
  zoom,
  canvasW,
  canvasH,
  tool,
  isSelected,
  selectedCell,
  editingTarget,
  onSelect,
  onStartEdit,
  onStopEdit,
  onStartDrag,
  onUpdateElement,
}: {
  el: CanvasElement;
  ctx: LabelBindContext;
  showBoundPreview: boolean;
  plainTextMode?: boolean;
  pxPerMM: number;
  zoom: number;
  canvasW: number;
  canvasH: number;
  tool: CanvasTool;
  isSelected: boolean;
  selectedCell: { elId: string; row: number; col: number } | null;
  editingTarget:
    | { kind: "text"; elId: string }
    | { kind: "barcode"; elId: string }
    | { kind: "cell"; elId: string; row: number; col: number }
    | null;
  onSelect: (cell?: { row: number; col: number }) => void;
  onStartEdit: (
    target:
      | { kind: "text"; elId: string }
      | { kind: "barcode"; elId: string }
      | { kind: "cell"; elId: string; row: number; col: number },
  ) => void;
  onStopEdit: () => void;
  onStartDrag: (session: DragSession) => void;
  onUpdateElement: (updater: (el: CanvasElement) => CanvasElement) => void;
}) {
  const displayText = (raw: string) => (showBoundPreview ? resolveTemplateText(raw, ctx) : raw);
  const pointerEnabled = tool === "select";

  // --- LINE ELEMENT ---
  if (el.type === "line") {
    const dash =
      el.strokeStyle === "dashed"
        ? "4 2.5"
        : el.strokeStyle === "dotted"
          ? "1.2 1.8"
          : undefined;
    return (
      <>
        <svg
          viewBox={`0 0 ${canvasW} ${canvasH}`}
          className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
        >
          {/* Wide invisible hit target so clicking/dragging thin lines is effortless */}
          <line
            x1={el.x1}
            y1={el.y1}
            x2={el.x2}
            y2={el.y2}
            stroke="transparent"
            strokeWidth={3.5}
            style={{ pointerEvents: pointerEnabled ? "stroke" : "none", cursor: "move" }}
            onPointerDown={(e) => {
              if (!pointerEnabled) return;
              e.stopPropagation();
              onSelect();
              onStartDrag({
                kind: "move",
                elId: el.id,
                startClientX: e.clientX,
                startClientY: e.clientY,
                origEl: { ...el },
              });
            }}
          />
          <line
            x1={el.x1}
            y1={el.y1}
            x2={el.x2}
            y2={el.y2}
            stroke={isSelected ? "#2F567E" : el.strokeColor || "#000000"}
            strokeWidth={Math.max(0.25, el.strokeWidth * 0.28)}
            strokeDasharray={dash}
            strokeLinecap="square"
          />
        </svg>
        {isSelected && pointerEnabled && (
          <>
            {(["p1", "p2"] as const).map((end) => {
              const px = (end === "p1" ? el.x1 : el.x2) * pxPerMM;
              const py = (end === "p1" ? el.y1 : el.y2) * pxPerMM;
              return (
                <div
                  key={end}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onStartDrag({
                      kind: "resize-line",
                      elId: el.id,
                      end,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      orig: { x1: el.x1, y1: el.y1, x2: el.x2, y2: el.y2 },
                    });
                  }}
                  style={{
                    position: "absolute",
                    left: px - 5.5,
                    top: py - 5.5,
                    width: 11,
                    height: 11,
                    borderRadius: 9999,
                    backgroundColor: "#ffffff",
                    border: "2.5px solid #2F567E",
                    cursor: "grab",
                    zIndex: 40,
                    touchAction: "none",
                  }}
                  title="拖动端点改变直线位置与长度"
                />
              );
            })}
          </>
        )}
      </>
    );
  }

  const boxStyle: CSSProperties = {
    position: "absolute",
    left: el.x * pxPerMM,
    top: el.y * pxPerMM,
    width: el.w * pxPerMM,
    height: el.h * pxPerMM,
    boxSizing: "border-box",
    outline: isSelected ? "1.5px solid #2F567E" : undefined,
    outlineOffset: 1,
    zIndex: isSelected ? 25 : 10,
    pointerEvents: pointerEnabled ? "auto" : "none",
  };

  const startMove = (e: ReactPointerEvent) => {
    if (!pointerEnabled) return;
    e.stopPropagation();
    onSelect();
    onStartDrag({
      kind: "move",
      elId: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origEl: { ...el },
    });
  };

  const startResize = (dir: HandleDir, e: ReactPointerEvent<HTMLDivElement>) => {
    onStartDrag({
      kind: "resize-el",
      elId: el.id,
      dir,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig: { x: el.x, y: el.y, w: el.w, h: el.h },
      origEl: JSON.parse(JSON.stringify(el)) as CanvasElement,
    });
  };

  // --- RECT ELEMENT ---
  if (el.type === "rect") {
    return (
      <div
        style={{
          ...boxStyle,
          border: `${el.borderWidth * zoom}px ${el.borderStyle} ${el.borderColor}`,
          borderRadius: el.radiusMM * pxPerMM,
          backgroundColor: el.fillColor || "transparent",
          cursor: "move",
        }}
        onPointerDown={startMove}
      >
        {isSelected && <ResizeHandles el={el} onStartResize={startResize} />}
      </div>
    );
  }

  // --- TEXT ELEMENT ---
  if (el.type === "text") {
    const isEditing = editingTarget?.kind === "text" && editingTarget.elId === el.id;
    const alignItems = el.vAlign === "top" ? "flex-start" : el.vAlign === "bottom" ? "flex-end" : "center";
    const justifyContent = el.align === "left" ? "flex-start" : el.align === "right" ? "flex-end" : "center";
    return (
      <div
        style={{
          ...boxStyle,
          display: "flex",
          alignItems,
          justifyContent,
          textAlign: el.align,
          fontFamily: resolveCanvasFontCSS(el.fontFamily),
          fontSize: `${el.fontSizePt * zoom}pt`,
          fontWeight: el.bold ? 700 : 400,
          color: el.color || "#000000",
          backgroundColor: el.bgColor || "transparent",
          padding: `${0.5 * pxPerMM}px ${1 * pxPerMM}px`,
          lineHeight: 1.24,
          cursor: isEditing ? "text" : "move",
        }}
        onPointerDown={(e) => {
          if (isEditing) {
            e.stopPropagation();
            return;
          }
          startMove(e);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onStartEdit({ kind: "text", elId: el.id });
        }}
      >
        {isEditing ? (
          <textarea
            autoFocus
            value={plainTextMode ? displayText(el.text) : el.text}
            onChange={(e) =>
              onUpdateElement((cur) => (cur.type === "text" ? { ...cur, text: e.target.value } : cur))
            }
            onBlur={onStopEdit}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                onStopEdit();
              } else if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                onStopEdit();
              }
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="h-full w-full resize-none bg-sky-50/80 text-inherit outline-none ring-1 ring-[#2F567E]"
            style={{ textAlign: el.align, fontFamily: "inherit", fontSize: "inherit", fontWeight: "inherit" }}
          />
        ) : (
          <div className="w-full whitespace-pre-wrap break-words">{displayText(el.text) || "双击输入文字"}</div>
        )}
        {isSelected && !isEditing && <ResizeHandles el={el} onStartResize={startResize} />}
      </div>
    );
  }

  // --- BARCODE ELEMENT ---
  if (el.type === "barcode") {
    const isEditing = editingTarget?.kind === "barcode" && editingTarget.elId === el.id;
    const resolved = displayText(el.value);
    return (
      <div
        style={{
          ...boxStyle,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          cursor: isEditing ? "text" : "move",
        }}
        onPointerDown={(e) => {
          if (isEditing) {
            e.stopPropagation();
            return;
          }
          startMove(e);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onStartEdit({ kind: "barcode", elId: el.id });
        }}
      >
        <div className="min-h-0 flex-1 w-full">
          <BarcodeSVG value={resolved} color={el.color || "#000000"} />
        </div>
        {isEditing ? (
          <input
            autoFocus
            value={plainTextMode ? resolved : el.value}
            onChange={(e) =>
              onUpdateElement((cur) => (cur.type === "barcode" ? { ...cur, value: e.target.value } : cur))
            }
            onBlur={onStopEdit}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") onStopEdit();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="mt-0.5 w-full rounded border border-[#2F567E] bg-white px-1 text-center font-mono text-xs text-slate-900 outline-none"
          />
        ) : (
          el.showText && (
            <div
              style={{
                textAlign: "center",
                fontFamily: 'ui-monospace, "Courier New", monospace',
                fontSize: `${(el.fontSizePt || 8) * zoom}pt`,
                fontWeight: 700,
                color: el.color || "#000000",
                lineHeight: 1.15,
                marginTop: 2,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {resolved}
            </div>
          )
        )}
        {isSelected && !isEditing && <ResizeHandles el={el} onStartResize={startResize} />}
      </div>
    );
  }

  // --- ENCRYPTED / CUSTOM QR CODE ELEMENT ---
  if (el.type === "qrcode") {
    const payload = resolveQRCodePayload(el, ctx);
    const caption = (el.caption ?? (el.mode === "encrypted" ? "YaERP 专属码" : "")).trim();
    return (
      <div
        style={{
          ...boxStyle,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#ffffff",
          cursor: "move",
        }}
        onPointerDown={startMove}
        title={
          el.mode === "encrypted"
            ? "AES-256 加密二维码（仅 YaERP App / 网页端扫码可解码产品与订单详情）"
            : "自定义二维码"
        }
      >
        <div className="flex min-h-0 w-full flex-1 items-center justify-center">
          <QRCodeSVG value={payload} color={el.color || "#000000"} />
        </div>
        {el.showCaption && caption && (
          <div
            style={{
              textAlign: "center",
              fontFamily: '"Microsoft YaHei", "PingFang SC", Arial, sans-serif',
              fontSize: `${6.5 * zoom}pt`,
              fontWeight: 700,
              color: el.color || "#000000",
              lineHeight: 1.1,
              marginTop: 1,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              width: "100%",
            }}
          >
            {caption}
          </div>
        )}
        {el.mode === "encrypted" && isSelected && (
          <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-semibold text-white shadow">
            AES-256 加密 · 仅本软件可扫
          </div>
        )}
        {isSelected && <ResizeHandles el={el} onStartResize={startResize} />}
      </div>
    );
  }

  // --- INTERACTIVE TABLE ELEMENT (Direct col-resize, row-resize & double-click cell editing!) ---
  const covered = computeTableCoverage(el);
  const cols = normalizeFractions(el.colWidths);
  const rows = normalizeFractions(el.rowHeights);
  const bWidth = Math.max(0.6, (el.borderWidth || 1.4) * zoom);
  const bCSS = `${bWidth}px ${el.borderStyle || "solid"} ${el.borderColor || "#000000"}`;

  // Cumulative percentages for internal divider drag bars
  const colPositions: number[] = [];
  let accC = 0;
  for (let i = 0; i < cols.length - 1; i += 1) {
    accC += cols[i];
    colPositions.push(accC * 100);
  }
  const rowPositions: number[] = [];
  let accR = 0;
  for (let i = 0; i < rows.length - 1; i += 1) {
    accR += rows[i];
    rowPositions.push(accR * 100);
  }

  return (
    <div style={boxStyle}>
      {/* Drag bar above table to easily move the entire table */}
      {isSelected && pointerEnabled && (
        <div
          onPointerDown={startMove}
          title="拖动移动整个表格"
          className="absolute -top-5 right-0 z-30 flex cursor-move items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-medium text-white shadow"
        >
          拖动表格
        </div>
      )}

      <table
        style={{
          width: "100%",
          height: "100%",
          borderCollapse: "collapse",
          tableLayout: "fixed",
          border: bCSS,
        }}
      >
        <colgroup>
          {cols.map((f, ci) => (
            <col key={ci} style={{ width: `${(f * 100).toFixed(4)}%` }} />
          ))}
        </colgroup>
        <tbody>
          {rows.map((rf, ri) => (
            <tr key={ri} style={{ height: `${(rf * 100).toFixed(4)}%` }}>
              {cols.map((_, ci) => {
                const k = cellKey(ri, ci);
                if (covered.has(k)) return null;
                const cell = el.cells[k] || { text: "" };
                const cs = Math.max(1, Math.min(cols.length - ci, cell.colSpan || 1));
                const rs = Math.max(1, Math.min(rows.length - ri, cell.rowSpan || 1));
                const isCellSelected = selectedCell?.row === ri && selectedCell?.col === ci;
                const isCellEditing =
                  editingTarget?.kind === "cell" &&
                  editingTarget.elId === el.id &&
                  editingTarget.row === ri &&
                  editingTarget.col === ci;

                return (
                  <td
                    key={k}
                    colSpan={cs > 1 ? cs : undefined}
                    rowSpan={rs > 1 ? rs : undefined}
                    onPointerDown={(e) => {
                      if (!pointerEnabled) return;
                      e.stopPropagation();
                      if (isCellEditing) return;
                      onSelect({ row: ri, col: ci });
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onStartEdit({ kind: "cell", elId: el.id, row: ri, col: ci });
                    }}
                    style={{
                      position: "relative",
                      border: bCSS,
                      padding: `${0.8 * pxPerMM}px ${1.2 * pxPerMM}px`,
                      fontFamily: resolveCanvasFontCSS(cell.fontFamily || "yahei"),
                      fontSize: `${(cell.fontSizePt || 10) * zoom}pt`,
                      fontWeight: cell.bold ? 700 : 400,
                      textAlign: cell.align || "center",
                      verticalAlign: cell.vAlign || "middle",
                      color: cell.color || "#000000",
                      backgroundColor: isCellSelected
                        ? "rgba(47, 86, 126, 0.08)"
                        : cell.bgColor || "transparent",
                      boxShadow: isCellSelected ? "inset 0 0 0 1.5px #2F567E" : undefined,
                      lineHeight: 1.22,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      overflow: "hidden",
                      cursor: isCellEditing ? "text" : "pointer",
                    }}
                  >
                    {isCellEditing ? (
                      <textarea
                        autoFocus
                        value={plainTextMode ? displayText(cell.text) : cell.text}
                        onChange={(e) => {
                          const val = e.target.value;
                          onUpdateElement((cur) => {
                            if (cur.type !== "table") return cur;
                            return {
                              ...cur,
                              cells: {
                                ...cur.cells,
                                [k]: { ...(cur.cells[k] || { text: "" }), text: val },
                              },
                            };
                          });
                        }}
                        onBlur={onStopEdit}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === "Escape") {
                            e.preventDefault();
                            onStopEdit();
                          } else if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            onStopEdit();
                          }
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className="h-full min-h-[1.4em] w-full resize-none bg-white/95 text-inherit outline-none"
                        style={{
                          textAlign: cell.align || "center",
                          fontFamily: "inherit",
                          fontSize: "inherit",
                          fontWeight: "inherit",
                          lineHeight: 1.22,
                        }}
                      />
                    ) : (
                      displayText(cell.text)
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {/* Direct Column Divider Drag Bars (drag left/right to resize columns!) */}
      {pointerEnabled &&
        colPositions.map((pct, colIdx) => (
          <div
            key={`col-div-${colIdx}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect();
              onStartDrag({
                kind: "resize-col",
                elId: el.id,
                colIndex: colIdx,
                startClientX: e.clientX,
                origColWidths: [...cols],
                tableWMM: el.w,
              });
            }}
            title="左右拖动调整列宽"
            style={{
              position: "absolute",
              left: `calc(${pct}% - 4px)`,
              top: 0,
              bottom: 0,
              width: 8,
              cursor: "col-resize",
              zIndex: 28,
              touchAction: "none",
            }}
            className="group"
          >
            <div className="mx-auto h-full w-0.5 bg-transparent transition group-hover:bg-[#2F567E]" />
          </div>
        ))}

      {/* Direct Row Divider Drag Bars (drag up/down to resize row heights!) */}
      {pointerEnabled &&
        rowPositions.map((pct, rowIdx) => (
          <div
            key={`row-div-${rowIdx}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect();
              onStartDrag({
                kind: "resize-row",
                elId: el.id,
                rowIndex: rowIdx,
                startClientY: e.clientY,
                origRowHeights: [...rows],
                tableHMM: el.h,
              });
            }}
            title="上下拖动调整行高"
            style={{
              position: "absolute",
              top: `calc(${pct}% - 4px)`,
              left: 0,
              right: 0,
              height: 8,
              cursor: "row-resize",
              zIndex: 28,
              touchAction: "none",
            }}
            className="group"
          >
            <div className="my-auto h-0.5 w-full bg-transparent transition group-hover:bg-[#2F567E]" />
          </div>
        ))}

      {isSelected && <ResizeHandles el={el} onStartResize={startResize} />}
    </div>
  );
}
