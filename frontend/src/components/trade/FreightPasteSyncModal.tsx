"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Loader2,
  RefreshCw,
  Truck,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { amountValue, sanitizeTypedNumber } from "@/lib/tradeNumbers";
import type {
  TradeFreightPasteApplyResult,
  TradeFreightPastePreview,
  TradeFreightPasteRow,
} from "@/types";

type RowDraft = {
  selected: boolean;
  orderId: number;
  freight: string;
  notes: string;
  trackingNo: string;
};

type FilterTab = "all" | "ready" | "attention" | "same";

const STAGE_LABEL: Record<string, string> = {
  inquiry: "询价",
  supplier_quote: "供应商询价",
  quotation: "报价议价",
  purchase: "采购执行",
  receiving: "到货清点",
  inspection: "验货质检",
  packing: "打包装箱",
  forwarder: "发往货代",
  shipment: "国际发货",
  completed: "已完成",
  cancelled: "已取消",
};

function formatCNY(amount: number, currency = "CNY") {
  const sym = currency.toUpperCase() === "CNY" ? "¥" : `${currency.toUpperCase()} `;
  return `${sym}${amount.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function buildDrafts(
  rows: TradeFreightPasteRow[],
  onlyFillEmpty: boolean,
): Record<number, RowDraft> {
  const drafts: Record<number, RowDraft> = {};
  for (const row of rows) {
    const canAutoSelect =
      row.match_status === "matched" &&
      row.actual_freight_amount > 0 &&
      !row.already_same &&
      (!onlyFillEmpty || !row.has_existing_freight);
    drafts[row.row_number] = {
      selected: canAutoSelect,
      orderId: row.matched_order_id || 0,
      freight: row.actual_freight_amount > 0 ? String(row.actual_freight_amount) : "",
      notes: row.actual_freight_notes || "",
      trackingNo: row.tracking_no || "",
    };
  }
  return drafts;
}

export function FreightPasteSyncModal({
  onClose,
  onSynced,
}: {
  onClose: () => void;
  onSynced: () => void | Promise<void>;
}) {
  const [text, setText] = useState("");
  const [currency, setCurrency] = useState<"CNY" | "USD">("CNY");
  const [onlyFillEmpty, setOnlyFillEmpty] = useState(true);
  const [updateTracking, setUpdateTracking] = useState(true);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<TradeFreightPastePreview | null>(null);
  const [drafts, setDrafts] = useState<Record<number, RowDraft>>({});
  const [filterTab, setFilterTab] = useState<FilterTab>("all");
  const [result, setResult] = useState<TradeFreightPasteApplyResult | null>(null);
  const busy = loading || applying;

  const runPreview = async (
    rawText: string,
    opts?: { onlyEmpty?: boolean; fillTracking?: boolean; cur?: "CNY" | "USD" },
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setError("请先从 Excel / WPS 复制需要同步的行，或粘贴「型号 + 运费」后点击匹配");
      return;
    }
    const nextOnlyEmpty = opts?.onlyEmpty ?? onlyFillEmpty;
    const nextUpdateTracking = opts?.fillTracking ?? updateTracking;
    const nextCurrency = opts?.cur ?? currency;

    setLoading(true);
    setError("");
    setResult(null);
    try {
      const resp = await api.post<TradeFreightPastePreview>(
        "/trade/freight-paste/preview",
        {
          text: trimmed,
          default_currency: nextCurrency,
          only_fill_empty: nextOnlyEmpty,
          update_tracking: nextUpdateTracking,
        },
      );
      if (resp.code !== 0 || !resp.data) {
        throw new Error(resp.message || "解析匹配失败");
      }
      setPreview(resp.data);
      setDrafts(buildDrafts(resp.data.rows || [], nextOnlyEmpty));
      setFilterTab("all");
    } catch (err) {
      setError(err instanceof Error ? err.message : "解析匹配失败");
    } finally {
      setLoading(false);
    }
  };

  const updateDraft = (rowNumber: number, patch: Partial<RowDraft>) => {
    setDrafts((prev) => {
      const curr = prev[rowNumber];
      if (!curr) return prev;
      return { ...prev, [rowNumber]: { ...curr, ...patch } };
    });
  };

  const handleCandidateChange = (row: TradeFreightPasteRow, nextOrderId: number) => {
    const candidate = row.candidates.find((c) => c.order_id === nextOrderId);
    updateDraft(row.row_number, {
      orderId: nextOrderId,
      selected:
        nextOrderId > 0 &&
        amountValue(drafts[row.row_number]?.freight || "") > 0 &&
        (!onlyFillEmpty || (candidate?.current_freight_amount || 0) <= 0),
    });
  };

  const handleOnlyFillEmptyToggle = (checked: boolean) => {
    setOnlyFillEmpty(checked);
    if (!preview) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const row of preview.rows) {
        const d = next[row.row_number];
        if (!d) continue;
        const candidate = row.candidates.find((c) => c.order_id === d.orderId);
        const existingFreight = candidate
          ? candidate.current_freight_amount
          : row.current_freight_amount;
        if (checked && existingFreight > 0) {
          next[row.row_number] = { ...d, selected: false };
        } else if (
          !checked &&
          row.match_status === "matched" &&
          !row.already_same &&
          amountValue(d.freight) > 0
        ) {
          next[row.row_number] = { ...d, selected: true };
        }
      }
      return next;
    });
  };

  const selectableRows = useMemo(() => {
    if (!preview) return [];
    return preview.rows.filter((row) => {
      if (row.match_status === "cancelled_order" || row.match_status === "unmatched") {
        return false;
      }
      const d = drafts[row.row_number];
      return Boolean(d && d.orderId > 0 && amountValue(d.freight) > 0);
    });
  }, [preview, drafts]);

  const selectedRows = useMemo(
    () => selectableRows.filter((row) => drafts[row.row_number]?.selected),
    [selectableRows, drafts],
  );

  const selectedTotal = useMemo(
    () =>
      selectedRows.reduce(
        (sum, row) => sum + amountValue(drafts[row.row_number]?.freight || ""),
        0,
      ),
    [selectedRows, drafts],
  );

  const visibleRows = useMemo(() => {
    if (!preview) return [];
    return preview.rows.filter((row) => {
      if (filterTab === "ready") {
        return Boolean(drafts[row.row_number]?.selected);
      }
      if (filterTab === "attention") {
        return (
          row.match_status === "ambiguous" ||
          row.match_status === "unmatched" ||
          row.match_status === "cancelled_order" ||
          row.match_status === "invalid"
        );
      }
      if (filterTab === "same") {
        return row.already_same;
      }
      return true;
    });
  }, [preview, filterTab, drafts]);

  const resultByRow = useMemo(() => {
    const map: Record<number, TradeFreightPasteApplyResult["results"][number]> = {};
    for (const r of result?.results || []) {
      map[r.row_number] = r;
    }
    return map;
  }, [result]);

  const handleApply = async () => {
    if (!preview || selectedRows.length === 0) return;
    setApplying(true);
    setError("");
    try {
      const items = selectedRows.map((row) => {
        const d = drafts[row.row_number];
        return {
          row_number: row.row_number,
          order_id: d.orderId,
          actual_freight_amount: amountValue(d.freight),
          actual_freight_currency: currency,
          actual_freight_to_cny_rate: currency === "CNY" ? 1 : 0,
          actual_freight_notes: d.notes.trim(),
          tracking_no: d.trackingNo.trim(),
          update_tracking: updateTracking,
          only_fill_empty: onlyFillEmpty,
        };
      });
      const resp = await api.post<TradeFreightPasteApplyResult>(
        "/trade/freight-paste/apply",
        { items },
      );
      if (resp.code !== 0 || !resp.data) {
        throw new Error(resp.message || "同步运费失败");
      }
      setResult(resp.data);
      if (resp.data.updated > 0) {
        await onSynced();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "同步运费失败");
    } finally {
      setApplying(false);
    }
  };

  const toggleSelectAllReady = (checked: boolean) => {
    if (!preview) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const row of preview.rows) {
        const d = next[row.row_number];
        if (!d) continue;
        if (!checked) {
          next[row.row_number] = { ...d, selected: false };
          continue;
        }
        if (
          (row.match_status === "matched" || row.match_status === "ambiguous") &&
          d.orderId > 0 &&
          amountValue(d.freight) > 0 &&
          !row.already_same
        ) {
          const cand = row.candidates.find((c) => c.order_id === d.orderId);
          const curAmt = cand ? cand.current_freight_amount : row.current_freight_amount;
          if (!onlyFillEmpty || curAmt <= 0) {
            next[row.row_number] = { ...d, selected: true };
          }
        }
      }
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-5">
      <div className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:max-h-[92vh] sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-2.5 border-b border-slate-100 px-4 py-3 sm:gap-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-200/70">
              <Truck className="h-4.5 w-4.5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">
                粘贴自动匹配国内货代运费
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                无需上传 Excel 表格、绝不新建重复订单；直接复制「外贸工作表」整行，或粘贴「型号 + 运费」即可精准匹配并同步。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Paste box */}
          <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <ClipboardPaste className="h-3.5 w-3.5 text-teal-600" />
                <span>从 Excel / WPS 直接 Ctrl+C 复制后粘贴到下方（支持含表头或无表头）</span>
              </label>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <span className="rounded-md bg-white px-2 py-0.5 ring-1 ring-slate-200">
                  格式1：外贸工作表（如 6月份）整行
                </span>
                <span className="rounded-md bg-white px-2 py-0.5 ring-1 ring-slate-200">
                  格式2：型号 + 运费（+ 备注）
                </span>
                <span className="rounded-md bg-white px-2 py-0.5 ring-1 ring-slate-200">
                  格式3：运单号 / 业务单号 + 运费
                </span>
              </div>
            </div>

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                // Auto-match right away when pasting into an empty box for instant 1-step UX
                if (!text.trim()) {
                  const pasted = e.clipboardData?.getData("text") || "";
                  if (pasted.trim()) {
                    setTimeout(() => {
                      void runPreview(pasted);
                    }, 30);
                  }
                }
              }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void runPreview(text);
                }
              }}
              rows={preview ? 3 : 6}
              disabled={busy}
              placeholder={
                "示例 1（直接从 Excel/WPS 复制「6月份」整行，含换行地址也能自动识别）：\n" +
                "11\t美国CORNING...\t20261204\tR32ENCPU\t5\t7466\t...\t1ZC80H586639796001\t760\n\n" +
                "示例 2（只复制型号和国内货代运费）：\n" +
                "R32ENCPU\t760\n" +
                "PFXGP4601TAD\t1530\t电池罚款\n" +
                "1ZC80H580433982230\t1210"
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs leading-relaxed text-slate-800 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/15"
            />

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={onlyFillEmpty}
                    onChange={(e) => handleOnlyFillEmptyToggle(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span>仅补空白运费（不覆盖已有运费）</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={updateTracking}
                    onChange={(e) => setUpdateTracking(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span>运单号为空时顺便补全物流单号</span>
                </label>
                <div className="inline-flex items-center gap-1">
                  <span className="text-slate-500">币种：</span>
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as "CNY" | "USD")}
                    className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 outline-none focus:border-teal-500"
                  >
                    <option value="CNY">CNY (人民币)</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {text && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setText("");
                      setPreview(null);
                      setDrafts({});
                      setResult(null);
                      setError("");
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy || !text.trim()}
                  onClick={() => void runPreview(text)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668] disabled:opacity-50"
                >
                  {loading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>{preview ? "重新解析匹配" : "自动解析并匹配"}</span>
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>
                  同步完成：成功更新 {result.updated} 单
                  {result.skipped > 0 ? ` · 跳过 ${result.skipped} 单` : ""}
                  {result.failed > 0 ? ` · 失败 ${result.failed} 单` : ""}
                </span>
              </div>
              <span className="text-[11px] text-emerald-700">
                订单列表与利润统计已自动刷新
              </span>
            </div>
          )}

          {/* Preview Results */}
          {preview && (
            <div className="space-y-3">
              {/* Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-md bg-teal-50 px-2 py-0.5 font-semibold text-teal-800 ring-1 ring-teal-200/70">
                    {preview.format_label}
                  </span>
                  <span className="text-slate-500">共解析 {preview.summary.total_rows} 行</span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                    精确匹配 {preview.summary.matched_count}
                  </span>
                  {preview.summary.ambiguous_count > 0 && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                      多单待确认 {preview.summary.ambiguous_count}
                    </span>
                  )}
                  {preview.summary.cancelled_count > 0 && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
                      已取消跳过 {preview.summary.cancelled_count}
                    </span>
                  )}
                  {preview.summary.unmatched_count > 0 && (
                    <span className="rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                      未匹配 {preview.summary.unmatched_count}
                    </span>
                  )}
                  {preview.summary.already_same_count > 0 && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                      已一致 {preview.summary.already_same_count}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ["all", `全部 (${preview.rows.length})`],
                      ["ready", `已选待同步 (${selectedRows.length})`],
                      [
                        "attention",
                        `异常/未匹配 (${
                          preview.summary.ambiguous_count +
                          preview.summary.cancelled_count +
                          preview.summary.unmatched_count
                        })`,
                      ],
                      ["same", `已一致 (${preview.summary.already_same_count})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilterTab(key)}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                        filterTab === key
                          ? "bg-[#2F567E] text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200/70"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {preview.warnings?.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-xs text-amber-800">
                  {preview.warnings.join("；")}
                </div>
              )}

              {/* Match Table */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500">
                    <tr>
                      <th className="w-9 px-3 py-2.5 text-center">
                        <input
                          type="checkbox"
                          checked={
                            selectableRows.length > 0 &&
                            selectedRows.length > 0 &&
                            selectedRows.length ===
                              selectableRows.filter((r) => {
                                const d = drafts[r.row_number];
                                const cand = r.candidates.find(
                                  (c) => c.order_id === d?.orderId,
                                );
                                const cur = cand
                                  ? cand.current_freight_amount
                                  : r.current_freight_amount;
                                return !r.already_same && (!onlyFillEmpty || cur <= 0);
                              }).length
                          }
                          onChange={(e) => toggleSelectAllReady(e.target.checked)}
                          title="全选待同步项"
                          className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                        />
                      </th>
                      <th className="px-3 py-2.5">粘贴识别（型号 / 运单号）</th>
                      <th className="px-3 py-2.5">自动匹配 ERP 订单</th>
                      <th className="w-44 px-3 py-2.5">货代运费 ({currency})</th>
                      <th className="w-36 px-3 py-2.5">运费备注</th>
                      <th className="w-32 px-3 py-2.5">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {visibleRows.map((row) => {
                      const d = drafts[row.row_number];
                      const activeCand = row.candidates.find(
                        (c) => c.order_id === (d?.orderId || row.matched_order_id),
                      );
                      const curFreight = activeCand
                        ? activeCand.current_freight_amount
                        : row.current_freight_amount;
                      const curTracking = activeCand
                        ? activeCand.current_tracking_no
                        : row.current_tracking_no;
                      const canCheck =
                        row.match_status !== "cancelled_order" &&
                        row.match_status !== "unmatched" &&
                        Boolean(d && d.orderId > 0 && amountValue(d.freight) > 0);
                      const rowResult = resultByRow[row.row_number];

                      return (
                        <tr
                          key={row.row_number}
                          className={
                            d?.selected
                              ? "bg-teal-50/25"
                              : row.match_status === "unmatched"
                              ? "bg-rose-50/25"
                              : row.match_status === "cancelled_order"
                              ? "bg-slate-50/60 text-slate-400"
                              : ""
                          }
                        >
                          <td className="px-3 py-2.5 text-center align-top">
                            <input
                              type="checkbox"
                              disabled={!canCheck || busy}
                              checked={Boolean(d?.selected)}
                              onChange={(e) =>
                                updateDraft(row.row_number, {
                                  selected: e.target.checked,
                                })
                              }
                              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500 disabled:opacity-40"
                            />
                          </td>

                          {/* Pasted source info */}
                          <td className="px-3 py-2.5 align-top">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[10px] font-mono text-slate-400">
                                #{row.row_number}
                              </span>
                              {row.sku && (
                                <span className="font-mono font-semibold text-slate-900">
                                  {row.sku}
                                </span>
                              )}
                              {row.quantity ? (
                                <span className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-600">
                                  ×{row.quantity}
                                </span>
                              ) : null}
                              {row.order_no_hint && (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.2 font-mono text-[10px] text-indigo-700">
                                  {row.order_no_hint}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500">
                              {row.tracking_no && (
                                <span className="font-mono text-slate-600">
                                  单号: {row.tracking_no}
                                </span>
                              )}
                              {row.deal_date && <span>{row.deal_date}</span>}
                              {row.total_amount ? (
                                <span>总额 ${row.total_amount.toFixed(2)}</span>
                              ) : null}
                              {row.customer_label && (
                                <span className="max-w-[200px] truncate" title={row.customer_label}>
                                  {row.customer_label}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Matched ERP Order */}
                          <td className="px-3 py-2.5 align-top">
                            {row.candidates.length > 1 ? (
                              <div className="space-y-1">
                                <select
                                  value={d?.orderId || 0}
                                  disabled={busy}
                                  onChange={(e) =>
                                    handleCandidateChange(row, Number(e.target.value))
                                  }
                                  className="h-7 w-full max-w-[300px] rounded-md border border-amber-300 bg-amber-50/50 px-2 text-xs font-medium text-slate-900 outline-none focus:border-teal-500"
                                >
                                  {row.candidates.map((cand) => (
                                    <option key={cand.order_id} value={cand.order_id}>
                                      {cand.order_no} ·{" "}
                                      {cand.ordoro_gross_amount
                                        ? `$${cand.ordoro_gross_amount.toFixed(2)}`
                                        : `$${cand.total_amount.toFixed(2)}`}{" "}
                                      · {cand.deal_date || "无日期"} · 原运费 ¥
                                      {cand.current_freight_amount}
                                    </option>
                                  ))}
                                </select>
                                {activeCand && (
                                  <div className="text-[11px] text-slate-500">
                                    {activeCand.items_summary} ·{" "}
                                    {STAGE_LABEL[activeCand.stage] || activeCand.stage} ·{" "}
                                    <span className="text-teal-700">
                                      {activeCand.match_reason}
                                    </span>
                                  </div>
                                )}
                              </div>
                            ) : row.matched_order_no ? (
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-semibold text-slate-900">
                                    {row.matched_order_no}
                                  </span>
                                  {row.matched_stage && (
                                    <span
                                      className={`rounded px-1.5 py-0.2 text-[10px] font-medium ${
                                        row.matched_stage === "cancelled"
                                          ? "bg-slate-200 text-slate-600"
                                          : row.matched_stage === "completed"
                                          ? "bg-emerald-50 text-emerald-700"
                                          : "bg-sky-50 text-sky-700"
                                      }`}
                                    >
                                      {STAGE_LABEL[row.matched_stage] || row.matched_stage}
                                    </span>
                                  )}
                                  {row.matched_customer_name && (
                                    <span className="text-[11px] text-slate-500">
                                      {row.matched_customer_name}
                                    </span>
                                  )}
                                </div>
                                {row.matched_items_summary && (
                                  <div className="mt-0.5 text-[11px] text-slate-500">
                                    {row.matched_items_summary}
                                  </div>
                                )}
                                <div className="mt-0.5 text-[11px] text-teal-700/90">
                                  {row.match_reason}
                                  {updateTracking &&
                                    row.tracking_no &&
                                    !curTracking &&
                                    row.match_status === "matched" && (
                                      <span className="ml-1.5 rounded bg-indigo-50 px-1 py-0.2 text-[10px] text-indigo-700">
                                        +补单号
                                      </span>
                                    )}
                                </div>
                              </div>
                            ) : (
                              <span className="text-rose-600">{row.match_reason}</span>
                            )}
                          </td>

                          {/* Freight amount */}
                          <td className="px-3 py-2.5 align-top">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                inputMode="decimal"
                                disabled={
                                  busy ||
                                  row.match_status === "cancelled_order" ||
                                  row.match_status === "unmatched"
                                }
                                value={d?.freight ?? ""}
                                onChange={(e) => {
                                  const sanitized = sanitizeTypedNumber(e.target.value);
                                  if (sanitized !== null) {
                                    updateDraft(row.row_number, { freight: sanitized });
                                  }
                                }}
                                className="h-7 w-24 rounded-md border border-slate-200 bg-white px-2 font-mono text-xs font-semibold tabular-nums text-slate-900 outline-none focus:border-teal-500 disabled:bg-slate-50"
                              />
                            </div>
                            {row.matched_order_id ? (
                              <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                                原 {formatCNY(curFreight, row.current_freight_currency || "CNY")}
                                {curFreight > 0 && !row.already_same && (
                                  <span className="ml-1 text-amber-600">
                                    {onlyFillEmpty ? "(跳过)" : "(覆盖)"}
                                  </span>
                                )}
                              </div>
                            ) : null}
                          </td>

                          {/* Notes */}
                          <td className="px-3 py-2.5 align-top">
                            <input
                              type="text"
                              disabled={
                                busy ||
                                row.match_status === "cancelled_order" ||
                                row.match_status === "unmatched"
                              }
                              value={d?.notes ?? ""}
                              onChange={(e) =>
                                updateDraft(row.row_number, { notes: e.target.value })
                              }
                              placeholder="如 电池罚款"
                              className="h-7 w-full rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-teal-500 disabled:bg-slate-50"
                            />
                          </td>

                          {/* Status */}
                          <td className="px-3 py-2.5 align-top">
                            {rowResult ? (
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  rowResult.status === "updated"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : rowResult.status === "skipped"
                                    ? "bg-slate-100 text-slate-600"
                                    : "bg-rose-50 text-rose-700"
                                }`}
                                title={rowResult.message}
                              >
                                {rowResult.status === "updated"
                                  ? "已同步"
                                  : rowResult.status === "skipped"
                                  ? "已跳过"
                                  : "失败"}
                              </span>
                            ) : row.already_same ? (
                              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                运费已一致
                              </span>
                            ) : row.match_status === "matched" ? (
                              <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                {d?.selected ? "待同步" : "已匹配"}
                              </span>
                            ) : row.match_status === "ambiguous" ? (
                              <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                                请确认订单
                              </span>
                            ) : row.match_status === "cancelled_order" ? (
                              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                                已取消跳过
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                                未匹配
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {visibleRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-xs text-slate-400">
                          当前筛选下没有记录
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:gap-3 sm:px-5 sm:pb-3">
          <div className="text-xs text-slate-600">
            {preview ? (
              <span>
                已勾选 <strong className="text-slate-900">{selectedRows.length}</strong> 单 ·
                本次同步运费合计{" "}
                <strong className="font-mono text-teal-700">
                  {formatCNY(selectedTotal, currency)}
                </strong>
              </span>
            ) : (
              <span>提示：复制 Excel 行后直接 Ctrl+V 粘贴，将自动触发解析与匹配</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-8 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={busy || selectedRows.length === 0}
              onClick={() => void handleApply()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal-600 px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-teal-700 disabled:opacity-50"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>同步已选 {selectedRows.length} 单运费</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
