"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, PackageCheck, Truck, X } from "lucide-react";
import api from "@/lib/api";
import { SupplierInlineSelect } from "@/components/trade/SupplierInlineSelect";
import {
  DOMESTIC_SUPPLIER_CARRIERS,
  PURCHASE_CURRENCY_OPTIONS,
} from "@/components/trade/TradePurchaseHelpers";
import type {
  BatchTradeProcurementItemRef,
  BatchTradeProcurementResult,
  TradePurchaseStatus,
  TradeSupplier,
} from "@/types";

export interface BatchPurchaseTarget {
  order_id: number;
  order_no: string;
  order_stage: string;
  order_item_id: number;
  sku: string;
}

interface TradePurchaseBatchModalProps {
  targets: BatchPurchaseTarget[];
  suppliers: TradeSupplier[];
  onClose: () => void;
  onSuccess: (result: BatchTradeProcurementResult) => void | Promise<void>;
}

export function TradePurchaseBatchModal({
  targets,
  suppliers,
  onClose,
  onSuccess,
}: TradePurchaseBatchModalProps) {
  const [supplierID, setSupplierID] = useState(0);
  const [supplierName, setSupplierName] = useState("");
  const [purchaseCurrency, setPurchaseCurrency] = useState("");
  const [purchaseStatus, setPurchaseStatus] = useState<"" | TradePurchaseStatus>("");
  const [supplierCarrier, setSupplierCarrier] = useState("");
  const [supplierTrackingNo, setSupplierTrackingNo] = useState("");
  const [purchaseOrderNo, setPurchaseOrderNo] = useState("");
  const [expectedArrivalDate, setExpectedArrivalDate] = useState("");
  const [purchaseNote, setPurchaseNote] = useState("");
  const [advanceReadyOrders, setAdvanceReadyOrders] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const distinctOrderCount = useMemo(
    () => new Set(targets.map((t) => t.order_id)).size,
    [targets],
  );
  const hasPurchaseStageOrders = useMemo(
    () => targets.some((t) => t.order_stage === "purchase"),
    [targets],
  );

  const selectedSupplier = useMemo(
    () => suppliers.find((s) => s.id === supplierID),
    [supplierID, suppliers],
  );
  const effectiveSupplierName = (selectedSupplier?.name || supplierName).trim();

  const hasAnyChange = Boolean(
    effectiveSupplierName ||
      purchaseCurrency ||
      purchaseStatus ||
      supplierCarrier.trim() ||
      supplierTrackingNo.trim() ||
      purchaseOrderNo.trim() ||
      expectedArrivalDate.trim() ||
      purchaseNote.trim(),
  );

  const handleSubmit = async () => {
    if (!hasAnyChange) {
      setError("请至少填写一项需要批量更新的采购信息（供应商、状态、国内快递单号或备注）。");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const items: BatchTradeProcurementItemRef[] = targets.map((t) => ({
        order_id: t.order_id,
        order_item_id: t.order_item_id,
      }));
      const payload: Record<string, unknown> = {
        items,
        auto_create_supplier: true,
        advance_ready_orders: advanceReadyOrders,
      };
      if (effectiveSupplierName) payload.supplier_name = effectiveSupplierName;
      if (purchaseCurrency) payload.purchase_currency = purchaseCurrency;
      if (purchaseStatus) payload.purchase_status = purchaseStatus;
      if (supplierCarrier.trim()) payload.supplier_carrier = supplierCarrier.trim();
      if (supplierTrackingNo.trim()) payload.supplier_tracking_no = supplierTrackingNo.trim();
      if (purchaseOrderNo.trim()) payload.purchase_order_no = purchaseOrderNo.trim();
      if (expectedArrivalDate.trim()) payload.expected_arrival_date = expectedArrivalDate.trim();
      if (purchaseNote.trim()) payload.purchase_note = purchaseNote.trim();

      const res = await api.post<BatchTradeProcurementResult>(
        "/trade/orders/batch-procurement",
        payload,
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "批量保存采购信息失败");
      }
      await onSuccess(res.data);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "批量保存采购信息失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="批量采购处理"
        className="flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-base font-semibold text-slate-900">批量采购处理</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              已选 <strong className="text-slate-800">{targets.length}</strong> 个型号（涉及{" "}
              <strong className="text-slate-800">{distinctOrderCount}</strong> 笔业务单）· 留空的字段保持原值不变
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-xs">
            {targets.slice(0, 8).map((t) => (
              <span
                key={`${t.order_id}-${t.order_item_id}`}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700"
              >
                <span className="font-mono text-slate-400">{t.order_no}</span>
                <span className="font-semibold">{t.sku}</span>
              </span>
            ))}
            {targets.length > 8 && (
              <span className="rounded-md bg-slate-200/80 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                +{targets.length - 8} 项
              </span>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                统一指定供应商（支持搜索或直接输入新供应商）
              </label>
              <SupplierInlineSelect
                suppliers={suppliers}
                value={supplierID}
                pendingName={supplierName}
                onChange={(id, sup) => {
                  setSupplierID(id);
                  setSupplierName(sup?.name || "");
                  if (sup?.default_currency && !purchaseCurrency) {
                    setPurchaseCurrency(sup.default_currency.toUpperCase());
                  }
                }}
                onUseName={(name) => {
                  setSupplierID(0);
                  setSupplierName(name);
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                批量采购状态
              </label>
              <select
                value={purchaseStatus}
                onChange={(e) => setPurchaseStatus(e.target.value as "" | TradePurchaseStatus)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12"
              >
                <option value="">保持原状态不变</option>
                <option value="已采购">标记为：已采购（全额采齐）</option>
                <option value="部分采购">标记为：部分采购</option>
                <option value="待采购">重置为：待采购</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                采购币种
              </label>
              <select
                value={purchaseCurrency}
                onChange={(e) => setPurchaseCurrency(e.target.value)}
                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/12"
              >
                <option value="">保持原币种不变</option>
                {PURCHASE_CURRENCY_OPTIONS.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Truck className="h-3.5 w-3.5 text-[#2F567E]" />
              供应商发往仓库 · 国内物流信息（同箱合寄可一次填入）
            </div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {DOMESTIC_SUPPLIER_CARRIERS.slice(0, 7).map((carrier) => (
                <button
                  key={carrier}
                  type="button"
                  onClick={() => setSupplierCarrier(carrier)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition ${
                    supplierCarrier === carrier
                      ? "border-[#2F567E] bg-[#2F567E] text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:border-[#2F567E]/40"
                  }`}
                >
                  {carrier}
                </button>
              ))}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                value={supplierCarrier}
                onChange={(e) => setSupplierCarrier(e.target.value)}
                placeholder="快递公司（如 顺丰 / 德邦）"
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E]"
              />
              <input
                value={supplierTrackingNo}
                onChange={(e) => setSupplierTrackingNo(e.target.value)}
                placeholder="国内快递单号（同步给仓库收货）"
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm outline-none focus:border-[#2F567E]"
              />
              <input
                value={purchaseOrderNo}
                onChange={(e) => setPurchaseOrderNo(e.target.value)}
                placeholder="1688 / 淘宝 / 工厂采购单号（选填）"
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 font-mono text-sm outline-none focus:border-[#2F567E]"
              />
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-500">
                <span className="shrink-0">预计到仓</span>
                <input
                  type="date"
                  value={expectedArrivalDate}
                  onChange={(e) => setExpectedArrivalDate(e.target.value)}
                  className="h-8 min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none"
                />
              </label>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              采购备注（选填，例如：含税票 / 货期说明）
            </label>
            <input
              value={purchaseNote}
              onChange={(e) => setPurchaseNote(e.target.value)}
              placeholder="输入采购说明..."
              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E]"
            />
          </div>

          {hasPurchaseStageOrders && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3 text-xs">
              <input
                type="checkbox"
                checked={advanceReadyOrders}
                onChange={(e) => setAdvanceReadyOrders(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-[#2F567E]"
              />
              <span className="text-slate-700">
                <strong className="font-semibold text-emerald-900">
                  自动将已采齐的订单推进到「仓库到货」
                </strong>
                <span className="mt-0.5 block text-slate-500">
                  仅推进所有有效型号均已满足条件的采购阶段订单，未采齐的订单自动留在采购中。
                </span>
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={saving || !hasAnyChange}
            onClick={() => void handleSubmit()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : advanceReadyOrders ? (
              <PackageCheck className="h-4 w-4" />
            ) : (
              <Check className="h-4 w-4" />
            )}
            确认批量更新 ({targets.length} 项)
          </button>
        </div>
      </div>
    </div>
  );
}
