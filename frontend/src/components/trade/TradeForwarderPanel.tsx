"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Loader2,
  MapPin,
  PackageCheck,
  Save,
  Truck,
} from "lucide-react";
import api from "@/lib/api";
import type { TradeOrder } from "@/types";

export const FORWARDER_HUB_PRESETS = [
  "上海货代",
  "宁波货代",
  "深圳货代",
  "义乌货代",
  "广州货代",
  "香港货代",
];

export const DOMESTIC_CARRIER_PRESETS = [
  "顺丰",
  "德邦",
  "跨越",
  "中通",
  "圆通",
  "韵达",
  "货拉拉",
  "自送",
];

export const FORWARDER_STATUS_OPTIONS = [
  {
    value: "待发货代",
    label: "待发货代",
    desc: "货在仓库，尚未发给货代",
    activeClass: "border-amber-400 bg-amber-50 text-amber-800 ring-1 ring-amber-200",
    dotClass: "bg-amber-500",
  },
  {
    value: "已发往货代",
    label: "已发往货代",
    desc: "国内已发出，正运往货代仓",
    activeClass: "border-sky-400 bg-sky-50 text-sky-800 ring-1 ring-sky-200",
    dotClass: "bg-sky-500",
  },
  {
    value: "货代已签收",
    label: "货代已签收",
    desc: "货代已收货，可安排走 DHL 等国际快递",
    activeClass: "border-emerald-400 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
    dotClass: "bg-emerald-500",
  },
] as const;

export function normalizeForwarderStatus(status?: string): "待发货代" | "已发往货代" | "货代已签收" {
  const s = (status || "").trim();
  if (s === "已发往货代" || s === "已发出" || s === "在途") return "已发往货代";
  if (s === "货代已签收" || s === "已签收" || s === "已到货代") return "货代已签收";
  return "待发货代";
}

export function getForwarderBadgeInfo(order: Pick<
  TradeOrder,
  "stage" | "forwarder_hub" | "forwarder_status" | "domestic_carrier" | "domestic_tracking_no" | "shipping_carrier" | "shipping_tracking_no" | "shipping_status"
>) {
  const hub = (order.forwarder_hub || "").trim();
  const status = normalizeForwarderStatus(order.forwarder_status);
  const tracking = [order.domestic_carrier, order.domestic_tracking_no].filter(Boolean).join(" ");

  if (status === "货代已签收") {
    return {
      text: hub ? `${hub}已收` : "货代已签收",
      title: [hub || "货代", "已签收", tracking].filter(Boolean).join(" · "),
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
      tone: "received" as const,
    };
  }
  if (status === "已发往货代") {
    return {
      text: hub ? `已发${hub}` : "已发往货代",
      title: [hub || "货代", "已发出", tracking].filter(Boolean).join(" · "),
      className: "border-sky-200 bg-sky-50 text-sky-700",
      tone: "sent" as const,
    };
  }
  if (order.stage === "forwarder" || hub) {
    return {
      text: hub ? `待发 · ${hub}` : "待发货代",
      title: hub ? `待发往 ${hub}` : "尚未发往货代（未指定上海/宁波等网点）",
      className: "border-amber-200 bg-amber-50 text-amber-700",
      tone: "pending" as const,
    };
  }
  return null;
}

interface ForwarderDraft {
  forwarder_hub: string;
  forwarder_name: string;
  forwarder_status: "待发货代" | "已发往货代" | "货代已签收";
  domestic_carrier: string;
  domestic_tracking_no: string;
  forwarder_sent_at: string;
  forwarder_received_at: string;
  forwarder_notes: string;
}

function draftFromOrder(order: TradeOrder): ForwarderDraft {
  const sh = order.shipment;
  return {
    forwarder_hub: sh?.forwarder_hub || order.forwarder_hub || "",
    forwarder_name: sh?.forwarder_name || order.forwarder_name || "",
    forwarder_status: normalizeForwarderStatus(sh?.forwarder_status || order.forwarder_status),
    domestic_carrier: sh?.domestic_carrier || order.domestic_carrier || "",
    domestic_tracking_no: sh?.domestic_tracking_no || order.domestic_tracking_no || "",
    forwarder_sent_at: (sh?.forwarder_sent_at || order.forwarder_sent_at || "").slice(0, 10),
    forwarder_received_at: (sh?.forwarder_received_at || order.forwarder_received_at || "").slice(0, 10),
    forwarder_notes: sh?.forwarder_notes || order.forwarder_notes || "",
  };
}

function todayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const inputClass =
  "h-9 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-500";

