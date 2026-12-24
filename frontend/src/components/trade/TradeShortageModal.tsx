"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Wallet, X } from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { amountValue, sanitizeTypedNumber } from "@/lib/tradeNumbers";
import type { TradeOrder, TradeOrderItem, TradeShortageSettlement } from "@/types";

function money(value: number, currency: string) {
  return `${currency} ${value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function TradeShortageModal({
  order,
  item,
  onClose,
  onUpdated,
}: {
  order: TradeOrder;
  item: TradeOrderItem;
  onClose: () => void;
  onUpdated: (order: TradeOrder) => void | Promise<void>;
}) {
  const currency = (order.currency || "USD").toUpperCase();
  const hasExisting = (item.cancelled_quantity || 0) > 0 && Boolean(item.cancel_settlement);
  const defaultSettlement: TradeShortageSettlement =
    item.cancel_settlement === "credit" || item.cancel_settlement === "refunded"
      ? item.cancel_settlement
      : order.source === "ordoro"
        ? "credit"
        : "refunded";

  const [settlement, setSettlement] = useState<TradeShortageSettlement>(defaultSettlement);
  const [cancelledQty, setCancelledQty] = useState<string>(() =>
    hasExisting ? String(item.cancelled_quantity) : String(item.quantity || 1),
  );
  const [freightRefund, setFreightRefund] = useState<string>(() => {
    if (hasExisting) return item.cancel_freight_refund ? String(item.cancel_freight_refund) : "0";
    return item.freight_amount ? String(item.freight_amount) : "0";
  });
  const [reason, setReason] = useState(item.cancel_reason || "");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const parsedCancelQty = Math.min(item.quantity || 0, amountValue(cancelledQty));
  const parsedFreightRefund = Math.min(item.freight_amount || 0, amountValue(freightRefund));
  const effectiveQty = Math.max(0, (item.quantity || 0) - parsedCancelQty);

  const prorate = order.pricing_mode==="ordoro_bundled" && !item.quoted_price && !!order.ordoro_gross_amount;
  const preview = useMemo(() => {
    if(prorate){
      const qty=(order.items||[]).filter(it=>it.cancelled_quantity||!(it.workflow_data?.supplier_unavailable||it.workflow_data?.customer_declined)).reduce((total,it)=>total+it.quantity,0);
      const amount=qty?Math.round(Math.max(0,(order.ordoro_gross_amount||0)-(order.payment_fee_amount||0))*parsedCancelQty/qty*100)/100:0;
      return {goodsDeduct:amount,totalDeduct:amount};
    }
    const goodsDeduct = parsedCancelQty * (item.quoted_price || 0);
    const totalDeduct = Math.round((goodsDeduct + parsedFreightRefund) * 100) / 100;
    return { goodsDeduct, totalDeduct };
  }, [prorate,order,parsedCancelQty, parsedFreightRefund, item.quoted_price]);

  const handleQtyChange = (raw: string) => {
    const clean = sanitizeTypedNumber(raw);
    if (clean === null) return;
    setCancelledQty(clean);
    const qtyNum = Math.min(item.quantity || 0, amountValue(clean));
    if ((item.quantity || 0) > 0 && (item.freight_amount || 0) > 0) {
      const prorated = Math.round((item.freight_amount || 0) * (qtyNum / item.quantity) * 100) / 100;
      setFreightRefund(String(prorated));
    }
  };

  const submit = async (targetSettlement: TradeShortageSettlement) => {
    const isRestore = targetSettlement === "";
    if (!isRestore) setSubmitted(true);
    if (!isRestore && parsedCancelQty <= 0) {
      setError("缺货取消数量必须大于 0");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    if (!isRestore && targetSettlement === "credit" && !order.customer_id) {
      setError("该订单未关联客户档案，无法转为客户挂账余额；请先关联客户或选择原路退款。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await api.put<TradeOrder>(`/trade/orders/${order.id}/items/${item.id}/shortage`, {
        cancelled_quantity: isRestore ? 0 : parsedCancelQty,
        settlement: targetSettlement,
        freight_refund: isRestore ? 0 : parsedFreightRefund,
        reason: isRestore ? "" : reason.trim(),
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存缺货处理失败");
      }
      await onUpdated(res.data);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存缺货处理失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-label="缺货退款与挂账处理"
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-xl bg-white shadow-2xl sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">缺货退款 / 客户挂账处理</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {order.order_no} · 第 {item.line_no} 行 · <span className="font-medium text-slate-700">{item.sku || item.product_name}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {/* Item context strip */}
          <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
            <div>
              <div className="text-slate-500">原订数量</div>
              <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">
                {item.quantity} {item.unit || "件"}
              </div>
            </div>
            <div>
              <div className="text-slate-500">单件售价</div>
              <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">{money(item.quoted_price || 0, currency)}</div>
            </div>
            <div>
              <div className="text-slate-500">该行客户付运费</div>
              <div className="mt-0.5 font-semibold text-slate-900 tabular-nums">{money(item.freight_amount || 0, currency)}</div>
            </div>
          </div>

          {/* Two settlement modes */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">选择财务处理方式</div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setSettlement("credit")}
                className={`rounded-xl border p-3 text-left transition ${
                  settlement === "credit"
                    ? "border-[#2F567E] bg-[#2F567E]/[0.05] ring-1 ring-[#2F567E]/30"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <Wallet className={`h-4 w-4 ${settlement === "credit" ? "text-[#2F567E]" : "text-slate-400"}`} />
                  转为客户挂账余额
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  适合 Ordoro / 老客户：未退回 PayPal，将缺货金额记入客户余额，<strong>下一单直接抵扣</strong>，本单不虚增利润。
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSettlement("refunded")}
                className={`rounded-xl border p-3 text-left transition ${
                  settlement === "refunded"
                    ? "border-[#2F567E] bg-[#2F567E]/[0.05] ring-1 ring-[#2F567E]/30"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-slate-900">
                  <RotateCcw className={`h-4 w-4 ${settlement === "refunded" ? "text-[#2F567E]" : "text-slate-400"}`} />
                  原路退款给客户
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  适合信用卡 / 批单部分缺货：把该型号（或部分数量）货款原路退回，直接从本单收入与成本中扣除。
                </p>
              </button>
            </div>
          </div>

          {/* Quantity + Freight Refund */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
                <span>
                  缺货取消数量（最多 {item.quantity}）<span className="text-rose-500"> *</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleQtyChange(String(item.quantity || 1))}
                  className="text-[#2F567E] hover:underline"
                >
                  整行全部缺货
                </button>
              </div>
              <input
                value={cancelledQty}
                inputMode="decimal"
                onChange={(e) => {
                  handleQtyChange(e.target.value);
                  if (error) setError("");
                }}
                {...requiredFieldDataAttrs(submitted && parsedCancelQty <= 0, parsedCancelQty <= 0)}
                className={`h-9 w-full rounded-lg border px-3 text-sm tabular-nums outline-none transition ${requiredFieldClass({
                  missing: parsedCancelQty <= 0,
                  error: submitted && parsedCancelQty <= 0,
                })}`}
              />
              {submitted && parsedCancelQty <= 0 && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">缺货取消数量必须大于 0</p>
              )}
              <div className="mt-1 text-[11px] text-slate-500">
                剩余有效履约数量：<strong className="text-slate-800">{effectiveQty} {item.unit || "件"}</strong>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600">
                <span>退还对应运费（{currency}）</span>
                {(item.freight_amount || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setFreightRefund(String(item.freight_amount || 0))}
                    className="text-[#2F567E] hover:underline"
                  >
                    退全额运费
                  </button>
                )}
              </div>
              <input
                value={freightRefund}
                inputMode="decimal"
                onChange={(e) => {
                  const clean = sanitizeTypedNumber(e.target.value);
                  if (clean !== null) setFreightRefund(clean);
                }}
                className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm tabular-nums outline-none focus:border-[#2F567E]"
              />
              <div className="mt-1 text-[11px] text-slate-500">
                按比例自动预填，可手工修改（不超过 {money(item.freight_amount || 0, currency)}）。
              </div>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">缺货原因 / 协商说明（选填）</label>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="例如：国内无现货，已和客户确认转入挂账下次下单抵扣"
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E]"
            />
          </div>

          {/* Live Financial Impact */}
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-amber-900">
              <AlertTriangle className="h-4 w-4 text-amber-700" />
              {prorate?"缺少分项价格，按货款及运费小计的数量占比计算，已含运费。请先核对金额。":"保存后的账务变动预览"}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 text-slate-700">
              <div>
                从本单扣减收入：
                <strong className="ml-1 tabular-nums text-slate-900">-{money(preview.totalDeduct, currency)}</strong>
              </div>
              <div>
                {settlement === "credit" ? (
                  <>
                    记入客户挂账余额：
                    <strong className="ml-1 tabular-nums text-emerald-700">+{money(preview.totalDeduct, currency)}</strong>
                  </>
                ) : (
                  <>
                    原路退款金额：
                    <strong className="ml-1 tabular-nums text-rose-700">{money(preview.totalDeduct, currency)}</strong>
                  </>
                )}
              </div>
            </div>
            <div className="mt-1.5 text-[11px] text-slate-600">
              {effectiveQty === 0
                ? "整行取消后，该 SKU 将自动从本单采购/入库/质检/装箱卡点与利润计算中剔除，不再阻塞发货。"
                : `本行将按剩余有效数量 ${effectiveQty} ${item.unit || "件"} 计算收入、采购成本与入库/装箱数量。`}
            </div>
          </div>

          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <div>
            {hasExisting && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void submit("")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                恢复正常供货（撤销缺货）
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void submit(settlement)}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white hover:bg-[#264667] disabled:opacity-40"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {settlement === "credit" ? "确认并转入客户余额" : "确认原路退款扣减"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
