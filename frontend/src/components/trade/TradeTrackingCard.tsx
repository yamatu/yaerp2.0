"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Settings2,
  Truck,
} from "lucide-react";
import api from "@/lib/api";
import type {
  TradeOrderTrackingResponse,
  TradeTrackingResult,
} from "@/types";

function statusPillStyle(code: string): string {
  switch (code) {
    case "delivered":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "out_for_delivery":
      return "border-sky-200 bg-sky-50 text-sky-700";
    case "in_transit":
      return "border-blue-200 bg-blue-50 text-blue-700";
    case "picked_up":
      return "border-indigo-200 bg-indigo-50 text-indigo-700";
    case "exception":
      return "border-rose-200 bg-rose-50 text-rose-700";
    default:
      return "border-slate-200 bg-slate-50 text-slate-600";
  }
}

function providerLabel(provider: string): string {
  switch (provider) {
    case "dhl":
      return "DHL 官方 API";
    case "kuaidi100":
      return "快递100";
    case "kdniao":
      return "快递鸟";
    case "17track":
      return "17TRACK";
    default:
      return "官网直连";
  }
}

function ShipmentTimelineItem({
  shipment,
  onRefresh,
  refreshing,
  isAdmin,
  onOpenSettings,
}: {
  shipment: TradeTrackingResult;
  onRefresh: (phoneTail: string) => void;
  refreshing: boolean;
  isAdmin?: boolean;
  onOpenSettings?: () => void;
}) {
  const [expanded, setExpanded] = useState(shipment.events.length > 0 && shipment.events.length <= 5);
  const [copied, setCopied] = useState(false);
  const [phoneTail, setPhoneTail] = useState(shipment.phone_tail || "");
  const copyTimerRef = useRef<number | null>(null);
  const prevServerTailRef = useRef(shipment.phone_tail || "");

  useEffect(() => {
    const serverTail = shipment.phone_tail || "";
    if (serverTail !== prevServerTailRef.current) {
      prevServerTailRef.current = serverTail;
      if (serverTail) setPhoneTail(serverTail);
    }
  }, [shipment.phone_tail, shipment.tracking_no]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const copyNo = () => {
    if (!shipment.tracking_no) return;
    void navigator.clipboard?.writeText(shipment.tracking_no).then(() => {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1600);
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-md bg-[#2F567E]/10 px-2 py-0.5 text-xs font-semibold text-[#2F567E]">
            <Truck className="h-3 w-3" />
            {shipment.carrier_name || shipment.carrier}
          </span>
          {shipment.leg === "parcel" && shipment.parcel_no ? (
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
              包裹 #{shipment.parcel_no}
            </span>
          ) : shipment.leg === "domestic" ? (
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
              国内直发
            </span>
          ) : shipment.leg === "forwarder" ? (
            <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700">
              发往货代段
            </span>
          ) : null}
          <button
            type="button"
            onClick={copyNo}
            className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800 hover:bg-slate-200/80"
            title="点击复制物流单号"
          >
            <span>{shipment.tracking_no}</span>
            {copied ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3 text-slate-400" />
            )}
          </button>
          <span
            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusPillStyle(shipment.status_code)}`}
          >
            {shipment.status_label}
          </span>
          {shipment.configured_live_api && shipment.provider !== "direct_link" && (
            <span className="text-[10px] text-slate-400">
              来源：{providerLabel(shipment.provider)}
              {shipment.from_cache ? "（缓存）" : ""}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {shipment.carrier_code === "shunfeng" && (
            <div className="inline-flex items-center gap-1">
              <input
                type="text"
                maxLength={4}
                value={phoneTail}
                onChange={(e) => setPhoneTail(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                placeholder="手机后4位"
                title="顺丰接口查询需收/寄件人手机号后4位"
                className="h-7 w-20 rounded-md border border-slate-200 bg-slate-50 px-2 text-center font-mono text-[11px] outline-none focus:border-[#2F567E] focus:bg-white"
              />
            </div>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => onRefresh(phoneTail)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
            刷新进度
          </button>
          <a
            href={shipment.official_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-[#2F567E]/30 bg-[#2F567E]/5 px-2 text-[11px] font-semibold text-[#2F567E] hover:bg-[#2F567E]/12"
          >
            官网直查
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={shipment.universal_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
          >
            17TRACK
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Origin -> Destination / ETA */}
      {(shipment.origin || shipment.destination || shipment.estimated_delivery) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
          {(shipment.origin || shipment.destination) && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 text-slate-400" />
              {shipment.origin || "发件地"} → {shipment.destination || "目的地"}
            </span>
          )}
          {shipment.estimated_delivery && (
            <span>预计送达：{shipment.estimated_delivery}</span>
          )}
        </div>
      )}

      {/* Latest Event Summary */}
      {shipment.last_event_text && (
        <div className="mt-2 flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2 text-xs">
          <div className="min-w-0 flex-1">
            <span className="font-mono text-[11px] font-semibold text-[#2F567E]">
              {shipment.last_event_time}
            </span>
            <p className="mt-0.5 text-slate-700">{shipment.last_event_text}</p>
          </div>
          {shipment.events.length > 1 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-100/70"
            >
              {expanded ? "收起轨迹" : `全部 ${shipment.events.length} 条`}
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      )}

      {/* Error or API-not-configured hint */}
      {shipment.error && (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/75 px-2.5 py-1.5 text-[11px] text-amber-800">
          {shipment.error}
        </div>
      )}
      {!shipment.configured_live_api && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px] text-slate-500">
          <span>
            暂未接入自动轨迹 API（可点右上角「官网直查 / 17TRACK」立即查看；配置免费 DHL 官方 Key 或 快递100/17TRACK 后即可在系统内自动展示实时节点）。
          </span>
          {isAdmin && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#2F567E]/30 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-50"
            >
              <Settings2 className="h-3 w-3" />
              配置物流接口
            </button>
          )}
        </div>
      )}

      {/* Full Vertical Timeline */}
      {expanded && shipment.events.length > 0 && (
        <ol className="mt-2.5 ml-1.5 space-y-2 border-l-2 border-slate-200 pl-3.5">
          {shipment.events.map((ev, idx) => (
            <li key={`${ev.time}-${idx}`} className="relative text-xs">
              <span
                className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white ${
                  idx === 0 ? "bg-[#2F567E]" : "bg-slate-300"
                }`}
              />
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <span className="font-mono font-medium text-slate-500">{ev.time}</span>
                {ev.location && <span>· {ev.location}</span>}
              </div>
              <div className={`mt-0.5 ${idx === 0 ? "font-semibold text-slate-900" : "text-slate-600"}`}>
                {ev.description}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Order-level live logistics tracking panel (DHL, SF Express, FedEx, UPS, domestic couriers). */
export function TradeOrderTrackingSection({
  orderId,
  hasTrackingNumbers,
  trackingKey,
  isAdmin = false,
  onOpenSettings,
}: {
  orderId: number;
  hasTrackingNumbers: boolean;
  trackingKey?: string;
  isAdmin?: boolean;
  onOpenSettings?: () => void;
}) {
  const [data, setData] = useState<TradeOrderTrackingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const fetchSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const fetchTracking = useCallback(
    async (refresh = false, phoneTail = "") => {
      if (!orderId || !hasTrackingNumbers) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++fetchSeqRef.current;

      if (refresh) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const params = new URLSearchParams();
        if (refresh) params.set("refresh", "1");
        if (phoneTail) params.set("phone_tail", phoneTail);
        const qs = params.toString();
        const res = await api.get<TradeOrderTrackingResponse>(
          `/trade/orders/${orderId}/tracking${qs ? `?${qs}` : ""}`,
          { signal: controller.signal },
        );
        if (seq !== fetchSeqRef.current) return;
        if (res.code !== 0 || !res.data) {
          throw new Error(res.message || "查询物流进度失败");
        }
        setData(res.data);
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "查询物流进度失败");
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [hasTrackingNumbers, orderId],
  );

  useEffect(() => {
    setData(null);
    setError("");
    if (hasTrackingNumbers) {
      void fetchTracking(false);
    }
    return () => {
      fetchSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, [fetchTracking, hasTrackingNumbers, orderId, trackingKey]);

  if (!hasTrackingNumbers) return null;

  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Truck className="h-4 w-4 text-[#2F567E]" />
          <h4 className="text-xs font-bold text-slate-900">实时物流轨迹追踪（DHL / 顺丰 / 国际国内快递）</h4>
        </div>
        <div className="flex items-center gap-1.5">
          {isAdmin && onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
            >
              <Settings2 className="h-3 w-3" />
              接口配置
            </button>
          )}
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void fetchTracking(true)}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#2F567E]/30 bg-white px-2.5 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading || refreshing ? "animate-spin" : ""}`} />
            全部刷新
          </button>
        </div>
      </div>

      {error && data && (
        <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
          刷新失败：{error}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center gap-2 py-3 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-[#2F567E]" />
          正在读取物流进度...
        </div>
      ) : error && !data ? (
        <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      ) : data && data.shipments.length > 0 ? (
        <div className="space-y-2.5">
          {data.shipments.map((sh) => (
            <ShipmentTimelineItem
              key={`${sh.leg}-${sh.tracking_no}`}
              shipment={sh}
              refreshing={refreshing}
              onRefresh={(tail) => void fetchTracking(true, tail)}
              isAdmin={isAdmin}
              onOpenSettings={onOpenSettings}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
