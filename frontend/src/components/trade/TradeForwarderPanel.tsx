"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Globe2,
  Home,
  Loader2,
  MapPin,
  PackageCheck,
  Save,
  Truck,
} from "lucide-react";
import api from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import type { TradeDeliveryScope, TradeOrder } from "@/types";

export const FORWARDER_HUB_PRESETS = [
  "上海货代",
  "宁波货代",
  "深圳货代",
  "义乌货代",
  "广州货代",
  "香港货代",
];

export const DOMESTIC_DELIVERY_PRESETS = [
  "国内直发",
  "客户自提",
  "供应商直发国内",
  "送货上门",
];

export const DOMESTIC_CARRIER_PRESETS = [
  "顺丰",
  "京东",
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
    domesticLabel: "待发国内",
    desc: "货在仓库，尚未发给货代",
    domesticDesc: "货在仓库，尚未国内发出",
    activeClass: "border-amber-400 bg-amber-50 text-amber-800 ring-1 ring-amber-200",
    dotClass: "bg-amber-500",
  },
  {
    value: "已发往货代",
    label: "已发往货代",
    domesticLabel: "已发国内",
    desc: "国内已发出，正运往货代仓",
    domesticDesc: "国内快递/物流已发出，无需国外物流",
    activeClass: "border-sky-400 bg-sky-50 text-sky-800 ring-1 ring-sky-200",
    dotClass: "bg-sky-500",
  },
  {
    value: "货代已签收",
    label: "货代已签收",
    domesticLabel: "国内已签收",
    desc: "货代已收货，可安排走 DHL 等国际快递",
    domesticDesc: "国内收件方已签收，订单可直接完成",
    activeClass: "border-emerald-400 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
    dotClass: "bg-emerald-500",
  },
] as const;

export function isDomesticOrder(
  order?: Pick<TradeOrder, "delivery_scope"> | null,
): boolean {
  return (order?.delivery_scope || "").trim().toLowerCase() === "domestic";
}

export function normalizeForwarderStatus(status?: string): "待发货代" | "已发往货代" | "货代已签收" {
  const s = (status || "").trim();
  if (s === "已发往货代" || s === "已发出" || s === "在途" || s === "已发货" || s === "已发国内") return "已发往货代";
  if (s === "货代已签收" || s === "已签收" || s === "已到货代" || s === "客户已签收" || s === "国内已签收") return "货代已签收";
  return "待发货代";
}

export function getForwarderBadgeInfo(order: Pick<
  TradeOrder,
  "stage" | "delivery_scope" | "forwarder_hub" | "forwarder_status" | "domestic_carrier" | "domestic_tracking_no" | "shipping_carrier" | "shipping_tracking_no" | "shipping_status"
>) {
  const domestic = isDomesticOrder(order);
  const hub = (order.forwarder_hub || "").trim();
  const status = normalizeForwarderStatus(order.forwarder_status);
  const tracking = [order.domestic_carrier, order.domestic_tracking_no].filter(Boolean).join(" ");

  if (domestic) {
    if (status === "货代已签收") {
      return {
        text: "发国内 · 已签收",
        title: [hub || "国内直发", "已签收", tracking].filter(Boolean).join(" · "),
        className: "border-emerald-200 bg-emerald-50 text-emerald-700",
        tone: "received" as const,
      };
    }
    if (status === "已发往货代") {
      return {
        text: order.domestic_carrier ? `发国内 · ${order.domestic_carrier}` : "发国内 · 已发出",
        title: [hub || "国内直发", "已发出", tracking].filter(Boolean).join(" · "),
        className: "border-teal-200 bg-teal-50 text-teal-700",
        tone: "sent" as const,
      };
    }
    return {
      text: "发国内 · 免国外物流",
      title: "国内直发订单，跳过国际物流环节",
      className: "border-emerald-200 bg-emerald-50/80 text-emerald-700",
      tone: "pending" as const,
    };
  }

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
  delivery_scope: TradeDeliveryScope;
  forwarder_hub: string;
  forwarder_name: string;
  forwarder_status: "待发货代" | "已发往货代" | "货代已签收";
  domestic_carrier: string;
  domestic_tracking_no: string;
  forwarder_sent_at: string;
  forwarder_received_at: string;
  forwarder_notes: string;
  domestic_freight_cny: string;
}

