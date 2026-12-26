"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Calculator, Check, Loader2, Truck, X } from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import type { TradeOrder } from "@/types";
import { getOrderProfitMissingFields } from "@/lib/trade/completeness";

interface TradeProfitSupplementModalProps {
  order: TradeOrder | null;
  currentUserId?: number | null;
  onClose: () => void;
  onSaved: (updated: TradeOrder) => void | Promise<void>;
  onOpenFullPricing?: (order: TradeOrder) => void;
}

export function TradeProfitSupplementModal({
  order,
  currentUserId,
  onClose,
  onSaved,
  onOpenFullPricing,
}: TradeProfitSupplementModalProps) {
  const [freightCurrency, setFreightCurrency] = useState("CNY");
  const [freightAmount, setFreightAmount] = useState("");
  const [freightRate, setFreightRate] = useState("1");
  const [freightNotes, setFreightNotes] = useState("");
  const [freightMode, setFreightMode] = useState<"quoted" | "customer_forwarder">("quoted");
  const [quotedFreight, setQuotedFreight] = useState("");
  const [exchangeRate, setExchangeRate] = useState("");
  const [paymentFee, setPaymentFee] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  const orderId = order?.id ?? null;

  useEffect(() => {
    if (!order) return;
    const fCur = (order.actual_freight_currency || "CNY").toUpperCase();
    setFreightCurrency(fCur);
    setFreightAmount(
      order.actual_freight_amount > 0
        ? String(order.actual_freight_amount)
        : order.actual_freight_confirmed
          ? "0"
          : "",
    );
    setFreightRate(
      fCur === "CNY"
        ? "1"
        : (order.actual_freight_to_cny_rate ?? 0) > 0
          ? String(order.actual_freight_to_cny_rate)
          : "",
    );
    setFreightNotes(order.actual_freight_notes || "");
    setFreightMode(order.freight_mode === "customer_forwarder" ? "customer_forwarder" : "quoted");
    setQuotedFreight(order.quoted_freight_amount > 0 ? String(order.quoted_freight_amount) : "");
    setExchangeRate(order.quote_exchange_rate_cny > 0 ? String(order.quote_exchange_rate_cny) : "");
    setPaymentFee((order.payment_fee_amount ?? 0) > 0 ? String(order.payment_fee_amount) : "");
    setSubmitted(false);
    setError("");
    // Reset only when switching to a different order so background WS updates never wipe user edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  useEffect(() => {
    if (!orderId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [orderId, saving, onClose]);

  if (!order) return null;

  const isDomestic = order.delivery_scope === "domestic";
  const isOrdoroBundled = order.pricing_mode === "ordoro_bundled" && (order.ordoro_gross_amount ?? 0) > 0;
  const currency = (order.currency || "USD").toUpperCase();
  const isForeignCurrency = currency !== "CNY";
  const missingFields = getOrderProfitMissingFields(order);
  const missingCodes = new Set(missingFields.map((m) => m.code));
  const freightAmountEntered = freightAmount.trim() !== "";
  const freightAmountNum = freightAmountEntered ? Number(freightAmount) : NaN;
  const freightAmountValid =
    freightAmountEntered && Number.isFinite(freightAmountNum) && freightAmountNum >= 0;
  const freightRateNum = freightRate.trim() === "" ? 0 : Number(freightRate);
  const exchangeRateNum = exchangeRate.trim() === "" ? 0 : Number(exchangeRate);
  const freightAmountMissing =
    missingCodes.has("actual_freight") &&
    freightMode !== "customer_forwarder" &&
    !freightAmountValid;
  const freightRateMissing =
    freightCurrency !== "CNY" &&
    freightAmountValid &&
    freightAmountNum > 0 &&
    (!Number.isFinite(freightRateNum) || freightRateNum <= 0);
  const exchangeRateMissing =
    isForeignCurrency &&
    missingCodes.has("exchange_rate") &&
    (!Number.isFinite(exchangeRateNum) || exchangeRateNum <= 0);
  const subtitleText =
    order.title &&
    order.customer_name &&
    order.title.trim().toLowerCase().startsWith(order.customer_name.trim().toLowerCase())
      ? order.title
      : [order.customer_name, order.title].filter(Boolean).join(" · ");
  const canEditFreight = Boolean(order.access?.can_view_profit || order.access?.can_edit_freight_cost);
  // Mirror backend SupplementOrderProfit RBAC strictly: only profit viewers OR the order's owner
  // with customer-pricing visibility may submit customer-side fields (prevents 400/403 rejection
  // for non-owner logistics/forwarder staff who only want to enter actual freight).
  const isOrderOwner = Boolean(currentUserId && order.owner_id === currentUserId);
  const canEditCustomerSide = Boolean(
    order.access?.can_view_profit || (isOrderOwner && order.access?.can_view_customer_pricing),
  );
  const canOpenFullPricing = Boolean(
    onOpenFullPricing &&
      (order.access?.can_view_profit ||
        (isOrderOwner && order.access?.can_view_customer_pricing && missingFields.some((m) => m.code === "sales_price"))),
  );

  const handleSave = async (overrides?: {
    actual_freight_amount?: number;
    actual_freight_notes?: string;
    freight_mode?: "quoted" | "customer_forwarder";
  }) => {
    setSubmitted(true);
    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {};
      if (canEditFreight) {
        const origCur = (order.actual_freight_currency || "CNY").toUpperCase();
        const origAmt = order.actual_freight_amount > 0 ? order.actual_freight_amount : 0;
        const origRate = origCur === "CNY" ? 1 : order.actual_freight_to_cny_rate || 0;
        const origNotes = (order.actual_freight_notes || "").trim();

        const nextCur = overrides?.actual_freight_amount !== undefined ? "CNY" : (freightCurrency || "CNY").toUpperCase();
        const hasOverrideAmt = overrides?.actual_freight_amount !== undefined;
        const amt = hasOverrideAmt
          ? overrides.actual_freight_amount!
          : freightAmount.trim() === ""
            ? 0
            : Number(freightAmount);
        if (!Number.isFinite(amt) || amt < 0) {
          throw new Error("请输入有效的运费金额（≥ 0，无运费请填 0）");
        }
        const nextRate = nextCur === "CNY" ? 1 : freightRate.trim() === "" ? 0 : Number(freightRate);
        if (!Number.isFinite(nextRate) || nextRate < 0 || (nextCur !== "CNY" && amt > 0 && nextRate <= 0)) {
          throw new Error(`实际运费为 ${nextCur} 时必须填写有效的兑人民币汇率`);
        }
        const nextNotes =
          overrides?.actual_freight_notes !== undefined
            ? overrides.actual_freight_notes
            : freightNotes.trim();

        const confirmingZeroFreight =
          (hasOverrideAmt && amt === 0) ||
          (freightAmount.trim() !== "" && amt === 0 && !order.actual_freight_confirmed);
        const clearingFreight =
          !hasOverrideAmt &&
          freightAmount.trim() === "" &&
          (origAmt > 0 || Boolean(order.actual_freight_confirmed));
        const freightChanged =
          hasOverrideAmt ||
          overrides?.actual_freight_notes !== undefined ||
          confirmingZeroFreight ||
          clearingFreight ||
          nextCur !== origCur ||
          Math.abs(amt - origAmt) > 1e-6 ||
          Math.abs(nextRate - origRate) > 1e-6 ||
          nextNotes !== origNotes;

        if (freightChanged) {
          payload.actual_freight_currency = nextCur;
          payload.actual_freight_to_cny_rate = nextRate;
          payload.actual_freight_notes = nextNotes;
          if (hasOverrideAmt || freightAmount.trim() !== "") {
            payload.actual_freight_amount = amt;
            payload.actual_freight_confirmed = true;
          } else if (clearingFreight) {
            payload.actual_freight_amount = 0;
            payload.actual_freight_confirmed = false;
          }
        }
      }
      if (canEditCustomerSide) {
        const origMode = order.freight_mode === "customer_forwarder" ? "customer_forwarder" : "quoted";
        const nextMode = overrides?.freight_mode || freightMode;
        if (!isDomestic && !isOrdoroBundled) {
          const origQuoted = order.quoted_freight_amount > 0 ? order.quoted_freight_amount : 0;
          const qf = quotedFreight.trim() === "" ? 0 : Number(quotedFreight);
          if (nextMode === "quoted" && (!Number.isFinite(qf) || qf < 0)) {
            throw new Error("请输入有效的对客报价运费");
          }
          if (
            overrides?.freight_mode !== undefined ||
            nextMode !== origMode ||
            (nextMode === "quoted" && Math.abs(qf - origQuoted) > 1e-6)
          ) {
            payload.freight_mode = nextMode;
            if (nextMode === "quoted") {
              payload.quoted_freight_amount = qf;
            }
          }
        }
        if (isForeignCurrency && exchangeRate.trim() !== "") {
          const fx = Number(exchangeRate);
          if (!Number.isFinite(fx) || fx <= 0) {
            throw new Error("请输入有效的结汇汇率（> 0）");
          }
          if (Math.abs(fx - (order.quote_exchange_rate_cny || 0)) > 1e-6) {
            payload.quote_exchange_rate_cny = fx;
          }
        }
        const origFee = order.payment_fee_amount ?? 0;
        const nextFee = paymentFee.trim() === "" ? 0 : Number(paymentFee);
        if (!Number.isFinite(nextFee) || nextFee < 0) {
          throw new Error("请输入有效的手续费金额");
        }
        if (Math.abs(nextFee - origFee) > 1e-6) {
          payload.payment_fee_amount = nextFee;
        }
      }
      if (Object.keys(payload).length === 0) {
        throw new Error("尚未修改任何费用或汇率项");
      }
      const res = await api.put<TradeOrder>(`/trade/orders/${order.id}/profit-supplement`, payload);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存补全配置失败");
      }
      await onSaved(res.data);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存补全配置失败");
      focusFirstInvalidAfterRender(() => dialogRef.current);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-900/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="补全运费与利润配置"
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 bg-slate-50/80 px-4 py-3 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Truck className="h-4 w-4 text-[#2F567E]" />
              <h3 className="text-sm font-bold text-slate-900">补全运费与利润配置</h3>
              <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#2F567E]">
                {order.order_no}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-slate-500">
              {subtitleText}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5 sm:px-5 sm:py-4">
          {missingFields.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                当前待补全项：
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {missingFields.map((item) => (
                  <span
                    key={item.code}
                    className="inline-flex items-center rounded-md border border-amber-300/80 bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                  >
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {canEditFreight && (
            <div className="space-y-2.5 rounded-xl border border-slate-200/90 bg-slate-50/50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800">
                  {isDomestic ? `国内快递 / 物流费（${freightCurrency}）` : `货代报给我的实际运费（${freightCurrency}）`}
                </label>
                {isDomestic ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void handleSave({
                        actual_freight_amount: 0,
                        actual_freight_notes: freightNotes.trim() || "顺丰到付 / 免运费",
                      })
                    }
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" />
                    客户到付 / 免运费（0元）
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        void handleSave({
                          actual_freight_amount: 0,
                          actual_freight_notes: freightNotes.trim() || "无运费 / 免运费",
                        })
                      }
                      className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" />
                      免运费 / 0元
                    </button>
                    {!isOrdoroBundled && canEditCustomerSide && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void handleSave({
                            actual_freight_amount: 0,
                            actual_freight_notes: "客户自有货代，无我方运费",
                            freight_mode: "customer_forwarder",
                          })
                        }
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                      >
                        客户自有货代
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <div className="mb-1 text-[11px] text-slate-500">
                    实付运费金额（{freightCurrency === "CNY" ? "人民币" : freightCurrency}）
                  </div>
                  <div className="flex items-center gap-1.5">
                    {!isDomestic && (
                      <select
                        value={freightCurrency}
                        onChange={(e) => {
                          const next = e.target.value;
                          setFreightCurrency(next);
                          if (next === "CNY") setFreightRate("1");
                          else if (freightRate === "1") setFreightRate("");
                        }}
                        className="h-9 w-20 shrink-0 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold outline-none focus:border-[#2F567E]"
                      >
                        <option value="CNY">CNY</option>
                        <option value="USD">USD</option>
                        <option value="EUR">EUR</option>
                        <option value="GBP">GBP</option>
                      </select>
                    )}
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={freightAmount}
                      onChange={(e) => setFreightAmount(e.target.value)}
                      placeholder={isDomestic ? "如 23，无运费填 0" : "如 480，无运费填 0"}
                      {...requiredFieldDataAttrs(
                        submitted && freightAmountEntered && (!Number.isFinite(freightAmountNum) || freightAmountNum < 0),
                        freightAmountMissing,
                      )}
                      className={`h-9 w-full rounded-lg border px-3 font-mono text-sm outline-none transition ${requiredFieldClass({
                        missing: freightAmountMissing,
                        error: submitted && freightAmountEntered && (!Number.isFinite(freightAmountNum) || freightAmountNum < 0),
                        normalClass: "border-slate-300 bg-white focus:border-[#2F567E]",
                      })}`}
                    />
                  </div>
                </div>
                {freightCurrency !== "CNY" && (
                  <div>
                    <div className="mb-1 text-[11px] text-slate-500">
                      运费汇率（1 {freightCurrency} = ? CNY）<span className="text-rose-500"> *</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={freightRate}
                      onChange={(e) => setFreightRate(e.target.value)}
                      placeholder="如 7.20"
                      {...requiredFieldDataAttrs(submitted && freightRateMissing, freightRateMissing)}
                      className={`h-9 w-full rounded-lg border px-3 font-mono text-sm outline-none transition ${requiredFieldClass({
                        missing: freightRateMissing,
                        error: submitted && freightRateMissing,
                        normalClass: "border-slate-300 bg-white focus:border-[#2F567E]",
                      })}`}
                    />
                    {submitted && freightRateMissing && (
                      <p className="mt-1 text-[11px] font-medium text-rose-600">
                        请填写有效的 {freightCurrency} 兑人民币汇率
                      </p>
                    )}
                  </div>
                )}
                <div className={freightCurrency !== "CNY" ? "sm:col-span-2" : ""}>
                  <div className="mb-1 text-[11px] text-slate-500">运费备注</div>
                  <input
                    type="text"
                    value={freightNotes}
                    onChange={(e) => setFreightNotes(e.target.value)}
                    placeholder={isDomestic ? "如 顺丰现付 / 顺丰到付" : "如 上海货代 DHL 实收"}
                    className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs outline-none focus:border-[#2F567E]"
                  />
                </div>
              </div>
            </div>
          )}

          {canEditCustomerSide && (
            <div className="space-y-3 rounded-xl border border-slate-200/90 bg-white p-3.5">
              <div className="text-xs font-semibold text-slate-800">收款汇率与对客运费</div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {isForeignCurrency && (
                  <div>
                    <div className="mb-1 text-[11px] text-slate-500">
                      结汇汇率（1 {currency} = ? CNY）{missingCodes.has("exchange_rate") && <span className="text-rose-500"> *</span>}
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={exchangeRate}
                      onChange={(e) => setExchangeRate(e.target.value)}
                      placeholder="如 7.20"
                      {...requiredFieldDataAttrs(
                        submitted && exchangeRate.trim() !== "" && (!Number.isFinite(exchangeRateNum) || exchangeRateNum <= 0),
                        exchangeRateMissing,
                      )}
                      className={`h-9 w-full rounded-lg border px-3 font-mono text-sm outline-none transition ${requiredFieldClass({
                        missing: exchangeRateMissing,
                        error: submitted && exchangeRate.trim() !== "" && (!Number.isFinite(exchangeRateNum) || exchangeRateNum <= 0),
                        normalClass: "border-slate-300 bg-white focus:border-[#2F567E]",
                      })}`}
                    />
                  </div>
                )}
                {!isDomestic && !isOrdoroBundled && (
                  <div>
                    <div className="mb-1 text-[11px] text-slate-500">运费承担方式</div>
                    <select
                      value={freightMode}
                      onChange={(e) =>
                        setFreightMode(e.target.value === "customer_forwarder" ? "customer_forwarder" : "quoted")
                      }
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                    >
                      <option value="quoted">我方报价运费（走我方货代）</option>
                      <option value="customer_forwarder">客户自有货代 / 自提</option>
                    </select>
                  </div>
                )}
                {!isDomestic && !isOrdoroBundled && freightMode === "quoted" && (
                  <div>
                    <div className="mb-1 text-[11px] text-slate-500">对客报价运费（{currency}）</div>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={quotedFreight}
                      onChange={(e) => setQuotedFreight(e.target.value)}
                      placeholder="0.00"
                      className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-[#2F567E]"
                    />
                  </div>
                )}
                <div>
                  <div className="mb-1 text-[11px] text-slate-500">客户代付手续费（{currency}）</div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={paymentFee}
                    onChange={(e) => setPaymentFee(e.target.value)}
                    placeholder="0.00"
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm outline-none focus:border-[#2F567E]"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
          {canOpenFullPricing ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullPricing?.(order);
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/5"
            >
              <Calculator className="h-3.5 w-3.5" />
              完整价格与采购核算
            </button>
          ) : (
            <span className="text-[11px] text-slate-400">补全后自动刷新本单利润统计</span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || (!canEditFreight && !canEditCustomerSide)}
              onClick={() => void handleSave()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs hover:bg-[#254668] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              保存补全
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
