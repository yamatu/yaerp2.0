"use client";

import { useState, useRef, useEffect } from "react";
import {
  A4_GRID_PRESETS,
  CANVAS_FONT_OPTIONS,
  DEFAULT_A4_LAYOUT,
  DYNAMIC_PLACEHOLDERS,
  adjustAllSceneFonts,
  cellKey,
  computeA4SizeForGrid,
  computeTableCoverage,
  normalizeFractions,
  resizeSceneProportionally,
  resolveCanvasFontCSS,
  expandLabelRows,
  buildPhotoPackingPreset,
  type CanvasTableCell,
  type CanvasTableElement,
  type LabelBindContext,
  type LabelSceneDoc,
} from "./labelCanvasModel";
import { VisualLabelStaticRenderer } from "./VisualLabelEditor";

type Props = {
  scene: LabelSceneDoc;
  table: CanvasTableElement;
  ctx: LabelBindContext;
  onChange: (doc: LabelSceneDoc) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  index: number;
  count: number;
  onIndex: (n: number) => void;
};

const control =
  "h-9 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 hover:border-sky-400 disabled:opacity-40";
const columnName = (n: number): string =>
  (n >= 26 ? columnName(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + (n % 26));

function Measure({
  label,
  value,
  change,
  min = 15,
  max = 420,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <label className="inline-flex items-center gap-1 text-xs text-slate-600">
      {label}
      <input
        key={value}
        type="number"
        min={min}
        max={max}
        step="any"
        defaultValue={Number(value.toFixed(2))}
        className={control + " w-[4.5rem]"}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const n = e.target.valueAsNumber;
          if (Number.isFinite(n) && n >= min && n <= max) change(n);
          else e.target.value = String(value);
        }}
      />
    </label>
  );
}

