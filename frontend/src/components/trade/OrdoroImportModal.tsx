"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, CloudDownload, KeyRound, Link2, Loader2, RefreshCw, X } from "lucide-react";
import api from "@/lib/api";
import { amountValue, sanitizeTypedNumber } from "@/lib/tradeNumbers";
import { OrdoroKeyForm } from "@/components/trade/OrdoroAccountsPanel";
import type { TradeOrdoroImportResult, TradeOrdoroPreview, TradeOrdoroRow, User } from "@/types";

const inputClass =
  "h-8 w-full rounded-md border border-slate-200 bg-white px-1.5 text-sm tabular-nums outline-none focus:border-slate-400";

const statusLabels: Record<string, string> = {
  shipped: "已发货",
  awaiting_fulfillment: "待发货",
  cancelled: "已取消",
  dropshipment_requested: "已转代发",
};

type RowEdit = { import: boolean; deal_date: string; goods_amount: string };

type CustomerMode = "channel" | "ship_to";

// Only shipped orders are deals and carry an amount.
function needsAmount(row: TradeOrdoroRow) {
  return row.action === "deal" || row.action === "upgrade";
}

function editFor(row: TradeOrdoroRow): RowEdit {
  return {
    import: row.action !== "" && !row.skip && (!needsAmount(row) || row.goods_amount > 0),
    deal_date: row.placed_date,
    goods_amount: row.goods_amount ? String(row.goods_amount) : "",
  };
}

function isLocked(row: TradeOrdoroRow) {
  return row.action === "";
}