function draftFromOrder(order: TradeOrder): ForwarderDraft {
  const sh = order.shipment;
  const domestic = isDomesticOrder(order);
  const freightAmt =
    sh?.actual_freight_amount || order.actual_freight_amount || 0;
  const freightConfirmed = Boolean(
    sh?.actual_freight_confirmed || order.actual_freight_confirmed,
  );
  return {
    delivery_scope: domestic ? "domestic" : "international",
    forwarder_hub: sh?.forwarder_hub || order.forwarder_hub || (domestic ? "国内直发" : ""),
    forwarder_name: sh?.forwarder_name || order.forwarder_name || "",
    forwarder_status: normalizeForwarderStatus(sh?.forwarder_status || order.forwarder_status),
    domestic_carrier: sh?.domestic_carrier || order.domestic_carrier || "",
    domestic_tracking_no: sh?.domestic_tracking_no || order.domestic_tracking_no || "",
    forwarder_sent_at: (sh?.forwarder_sent_at || order.forwarder_sent_at || "").slice(0, 10),
    forwarder_received_at: (sh?.forwarder_received_at || order.forwarder_received_at || "").slice(0, 10),
    forwarder_notes: sh?.forwarder_notes || order.forwarder_notes || "",
    domestic_freight_cny:
      freightAmt > 0 ? String(freightAmt) : freightConfirmed ? "0" : "",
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
  canEditFreight = false,
  onDirtyChange,
  onSaved,
  onAdvanceToShipment,
}: {
  order: TradeOrder;
  editable: boolean;
  canAdvanceToShipment?: boolean;
  canEditFreight?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onSaved: (order: TradeOrder) => void | Promise<void>;
  onAdvanceToShipment?: (note: string, savedOrder?: TradeOrder) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<ForwarderDraft>(() => draftFromOrder(order));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [advancing, setAdvancing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const submitLockRef = useRef(false);
  const panelRef = useRef<HTMLElement>(null);

  const domestic = draft.delivery_scope === "domestic";
  const hubMissing = editable && !domestic && isBlank(draft.forwarder_hub);
  const statusPending = editable && !domestic && order.stage === "forwarder" && draft.forwarder_status === "待发货代";

  useEffect(() => {
    onDirtyChange?.(dirty || saving || advancing);
    return () => onDirtyChange?.(false);
  }, [dirty, saving, advancing, onDirtyChange]);

  useEffect(() => {
    setDraft(draftFromOrder(order));
    setDirty(false);
    setSaved(false);
    setSubmitted(false);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id]);

  useEffect(() => {
    if (!dirty) {
      setDraft(draftFromOrder(order));
    }
  }, [
    order.id,
    order.delivery_scope,
    order.forwarder_hub,
    order.forwarder_name,
    order.forwarder_status,
    order.domestic_carrier,
    order.domestic_tracking_no,
    order.forwarder_sent_at,
    order.forwarder_received_at,
    order.forwarder_notes,
    order.actual_freight_amount,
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

  const switchScope = (scope: TradeDeliveryScope) => {
    if (!editable || draft.delivery_scope === scope) return;
    const nextHub =
      scope === "domestic"
        ? FORWARDER_HUB_PRESETS.includes(draft.forwarder_hub.trim()) || !draft.forwarder_hub.trim()
          ? "国内直发"
          : draft.forwarder_hub
        : DOMESTIC_DELIVERY_PRESETS.includes(draft.forwarder_hub.trim())
          ? ""
          : draft.forwarder_hub;
    patch({ delivery_scope: scope, forwarder_hub: nextHub });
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
    if (submitLockRef.current) return;
    const hub = draft.forwarder_hub.trim() || (domestic ? "国内直发" : "");
    const effectiveStatus =
      thenAdvance && domestic && draft.forwarder_status === "待发货代"
        ? "已发往货代"
        : draft.forwarder_status;

    if (!domestic && (thenAdvance || effectiveStatus !== "待发货代") && !hub) {
      setSubmitted(true);
      setError("请先选择或填写发往的货代网点（如上海货代、宁波货代）");
      focusFirstInvalidAfterRender(() => panelRef.current);
      return;
    }
    if (!domestic && thenAdvance && effectiveStatus === "待发货代") {
      setSubmitted(true);
      setError("转国际发货前，请先将状态标记为「已发往货代」或「货代已签收」");
      focusFirstInvalidAfterRender(() => panelRef.current);
      return;
    }
    submitLockRef.current = true;
    if (thenAdvance) setAdvancing(true);
    else setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        delivery_scope: draft.delivery_scope,
        forwarder_hub: hub,
        forwarder_name: draft.forwarder_name.trim(),
        forwarder_status: effectiveStatus,
        domestic_carrier: draft.domestic_carrier.trim(),
        domestic_tracking_no: draft.domestic_tracking_no.trim(),
        forwarder_sent_at:
          draft.forwarder_sent_at || (effectiveStatus !== "待发货代" ? todayStr() : ""),
        forwarder_received_at:
          draft.forwarder_received_at || (effectiveStatus === "货代已签收" ? todayStr() : ""),
        forwarder_notes: draft.forwarder_notes.trim(),
        advance_after_save: thenAdvance && order.stage === "forwarder",
      };
      if (domestic && canEditFreight && draft.domestic_freight_cny.trim() !== "") {
        const parsedFreight = Number(draft.domestic_freight_cny.trim());
        if (Number.isFinite(parsedFreight) && parsedFreight >= 0) {
          payload.actual_freight_amount = parsedFreight;
          payload.actual_freight_confirmed = true;
          payload.actual_freight_notes = draft.domestic_carrier.trim()
            ? `国内快递费 · ${draft.domestic_carrier.trim()}`
            : "国内发货运费";
        }
      }
      const response = await api.put<TradeOrder>(`/trade/orders/${order.id}/forwarder`, payload);
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || (domestic ? "保存国内发货资料失败" : "保存发往货代资料失败"));
      }
      setDirty(false);
      setSaved(true);
      setSubmitted(false);
      setDraft(draftFromOrder(response.data));
      onDirtyChange?.(false);
      await onSaved(response.data);
      // If backend didn't already advance (e.g. caller requested fallback advance), invoke callback
      if (thenAdvance && onAdvanceToShipment && response.data.stage === "forwarder") {
        const noteParts = [
          hub || (domestic ? "国内直发" : ""),
          domestic
            ? effectiveStatus === "货代已签收"
              ? "国内已签收"
              : "已发国内"
            : effectiveStatus,
          draft.domestic_carrier && draft.domestic_tracking_no
            ? `${draft.domestic_carrier} ${draft.domestic_tracking_no.trim()}`
            : draft.domestic_tracking_no.trim(),
        ].filter(Boolean);
        await onAdvanceToShipment(noteParts.join(" · "), response.data);
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存发运资料失败");
    } finally {
      submitLockRef.current = false;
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

  const readyToAdvance = domestic
    ? true
    : Boolean(draft.forwarder_hub.trim()) && draft.forwarder_status !== "待发货代";
  const boxTotal = (order.packing_groups || []).reduce((sum, g) => sum + g.copies, 0);
  const currentStatusBadge = domestic
    ? draft.forwarder_status === "货代已签收"
      ? "国内已签收"
      : draft.forwarder_status === "已发往货代"
        ? "已发国内"
        : "待发国内"
    : draft.forwarder_status;

  return (
    <section
      ref={panelRef}
      className={`mt-4 rounded-xl border p-3.5 sm:p-4 ${
        domestic
          ? "border-emerald-200/90 bg-gradient-to-b from-emerald-50/60 to-white"
          : "border-indigo-200/90 bg-gradient-to-b from-indigo-50/50 to-white"
      }`}
      data-forwarder-panel
    >
      {/* Scope Switcher Bar */}
      {editable && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white p-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => switchScope("international")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition ${
                !domestic
                  ? "bg-indigo-600 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Globe2 className="h-3.5 w-3.5" />
              发往货代（后续走国际物流）
            </button>
            <button
              type="button"
              onClick={() => switchScope("domestic")}
              className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition ${
                domestic
                  ? "bg-emerald-600 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Home className="h-3.5 w-3.5" />
              发国内（免配置国外物流）
            </button>
          </div>
          <span className="px-1 text-[11px] text-slate-400">
            {domestic
              ? "自动跳过「国际发货」与 DHL/Ordoro，发出后可直接完成订单"
              : "发到上海/宁波等货代后进入「国际发货」"}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className={`flex items-center gap-1.5 text-sm font-semibold ${
                domestic ? "text-emerald-950" : "text-indigo-950"
              }`}
            >
              {domestic ? (
                <Home className="h-4 w-4 text-emerald-600" />
              ) : (
                <Truck className="h-4 w-4 text-indigo-600" />
              )}
              {domestic
                ? "国内直接发货（无需配置国外物流）"
                : "国内发往货代（走 DHL / FedEx / UPS 之前）"}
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
              {currentStatusBadge}
            </span>
            {boxTotal > 0 && (
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                共 {boxTotal} 箱
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {domestic
              ? "国内快递直发或客户自提：选填国内快递公司与单号即可，保存并完成后自动跳过国际发货环节。"
              : "先登记发往上海货代、宁波货代或其他网点及国内快递单号，避免漏发或分不清货去了哪个货代。"}
          </p>
        </div>

        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void save(false)}
              disabled={saving || advancing || !dirty}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border bg-white px-3 text-xs font-semibold transition disabled:opacity-45 ${
                domestic
                  ? "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                  : "border-indigo-200 text-indigo-700 hover:bg-indigo-50"
              }`}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {dirty ? (domestic ? "保存国内发货" : "保存货代资料") : saved ? "已保存" : domestic ? "保存国内发货" : "保存货代资料"}
            </button>
            {canAdvanceToShipment && (
              <button
                type="button"
                onClick={() => void save(true)}
                disabled={saving || advancing}
                title={
                  domestic
                    ? "保存国内发货记录并直接完成本订单（无需国际物流）"
                    : readyToAdvance
                      ? "保存发往货代资料并推进到国际发货（走 DHL 等）"
                      : "点击后将定位未填的货代网点或状态"
                }
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white transition disabled:opacity-45 ${
                  domestic
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-indigo-600 hover:bg-indigo-700"
                }`}
              >
                {advancing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : domestic ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
                {domestic ? "确认已发国内并完成订单" : "保存并转国际发货"}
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

      {/* Step 1: Forwarder Hub OR Domestic Delivery Method */}
      <div
        className={`mt-3.5 rounded-lg border bg-white p-3 transition ${
          hubMissing ? "border-rose-300" : "border-slate-200/80"
        }`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <MapPin className={`h-3.5 w-3.5 ${domestic ? "text-emerald-600" : "text-indigo-500"}`} />
          {domestic ? (
            "1. 国内交付方式（选填，默认国内直发）"
          ) : (
            <>
              1. 发往哪个货代网点 <span className="text-rose-500">*</span>
              {hubMissing && (
                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">
                  待填写
                </span>
              )}
            </>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(domestic ? DOMESTIC_DELIVERY_PRESETS : FORWARDER_HUB_PRESETS).map((preset) => {
            const active = draft.forwarder_hub.trim() === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={!editable}
                onClick={() => patch({ forwarder_hub: preset })}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition disabled:cursor-default ${
                  active
                    ? domestic
                      ? "border-emerald-500 bg-emerald-600 text-white shadow-2xs"
                      : "border-indigo-500 bg-indigo-600 text-white shadow-2xs"
                    : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100/70"
                }`}
              >
                {active && <Check className="h-3.5 w-3.5" />}
                {preset}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          <label className="block text-xs text-slate-500">
            {domestic ? (
              "交付方式 / 国内发往城市"
            ) : (
              <>
                自定义 / 确认货代网点 <span className="text-rose-500">*</span>
              </>
            )}
            <input
              value={draft.forwarder_hub}
              disabled={!editable}
              list={domestic ? "trade-domestic-methods" : "trade-forwarder-hubs"}
              onChange={(e) => patch({ forwarder_hub: e.target.value })}
              placeholder={
                domestic
                  ? "例如：国内直发、客户自提、发苏州客户仓库"
                  : "必填：点击上方上海/宁波货代，或手动输入"
              }
              {...requiredFieldDataAttrs(submitted && hubMissing, hubMissing)}
              className={`mt-1 ${inputClass} ${requiredFieldClass({
                missing: hubMissing,
                error: submitted && hubMissing,
                disabled: !editable,
                normalClass: "",
              })}`}
            />
            {submitted && hubMissing && (
              <span className="mt-1 block text-[11px] font-medium text-rose-600">
                请选择或填写目标货代网点
              </span>
            )}
          </label>
          <label className="block text-xs text-slate-500">
            {domestic ? "国内收件人 / 联系电话（可选）" : "货代公司 / 联系人（可选）"}
            <input
              value={draft.forwarder_name}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_name: e.target.value })}
              placeholder={
                domestic
                  ? "例如：张先生 138xxxx / 苏州昆山工厂收"
                  : "例如：上海老王货代 / 宁波迅达国际"
              }
              className={`mt-1 ${inputClass}`}
            />
          </label>
        </div>
        <datalist id="trade-forwarder-hubs">
          {FORWARDER_HUB_PRESETS.map((hub) => (
            <option key={hub} value={hub} />
          ))}
        </datalist>
        <datalist id="trade-domestic-methods">
          {DOMESTIC_DELIVERY_PRESETS.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </div>

      {/* Step 2: Dispatch Status */}
      <div
        {...requiredFieldDataAttrs(submitted && statusPending, statusPending)}
        className={`mt-3 rounded-lg border bg-white p-3 transition ${requiredFieldClass({
          missing: statusPending,
          error: submitted && statusPending,
          disabled: !editable,
          normalClass: "border-slate-200/80",
        })}`}
      >
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-700">
          <CheckCircle2 className={`h-3.5 w-3.5 ${domestic ? "text-emerald-600" : "text-indigo-500"}`} />
          <span>
            {domestic ? "2. 国内发货进度" : "2. 国内发往货代进度"}{" "}
            <span className="text-rose-500">*</span>
          </span>
          {statusPending && (
            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-600">
              推进前请切换为「已发往货代」或「货代已签收」
            </span>
          )}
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
                  {domestic ? opt.domesticLabel : opt.label}
                </span>
                <span className="mt-0.5 text-[11px] opacity-80">
                  {domestic ? opt.domesticDesc : opt.desc}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 3: Domestic Courier, Tracking, Optional Domestic Freight & Dates */}
      <div className="mt-3 rounded-lg border border-slate-200/80 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700">
            3. 国内快递 / 送货信息{domestic ? "（全部选填）" : ""}
          </span>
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
              placeholder="顺丰 / 京东 / 德邦 / 自送"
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
                placeholder={
                  domestic
                    ? "输入国内快递单号（自提/送货上门可不填）"
                    : "输入发往货代的国内单号，如 SF1234567890"
                }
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
            {domestic ? "国内发出日期" : "发往货代日期"}
            <input
              type="date"
              value={draft.forwarder_sent_at}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_sent_at: e.target.value })}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            {domestic ? "收件签收日期" : "货代签收日期"}
            <input
              type="date"
              value={draft.forwarder_received_at}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_received_at: e.target.value })}
              className={`mt-1 ${inputClass}`}
            />
          </label>
          {domestic && canEditFreight && (
            <label className="block text-xs text-slate-500">
              国内运费（CNY，选填计入利润）
              <input
                type="number"
                min="0"
                step="any"
                value={draft.domestic_freight_cny}
                disabled={!editable}
                onChange={(e) => patch({ domestic_freight_cny: e.target.value })}
                placeholder="例如 25（包邮/到付填 0）"
                className={`mt-1 ${inputClass}`}
              />
            </label>
          )}
          <label
            className={`block text-xs text-slate-500 ${
              domestic && canEditFreight ? "sm:col-span-2 lg:col-span-2" : "sm:col-span-1 lg:col-span-3"
            }`}
          >
            {domestic ? "国内发货备注" : "发往货代备注"}
            <input
              value={draft.forwarder_notes}
              disabled={!editable}
              onChange={(e) => patch({ forwarder_notes: e.target.value })}
              placeholder={
                domestic
                  ? "例如：顺丰到付 / 已送货至客户国内仓库 / 客户自提"
                  : "例如：两箱发上海老王货代，到货转 DHL；或与其他订单拼箱发出"
              }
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
