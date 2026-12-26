"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ExternalLink, History, ImageOff, Loader2, Search, X } from "lucide-react";
import api from "@/lib/api";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { safeExternalHttpUrl } from "@/lib/tradeQuotePricing";
import type {
  TradeSupplier,
  TradeSupplierQuoteHistoryRecord,
  TradeSupplierQuoteHistoryResponse,
} from "@/types";

function formatMoney(currency: string, amount: number) {
  if (!Number.isFinite(amount)) return "-";
  return `${currency || "CNY"} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}

function formatDate(raw: string) {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleDateString("zh-CN");
}

interface SupplierQuoteHistoryPickerModalProps {
  initialQuery: string;
  targetLabel?: string;
  suppliers: TradeSupplier[];
  onSelect: (record: TradeSupplierQuoteHistoryRecord) => void;
  onClose: () => void;
}

export function SupplierQuoteHistoryPickerModal({
  initialQuery,
  targetLabel,
  suppliers,
  onSelect,
  onClose,
}: SupplierQuoteHistoryPickerModalProps) {
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery.trim());
  const [supplierID, setSupplierID] = useState(0);
  const [records, setRecords] = useState<TradeSupplierQuoteHistoryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [zoomImg, setZoomImg] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 260);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    if (debouncedQuery) params.set("search", debouncedQuery);
    if (supplierID > 0) params.set("supplier_id", String(supplierID));
    params.set("limit", "300");
    void api
      .get<TradeSupplierQuoteHistoryResponse>(`/trade/supplier-quote-history?${params.toString()}`)
      .then((res) => {
        if (cancelled) return;
        if (res.code !== 0) {
          throw new Error(res.message || "查询历史采购报价失败");
        }
        setRecords(res.data?.records || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "查询历史采购报价失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, supplierID]);

  const priceStats = useMemo(() => {
    const valid = records.filter((r) => r.unit_price > 0);
    if (valid.length === 0) return null;
    const byCur = new Map<string, number[]>();
    for (const r of valid) {
      const c = (r.currency || "CNY").toUpperCase();
      const arr = byCur.get(c) || [];
      arr.push(r.unit_price);
      byCur.set(c, arr);
    }
    return Array.from(byCur.entries()).map(([currency, vals]) => ({
      currency,
      min: Math.min(...vals),
      max: Math.max(...vals),
      count: vals.length,
    }));
  }, [records]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-t-xl bg-white shadow-2xl sm:rounded-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#2F567E]" />
              <h3 className="text-sm font-semibold text-slate-900">历史采购报价查询</h3>
              {targetLabel && (
                <span className="truncate rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {targetLabel}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              汇总所有历史「供应商报价」与「已成交订单采购价」，点击任意记录即可一键填入当前采购报价。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
          <label className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm focus-within:border-[#2F567E]">
            <Search className="h-4 w-4 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入型号 / SKU、供应商名、备注或单号查询..."
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-slate-800 outline-none placeholder:text-slate-400"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          <select
            value={supplierID}
            onChange={(e) => setSupplierID(Number(e.target.value))}
            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
          >
            <option value={0}>全部供应商</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          {priceStats && priceStats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
              {priceStats.slice(0, 2).map((st) => (
                <span key={st.currency} className="rounded-md bg-white px-2 py-1 ring-1 ring-slate-200">
                  {st.currency} 区间{" "}
                  <strong className="tabular-nums text-slate-900">
                    {st.min === st.max
                      ? st.min.toLocaleString("zh-CN", { maximumFractionDigits: 4 })
                      : `${st.min.toLocaleString("zh-CN", { maximumFractionDigits: 4 })} ~ ${st.max.toLocaleString("zh-CN", { maximumFractionDigits: 4 })}`}
                  </strong>{" "}
                  ({st.count}条)
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {error && (
            <div className="m-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex h-48 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在检索历史采购报价...
            </div>
          ) : records.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-1 text-sm text-slate-400">
              <span>未找到匹配的历史采购报价记录</span>
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="text-xs font-medium text-[#2F567E] hover:underline"
                >
                  清空关键词查看全部历史采购价
                </button>
              )}
            </div>
          ) : (
            <table className="w-full min-w-[780px] border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-slate-500 shadow-[0_1px_0_#e2e8f0]">
                <tr>
                  <th className="w-14 px-3 py-2">图片</th>
                  <th className="px-3 py-2">型号 / SKU</th>
                  <th className="px-3 py-2">供应商</th>
                  <th className="px-3 py-2 text-right">历史采购单价</th>
                  <th className="px-3 py-2">来源 / 交期</th>
                  <th className="px-3 py-2">日期 / 单号</th>
                  <th className="px-3 py-2">备注</th>
                  <th className="w-24 px-3 py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => {
                  const thumb = rec.images?.[0];
                  return (
                    <tr
                      key={rec.record_key}
                      className="border-t border-slate-100 hover:bg-slate-50/80"
                    >
                      <td className="px-3 py-2">
                        {thumb ? (
                          <button
                            type="button"
                            onClick={() => setZoomImg(thumb.url || thumb.thumbnail_url)}
                            className="h-9 w-9 overflow-hidden rounded-md border border-slate-200 bg-slate-50"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={thumb.thumbnail_url || thumb.url}
                              alt={rec.sku}
                              className="h-full w-full object-cover"
                            />
                          </button>
                        ) : (
                          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-100 bg-slate-50 text-slate-300">
                            <ImageOff className="h-3.5 w-3.5" />
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">{rec.sku || rec.product_name}</div>
                        {rec.specification && (
                          <div className="max-w-[200px] truncate text-[11px] text-slate-400">
                            {rec.specification}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-400">
                          数量 {rec.quantity} {rec.unit}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {rec.supplier_website_name && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                              {rec.supplier_website_name}
                            </span>
                          )}
                          {(() => {
                            const safeLink = safeExternalHttpUrl(rec.supplier_link);
                            if (safeLink) {
                              return (
                                <a
                                  href={safeLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-[#2F567E] hover:underline"
                                >
                                  <span>{rec.supplier_name || "商品链接"}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              );
                            }
                            return (
                              <span className="font-medium text-slate-800">
                                {rec.supplier_name || "未填供应商"}
                              </span>
                            );
                          })()}
                        </div>
                        {rec.supplier_code && (
                          <div className="text-[10px] text-slate-400">{rec.supplier_code}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="font-bold tabular-nums text-[#2F567E]">
                          {formatMoney(rec.currency, rec.unit_price)}
                        </div>
                        {(rec.quoted_unit_price || 0) > 0 && (
                          <div className="mt-0.5 text-[10px] font-semibold tabular-nums text-sky-700">
                            对外 {formatMoney(rec.quote_currency || "USD", rec.quoted_unit_price || 0)}
                          </div>
                        )}
                        {(rec.weight_kg || 0) > 0 && (
                          <div className="text-[10px] text-slate-500">{rec.weight_kg} kg</div>
                        )}
                        {rec.is_selected && (
                          <span className="mt-0.5 inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            已采用
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            rec.source === "supplier_quote"
                              ? "bg-sky-50 text-sky-700"
                              : "bg-indigo-50 text-indigo-700"
                          }`}
                        >
                          {rec.source === "supplier_quote" ? "供应商询价" : "历史成交采购"}
                        </span>
                        {(rec.lead_time_days || 0) > 0 && (
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            交期 {rec.lead_time_days} 天
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-slate-500">
                        <div className="tabular-nums">{formatDate(rec.quoted_at)}</div>
                        <div className="font-mono text-[10px] text-slate-400">{rec.order_no}</div>
                        {rec.salesperson_name && (
                          <div className="text-[10px] text-[#2F567E]">
                            询价：{formatUserDisplayName(rec.salesperson_name)}
                          </div>
                        )}
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2 text-slate-500" title={rec.notes}>
                        {rec.notes || "-"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => onSelect(rec)}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-xs font-semibold text-white hover:bg-[#254566]"
                        >
                          <Check className="h-3 w-3" />
                          采用此价
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {zoomImg && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomImg(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomImg}
            alt="放大预览"
            className="max-h-[85vh] max-w-[90vw] rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