function money(value: number) {
  return `USD ${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function ActionLabel({ row }: { row: TradeOrdoroRow }) {
  switch (row.action) {
    case "deal":
      return <span className="font-medium text-emerald-700">成交订单</span>;
    case "record":
      return <span className="font-medium text-slate-600">未成交记录（不带金额）</span>;
    case "upgrade":
      return <span className="font-medium text-emerald-700">已发货：{row.existing_order_no} 转为成交</span>;
    case "cancel":
      return <span className="font-medium text-rose-700">已取消：{row.existing_order_no} 标记取消</span>;
    default:
      return <span className="text-slate-500">{row.skip_reason || "无需导入"}</span>;
  }
}

export function OrdoroImportModal({
  users,
  canAssignOwner,
  currentUserId,
  onClose,
  onImported,
}: {
  users: User[];
  canAssignOwner: boolean;
  currentUserId?: number;
  onClose: () => void;
  onImported: () => void | Promise<void>;
}) {
  const [since, setSince] = useState("");
  const [preview, setPreview] = useState<TradeOrdoroPreview | null>(null);
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  const [customerMode, setCustomerMode] = useState<CustomerMode>("channel");
  const [rate, setRate] = useState("");
  const [ownerId, setOwnerId] = useState(0);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TradeOrdoroImportResult | null>(null);
  const [keyFormOpen, setKeyFormOpen] = useState(false);
  const [rowFilter, setRowFilter] = useState<"all" | "pending" | "imported">("all");
  const [linkingOrder, setLinkingOrder] = useState<string | null>(null);
  const busy = loading || applying;

  const loadPreview = useCallback(async (from: string) => {
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const query = from ? `?since=${encodeURIComponent(from)}` : "";
      const response = await api.get<TradeOrdoroPreview>(`/trade/ordoro/import/preview${query}`);
      if (response.code !== 0 || !response.data) throw new Error(response.message || "读取 Ordoro 订单失败");
      const data = response.data;
      setPreview(data);
      setEdits(Object.fromEntries(data.rows.map((row) => [row.order_number, editFor(row)])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "读取 Ordoro 订单失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreview("");
  }, [loadPreview]);

  const updateRow = (number: string, patch: Partial<RowEdit>) =>
    setEdits((current) => ({ ...current, [number]: { ...current[number], ...patch } }));

  const rows = useMemo(() => preview?.rows || [], [preview]);
  const summaryStats = useMemo(() => {
    let pendingNew = 0;
    let pendingUpdate = 0;
    let recognizedImported = 0;
    for (const row of rows) {
      if (row.action === "deal" || row.action === "record") pendingNew += 1;
      else if (row.action === "upgrade" || row.action === "cancel") pendingUpdate += 1;
      else if (row.existing_order_no || row.match_type) recognizedImported += 1;
    }
    return { pendingNew, pendingUpdate, recognizedImported };
  }, [rows]);
  const visibleRows = useMemo(() => {
    if (rowFilter === "pending") return rows.filter((row) => row.action !== "" && !row.skip);
    if (rowFilter === "imported") return rows.filter((row) => Boolean(row.existing_order_no || row.match_type));
    return rows;
  }, [rowFilter, rows]);
  const linkExistingOrder = async (row: TradeOrdoroRow) => {
    if (!row.existing_order_id) return;
    setLinkingOrder(row.order_number);
    setError("");
    try {
      const res = await api.put(`/trade/orders/${row.existing_order_id}/ordoro-link`, {
        ordoro_order_number: row.order_number,
      });
      if (res.code !== 0) throw new Error(res.message || "关联失败");
      await loadPreview(since);
      await onImported();
    } catch (linkErr) {
      setError(linkErr instanceof Error ? linkErr.message : "关联失败");
    } finally {
      setLinkingOrder(null);
    }
  };
  const selectedRows = useMemo(
    () => rows.filter((row) => !isLocked(row) && edits[row.order_number]?.import),
    [edits, rows],
  );
  const selectableRows = rows.filter(
    (row) => !isLocked(row) && (!needsAmount(row) || amountValue(edits[row.order_number]?.goods_amount || "") > 0),
  );
  const selectedDeals = selectedRows.filter(needsAmount);
  const totalGoods = selectedDeals.reduce((sum, row) => sum + amountValue(edits[row.order_number].goods_amount), 0);
  const rateValue = amountValue(rate);
  const channels = Array.from(new Set(rows.map((row) => row.sales_channel).filter(Boolean)));

  const apply = async () => {
    if (!preview) return;
    if (selectedRows.length === 0) {
      setError("没有勾选要导入的订单");
      return;
    }
    const invalid = selectedDeals.find((row) => {
      const edit = edits[row.order_number];
      return !edit.deal_date || amountValue(edit.goods_amount) <= 0;
    });
    if (invalid) {
      setError(`${invalid.order_number} 已发货，需要成交日期和货款`);
      return;
    }
    setApplying(true);
    setError("");
    try {
      const response = await api.post<TradeOrdoroImportResult>("/trade/ordoro/import/apply", {
        since: preview.since,
        customer_mode: customerMode,
        exchange_rate: rateValue,
        owner_id: ownerId,
        orders: selectedRows.map((row) => {
          const edit = edits[row.order_number];
          return {
            order_number: row.order_number,
            deal_date: edit.deal_date,
            goods_amount: needsAmount(row) ? amountValue(edit.goods_amount) : 0,
          };
        }),
      });
      if (response.code !== 0 || !response.data) throw new Error(response.message || "导入失败");
      setResult(response.data);
      if (response.data.created + response.data.updated > 0) await onImported();
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "导入失败");
    } finally {
      setApplying(false);
    }
  };

  const ownerChoices = users.filter((user) => user.id !== currentUserId);

  return (
    <div data-movable-dialog className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4">
      <div role="dialog" aria-label="从 Ordoro 导入订单" className="flex max-h-[95vh] w-full max-w-[1400px] flex-col overflow-hidden rounded-t-lg bg-white shadow-2xl sm:rounded-lg">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-semibold">
              从 Ordoro 导入订单{preview?.company_name ? ` · ${preview.company_name}` : ""}
            </h2>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {preview
                ? `读取到 ${rows.length} 单（Ordoro 共 ${preview.total} 单）· 已发货的导入为成交订单（货款取自内部备注），其余导入为未成交记录，不带金额和付款`
                : "正在从 Ordoro 读取订单..."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {currentUserId && (
              <button
                type="button"
                onClick={() => setKeyFormOpen((open) => !open)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                更换密钥
              </button>
            )}
            <button type="button" onClick={onClose} disabled={applying} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {keyFormOpen && currentUserId && (
            <div className="rounded-lg border border-slate-200 p-3">
              <OrdoroKeyForm
                userId={currentUserId}
                configured
                adminMode={false}
                onSaved={() => {
                  setKeyFormOpen(false);
                  void loadPreview(since);
                }}
              />
            </div>
          )}

          {!preview && loading && (
            <div className="flex h-44 items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" />
              正在从 Ordoro 读取订单...
            </div>
          )}

          {preview && result && <ImportResult result={result} />}

          {preview && !result && (
            <>
              <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block text-sm">
                  <span className="mb-1 block text-xs font-medium text-slate-500">读取此日期之后下单的订单</span>
                  <div className="flex gap-1.5">
                    <input type="date" value={since} onChange={(event) => setSince(event.target.value)} className={inputClass} />
                    <button
                      type="button"
                      onClick={() => void loadPreview(since)}
                      disabled={busy}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs disabled:opacity-40"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                      读取
                    </button>
                  </div>
                  <span className="mt-0.5 block text-[11px] text-slate-400">留空读取全部订单</span>
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-xs font-medium text-slate-500">结汇汇率（1 USD = ? CNY，可留空）</span>
                  <input
                    value={rate}
                    onChange={(event) => {
                      const next = sanitizeTypedNumber(event.target.value);
                      if (next !== null) setRate(next);
                    }}
                    placeholder="留空则之后按月设置"
                    inputMode="decimal"
                    className={inputClass}
                  />
                  <span className="mt-0.5 block text-[11px] text-slate-400">成交订单按发货单的下单日期归入账期月份</span>
                </label>
                {canAssignOwner && ownerChoices.length > 0 ? (
                  <label className="block text-sm">
                    <span className="mb-1 block text-xs font-medium text-slate-500">新客户归属业务员</span>
                    <select value={ownerId} onChange={(event) => setOwnerId(Number(event.target.value))} className={inputClass}>
                      <option value={0}>我自己</option>
                      {ownerChoices.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.username}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <div />
                )}
                <div className="sm:col-span-2 lg:col-span-4">
                  <div className="flex flex-wrap items-center gap-4 text-sm">
                    <label className="inline-flex items-center gap-2">
                      <input type="radio" checked={customerMode === "channel"} onChange={() => setCustomerMode("channel")} />
                      客户为销售渠道{channels.length > 0 ? `（${channels.join("、")}）` : ""}，收货方写在订单标题
                    </label>
                    <label className="inline-flex items-center gap-2">
                      <input type="radio" checked={customerMode === "ship_to"} onChange={() => setCustomerMode("ship_to")} />
                      按收货公司建客户（已有客户自动匹配）
                    </label>
                  </div>
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {preview.warnings.map((warning) => (
                    <div key={warning} className="flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      {warning}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-3 text-slate-600">
                  <span>共读取 <strong className="text-slate-900">{rows.length}</strong> 单</span>
                  <span>待新导入 <strong className="text-emerald-700">{summaryStats.pendingNew}</strong> 单</span>
                  {summaryStats.pendingUpdate > 0 && (
                    <span>状态同步 <strong className="text-blue-700">{summaryStats.pendingUpdate}</strong> 单</span>
                  )}
                  <span>自动识别已导入 <strong className="text-slate-900">{summaryStats.recognizedImported}</strong> 单</span>
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                  {([
                    ["all", `全部 (${rows.length})`],
                    ["pending", `待处理 (${summaryStats.pendingNew + summaryStats.pendingUpdate})`],
                    ["imported", `已识别 (${summaryStats.recognizedImported})`],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setRowFilter(key)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        rowFilter === key ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[1180px] text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className="w-10 px-2 py-2">
                        <input
                          type="checkbox"
                          aria-label="全选"
                          checked={selectableRows.length > 0 && selectableRows.every((row) => edits[row.order_number]?.import)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setEdits((current) => {
                              const next = { ...current };
                              selectableRows.forEach((row) => {
                                next[row.order_number] = { ...next[row.order_number], import: checked };
                              });
                              return next;
                            });
                          }}
                        />
                      </th>
                      <th className="px-2 py-2">Ordoro 订单</th>
                      <th className="px-2 py-2">收货方 / 客户</th>
                      <th className="px-2 py-2">产品</th>
                      <th className="w-36 px-2 py-2">下单日期</th>
                      <th className="w-28 px-2 py-2">货款 USD</th>
                      <th className="px-2 py-2">物流</th>
                      <th className="px-2 py-2">导入方式</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const edit = edits[row.order_number];
                      if (!edit) return null;
                      const locked = isLocked(row);
                      const withAmount = needsAmount(row);
                      const shipTo = row.ship_to_company || row.ship_to_name;
                      return (
                        <tr key={row.order_number} className={`border-t border-slate-100 align-top ${edit.import && !locked ? "" : "bg-slate-50/70 text-slate-400"}`}>
                          <td className="px-2 py-2">
                            <input
                              type="checkbox"
                              aria-label={`导入 ${row.order_number}`}
                              checked={edit.import && !locked}
                              disabled={locked}
                              onChange={(event) => updateRow(row.order_number, { import: event.target.checked })}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <div className="font-mono text-xs font-medium text-slate-800">{row.order_number}</div>
                            <div className="text-[11px] text-slate-400">{statusLabels[row.status] || row.status}</div>
                          </td>
                          <td className="max-w-56 px-2 py-2">
                            <div className="truncate font-medium text-slate-800" title={row.shipping_address}>
                              {shipTo}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {row.country}
                              {row.ship_to_company && row.ship_to_name ? ` · ${row.ship_to_name}` : ""}
                            </div>
                            {customerMode === "ship_to" ? (
                              row.matched_customer_id ? (
                                <div className="text-[11px] text-emerald-700">已有客户：{row.matched_customer_name}</div>
                              ) : (
                                <div className="text-[11px] text-sky-700">新建客户</div>
                              )
                            ) : row.channel_customer_id ? (
                              <div className="text-[11px] text-emerald-700">客户：{row.channel_customer_name}</div>
                            ) : (
                              <div className="text-[11px] text-sky-700">新建客户：{row.sales_channel || "Ordoro"}</div>
                            )}
                          </td>
                          <td className="max-w-64 px-2 py-2 text-xs">
                            {row.lines.map((line, index) => (
                              <div key={`${line.sku}-${index}`} className="truncate" title={line.product_name}>
                                <span className="font-mono">{line.sku}</span> × {line.quantity}
                              </div>
                            ))}
                          </td>
                          <td className="px-2 py-2">
                            {withAmount ? (
                              <input
                                type="date"
                                value={edit.deal_date}
                                disabled={locked}
                                onChange={(event) => updateRow(row.order_number, { deal_date: event.target.value })}
                                className={inputClass}
                              />
                            ) : (
                              <span className="text-xs tabular-nums">{row.placed_date}</span>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            {withAmount ? (
                              <input
                                value={edit.goods_amount}
                                disabled={locked}
                                inputMode="decimal"
                                onChange={(event) => {
                                  const next = sanitizeTypedNumber(event.target.value);
                                  if (next !== null) updateRow(row.order_number, { goods_amount: next });
                                }}
                                className={`${inputClass} ${!locked && amountValue(edit.goods_amount) <= 0 ? "border-amber-400 bg-amber-50" : ""}`}
                              />
                            ) : (
                              <span className="text-xs text-slate-400">不导入金额</span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-xs">
                            {row.tracking_number ? (
                              <>
                                <div className="font-mono">{row.tracking_number}</div>
                                <div className="text-[11px] text-slate-400">
                                  {row.carrier}
                                  {row.ship_date ? ` · ${row.ship_date}` : ""}
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="max-w-72 px-2 py-2 text-xs">
                            <ActionLabel row={row} />
                            {row.match_reason && (
                              <div className={`mt-0.5 ${row.existing_in_trash ? "text-amber-700" : "text-slate-500"}`}>
                                {row.match_reason}
                              </div>
                            )}
                            {row.can_link_existing && row.existing_order_id && (
                              <button
                                type="button"
                                onClick={() => void linkExistingOrder(row)}
                                disabled={linkingOrder === row.order_number}
                                className="mt-1 inline-flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                {linkingOrder === row.order_number ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Link2 className="h-3 w-3" />
                                )}
                                关联以解锁面单打印
                              </button>
                            )}
                            {!locked && row.skip && row.skip_reason && <div className="text-slate-500">{row.skip_reason}</div>}
                            {!locked &&
                              row.problems.map((problem) => (
                                <div key={problem} className="text-amber-700">
                                  {problem}
                                </div>
                              ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm text-slate-600">
            {preview && !result && (
              <>
                已选 <strong>{selectedRows.length}</strong> 单：成交 {selectedDeals.length} 单 · 货款{" "}
                <strong>{money(totalGoods)}</strong>
                {rateValue > 0 && <> · 结汇约 ¥{(totalGoods * rateValue).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}</>}
                {selectedRows.length > selectedDeals.length && <> · 未成交记录 {selectedRows.length - selectedDeals.length} 单</>}
              </>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={applying} className="h-9 rounded-lg border border-slate-200 px-4 text-sm disabled:opacity-40">
              {result ? "完成" : "取消"}
            </button>
            {preview && !result && (
              <button
                type="button"
                onClick={() => void apply()}
                disabled={busy || selectedRows.length === 0}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
              >
                {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudDownload className="h-4 w-4" />}
                {applying ? "正在导入..." : `导入 ${selectedRows.length} 单`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ImportResult({ result }: { result: TradeOrdoroImportResult }) {
  const others = result.rows.filter((row) => row.status === "skipped" || row.status === "failed");
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        <CheckCircle2 className="h-4 w-4" />
        新建 {result.created} 单
        {result.updated > 0 && `，更新 ${result.updated} 单`}
        {result.skipped > 0 && `，跳过 ${result.skipped} 单`}
        {result.failed > 0 && `，失败 ${result.failed} 单`}
      </div>
      {others.length > 0 && (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {others.map((row) => (
            <div key={row.order_number} className="flex gap-3 px-3 py-2">
              <span className="w-28 shrink-0 font-mono text-xs text-slate-500">{row.order_number}</span>
              <span className={row.status === "failed" ? "text-rose-700" : "text-slate-500"}>
                {row.order_no ? `${row.order_no} · ` : ""}
                {row.message}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
