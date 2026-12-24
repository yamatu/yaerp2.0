"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Loader2, Plus, RefreshCw, Wallet, X } from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { amountValue, sanitizeTypedNumber } from "@/lib/tradeNumbers";
import type { TradeCustomerCreditEntry, TradeCustomerCreditLedger } from "@/types";

function money(value: number, currency: string) {
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? "-" : ""}${currency} ${formatted}`;
}

const ENTRY_TYPE_META: Record<
  TradeCustomerCreditEntry["entry_type"],
  { label: string; tone: string }
> = {
  shortage_credit: { label: "缺货转挂账", tone: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  order_apply: { label: "新单抵扣", tone: "bg-sky-50 text-[#2F567E] border-sky-200" },
  refund_payout: { label: "原路退还结清", tone: "bg-amber-50 text-amber-800 border-amber-200" },
  manual_adjust: { label: "手工调账", tone: "bg-slate-100 text-slate-700 border-slate-200" },
};

export function TradeCustomerCreditModal({
  customerId,
  customerName,
  canManage = false,
  onClose,
  onChanged,
  onOpenOrder,
}: {
  customerId: number;
  customerName: string;
  canManage?: boolean;
  onClose: () => void;
  onChanged?: () => void | Promise<void>;
  onOpenOrder?: (orderId: number) => void;
}) {
  const [ledger, setLedger] = useState<TradeCustomerCreditLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAdjust, setShowAdjust] = useState(false);
  const [entryType, setEntryType] = useState<"refund_payout" | "manual_adjust">("refund_payout");
  const [adjustDirection, setAdjustDirection] = useState<"add" | "sub">("add");
  const [currency, setCurrency] = useState("USD");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const adjustFormRef = useRef<HTMLDivElement>(null);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get<TradeCustomerCreditLedger>(`/trade/customers/${customerId}/credits`);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "加载客户挂账账本失败");
      }
      setLedger(res.data);
      if (res.data.balances?.length) {
        setCurrency(res.data.balances[0].currency || "USD");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载客户挂账账本失败");
    } finally {
      setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  const handleSubmit = async () => {
    if (!canManage || submittingRef.current) return;
    setSubmitted(true);
    if (isBlank(currency)) {
      setError("请填写币种（如 USD / CNY）");
      focusFirstInvalidAfterRender(() => adjustFormRef.current);
      return;
    }
    const num = amountValue(amountText);
    if (num <= 0) {
      setError("请输入大于 0 的金额");
      focusFirstInvalidAfterRender(() => adjustFormRef.current);
      return;
    }
    const signedAmount =
      entryType === "refund_payout" ? -num : adjustDirection === "sub" ? -num : num;

    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const res = await api.post<TradeCustomerCreditLedger>(`/trade/customers/${customerId}/credits`, {
        entry_type: entryType,
        currency: currency.trim().toUpperCase() || "USD",
        amount: signedAmount,
        note: note.trim(),
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "登记余额变动失败");
      }
      setLedger(res.data);
      setAmountText("");
      setNote("");
      setSubmitted(false);
      setShowAdjust(false);
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "登记余额变动失败");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-label="客户挂账余额账本"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-xl bg-white shadow-2xl sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
              <Wallet className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                客户挂账余额账本 · {ledger?.customer_name || customerName}
              </h3>
              <p className="text-xs text-slate-500">
                记录历史缺货未退款项与新单抵扣明细；下一单录单/核算时可一键抵扣实付金额，不影响订单真实利润。
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadLedger()}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              title="刷新"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* Current balances */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4">
            <div className="flex flex-wrap items-center gap-3">
              {loading && !ledger ? (
                <div className="inline-flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> 正在加载余额...
                </div>
              ) : ledger?.balances?.length ? (
                ledger.balances.map((b) => (
                  <div
                    key={b.currency}
                    className="rounded-lg border border-amber-200 bg-white px-3.5 py-2 shadow-xs"
                  >
                    <div className="text-[11px] font-medium text-slate-500">当前可用挂账余额（{b.currency}）</div>
                    <div className="mt-0.5 text-lg font-bold tabular-nums text-amber-800">
                      {money(b.balance, b.currency)}
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-sm text-slate-500">该客户当前无待抵扣挂账余额（余额为 0）。</div>
              )}
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowAdjust((prev) => !prev)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {showAdjust ? "收起登记表单" : "登记退还 / 手工调账"}
              </button>
            )}
          </div>

          {/* Adjust / Refund Payout Form */}
          {canManage && showAdjust && (
            <div ref={adjustFormRef} className="space-y-3 rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.03] p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEntryType("refund_payout")}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    entryType === "refund_payout"
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  已原路退还客户（扣减挂账余额）
                </button>
                <button
                  type="button"
                  onClick={() => setEntryType("manual_adjust")}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    entryType === "manual_adjust"
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-white text-slate-700"
                  }`}
                >
                  手工录入/调整历史余额
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                {entryType === "manual_adjust" && (
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600">变动方向</span>
                    <select
                      value={adjustDirection}
                      onChange={(e) => setAdjustDirection(e.target.value as "add" | "sub")}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-[#2F567E]"
                    >
                      <option value="add">增加余额（+）</option>
                      <option value="sub">扣减余额（-）</option>
                    </select>
                  </label>
                )}
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    币种<span className="text-rose-500"> *</span>
                  </span>
                  <input
                    value={currency}
                    onChange={(e) => {
                      setCurrency(e.target.value.toUpperCase());
                      if (error) setError("");
                    }}
                    placeholder="USD"
                    {...requiredFieldDataAttrs(submitted && isBlank(currency), isBlank(currency))}
                    className={`h-9 w-full rounded-lg border px-2.5 text-sm uppercase outline-none transition ${requiredFieldClass({
                      missing: isBlank(currency),
                      error: submitted && isBlank(currency),
                    })}`}
                  />
                  {submitted && isBlank(currency) && (
                    <span className="mt-1 block text-[11px] font-medium text-rose-600">请填写币种</span>
                  )}
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600">
                    金额<span className="text-rose-500"> *</span>
                  </span>
                  <input
                    value={amountText}
                    inputMode="decimal"
                    onChange={(e) => {
                      const clean = sanitizeTypedNumber(e.target.value);
                      if (clean !== null) {
                        setAmountText(clean);
                        if (error) setError("");
                      }
                    }}
                    placeholder="0.00"
                    {...requiredFieldDataAttrs(submitted && amountValue(amountText) <= 0, amountValue(amountText) <= 0)}
                    className={`h-9 w-full rounded-lg border px-2.5 text-sm tabular-nums outline-none transition ${requiredFieldClass({
                      missing: amountValue(amountText) <= 0,
                      error: submitted && amountValue(amountText) <= 0,
                    })}`}
                  />
                  {submitted && amountValue(amountText) <= 0 && (
                    <span className="mt-1 block text-[11px] font-medium text-rose-600">请输入大于 0 的金额</span>
                  )}
                </label>
                <label className={`block ${entryType === "manual_adjust" ? "sm:col-span-1" : "sm:col-span-2"}`}>
                  <span className="mb-1 block text-xs font-medium text-slate-600">说明备注</span>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={entryType === "refund_payout" ? "如：PayPal 原路退还历史缺货余款" : "如：系统上线前历史挂账期初余额"}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-[#2F567E]"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdjust(false)}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmit()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#264667] disabled:opacity-40"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  确认记账
                </button>
              </div>
            </div>
          )}

          {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

          {/* Ledger Entries */}
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-3 py-2.5 font-semibold">时间</th>
                  <th className="border-b border-slate-200 px-3 py-2.5 font-semibold">类型</th>
                  <th className="border-b border-slate-200 px-3 py-2.5 font-semibold">关联订单</th>
                  <th className="border-b border-slate-200 px-3 py-2.5 text-right font-semibold">变动金额</th>
                  <th className="border-b border-slate-200 px-3 py-2.5 font-semibold">说明 / 操作人</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!ledger?.entries?.length ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      暂无挂账往来流水。在订单产品行点击「缺货/退款」选择「转为客户挂账余额」后将自动记账。
                    </td>
                  </tr>
                ) : (
                  ledger.entries.map((entry) => {
                    const meta = ENTRY_TYPE_META[entry.entry_type] || ENTRY_TYPE_META.manual_adjust;
                    const isPositive = entry.amount > 0;
                    return (
                      <tr key={entry.id} className="hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-500 tabular-nums">
                          {new Date(entry.created_at).toLocaleString("zh-CN", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.tone}`}>
                            {isPositive ? <ArrowDownLeft className="h-3 w-3" /> : <ArrowUpRight className="h-3 w-3" />}
                            {meta.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {entry.order_id && entry.order_no ? (
                            onOpenOrder ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenOrder(entry.order_id!);
                                }}
                                className="font-medium text-[#2F567E] hover:underline"
                              >
                                {entry.order_no}
                              </button>
                            ) : (
                              <span className="font-medium text-slate-700">{entry.order_no}</span>
                            )
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums ${
                            isPositive ? "text-emerald-700" : "text-slate-800"
                          }`}
                        >
                          {isPositive ? "+" : ""}
                          {money(entry.amount, entry.currency)}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          <div>{entry.note || "-"}</div>
                          {entry.created_by_name && (
                            <div className="mt-0.5 text-[10px] text-slate-400">操作人：{formatUserDisplayName(entry.created_by_name)}</div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex justify-end border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 hover:bg-slate-50"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