export function CartonSheetEditor({
  scene,
  table,
  ctx,
  onChange,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  index,
  count,
  onIndex,
}: Props) {
  const [[row, col], select] = useState([0, 1]);
  const viewport = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(320);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => setAvailable(entries[0].contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const covered = computeTableCoverage(table);
  const rows = table.rowHeights.length,
    cols = table.colWidths.length;
  const r = Math.min(row, rows - 1),
    c = Math.min(col, cols - 1);
  const key = cellKey(r, c);
  const active = table.cells[key] || { text: "" };
  const patch = (change: Partial<CanvasTableElement>) =>
    onChange({ ...scene, elements: [{ ...table, ...change }] });
  const edit = (change: Partial<CanvasTableCell>, k = key) =>
    patch({ cells: { ...table.cells, [k]: { ...(table.cells[k] || { text: "" }), ...change } } });
  const resize = (widthMM: number, heightMM: number) => {
    onChange(resizeSceneProportionally(scene, widthMM, heightMM, { scaleFonts: true }));
  };
  const resizeBand = (sizes: number[], i: number, pct: number) => {
    const old = sizes[i];
    if (sizes.length === 1 || old >= 1) return sizes;
    return normalizeFractions(sizes.map((v, j) => (j === i ? pct / 100 : (v * (1 - pct / 100)) / (1 - old))));
  };
  const removeLast = (axis: "row" | "col") => {
    const cells: CanvasTableElement["cells"] = {};
    Object.entries(table.cells).forEach(([k, cell]) => {
      const [y, x] = k.split(":").map(Number);
      if (axis === "row" ? y < rows - 1 : x < cols - 1)
        cells[k] = {
          ...cell,
          colSpan: Math.min(cell.colSpan || 1, cols - x - Number(axis === "col")),
          rowSpan: Math.min(cell.rowSpan || 1, rows - y - Number(axis === "row")),
        };
    });
    select([0, 0]);
    patch(
      axis === "row"
        ? {
            cells,
            rowHeights: normalizeFractions(table.rowHeights.slice(0, -1)),
            autoBindItems: table.autoBindItems && rows - 1 > (table.dataStartRow ?? 2),
          }
        : { cells, colWidths: normalizeFractions(table.colWidths.slice(0, -1)) },
    );
  };
  const scale = Math.min(
    1.6,
    (available - 2) / ((scene.widthMM * 96) / 25.4),
    280 / ((scene.heightMM * 96) / 25.4),
  );
  const move = (y: number, x: number) => {
    const next = document.getElementById("carton-" + cellKey(y, x));
    if (next instanceof HTMLInputElement) {
      next.focus();
      next.select();
    }
  };
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-slate-100 text-slate-800">
      <div className="flex flex-wrap items-center gap-2 border-b bg-white p-2">
        <strong className="text-xs">A4 快捷大小</strong>
        <select
          className={control}
          aria-label="A4 一页排几张"
          value=""
          onChange={(e) => {
            const found = A4_GRID_PRESETS.find((p) => p.key === e.target.value);
            if (!found) return;
            const { widthMM, heightMM } = computeA4SizeForGrid(
              found.cols,
              found.rows,
              scene.a4Layout || DEFAULT_A4_LAYOUT,
            );
            resize(widthMM, heightMM);
          }}
        >
          <option value="">按 A4 每页张数选大小...</option>
          {A4_GRID_PRESETS.map((p) => (
            <option key={p.key} value={p.key}>
              A4 {p.label}（{p.sub}）
            </option>
          ))}
        </select>
        <button className={control} onClick={() => resize(scene.widthMM * 0.9, scene.heightMM * 0.9)}>
          整体缩小
        </button>
        <button className={control} onClick={() => resize(scene.widthMM * 1.1, scene.heightMM * 1.1)}>
          整体放大
        </button>
        <button className={control + " font-bold"} onClick={() => onChange(adjustAllSceneFonts(scene, -1))}>
          整表 A-
        </button>
        <button className={control + " font-bold"} onClick={() => onChange(adjustAllSceneFonts(scene, 1))}>
          整表 A+
        </button>
        <Measure label="宽" value={scene.widthMM} change={(n) => resize(n, scene.heightMM)} />
        <Measure label="高" value={scene.heightMM} change={(n) => resize(scene.widthMM, n)} />
        <button className={control} disabled={!canUndo} onClick={onUndo}>
          撤销
        </button>
        <button className={control} disabled={!canRedo} onClick={onRedo}>
          重做
        </button>
        <button
          className={control}
          onClick={() => {
            select([0, 1]);
            onChange(buildPhotoPackingPreset());
          }}
        >
          恢复标准箱贴
        </button>
      </div>
      <div className="grid gap-4 p-3 xl:grid-cols-[minmax(0,1fr)_390px]">
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              className={control}
              aria-label="字体"
              value={active.fontFamily || "yahei"}
              onChange={(e) => edit({ fontFamily: e.target.value as CanvasTableCell["fontFamily"] })}
            >
              {CANVAS_FONT_OPTIONS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
            <Measure
              label="字号"
              min={5}
              max={96}
              value={active.fontSizePt || 10}
              change={(n) => edit({ fontSizePt: n })}
            />
            <button
              className={control + " font-bold"}
              aria-pressed={!!active.bold}
              onClick={() => edit({ bold: !active.bold })}
            >
              {active.bold ? "取消加粗" : "加粗"}
            </button>
            <select
              className={control}
              aria-label="对齐"
              value={active.align || "center"}
              onChange={(e) => edit({ align: e.target.value as CanvasTableCell["align"] })}
            >
              <option value="left">左对齐</option>
              <option value="center">居中</option>
              <option value="right">右对齐</option>
            </select>
            <button
              className={control}
              disabled={
                (active.colSpan || 1) <= 1 &&
                (c + 1 >= cols || covered.has(cellKey(r, c + 1)) || !!table.cells[cellKey(r, c + 1)]?.text)
              }
              onClick={() => edit({ colSpan: (active.colSpan || 1) > 1 ? 1 : 2 })}
            >
              {(active.colSpan || 1) > 1 ? "取消合并" : "向右合并空格"}
            </button>
          </div>
          <div className="my-3 flex flex-wrap gap-1.5 text-sm">
            <span className="rounded bg-slate-100 px-3 py-2 font-mono">
              {columnName(c)}
              {r + 1}
            </span>
            <input
              value={active.text}
              aria-label="单元格内容"
              className="h-9 min-w-24 flex-1 rounded border border-slate-200 px-2 font-mono"
              onChange={(e) => edit({ text: e.target.value })}
            />
            <select
              className={control}
              value=""
              aria-label="插入订单字段"
              onChange={(e) => edit({ text: active.text + e.target.value })}
            >
              <option value="">插入字段</option>
              {[{ token: "{{index}}", label: "行号" }, ...DYNAMIC_PLACEHOLDERS].map((p) => (
                <option key={p.token} value={p.token}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="overflow-auto">
            <table
              className="w-full table-fixed border-collapse text-sm"
              style={{ minWidth: Math.max(510, cols * 107) }}
            >
              <colgroup>
                <col style={{ width: 32 }} />
                {table.colWidths.map((w, x) => (
                  <col key={x} style={{ width: w * 94 + "%" }} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th />
                  {table.colWidths.map((_, x) => (
                    <th className="border border-slate-200 bg-slate-50 py-1 text-xs text-slate-500" key={x}>
                      {columnName(x)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rowHeights.map((h, y) => (
                  <tr key={y}>
                    <th className="border border-slate-200 bg-slate-50 text-xs text-slate-500">{y + 1}</th>
                    {table.colWidths.map((_, x) => {
                      const k = cellKey(y, x);
                      if (covered.has(k)) return null;
                      const cell = table.cells[k] || { text: "" };
                      return (
                        <td
                          key={k}
                          colSpan={cell.colSpan}
                          rowSpan={cell.rowSpan}
                          className={
                            "border border-slate-300 p-0 " +
                            (key === k ? "bg-sky-50 outline-2 -outline-offset-2 outline-sky-600" : "")
                          }
                        >
                          <input
                            id={"carton-" + k}
                            aria-label={columnName(x) + (y + 1)}
                            value={cell.text}
                            className="w-full min-w-0 bg-transparent px-1 outline-none"
                            style={{
                              height: Math.max(44, 190 * h),
                              fontFamily: resolveCanvasFontCSS(cell.fontFamily),
                              fontWeight: cell.bold ? 700 : 400,
                              textAlign: cell.align || "center",
                            }}
                            onFocus={() => select([y, x])}
                            onChange={(e) => edit({ text: e.target.value }, k)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing) return;
                              if (e.key === "Enter") {
                                e.preventDefault();
                                move(y + (e.shiftKey ? -1 : 1), x);
                              }
                              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                                e.preventDefault();
                                move(y + (e.key === "ArrowDown" ? 1 : -1), x);
                              }
                            }}
                            onPaste={(e) => {
                              const text = e.clipboardData.getData("text/plain");
                              if (!/[\t\n]/.test(text)) return;
                              e.preventDefault();
                              const cells = { ...table.cells };
                              text
                                .replace(/\r/g, "")
                                .trimEnd()
                                .split("\n")
                                .forEach((line, dy) =>
                                  line.split("\t").forEach((text, dx) => {
                                    const k = cellKey(y + dy, x + dx);
                                    if (y + dy < rows && x + dx < cols && !covered.has(k))
                                      cells[k] = { ...cells[k], text };
                                  }),
                                );
                              patch({ cells });
                            }}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <button
              className={control}
              disabled={rows >= 50}
              onClick={() => patch({ rowHeights: normalizeFractions([...table.rowHeights, 1 / rows]) })}
            >
              ＋行
            </button>
            <button
              className={control}
              disabled={cols >= 20}
              onClick={() => patch({ colWidths: normalizeFractions([...table.colWidths, 1 / cols]) })}
            >
              ＋列
            </button>
            <button className={control} disabled={rows <= 1} onClick={() => removeLast("row")}>
              删末行
            </button>
            <button className={control} disabled={cols <= 1} onClick={() => removeLast("col")}>
              删末列
            </button>
            <Measure
              label="行高 %"
              min={1}
              max={98}
              value={table.rowHeights[r] * 100}
              change={(n) => patch({ rowHeights: resizeBand(table.rowHeights, r, n) })}
            />
            <Measure
              label="列宽 %"
              min={1}
              max={98}
              value={table.colWidths[c] * 100}
              change={(n) => patch({ colWidths: resizeBand(table.colWidths, c, n) })}
            />
          </div>
          {table.id === "carton-grid" && (
            <label className="mt-3 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!!table.autoBindItems}
                onChange={(e) =>
                  patch({ autoBindItems: e.target.checked, dataStartRow: Math.min(2, rows - 1) })
                }
              />
              按箱内型号重复第 {Math.min(3, rows)} 行，放不下时分张打印
            </label>
          )}
          <p className="mt-2 text-xs leading-5 text-slate-500">
            直接改格子或粘贴 Excel 区域。双花括号里的字段会替换为订单数据，改成固定文字后将用于所有选中标签。
          </p>
        </div>
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
          <div className="mb-4 flex items-center justify-between text-sm font-semibold">
            打印预览
            <div className="flex items-center gap-2">
              <button disabled={!index} className={control} onClick={() => onIndex(index - 1)}>
                上一张
              </button>
              {count ? index + 1 : 0} / {count}
              <button disabled={index >= count - 1} className={control} onClick={() => onIndex(index + 1)}>
                下一张
              </button>
            </div>
          </div>
          <div ref={viewport} className="flex justify-center overflow-hidden bg-slate-100 py-5">
            {count ? (
              <div
                className="bg-white shadow-sm"
                style={{ width: scene.widthMM * scale + "mm", height: scene.heightMM * scale + "mm" }}
              >
                <VisualLabelStaticRenderer scene={expandLabelRows(scene, ctx)} ctx={ctx} scale={scale} />
              </div>
            ) : (
              <span className="text-xs text-slate-500">没有可打印的产品，请检查批量设置</span>
            )}
          </div>
          <p className="mt-2 text-center text-xs text-slate-500">
            {scene.widthMM} × {scene.heightMM} mm · 打印时选择实际大小
          </p>
        </div>
      </div>
    </div>
  );
}
