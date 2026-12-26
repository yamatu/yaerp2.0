"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Calculator,
  Check,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  Scale,
  TrendingUp,
  X,
} from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import {
  calculateSupplierQuotePricing,
  currentYearMonth,
  resolveMonthlyExchangeRate,
  roundMoney2,
  safeExternalHttpUrl,
  tradeQuoteAdjustModeLabel,
} from "@/lib/tradeQuotePricing";
import type {
  TradeOrder,
  TradePricingConfig,
  TradeQuoteAdjustMode,
  TradeSupplierQuote,
} from "@/types";

interface SupplierRequoteModalProps {
  order: TradeOrder;
  parentQuote: TradeSupplierQuote;
  pricingConfig?: TradePricingConfig | null;
  onSaved: (order: TradeOrder, message: string) => void;
  onClose: () => void;
}

const SCENARIOS: Array<{
  mode: Exclude<TradeQuoteAdjustMode, "initial">;
  title: string;
  subtitle: string;
  badge: string;
  tone: string;
}> = [
  {
    mode: "supplier_bargain_keep_price",
    title: "方案 1 · 砍供应商价，对客报价不变",
    subtitle: "采购成功砍低供应商底价，对客报价保持上一轮不变，省下的差价全部增厚我方利润",
    badge: "增厚利润",
    tone: "emerald",
  },
  {
    mode: "cut_margin_only",
    title: "方案 2 · 客户嫌贵，仅降加价利润%",
    subtitle: "供应商底价不变，调低我方加价比例（或输入客户目标价反算利润率）后重新报价",
    badge: "让利促单",
    tone: "amber",
  },
  {
    mode: "supplier_bargain_keep_margin",
    title: "方案 3 · 客户嫌贵，砍供应商价保利润%",
    subtitle: "采购去砍低供应商底价，保持原加价利润%不变，按「新底价 ÷ 汇率 × (1+原利润%)」给出新报价",
    badge: "保利润降报价",
    tone: "sky",
  },
  {
    mode: "both_cut",
    title: "方案 4 · 报价差距大，供应商与利润双砍",
    subtitle: "同时砍低供应商底价并适当下调加价利润%，协同降价拿下客户订单",
    badge: "双管齐下",
    tone: "violet",
  },
];

const QUICK_LEAD_DAYS = [1, 3, 5, 7, 10, 14, 30];

