"use client";

import { useEffect, useState } from "react";
import {
  Calendar,
  Check,
  Clock,
  ImageOff,
  Loader2,
  Scale,
  Search,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { tradeAPI } from "@/lib/api";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type { TradeCallableQuote } from "@/types";

function formatCallableMoney(currency: string, value: number) {
  if (!Number.isFinite(value) || value <= 0) return "-";
  return `${(currency || "USD").toUpperCase()} ${value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`;
}

function formatDateShort(raw?: string | null) {
  if (!raw) return "";
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw.slice(0, 10) : d.toLocaleDateString("zh-CN");
}

interface CallableQuotePickerModalProps {
  initialQuery?: string;
  title?: string;
  subtitle?: string;
  onSelect: (quote: TradeCallableQuote) => void;
  onClose: () => void;
}

/**
 * Reusable zero-cost picker modal backed strictly by GET /api/trade/callable-quotes.
 * Renders ONLY SKU, photos, callable price, weight, lead time, validity, salesperson, and public notes.
 */
export function CallableQuotePickerModal({
  initialQuery = "",
  title = "从采购核价库调用报价",
  subtitle = "选择归属你的采购核价记录，一键回填 SKU、对外报价、重量与产品图片",
  onSelect,
  onClose,
}: CallableQuotePickerModalProps) {
  const [search, setSearch] = useState(initialQuery);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQuery.trim());
  const [items, setItems] = useState<TradeCallableQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 240);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void tradeAPI
      .listCallableQuotes({ search: debouncedSearch, limit: 100 })
      .then((res) => {
        if (cancelled) return;
        if (res.code !== 0) throw new Error(res.message || "加载可调用报价失败");
        setItems(res.data || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "加载可调用报价失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (zoomUrl) {
          setZoomUrl(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, zoomUrl]);

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[110] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[90vh] sm:rounded-xl sm:pb-0">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-900 sm:text-base">{title}</h2>
              <p className="truncate text-xs text-slate-500">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 sm:px-5">
          <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm focus-within:border-[#2F567E] focus-within:ring-2 focus-within:ring-[#2F567E]/15">
            <Search className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索 SKU / 型号、品名、规格或核价编号..."
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-slate-800 outline-none placeholder:text-slate-400"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </label>
        </div>

        {/* List */}
        <div className="min-h-[260px] flex-1 overflow-y-auto p-3.5 sm:p-5">
          {error && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex h-48 items-center justify-center text-sm text-slate-400">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#2F567E]" />
              正在加载可调用报价...
            </div>
          ) : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 py-12 text-center">
              <Sparkles className="h-8 w-8 text-slate-300" />
              <div className="mt-2 text-sm font-semibold text-slate-700">
                {debouncedSearch ? `没有找到「${debouncedSearch}」对应的可调用报价` : "暂无归属你的可调用核价"}
              </div>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                采购在「核价与报价库」录入对外报价并归属给你后，这里会自动出现并支持一键调用。
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map((item) => {
                const cover = item.images?.[0];
                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 transition hover:border-[#2F567E]/45 hover:shadow-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      {cover ? (
                        <button
                          type="button"
                          onClick={() => setZoomUrl(cover.url || cover.thumbnail_url)}
                          className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                          title="点击放大产品图"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={cover.thumbnail_url || cover.url}
                            alt={item.sku}
                            className="h-full w-full object-cover"
                          />
                          {item.images.length > 1 && (
                            <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/75 px-1 text-[9px] font-semibold text-white">
                              {item.images.length}图
                            </span>
                          )}
                        </button>
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-slate-100 bg-slate-50 text-slate-300">
                          <ImageOff className="h-5 w-5" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="break-all font-mono text-sm font-bold text-slate-950">
                            {item.sku || item.product_name}
                          </span>
                          {item.quote_code && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                              {item.quote_code}
                            </span>
                          )}
                          {item.salesperson_name && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                              <User className="h-2.5 w-2.5" />
                              {formatUserDisplayName(item.salesperson_name)}
                            </span>
                          )}
                        </div>
                        {item.specification && (
                          <div className="mt-0.5 truncate text-xs text-slate-500">
                            {item.specification}
                          </div>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center rounded-md bg-[#2F567E]/8 px-2 py-0.5 font-mono font-bold text-[#2F567E]">
                            {formatCallableMoney(item.callable_currency, item.callable_unit_price)}
                          </span>
                          {item.weight_kg > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                              <Scale className="h-3 w-3 text-slate-400" />
                              {item.weight_kg} kg
                            </span>
                          )}
                          {(item.lead_time_days || 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                              <Clock className="h-3 w-3 text-slate-400" />
                              交期 {item.lead_time_days} 天
                            </span>
                          )}
                          {item.valid_until && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                              <Calendar className="h-3 w-3 text-slate-400" />
                              有效至 {formatDateShort(item.valid_until)}
                            </span>
                          )}
                        </div>
                        {item.public_notes && (
                          <div className="mt-1 text-xs text-slate-600">{item.public_notes}</div>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelect(item)}
                      className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white transition hover:bg-[#244465]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      调用此报价
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-500 sm:px-5">
          <span>共 {items.length} 条可调用核价</span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-slate-200 bg-white px-3.5 font-semibold text-slate-700 hover:bg-slate-100"
          >
            关闭
          </button>
        </div>
      </div>

      {zoomUrl && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomUrl(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomUrl}
            alt="产品图预览"
            className="max-h-[88vh] max-w-[92vw] rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
