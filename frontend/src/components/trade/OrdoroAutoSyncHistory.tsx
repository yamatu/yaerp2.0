"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Loader2,
  Play,
  RefreshCw,
  Truck,
} from "lucide-react";
import api from "@/lib/api";
import type {
  OrdoroSyncRunOutcome,
  OrdoroSyncTriggerType,
  TradeOrdoroSyncRun,
  TradeOrdoroSyncRunItem,
  TradeOrdoroSyncRunsPage,
} from "@/types/ordoroSync";
import {
  formatCompactDateTime,
  formatDurationMs,
  formatFullDateTime,
  getSyncStatusMeta,
} from "./OrdoroAutoSyncHelpers";

interface OrdoroAutoSyncHistoryProps {
  /** Target Ordoro account owner user_id (optional for own account). */
  userId?: number;
  /** Initial runs provided by GET /trade/ordoro/auto-sync for instant render. */
  initialRuns?: TradeOrdoroSyncRun[];
  /** Incrementing token to tell the history table to reload after a manual run. */
  refreshToken?: number;
}

const PAGE_SIZE = 10;

function formatItemAction(item: TradeOrdoroSyncRunItem): {
  label: string;
  toneClass: string;
} {
  const status = (item.status || "").toLowerCase();
  const action = (item.action || "").toLowerCase();
  if (status === "failed" || status === "error" || action === "error") {
    return { label: "失败", toneClass: "bg-rose-50 text-rose-700 border-rose-200" };
  }
  if (action === "sync_tracking" || status === "synced") {
    return {
      label: "回写运单",
      toneClass: "bg-[#2F567E]/[0.08] text-[#2F567E] border-[#2F567E]/25",
    };
  }
  if (
    status === "imported" ||
    status === "created" ||
    action === "import" ||
    action === "record" ||
    action === "deal"
  ) {
    return {
      label: item.stage === "completed" ? "归档完成" : "导入采购中",
      toneClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    };
  }
  if (status === "updated" || action === "upgrade") {
    return { label: "状态更新", toneClass: "bg-sky-50 text-sky-700 border-sky-200" };
  }
  if (action === "cancel") {
    return { label: "标记取消", toneClass: "bg-amber-50 text-amber-800 border-amber-200" };
  }
  return { label: "已跳过", toneClass: "bg-slate-100 text-slate-600 border-slate-200" };
}

