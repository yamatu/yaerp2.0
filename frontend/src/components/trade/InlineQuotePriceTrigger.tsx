"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Calendar,
  Check,
  ChevronDown,
  ExternalLink,
  FileSpreadsheet,
  Loader2,
  Search,
  Sparkles,
  Store,
} from "lucide-react";
import { safeExternalHttpUrl } from "@/lib/tradeQuotePricing";
import type {
  TradeQuoteSheetBatchSummary,
  TradeQuoteSheetMatch,
} from "@/types";

function fmtPrice(currency: string | undefined, value: number | undefined): string {
  if (!value || !Number.isFinite(value)) return "-";
  const cur = (currency || "CNY").toUpperCase();
  const sym = cur === "CNY" ? "¥" : cur === "USD" ? "$" : cur === "EUR" ? "€" : `${cur} `;
  return `${sym}${Number(value.toFixed(2)).toLocaleString("zh-CN")}`;
}

export interface InlineQuotePriceTriggerProps {
  sku: string;
  currentPrice: number;
  currentSupplier?: string;
  summary?: TradeQuoteSheetBatchSummary;
  bindingCount?: number;
  loading?: boolean;
  disabled?: boolean;
  align?: "left" | "right";
  onApplyMatch: (match: TradeQuoteSheetMatch) => Promise<void> | void;
  onOpenFullPicker: () => void;
}

