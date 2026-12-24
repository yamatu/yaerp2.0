"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Globe2, Home, Loader2, MapPin, Truck, X } from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import type { TradeDeliveryScope } from "@/types";
import {
  DOMESTIC_CARRIER_PRESETS,
  DOMESTIC_DELIVERY_PRESETS,
  FORWARDER_HUB_PRESETS,
  FORWARDER_STATUS_OPTIONS,
} from "./TradeForwarderPanel";

interface BatchResult {
  updated_count: number;
  advanced_count: number;
  skipped_count: number;
  skipped?: string[];
}

function todayStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function TradeBatchForwarderModal({
  open,
  orderIds,
  onClose,
  onCompleted,
}: {
  open: boolean;
  orderIds: number[];
  onClose: () => void;
  onCompleted: (summary: string) => void | Promise<void>;
}) {
  const [deliveryScope, setDeliveryScope] = useState<TradeDeliveryScope>("international");
  const [hub, setHub] = useState("上海货代");
  const [forwarderName, setForwarderName] = useState("");
  const [status, setStatus] = useState<"待发货代" | "已发往货代" | "货代已签收">("已发往货代");
  const [domesticCarrier, setDomesticCarrier] = useState("顺丰");
  const [domesticTrackingNo, setDomesticTrackingNo] = useState("");
  const [sentAt, setSentAt] = useState(todayStr);
  const [notes, setNotes] = useState("");
  const [advanceToShipment, setAdvanceToShipment] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  const domestic = deliveryScope === "domestic";
  const hubMissing = !domestic && status !== "待发货代" && isBlank(hub);

  const switchScope = (next: TradeDeliveryScope) => {
    setDeliveryScope(next);
    setHub(next === "domestic" ? "国内直发" : "上海货代");
    setError("");
  };

  useEffect(() => {
    if (!open) return;
    document.body.classList.add("fab-hidden");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("fab-hidden");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, submitting, onClose]);

  if (!open) return null;

  const submit = async () => {
    setSubmitted(true);
    if (!domestic && status !== "待发货代" && !hub.trim()) {
      setError("请选择发往的货代网点（如上海货代、宁波货代）");
      focusFirstInvalidAfterRender(() => dialogRef.current);
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const response = await api.post<BatchResult>("/trade/orders/batch-forwarder", {
        order_ids: orderIds,
        delivery_scope: deliveryScope,
        forwarder_hub: hub.trim() || (domestic ? "国内直发" : ""),
        forwarder_name: forwarderName.trim(),
        forwarder_status: status,
        domestic_carrier: domesticCarrier.trim(),
        domestic_tracking_no: domesticTrackingNo.trim(),
        forwarder_sent_at: status !== "待发货代" ? sentAt : "",
        forwarder_received_at: status === "货代已签收" ? sentAt : "",
        forwarder_notes: notes.trim(),
        advance_to_shipment: advanceToShipment,
      });
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "批量登记发运失败");
      }
      const res = response.data;
      const parts = [
        domestic
          ? `已登记 ${res.updated_count} 笔订单发国内（免国外物流）`
          : `已登记 ${res.updated_count} 笔订单发往 ${hub.trim() || "货代"}（${status}）`,
      ];
      if (res.advanced_count > 0) {
        parts.push(
          domestic
            ? `其中 ${res.advanced_count} 笔已直接完成订单`
            : `其中 ${res.advanced_count} 笔已自动转入国际发货`,
        );
      }
      if (res.skipped_count > 0) {
        parts.push(`跳过 ${res.skipped_count} 笔${res.skipped?.length ? `（${res.skipped.slice(0, 2).join("；")}）` : ""}`);
      }
      await onCompleted(parts.join("，"));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "批量登记发运失败");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/45 p-3 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="批量登记发往货代"
    >
      <div ref={dialogRef} className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Truck className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {domestic ? "批量登记发国内（免国外物流）" : "批量登记发往货代"}
              </h3>
              <p className="text-xs text-slate-500">
                已勾选 {orderIds.length} 笔订单，{domestic ? "直接发往国内收件方，无需国际快递" : "适合多单合并发往上海货代或宁波货代"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              type="button"
              onClick={() => switchScope("international")}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                !domestic ? "bg-indigo-600 text-white shadow-2xs" : "text-slate-600 hover:bg-white"
              }`}
            >
              <Globe2 className="h-3.5 w-3.5" />
              发往货代（走国际）
            </button>
            <button
              type="button"
              onClick={() => switchScope("domestic")}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition ${
                domestic ? "bg-emerald-600 text-white shadow-2xs" : "text-slate-600 hover:bg-white"
              }`}
            >
              <Home className="h-3.5 w-3.5" />
              发国内（免国外物流）
            </button>
          </div>

          <div>
            <div className="flex items-center gap-1 text-xs font-semibold text-slate-700">
              <MapPin className={`h-3.5 w-3.5 ${domestic ? "text-emerald-600" : "text-indigo-500"}`} />
              {domestic ? "国内交付方式" : <>目标货代网点 <span className="text-rose-500">*</span></>}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(domestic ? DOMESTIC_DELIVERY_PRESETS : FORWARDER_HUB_PRESETS).map((preset) => {
                const active = hub.trim() === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setHub(preset)}
                    className={`inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition ${
                      active
                        ? domestic
                          ? "border-emerald-500 bg-emerald-600 text-white"
                          : "border-indigo-500 bg-indigo-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {preset}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div>
                <input
                  value={hub}
                  onChange={(e) => {
                    setHub(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder={domestic ? "交付方式或城市" : "货代网点名称（必填）"}
                  {...requiredFieldDataAttrs(submitted && hubMissing, hubMissing)}
                  className={`h-9 w-full rounded-lg border px-2.5 text-sm outline-none transition ${requiredFieldClass({
                    missing: hubMissing,
                    error: submitted && hubMissing,
                    normalClass: "border-slate-200 bg-white focus:border-indigo-400",
                  })}`}
                />
                {submitted && hubMissing && (
                  <p className="mt-1 text-[11px] font-medium text-rose-600">请选择或填写货代网点</p>
                )}
              </div>
              <input
                value={forwarderName}
                onChange={(e) => setForwarderName(e.target.value)}
                placeholder={domestic ? "收件人/联系备注（可选）" : "货代公司/联系人（可选）"}
                className="h-9 rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-indigo-400"
              />
            </div>
          </div>

          <div>
            <div className="text-xs font-semibold text-slate-700">发运状态 *</div>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {FORWARDER_STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setStatus(opt.value)}
                  className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                    status === opt.value
                      ? opt.activeClass
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {domestic ? opt.domesticLabel : opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block text-xs text-slate-500">
              国内快递 / 方式
              <input
                value={domesticCarrier}
                list="batch-domestic-carriers"
                onChange={(e) => setDomesticCarrier(e.target.value)}
                placeholder="顺丰 / 德邦 / 货拉拉"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-indigo-400"
              />
              <datalist id="batch-domestic-carriers">
                {DOMESTIC_CARRIER_PRESETS.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
            <label className="block text-xs text-slate-500">
              日期
              <input
                type="date"
                value={sentAt}
                onChange={(e) => setSentAt(e.target.value)}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-indigo-400"
              />
            </label>
            <label className="col-span-2 block text-xs text-slate-500">
              国内快递单号（多单拼箱发同一货代可填同一单号）
              <input
                value={domesticTrackingNo}
                onChange={(e) => setDomesticTrackingNo(e.target.value)}
                placeholder="例如：SF1234567890"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-indigo-400"
              />
            </label>
            <label className="col-span-2 block text-xs text-slate-500">
              备注
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="可选，例如：今日下午拼箱发上海货代"
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-indigo-400"
              />
            </label>
          </div>

          {status !== "待发货代" && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-indigo-100 bg-indigo-50/50 px-3 py-2 text-xs text-indigo-900">
              <input
                type="checkbox"
                checked={advanceToShipment}
                onChange={(e) => setAdvanceToShipment(e.target.checked)}
                className="h-4 w-4 rounded border-indigo-300 accent-indigo-600"
              />
              <span>
                {domestic
                  ? "将当前处于「国内发货」环节的选中订单直接标记为「业务完成」"
                  : "将当前处于「发往货代」环节的选中订单同步推进到「国际发货」"}
              </span>
            </label>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            确认批量登记（{orderIds.length} 单）
          </button>
        </div>
      </div>
    </div>
  );
}