export function SupplierRequoteModal({
  order,
  parentQuote,
  pricingConfig,
  onSaved,
  onClose,
}: SupplierRequoteModalProps) {
  const item = useMemo(
    () => (order.items || []).find((it) => it.id === parentQuote.order_item_id),
    [order.items, parentQuote.order_item_id],
  );
  const qty = item?.quantity && item.quantity > 0 ? item.quantity : parentQuote.quantity || 1;
  const defaultQuoteCurrency = (parentQuote.quote_currency || order.currency || "USD").toUpperCase();
  const defaultRate =
    (parentQuote.exchange_rate || 0) > 0
      ? parentQuote.exchange_rate!
      : resolveMonthlyExchangeRate(pricingConfig, defaultQuoteCurrency, currentYearMonth());
  const baseMarkup =
    parentQuote.markup_percent && parentQuote.markup_percent !== 0
      ? parentQuote.markup_percent
      : pricingConfig?.default_markup_percent ?? 15;

  const baseCalc = useMemo(
    () =>
      calculateSupplierQuotePricing({
        costCurrency: parentQuote.currency || "CNY",
        costUnitPrice: parentQuote.unit_price,
        quoteCurrency: defaultQuoteCurrency,
        exchangeRate: defaultRate,
        markupPercent: baseMarkup,
        quotedUnitPrice: parentQuote.quoted_unit_price || 0,
        preferQuotedPrice: (parentQuote.quoted_unit_price || 0) > 0 && !parentQuote.markup_percent,
        quantity: qty,
        config: pricingConfig,
      }),
    [parentQuote, defaultQuoteCurrency, defaultRate, baseMarkup, qty, pricingConfig],
  );

  const [mode, setMode] = useState<Exclude<TradeQuoteAdjustMode, "initial">>("supplier_bargain_keep_price");
  const [costCurrency, setCostCurrency] = useState((parentQuote.currency || "CNY").toUpperCase());
  const [costPrice, setCostPrice] = useState(String(parentQuote.unit_price || ""));
  const [quoteCurrency, setQuoteCurrency] = useState(defaultQuoteCurrency);
  const [exchangeRate, setExchangeRate] = useState(String(defaultRate));
  const [markupPercent, setMarkupPercent] = useState(String(baseCalc.markupPercent));
  const [targetQuotedPrice, setTargetQuotedPrice] = useState(String(baseCalc.quotedUnitPrice || ""));
  const [preferTargetPrice, setPreferTargetPrice] = useState(false);
  const [supplierLink, setSupplierLink] = useState(parentQuote.supplier_link || "");
  const [leadTimeDays, setLeadTimeDays] = useState(String(parentQuote.lead_time_days || 3));
  const [weightKG, setWeightKG] = useState(
    parentQuote.weight_kg && parentQuote.weight_kg > 0 ? String(parentQuote.weight_kg) : "",
  );
  const [notes, setNotes] = useState("");
  const [syncToSheet, setSyncToSheet] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const handleSelectScenario = (nextMode: Exclude<TradeQuoteAdjustMode, "initial">) => {
    setMode(nextMode);
    setError("");
    if (nextMode === "supplier_bargain_keep_price") {
      setPreferTargetPrice(false);
      setTargetQuotedPrice(String(baseCalc.quotedUnitPrice || ""));
    } else if (nextMode === "cut_margin_only") {
      setCostPrice(String(parentQuote.unit_price || ""));
      setPreferTargetPrice(false);
    } else if (nextMode === "supplier_bargain_keep_margin") {
      setMarkupPercent(String(baseCalc.markupPercent));
      setPreferTargetPrice(false);
    } else {
      setPreferTargetPrice(false);
    }
  };

  const nextCalc = useMemo(() => {
    const rateNum = quoteCurrency === "CNY" ? 1 : Number(exchangeRate) || defaultRate;
    return calculateSupplierQuotePricing({
      costCurrency,
      costUnitPrice: Number(costPrice) || 0,
      quoteCurrency,
      exchangeRate: rateNum,
      markupPercent: Number(markupPercent) || 0,
      quotedUnitPrice: Number(targetQuotedPrice) || 0,
      lockedQuotedUnitPrice: baseCalc.quotedUnitPrice,
      mode,
      preferQuotedPrice: preferTargetPrice && (mode === "cut_margin_only" || mode === "both_cut"),
      quantity: qty,
      config: pricingConfig,
    });
  }, [
    costCurrency,
    costPrice,
    quoteCurrency,
    exchangeRate,
    defaultRate,
    markupPercent,
    targetQuotedPrice,
    baseCalc.quotedUnitPrice,
    mode,
    preferTargetPrice,
    qty,
    pricingConfig,
  ]);

  const costDiffCNY = roundMoney2(nextCalc.costCNY - baseCalc.costCNY);
  const quotedDiff = roundMoney2(nextCalc.quotedUnitPrice - baseCalc.quotedUnitPrice);
  const profitUnitDiffCNY = roundMoney2(nextCalc.profitUnitCNY - baseCalc.profitUnitCNY);
  const profitTotalDiffCNY = roundMoney2(nextCalc.profitTotalCNY - baseCalc.profitTotalCNY);
  const validLink = safeExternalHttpUrl(supplierLink);
  const nextRoundNo = (parentQuote.round_no || 1) + 1;

  const costInvalid = !Number.isFinite(Number(costPrice)) || Number(costPrice) <= 0;
  const leadInvalid = !Number.isFinite(Number.parseInt(leadTimeDays, 10)) || Number.parseInt(leadTimeDays, 10) <= 0;
  const rateInvalid = quoteCurrency !== "CNY" && (!Number.isFinite(Number(exchangeRate)) || Number(exchangeRate) <= 0);

  const handleSubmit = async () => {
    setSubmitted(true);
    const parsedCost = Number(costPrice);
    if (!Number.isFinite(parsedCost) || parsedCost <= 0) {
      setError("请填写大于 0 的供应商底价。");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    const parsedLead = Number.parseInt(leadTimeDays, 10);
    if (!Number.isFinite(parsedLead) || parsedLead <= 0) {
      setError("交期请填写确切的正整数天数（例如 3、7、14）。");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    const parsedRate = quoteCurrency === "CNY" ? 1 : Number(exchangeRate);
    if (quoteCurrency !== "CNY" && (!Number.isFinite(parsedRate) || parsedRate <= 0)) {
      setError(`请填写有效的 1 ${quoteCurrency} 兑人民币汇率。`);
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    if (supplierLink.trim() && !validLink) {
      setError("供应商/商品链接必须是有效的 http:// 或 https:// 网址。");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await api.post<{
        order: TradeOrder;
        synced_sheet_rows?: number;
        sync_warning?: string;
      }>(`/trade/orders/${order.id}/supplier-quotes/${parentQuote.id}/requote`, {
        order_item_id: parentQuote.order_item_id,
        supplier_id: parentQuote.supplier_id || 0,
        supplier_name: parentQuote.supplier_id ? "" : parentQuote.supplier_name,
        supplier_website_name: parentQuote.supplier_website_name || "",
        supplier_link: validLink,
        currency: costCurrency,
        unit_price: parsedCost,
        quote_currency: quoteCurrency,
        exchange_rate: parsedRate,
        markup_percent: nextCalc.markupPercent,
        quoted_unit_price: nextCalc.quotedUnitPrice,
        weight_kg: weightKG.trim() ? Math.max(0, Number(weightKG) || 0) : 0,
        lead_time_days: parsedLead,
        adjust_mode: mode,
        auto_select: true,
        sync_to_sheet: syncToSheet,
        notes: notes.trim(),
      });
      if (res.code !== 0 || !res.data?.order) {
        throw new Error(res.message || "保存新一轮报价失败");
      }
      const syncHint =
        (res.data.synced_sheet_rows || 0) > 0
          ? `，并已自增写入关联报价表新行`
          : res.data.sync_warning
            ? `（${res.data.sync_warning}）`
            : "";
      onSaved(
        res.data.order,
        `已生成第 ${nextRoundNo} 轮报价（${tradeQuoteAdjustModeLabel(mode)}）并自动采用${syncHint}。`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存新一轮报价失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[94] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
    >
      <div ref={dialogRef} className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-[#2F567E] px-2 py-0.5 text-[11px] font-bold text-white">
                <Calculator className="h-3 w-3" />
                第 {nextRoundNo} 轮重新报价
              </span>
              <h2 className="truncate text-base font-bold text-slate-900">
                {parentQuote.sku || parentQuote.product_name}
              </h2>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                数量 {qty} {item?.unit || "件"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              基于第 {parentQuote.round_no || 1} 轮（{parentQuote.supplier_name} · {parentQuote.currency}{" "}
              {parentQuote.unit_price.toLocaleString("zh-CN")} → 对客 {baseCalc.quoteCurrency}{" "}
              {baseCalc.quotedUnitPrice.toLocaleString("zh-CN")}）选择砍价与利润方案，历史轮次永久保留。
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {/* 4 Scenario Selector Cards */}
          <div>
            <div className="mb-2 text-xs font-bold text-slate-700">选择本轮调价 / 砍价方案</div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {SCENARIOS.map((sc) => {
                const active = mode === sc.mode;
                return (
                  <button
                    key={sc.mode}
                    type="button"
                    onClick={() => handleSelectScenario(sc.mode)}
                    className={`rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-[#2F567E] bg-[#2F567E]/[0.05] ring-2 ring-[#2F567E]/15"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{sc.title}</span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          sc.tone === "emerald"
                            ? "bg-emerald-100 text-emerald-800"
                            : sc.tone === "amber"
                              ? "bg-amber-100 text-amber-800"
                              : sc.tone === "sky"
                                ? "bg-sky-100 text-sky-800"
                                : "bg-violet-100 text-violet-800"
                        }`}
                      >
                        {sc.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{sc.subtitle}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Pricing Inputs */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="grid gap-3 sm:grid-cols-12">
              <label className="block text-xs sm:col-span-2">
                <span className="mb-1 block font-semibold text-slate-700">成本币种</span>
                <select
                  value={costCurrency}
                  onChange={(e) => setCostCurrency(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium outline-none focus:border-[#2F567E]"
                >
                  <option value="CNY">CNY ¥</option>
                  <option value="USD">USD $</option>
                  <option value="EUR">EUR €</option>
                  <option value="HKD">HKD</option>
                </select>
              </label>

              <label className="block text-xs sm:col-span-3">
                <span className="mb-1 flex items-center justify-between font-semibold text-slate-700">
                  <span>
                    {mode === "cut_margin_only" ? "供应商底价（不变）" : "砍价后供应商底价"}
                    {mode !== "cut_margin_only" && <span className="ml-0.5 text-rose-500">*</span>}
                  </span>
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  disabled={mode === "cut_margin_only"}
                  value={costPrice}
                  onChange={(e) => setCostPrice(e.target.value)}
                  {...requiredFieldDataAttrs(submitted && costInvalid, costInvalid)}
                  className={`h-9 w-full rounded-lg border px-2.5 text-right font-mono text-sm font-bold text-slate-900 outline-none transition disabled:bg-slate-100 disabled:text-slate-500 ${requiredFieldClass({
                    missing: costInvalid,
                    error: submitted && costInvalid,
                    disabled: mode === "cut_margin_only",
                  })}`}
                />
              </label>

              <label className="block text-xs sm:col-span-2">
                <span className="mb-1 block font-semibold text-slate-700">对外报价币种</span>
                <select
                  value={quoteCurrency}
                  onChange={(e) => {
                    const nextCur = e.target.value;
                    setQuoteCurrency(nextCur);
                    setExchangeRate(
                      nextCur === "CNY"
                        ? "1"
                        : String(resolveMonthlyExchangeRate(pricingConfig, nextCur, currentYearMonth())),
                    );
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium outline-none focus:border-[#2F567E]"
                >
                  <option value="USD">USD $</option>
                  <option value="CNY">CNY ¥</option>
                  <option value="EUR">EUR €</option>
                  <option value="GBP">GBP £</option>
                </select>
              </label>

              <label className="block text-xs sm:col-span-2">
                <span className="mb-1 block font-semibold text-slate-700">
                  本月汇率{quoteCurrency !== "CNY" && <span className="ml-0.5 text-rose-500">*</span>}
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  disabled={quoteCurrency === "CNY"}
                  value={quoteCurrency === "CNY" ? "1" : exchangeRate}
                  onChange={(e) => setExchangeRate(e.target.value)}
                  {...requiredFieldDataAttrs(submitted && rateInvalid, rateInvalid)}
                  className={`h-9 w-full rounded-lg border px-2.5 text-right font-mono text-sm outline-none transition disabled:bg-slate-100 ${requiredFieldClass({
                    missing: rateInvalid,
                    error: submitted && rateInvalid,
                    disabled: quoteCurrency === "CNY",
                  })}`}
                />
              </label>

              <label className="block text-xs sm:col-span-3">
                <span className="mb-1 flex items-center justify-between font-semibold text-slate-700">
                  <span>
                    {mode === "supplier_bargain_keep_price"
                      ? "实际利润加价%"
                      : mode === "supplier_bargain_keep_margin"
                        ? "原加价利润%（锁定）"
                        : "新加价利润%"}
                  </span>
                </span>
                <div className="relative">
                  <input
                    type="number"
                    step="any"
                    disabled={
                      mode === "supplier_bargain_keep_price" ||
                      mode === "supplier_bargain_keep_margin"
                    }
                    value={
                      mode === "supplier_bargain_keep_price" || preferTargetPrice
                        ? String(nextCalc.markupPercent)
                        : markupPercent
                    }
                    onChange={(e) => {
                      setPreferTargetPrice(false);
                      setMarkupPercent(e.target.value);
                    }}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 pr-7 text-right font-mono text-sm font-bold text-[#2F567E] outline-none focus:border-[#2F567E] disabled:bg-slate-100"
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-slate-400">
                    %
                  </span>
                </div>
              </label>
            </div>

            {/* Optional target customer price input for cut_margin_only & both_cut */}
            {(mode === "cut_margin_only" || mode === "both_cut") && (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs">
                <span className="font-semibold text-slate-700">或直接输入客户目标价（自动反算加价%）：</span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono font-bold text-slate-500">{quoteCurrency}</span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={preferTargetPrice ? targetQuotedPrice : String(nextCalc.quotedUnitPrice || "")}
                    onChange={(e) => {
                      setPreferTargetPrice(true);
                      setTargetQuotedPrice(e.target.value);
                    }}
                    className="h-8 w-32 rounded-md border border-slate-200 px-2 text-right font-mono text-sm font-bold text-slate-900 outline-none focus:border-[#2F567E]"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {[5, 8, 10, 12, 15, 20].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => {
                        setPreferTargetPrice(false);
                        setMarkupPercent(String(pct));
                      }}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-[#2F567E] hover:bg-[#2F567E]/10 hover:text-[#2F567E]"
                    >
                      +{pct}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Lead time (exact number) + Optional Weight + Supplier Link */}
            <div className="mt-3 grid gap-3 sm:grid-cols-12">
              <div className="text-xs sm:col-span-4">
                <span className="mb-1 block font-semibold text-slate-700">
                  确切交期（天）<span className="ml-0.5 text-rose-500">*</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={leadTimeDays}
                    onChange={(e) => setLeadTimeDays(e.target.value.replace(/[^\d]/g, ""))}
                    {...requiredFieldDataAttrs(submitted && leadInvalid, leadInvalid)}
                    className={`h-9 w-20 rounded-lg border px-2.5 text-right font-mono text-sm font-bold outline-none transition ${requiredFieldClass({
                      missing: leadInvalid,
                      error: submitted && leadInvalid,
                    })}`}
                  />
                  <span className="text-slate-500">天</span>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_LEAD_DAYS.slice(0, 4).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setLeadTimeDays(String(d))}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          Number(leadTimeDays) === d
                            ? "bg-slate-900 text-white"
                            : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        {d}天
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <label className="block text-xs sm:col-span-3">
                <span className="mb-1 flex items-center gap-1 font-semibold text-slate-700">
                  <Scale className="h-3 w-3 text-slate-400" />
                  单件重量 kg（选填）
                </span>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={weightKG}
                  onChange={(e) => setWeightKG(e.target.value)}
                  placeholder="选填，例如 1.5"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-right font-mono text-sm outline-none focus:border-[#2F567E]"
                />
              </label>

              <label className="block text-xs sm:col-span-5">
                <span className="mb-1 flex items-center justify-between font-semibold text-slate-700">
                  <span className="inline-flex items-center gap-1">
                    <Link2 className="h-3 w-3 text-slate-400" />
                    供应商 / 商品链接（选填）
                  </span>
                  {validLink && (
                    <a
                      href={validLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#2F567E] hover:underline"
                    >
                      打开链接
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </span>
                <input
                  type="url"
                  value={supplierLink}
                  onChange={(e) => setSupplierLink(e.target.value)}
                  placeholder="https://item.taobao.com/... 或 闲鱼/1688 链接"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                />
              </label>
            </div>
          </div>

          {/* Visual Before vs After Profit Comparison Panel */}
          <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50/80 via-white to-sky-50/70 p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                <TrendingUp className="h-4 w-4 text-emerald-600" />
                实时利润与轮次对比（第 {parentQuote.round_no || 1} 轮 → 第 {nextRoundNo} 轮）
              </span>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                公式：{costCurrency} {nextCalc.costUnitPrice.toLocaleString("zh-CN")}
                {quoteCurrency !== "CNY" ? ` ÷ ${nextCalc.exchangeRate}` : ""} ×{" "}
                {(1 + nextCalc.markupPercent / 100).toFixed(4)} = {nextCalc.quoteCurrency}{" "}
                {nextCalc.quotedUnitPrice.toLocaleString("zh-CN")}
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-slate-200/80 bg-white p-2.5">
                <div className="text-[11px] text-slate-500">供应商成本（折合 CNY）</div>
                <div className="mt-1 flex items-center gap-1 font-mono text-sm font-bold text-slate-900">
                  <span className="text-xs font-normal text-slate-400">¥{baseCalc.costCNY.toLocaleString("zh-CN")}</span>
                  <ArrowRight className="h-3 w-3 text-slate-400" />
                  <span>¥{nextCalc.costCNY.toLocaleString("zh-CN")}</span>
                </div>
                <div className={`mt-0.5 text-[11px] font-semibold ${costDiffCNY < 0 ? "text-emerald-700" : costDiffCNY > 0 ? "text-rose-600" : "text-slate-400"}`}>
                  {costDiffCNY === 0 ? "成本不变" : `${costDiffCNY > 0 ? "+" : ""}¥${costDiffCNY.toLocaleString("zh-CN")}`}
                </div>
              </div>

              <div className="rounded-lg border border-[#2F567E]/25 bg-white p-2.5">
                <div className="text-[11px] text-slate-500">给业务员 / 对客新单价</div>
                <div className="mt-1 flex items-center gap-1 font-mono text-sm font-bold text-[#2F567E]">
                  <span className="text-xs font-normal text-slate-400">
                    {baseCalc.quoteCurrency} {baseCalc.quotedUnitPrice.toLocaleString("zh-CN")}
                  </span>
                  <ArrowRight className="h-3 w-3 text-slate-400" />
                  <span>
                    {nextCalc.quoteCurrency} {nextCalc.quotedUnitPrice.toLocaleString("zh-CN")}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-500">
                  {quotedDiff === 0
                    ? "对客报价锁定不变"
                    : `${quotedDiff > 0 ? "+" : ""}${nextCalc.quoteCurrency} ${quotedDiff.toLocaleString("zh-CN")}`}
                </div>
              </div>

              <div className="rounded-lg border border-emerald-200 bg-white p-2.5">
                <div className="text-[11px] text-slate-500">单件利润（加价 {nextCalc.markupPercent}%）</div>
                <div className={`mt-1 font-mono text-sm font-bold ${nextCalc.profitUnitCNY >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                  ¥{nextCalc.profitUnitCNY.toLocaleString("zh-CN")}
                  {nextCalc.quoteCurrency !== "CNY" && (
                    <span className="ml-1 text-[11px] font-medium text-slate-500">
                      ({nextCalc.quoteCurrency} {nextCalc.profitUnitQuote.toLocaleString("zh-CN")})
                    </span>
                  )}
                </div>
                <div
                  className={`mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-semibold ${
                    profitUnitDiffCNY > 0
                      ? "text-emerald-700"
                      : profitUnitDiffCNY < 0
                        ? "text-amber-700"
                        : "text-slate-400"
                  }`}
                >
                  {profitUnitDiffCNY > 0 ? (
                    <ArrowUpRight className="h-3 w-3" />
                  ) : profitUnitDiffCNY < 0 ? (
                    <ArrowDownRight className="h-3 w-3" />
                  ) : null}
                  {profitUnitDiffCNY === 0
                    ? "单件利润不变"
                    : `较上轮 ${profitUnitDiffCNY > 0 ? "+" : ""}¥${profitUnitDiffCNY.toLocaleString("zh-CN")}`}
                </div>
              </div>

              <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 p-2.5">
                <div className="text-[11px] font-medium text-emerald-800">整行总利润（×{qty}）</div>
                <div className={`mt-1 font-mono text-base font-extrabold ${nextCalc.profitTotalCNY >= 0 ? "text-emerald-800" : "text-rose-600"}`}>
                  ¥{nextCalc.profitTotalCNY.toLocaleString("zh-CN")}
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                  毛利率 {nextCalc.grossMarginPercent}%
                  {profitTotalDiffCNY !== 0 &&
                    ` · ${profitTotalDiffCNY > 0 ? "+" : ""}¥${profitTotalDiffCNY.toLocaleString("zh-CN")}`}
                </div>
              </div>
            </div>
          </div>

          {/* Notes + Auto-Append toggle */}
          <div className="grid gap-3 sm:grid-cols-12">
            <label className="block text-xs sm:col-span-7">
              <span className="mb-1 block font-semibold text-slate-700">本轮砍价 / 调价说明（选填）</span>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="例如：与供应商二次议价降了 700 元，或客户反馈目标价 $1100"
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-[#2F567E]"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-2 text-xs font-medium text-teal-900 sm:col-span-5">
              <input
                type="checkbox"
                checked={syncToSheet}
                onChange={(e) => setSyncToSheet(e.target.checked)}
                className="rounded border-teal-400"
              />
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-teal-700" />
              <span>自动自增写入关联报价表（新行，不修改历史行）</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <span className="text-xs text-slate-500">
            保存后自动采用第 {nextRoundNo} 轮并同步最新对客建议价给业务员
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSubmit()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white hover:bg-[#234364] disabled:opacity-45"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              保存第 {nextRoundNo} 轮报价并采用
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