export function InlineQuotePriceTrigger({
  sku,
  currentPrice,
  currentSupplier = "",
  summary,
  bindingCount = 0,
  loading = false,
  disabled = false,
  align = "right",
  onApplyMatch,
  onOpenFullPicker,
}: InlineQuotePriceTriggerProps) {
  const [open, setOpen] = useState(false);
  const [applyingIdx, setApplyingIdx] = useState<number | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const matches = (summary?.top_matches || []).filter(
    (m) => (m.supplier_price ?? 0) > 0 || Boolean(m.supplier_name),
  );
  const hasMatches = matches.length > 0;
  const bestPrice = summary?.latest_supplier_price || matches[0]?.supplier_price || 0;
  const bestCurrency = (summary?.latest_supplier_currency || matches[0]?.supplier_currency || "CNY").toUpperCase();
  const minMatch = matches.reduce<TradeQuoteSheetMatch | null>((lowest, m) => {
    const p = m.supplier_price ?? 0;
    if (p <= 0) return lowest;
    const cur = (m.supplier_currency || "CNY").toUpperCase();
    if (cur !== bestCurrency) return lowest;
    if (!lowest || p < (lowest.supplier_price ?? Infinity)) return m;
    return lowest;
  }, null);
  const allSameCurrency = matches.every(
    (m) => !(m.supplier_price && m.supplier_price > 0) || (m.supplier_currency || "CNY").toUpperCase() === bestCurrency,
  );
  const minPrice = allSameCurrency
    ? summary?.min_supplier_price || minMatch?.supplier_price || 0
    : minMatch?.supplier_price || 0;

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    let rafId = 0;
    const updatePosition = () => {
      if (!btnRef.current) return;
      const rect = btnRef.current.getBoundingClientRect();
      const width = Math.min(372, Math.max(296, window.innerWidth - 24));
      const estHeight = Math.min(340, 110 + matches.length * 64);
      let left = align === "right" ? rect.right - width : rect.left;
      left = Math.max(12, Math.min(window.innerWidth - width - 12, left));
      const spaceBelow = window.innerHeight - rect.bottom - 12;
      const top =
        spaceBelow >= estHeight || spaceBelow >= rect.top
          ? Math.min(window.innerHeight - estHeight - 12, rect.bottom + 6)
          : Math.max(12, rect.top - estHeight - 6);
      setPos((prev) =>
        prev && prev.top === top && prev.left === left && prev.width === width
          ? prev
          : { top, left, width },
      );
    };
    const scheduleUpdate = (ev?: Event) => {
      // Ignore scrolling inside the popover list itself.
      if (ev?.target instanceof Node && popRef.current?.contains(ev.target)) return;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updatePosition();
      });
    };
    updatePosition();
    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("scroll", scheduleUpdate, true);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scroll", scheduleUpdate, true);
    };
  }, [align, matches.length, open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (disabled || !sku.trim()) return null;

  const handlePick = async (match: TradeQuoteSheetMatch, idx: number) => {
    setApplyingIdx(idx);
    try {
      await onApplyMatch(match);
      setOpen(false);
    } catch {
      // Parent handler already surfaces error banner; prevent unhandled rejection.
    } finally {
      setApplyingIdx(null);
    }
  };

  if (loading && !hasMatches) {
    return (
      <div className={`mt-1 flex ${align === "right" ? "justify-end" : "justify-start"}`}>
        <span className="inline-flex items-center gap-1 text-[10px] text-slate-400">
          <Loader2 className="h-2.5 w-2.5 animate-spin" />
          匹配报价表...
        </span>
      </div>
    );
  }

  if (!hasMatches) {
    if (bindingCount === 0) return null;
    return (
      <div className={`mt-1 flex ${align === "right" ? "justify-end" : "justify-start"}`}>
        <button
          type="button"
          onClick={onOpenFullPicker}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50/90 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-500 transition hover:border-[#2F567E]/40 hover:bg-sky-50 hover:text-[#2F567E]"
          title="在关联历史报价表中手动搜索该型号并同步采购单价"
        >
          <Search className="h-2.5 w-2.5" />
          查报价表
        </button>
      </div>
    );
  }

  const needsFill = !currentPrice || currentPrice <= 0;
  const hasLowerOption = currentPrice > 0 && minPrice > 0 && minPrice < currentPrice - 0.01;

  return (
    <div className={`mt-1 flex ${align === "right" ? "justify-end" : "justify-start"}`}>
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold transition ${
          needsFill
            ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            : hasLowerOption
              ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
              : "border-[#2F567E]/25 bg-sky-50/75 text-[#2F567E] hover:bg-sky-100/80"
        }`}
        title="点击选择关联报价表中的历史供应商与采购单价，一键填入"
      >
        <Sparkles className="h-2.5 w-2.5 shrink-0" />
        <span className="truncate">
          {needsFill
            ? `报价表 ${fmtPrice(bestCurrency, bestPrice)}`
            : hasLowerOption
              ? `表内最低 ${fmtPrice(bestCurrency, minPrice)}`
              : `报价表 ${fmtPrice(bestCurrency, bestPrice)}`}
        </span>
        {(summary?.match_count || matches.length) > 1 && (
          <span className="shrink-0 opacity-75">·{summary?.match_count || matches.length}条</span>
        )}
        <ChevronDown className="h-2.5 w-2.5 shrink-0 opacity-70" />
      </button>

      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popRef}
            style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width, zIndex: 95 }}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/18"
          >
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/90 px-3 py-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                  <span className="truncate">关联报价表匹配 · {sku}</span>
                </div>
                <p className="mt-0.5 text-[10.5px] text-slate-500">
                  点击任意一条，立即同步「供应商」与「采购单价」
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-[#2F567E]/10 px-2 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                {summary?.match_count || matches.length} 条
              </span>
            </div>

            <div className="app-scroll max-h-64 divide-y divide-slate-100 overflow-y-auto">
              {matches.map((match, idx) => {
                const isLowest =
                  minPrice > 0 &&
                  (match.supplier_price ?? 0) > 0 &&
                  Math.abs((match.supplier_price ?? 0) - minPrice) < 0.01;
                const isCurrent =
                  currentPrice > 0 &&
                  (match.supplier_price ?? 0) > 0 &&
                  Math.abs((match.supplier_price ?? 0) - currentPrice) < 0.01 &&
                  (!currentSupplier ||
                    !match.supplier_name ||
                    currentSupplier.trim().toLowerCase() === match.supplier_name.trim().toLowerCase());
                return (
                  <button
                    key={`${match.binding_id}-${match.row_number}-${idx}`}
                    type="button"
                    disabled={applyingIdx !== null}
                    onClick={() => void handlePick(match, idx)}
                    className="flex w-full items-start justify-between gap-2.5 px-3 py-2.5 text-left transition hover:bg-sky-50/65 disabled:opacity-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-900">
                          <Store className="h-3 w-3 text-slate-400" />
                          {match.supplier_name || "未标供应商"}
                        </span>
                        {(() => {
                          const safeLink = safeExternalHttpUrl(match.supplier_link);
                          if (!safeLink) return null;
                          return (
                            <a
                              href={safeLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.2 text-[10px] font-semibold text-[#2F567E] hover:bg-sky-100 hover:underline"
                              title={`打开商品链接：${safeLink}`}
                            >
                              链接
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          );
                        })()}
                        {idx === 0 && (
                          <span className="rounded bg-sky-100 px-1.5 py-0.2 text-[10px] font-semibold text-[#2F567E]">
                            最新
                          </span>
                        )}
                        {isLowest && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-700">
                            最低价
                          </span>
                        )}
                        {isCurrent && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.2 text-[10px] font-medium text-slate-600">
                            <Check className="h-2.5 w-2.5" />
                            当前已用
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px] text-slate-500">
                        {match.quote_date && (
                          <span className="inline-flex items-center gap-0.5">
                            <Calendar className="h-2.5 w-2.5" />
                            {match.quote_date}
                          </span>
                        )}
                        <span className="truncate max-w-[170px]" title={`${match.workbook_name} / ${match.sheet_name}`}>
                          {match.sheet_name || match.binding_label}
                        </span>
                      </div>
                      {match.notes && (
                        <div className="mt-0.5 truncate text-[10px] text-slate-400">
                          {match.notes}
                        </div>
                      )}
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="font-mono text-sm font-bold text-emerald-700">
                        {applyingIdx === idx ? (
                          <Loader2 className="ml-auto h-4 w-4 animate-spin text-[#2F567E]" />
                        ) : (
                          fmtPrice(match.supplier_currency, match.supplier_price)
                        )}
                      </div>
                      {match.sales_price && match.sales_price > 0 ? (
                        <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                          曾报 {fmtPrice(match.sales_currency, match.sales_price)}
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/80 px-3 py-2">
              <span className="text-[10px] text-slate-400">同步后自动重算实时利润</span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenFullPicker();
                }}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/10"
              >
                <Search className="h-3 w-3" />
                展开全部 / 筛选
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