function RunDetailContent({ run }: { run: TradeOrdoroSyncRun }) {
  const warnings = run.details?.warnings || [];
  const items = run.details?.items || [];

  return (
    <div className="space-y-2.5 bg-slate-50/80 px-3.5 py-3 text-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
        <span>
          开始时间：<strong className="font-medium text-slate-700">{formatFullDateTime(run.started_at)}</strong>
        </span>
        {run.finished_at && (
          <span>
            结束时间：<strong className="font-medium text-slate-700">{formatFullDateTime(run.finished_at)}</strong>
          </span>
        )}
        <span>
          拉取 Ordoro 订单：<strong className="tabular-nums text-slate-700">{run.fetched_count}</strong> 单
        </span>
        {run.updated_count > 0 && (
          <span>
            状态更新：<strong className="tabular-nums text-slate-700">{run.updated_count}</strong> 单
          </span>
        )}
        {run.triggered_by_name && (
          <span>
            触发人：<strong className="font-medium text-slate-700">{run.triggered_by_name}</strong>
          </span>
        )}
      </div>

      {run.error_message && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div className="min-w-0 break-words leading-5">{run.error_message}</div>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2 text-amber-800">
          {warnings.map((warning, idx) => (
            <div key={idx} className="flex items-start gap-1.5 leading-5">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
              <span className="min-w-0 break-words">{warning}</span>
            </div>
          ))}
        </div>
      )}

      {items.length > 0 ? (
        <div className="overflow-hidden rounded-lg border border-slate-200/90 bg-white">
          <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-1.5 text-[11px] font-semibold text-slate-600">
            订单处理明细（{items.length} 条）
          </div>
          <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
            {items.map((item, index) => {
              const badge = formatItemAction(item);
              const tracking = [item.carrier, item.tracking_number].filter(Boolean).join(" ");
              return (
                <div
                  key={`${item.order_number}-${index}`}
                  className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold text-slate-800">
                      {item.order_number}
                    </span>
                    {item.order_no && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-600">
                        {item.order_no}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10.5px] font-medium ${badge.toneClass}`}
                    >
                      {badge.label}
                    </span>
                    {tracking && (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#2F567E]">
                        <Truck className="h-3 w-3 shrink-0" />
                        {tracking}
                      </span>
                    )}
                    {typeof item.gross_amount === "number" && item.gross_amount > 0 && (
                      <span className="tabular-nums text-[11px] text-slate-500">
                        ${item.gross_amount.toFixed(2)}
                      </span>
                    )}
                  </div>
                  {item.message && (
                    <div className="min-w-0 break-words text-[11px] text-slate-500 sm:text-right">
                      {item.message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        !run.error_message && (
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            本次同步共扫描 {run.fetched_count} 单，未产生新增订单或异常变更。
          </div>
        )
      )}
    </div>
  );
}

export function OrdoroAutoSyncHistory({
  userId,
  initialRuns = [],
  refreshToken = 0,
}: OrdoroAutoSyncHistoryProps) {
  const [expandedSection, setExpandedSection] = useState(true);
  const [runs, setRuns] = useState<TradeOrdoroSyncRun[]>(initialRuns);
  const [total, setTotal] = useState(initialRuns.length);
  const [page, setPage] = useState(1);
  const [triggerFilter, setTriggerFilter] = useState<"" | OrdoroSyncTriggerType>("");
  const [statusFilter, setStatusFilter] = useState<"" | OrdoroSyncRunOutcome>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const reqSeqRef = useRef(0);
  const prevUserIdRef = useRef(userId);
  const skipNextLoadRef = useRef(false);

  // Reset pagination/filters/expanded state cleanly whenever target account changes.
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    reqSeqRef.current += 1;
    const needsFilterReset = page !== 1 || triggerFilter !== "" || statusFilter !== "";
    if (needsFilterReset) {
      skipNextLoadRef.current = true;
    }
    setPage(1);
    setTriggerFilter("");
    setStatusFilter("");
    setExpandedRunId(null);
    setError("");
    setRuns(initialRuns);
    setTotal(initialRuns.length);
  }, [initialRuns, page, statusFilter, triggerFilter, userId]);

  // Sync instant initialRuns when parent refreshes the same account cleanly.
  useEffect(() => {
    if (prevUserIdRef.current !== userId) return;
    if (page === 1 && !triggerFilter && !statusFilter) {
      setRuns(initialRuns);
      setTotal((prev) => (initialRuns.length === 0 ? 0 : Math.max(prev, initialRuns.length)));
    }
  }, [initialRuns, page, statusFilter, triggerFilter, userId]);

  const loadRuns = useCallback(
    async (
      targetPage: number,
      targetTrigger: "" | OrdoroSyncTriggerType,
      targetStatus: "" | OrdoroSyncRunOutcome,
    ) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          size: String(PAGE_SIZE),
        });
        if (userId && userId > 0) params.set("user_id", String(userId));
        if (targetTrigger) params.set("trigger_type", targetTrigger);
        if (targetStatus) params.set("status", targetStatus);
        const res = await api.get<TradeOrdoroSyncRunsPage>(
          `/trade/ordoro/auto-sync/runs?${params.toString()}`,
        );
        if (seq !== reqSeqRef.current) return;
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || "加载同步历史失败");
        }
        setRuns(res.data.list || []);
        setTotal(res.data.total ?? (res.data.list?.length || 0));
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setError(err instanceof Error ? err.message : "加载同步历史失败");
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    },
    [userId],
  );

  useEffect(() => {
    if (!expandedSection) return;
    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false;
      return;
    }
    void loadRuns(page, triggerFilter, statusFilter);
  }, [expandedSection, loadRuns, page, refreshToken, statusFilter, triggerFilter]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleChangeTrigger = (next: "" | OrdoroSyncTriggerType) => {
    setPage(1);
    setTriggerFilter(next);
  };

  const handleChangeStatus = (next: "" | OrdoroSyncRunOutcome) => {
    setPage(1);
    setStatusFilter(next);
  };

  return (
    <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <button
          type="button"
          onClick={() => setExpandedSection((open) => !open)}
          className="inline-flex items-center gap-2 text-left"
          aria-expanded={expandedSection}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
            <History className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <span>同步执行日志</span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600">
                {total} 条
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              点击任意记录展开订单级导入、运单回写与异常详情
            </p>
          </div>
          <ChevronDown
            className={`ml-1 h-4 w-4 text-slate-400 transition-transform ${
              expandedSection ? "rotate-180" : ""
            }`}
          />
        </button>

        {expandedSection && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
              {(
                [
                  ["", "全部"],
                  ["scheduled", "定时"],
                  ["manual", "手动"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val || "all"}
                  type="button"
                  onClick={() => handleChangeTrigger(val)}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    triggerFilter === val
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
              {(
                [
                  ["", "全部状态"],
                  ["success", "成功"],
                  ["partial", "部分"],
                  ["error", "失败"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val || "all-status"}
                  type="button"
                  onClick={() => handleChangeStatus(val)}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    statusFilter === val
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadRuns(page, triggerFilter, statusFilter)}
              disabled={loading}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800 disabled:opacity-40"
              title="刷新同步日志"
              aria-label="刷新同步日志"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        )}
      </div>

      {expandedSection && (
        <div>
          {error && (
            <div className="m-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading && runs.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
              正在加载同步记录...
            </div>
          ) : runs.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <div className="text-sm font-medium text-slate-600">暂无符合条件的同步日志</div>
              <p className="mt-1 text-xs text-slate-400">
                开启自动定时同步或点击上方「立即同步一次」后，每次执行结果都会自动记录在此。
              </p>
            </div>
          ) : (
            <>
              {/* Desktop crisp table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                    <tr>
                      <th className="w-28 px-4 py-2.5">触发方式</th>
                      <th className="w-40 px-3 py-2.5">执行时间</th>
                      <th className="w-20 px-3 py-2.5">耗时</th>
                      <th className="px-3 py-2.5">新导入</th>
                      <th className="px-3 py-2.5">回写运单</th>
                      <th className="px-3 py-2.5">跳过</th>
                      <th className="w-24 px-3 py-2.5">状态</th>
                      <th className="w-10 px-3 py-2.5 text-right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {runs.map((run) => {
                      const statusMeta = getSyncStatusMeta(run.status);
                      const isExpanded = expandedRunId === run.id;
                      const isManual = run.trigger_type === "manual";
                      return (
                        <Fragment key={run.id}>
                          <tr
                            onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                            className={`cursor-pointer transition hover:bg-slate-50/80 ${
                              isExpanded ? "bg-slate-50/60" : ""
                            }`}
                          >
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                  isManual
                                    ? "border-sky-200 bg-sky-50/80 text-[#2F567E]"
                                    : "border-slate-200 bg-slate-50 text-slate-600"
                                }`}
                              >
                                {isManual ? (
                                  <Play className="h-2.5 w-2.5" />
                                ) : (
                                  <Clock className="h-2.5 w-2.5" />
                                )}
                                {isManual ? "手动" : "定时"}
                              </span>
                            </td>
                            <td
                              className="px-3 py-2.5 tabular-nums text-slate-700"
                              title={formatFullDateTime(run.started_at)}
                            >
                              {formatCompactDateTime(run.started_at)}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-500">
                              {run.status === "running" ? "..." : formatDurationMs(run.duration_ms)}
                            </td>
                            <td className="px-3 py-2.5 tabular-nums">
                              {run.imported_count > 0 ? (
                                <span className="inline-flex items-center rounded-md bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
                                  +{run.imported_count}
                                </span>
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 tabular-nums">
                              {run.tracking_synced_count > 0 ? (
                                <span className="inline-flex items-center rounded-md bg-[#2F567E]/10 px-1.5 py-0.5 font-semibold text-[#2F567E]">
                                  {run.tracking_synced_count}
                                </span>
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 tabular-nums text-slate-500">
                              {run.skipped_count}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
                              >
                                {run.status === "running" ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                                )}
                                {statusMeta.label}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right text-slate-400">
                              <ChevronDown
                                className={`inline-block h-4 w-4 transition-transform ${
                                  isExpanded ? "rotate-180 text-[#2F567E]" : ""
                                }`}
                              />
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="border-t border-slate-100">
                              <td colSpan={8} className="p-0">
                                <RunDetailContent run={run} />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile card list (zero horizontal overflow at 390px) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {runs.map((run) => {
                  const statusMeta = getSyncStatusMeta(run.status);
                  const isExpanded = expandedRunId === run.id;
                  const isManual = run.trigger_type === "manual";
                  return (
                    <div key={run.id} className="bg-white">
                      <button
                        type="button"
                        onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                        className="flex w-full flex-col gap-2 px-3.5 py-3 text-left transition active:bg-slate-50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                                isManual
                                  ? "border-sky-200 bg-sky-50 text-[#2F567E]"
                                  : "border-slate-200 bg-slate-50 text-slate-600"
                              }`}
                            >
                              {isManual ? (
                                <Play className="h-2.5 w-2.5" />
                              ) : (
                                <Clock className="h-2.5 w-2.5" />
                              )}
                              {isManual ? "手动" : "定时"}
                            </span>
                            <span className="truncate text-xs font-medium tabular-nums text-slate-800">
                              {formatCompactDateTime(run.started_at)}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                              {run.status === "running" ? "..." : formatDurationMs(run.duration_ms)}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${statusMeta.badgeClass}`}
                            >
                              {run.status === "running" ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                              )}
                              {statusMeta.label}
                            </span>
                            <ChevronDown
                              className={`h-4 w-4 text-slate-400 transition-transform ${
                                isExpanded ? "rotate-180 text-[#2F567E]" : ""
                              }`}
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
                          <span
                            className={`rounded-md px-2 py-0.5 ${
                              run.imported_count > 0
                                ? "bg-emerald-50 font-semibold text-emerald-700"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            新导入 {run.imported_count}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 ${
                              run.tracking_synced_count > 0
                                ? "bg-[#2F567E]/10 font-semibold text-[#2F567E]"
                                : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            运单 {run.tracking_synced_count}
                          </span>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-500">
                            跳过 {run.skipped_count}
                          </span>
                          {run.error_count > 0 && (
                            <span className="rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                              失败 {run.error_count}
                            </span>
                          )}
                        </div>

                        {run.error_message && !isExpanded && (
                          <div className="truncate text-[11px] text-rose-600">
                            {run.error_message}
                          </div>
                        )}
                      </button>

                      {isExpanded && <RunDetailContent run={run} />}
                    </div>
                  );
                })}
              </div>

              {total > PAGE_SIZE && (
                <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/50 px-4 py-2 text-xs text-slate-500">
                  <span className="tabular-nums">
                    第 {page} / {totalPages} 页 · 共 {total} 条
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={page <= 1 || loading}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      上一页
                    </button>
                    <button
                      type="button"
                      disabled={page >= totalPages || loading}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      下一页
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