export function TradeForwarderPanel({
  order,
  editable,
  canAdvanceToShipment,
  onDirtyChange,
  onSaved,
  onAdvanceToShipment,
}: {
  order: TradeOrder;
  editable: boolean;
  canAdvanceToShipment?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (order: TradeOrder) => void | Promise<void>;
  onAdvanceToShipment?: (note: string) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<ForwarderDraft>(() => draftFromOrder(order));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    onDirtyChange?.(dirty || saving || advancing);
    return () => onDirtyChange?.(false);
  }, [dirty, saving, advancing, onDirtyChange]);

  useEffect(() => {
    setDraft(draftFromOrder(order));
    setDirty(false);
    setSaved(false);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  useEffect(() => {
    if (!dirty) {
      setDraft(draftFromOrder(order));
    }
  }, [
    order.id,
    order.forwarder_hub,
    order.forwarder_name,
    order.forwarder_status,
    order.domestic_carrier,
    order.domestic_tracking_no,
    order.forwarder_sent_at,
    order.forwarder_received_at,
    order.forwarder_notes,
    order.shipment?.forwarder_hub,
    order.shipment?.forwarder_status,
    order.shipment?.domestic_tracking_no,
    dirty,
  ]);

  const patch = (next: Partial<ForwarderDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }));
    setDirty(true);
    setSaved(false);
    setError("");
  };

  const selectStatus = (status: "待发货代" | "已发往货代" | "货代已签收") => {
    const nextPatch: Partial<ForwarderDraft> = { forwarder_status: status };
    if (status === "已发往货代" && !draft.forwarder_sent_at) {
      nextPatch.forwarder_sent_at = todayStr();
    }
    if (status === "货代已签收") {
      if (!draft.forwarder_received_at) nextPatch.forwarder_received_at = todayStr();
      if (!draft.forwarder_sent_at) nextPatch.forwarder_sent_at = todayStr();
    }
    patch(nextPatch);
  };

  const save = async (thenAdvance = false) => {
    const hub = draft.forwarder_hub.trim();
    if (draft.forwarder_status !== "待发货代" && !hub) {
      setError("请先选择或填写发往的货代网点（如上海货代、宁波货代）");
      return;
    }
    if (thenAdvance) setAdvancing(true);
    else setSaving(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(`/trade/orders/${order.id}/forwarder`, {
        forwarder_hub: hub,
        forwarder_name: draft.forwarder_name.trim(),
        forwarder_status: draft.forwarder_status,
        domestic_carrier: draft.domestic_carrier.trim(),
        domestic_tracking_no: draft.domestic_tracking_no.trim(),
        forwarder_sent_at: draft.forwarder_sent_at,
        forwarder_received_at: draft.forwarder_received_at,
        forwarder_notes: draft.forwarder_notes.trim(),
      });
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "保存发往货代资料失败");
      }
      setDirty(false);
      setSaved(true);
      setDraft(draftFromOrder(response.data));
      await onSaved(response.data);
      if (thenAdvance && onAdvanceToShipment) {
        const noteParts = [
          hub ? `发往${hub}` : "",
          draft.forwarder_status,
          draft.domestic_carrier && draft.domestic_tracking_no
            ? `${draft.domestic_carrier} ${draft.domestic_tracking_no.trim()}`
            : draft.domestic_tracking_no.trim(),
        ].filter(Boolean);
        await onAdvanceToShipment(noteParts.join(" · "));
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存发往货代资料失败");
    } finally {
      setSaving(false);
      setAdvancing(false);
    }
  };

  const copyTracking = async () => {
    if (!draft.domestic_tracking_no.trim()) return;
    try {
      await navigator.clipboard.writeText(draft.domestic_tracking_no.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const readyToAdvance =
    Boolean(draft.forwarder_hub.trim()) && draft.forwarder_status !== "待发货代";
  const boxTotal = (order.packing_groups || []).reduce((sum, g) => sum + g.copies, 0);

  return (
    <section
      className="mt-4 rounded-xl border border-indigo-200/90 bg-gradient-to-b from-indigo-50/50 to-white p-3.5 sm:p-4"
      data-forwarder-panel
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-indigo-950">
              <Truck className="h-4 w-4 text-indigo-600" />
              国内发往货代（走 DHL / FedEx / UPS 之前）
            </h3>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                draft.forwarder_status === "货代已签收"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                  : draft.forwarder_status === "已发往货代"
                    ? "border-sky-200 bg-sky-50 text-sky-700"
                    : "border-amber-200 bg-amber-50 text-amber-700"
              }`}
            >
              {draft.forwarder_status === "货代已签收" ? (
                <PackageCheck className="h-3 w-3" />
              ) : draft.forwarder_status === "已发往货代" ? (
                <Truck className="h-3 w-3" />
              ) : (
                <Clock3 className="h-3 w-3" />
              )}
              {draft.forwarder_status}
            </span>
            {boxTotal > 0 && (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                共 {boxTotal} 箱
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            先登记发往上海货代、宁波货代或其他网点及国内快递单号，避免漏发或分不清货去了哪个货代。
          </p>
        </div>

        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void save(false)}
              disabled={saving || advancing || !dirty}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-45"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {dirty ? "保存货代资料" : saved ? "已保存" : "保存货代资料"}
            </button>
            {canAdvanceToShipment && onAdvanceToShipment && (
              <button
                type="button"
                onClick={() => void save(true)}
                disabled={saving || advancing || !readyToAdvance}
                title={
                  readyToAdvance
                    ? "保存发往货代资料并推进到国际发货（走 DHL 等）"
                    : "请先选择货代网点并标记为已发往货代或货代已签收"
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-45"
              >
                {advancing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
                保存并转国际发货
              </button>
            )}
          </div>
        )}
      </div>

      {error && (
        <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {/* Step 1: Forwarder Hub Quick Pick */}
      <div className="mt-3.5 rounded-lg border border-slate-200/80 bg-white p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <MapPin className="h-3.5 w-3.5 text-indigo-500" />
          1. 发往哪个货代网点 *
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {FORWARDER_HUB_PRESETS.map((hub) => {
            const active = draft.forwarder_hub.trim() === hub;
            return (
              <button
                key={hub}
                type="button"
                disabled={!editable}
                onClick={() => patch({ forwarder_hub: hub })}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition disabled:cursor-default ${
                  active
                    ? "border-indigo-500 bg-indigo-600 text-white shadow-2xs"
                    : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/60"
                }`}
              >
                {active && <Check className="h-3.5 w-3.5" />}
                {hub}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          <label className="block text-xs text-slate-500">
            自定义 / 确认货代网点 *
            <input
              value={draft.forwarder_hub}
              disabled={!editable}
              list="trade-forwarder-hubs"
              onChange={(e) => patch({ forwarder_hub: e.target.value })}
              placeholder="点击上方上海/宁波货代，或手动输入"
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            货代公司 / 联系人（可选）
            <input
              value={draft.forwarder_name}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_name: e.target.value })}
              placeholder="例如：上海老王货代 / 宁波迅达国际"
              className={`mt-1 ${inputClass}`}
            />
          </label>
        </div>
        <datalist id="trade-forwarder-hubs">
          {FORWARDER_HUB_PRESETS.map((hub) => (
            <option key={hub} value={hub} />
          ))}
        </datalist>
      </div>

      {/* Step 2: Dispatch Status */}
      <div className="mt-3 rounded-lg border border-slate-200/80 bg-white p-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <CheckCircle2 className="h-3.5 w-3.5 text-indigo-500" />
          2. 国内发往货代进度 *
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {FORWARDER_STATUS_OPTIONS.map((opt) => {
            const active = draft.forwarder_status === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={!editable}
                onClick={() => selectStatus(opt.value)}
                className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition disabled:cursor-default ${
                  active
                    ? opt.activeClass
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold">
                  <span className={`h-2 w-2 rounded-full ${active ? opt.dotClass : "bg-slate-300"}`} />
                  {opt.label}
                </span>
                <span className="mt-0.5 text-[11px] opacity-80">{opt.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 3: Domestic Courier & Dates */}
      <div className="mt-3 rounded-lg border border-slate-200/80 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700">3. 国内快递 / 送货信息</span>
          <div className="flex flex-wrap gap-1">
            {DOMESTIC_CARRIER_PRESETS.map((carrier) => (
              <button
                key={carrier}
                type="button"
                disabled={!editable}
                onClick={() => patch({ domestic_carrier: carrier })}
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition disabled:cursor-default ${
                  draft.domestic_carrier.trim() === carrier
                    ? "border-sky-400 bg-sky-50 text-sky-700"
                    : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300"
                }`}
              >
                {carrier}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs text-slate-500">
            国内快递 / 方式
            <input
              value={draft.domestic_carrier}
              disabled={!editable}
              list="trade-domestic-carriers"
              onChange={(e) => patch({ domestic_carrier: e.target.value })}
              placeholder="顺丰 / 德邦 / 自送"
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-xs text-slate-500 lg:col-span-2">
            国内快递单号（支持订单列表搜索与扫码识别）
            <div className="mt-1 flex items-center gap-1">
              <input
                value={draft.domestic_tracking_no}
                disabled={!editable}
                onChange={(e) => patch({ domestic_tracking_no: e.target.value })}
                placeholder="输入发往货代的国内单号，如 SF1234567890"
                className={inputClass}
              />
              {draft.domestic_tracking_no.trim() && (
                <button
                  type="button"
                  onClick={() => void copyTracking()}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-indigo-700"
                  title="复制国内快递单号"
                >
                  {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                </button>
              )}
            </div>
          </label>
          <label className="block text-xs text-slate-500">
            发往货代日期
            <input
              type="date"
              value={draft.forwarder_sent_at}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_sent_at: e.target.value })}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            货代签收日期
            <input
              type="date"
              value={draft.forwarder_received_at}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_received_at: e.target.value })}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-xs text-slate-500 sm:col-span-1 lg:col-span-3">
            发往货代备注
            <input
              value={draft.forwarder_notes}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_notes: e.target.value })}
              placeholder="例如：两箱发上海老王货代，到货转 DHL；或与其他订单拼箱发出"
              className={`mt-1 ${inputClass}`}
            />
          </label>
        </div>
        <datalist id="trade-domestic-carriers">
          {DOMESTIC_CARRIER_PRESETS.map((carrier) => (
            <option key={carrier} value={carrier} />
          ))}
        </datalist>
      </div>
    </section>
  );
}
