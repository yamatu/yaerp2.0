"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CameraOff,
  ChevronRight,
  ExternalLink,
  Loader2,
  Lock,
  Package,
  QrCode,
  ScanLine,
  Search,
  ShieldCheck,
  Truck,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatUserDisplayName } from "@/lib/formatUserName";
import type { TradeOrder, TradeOrderItem } from "@/types";

export interface TradeScanOrderHit {
  order_id: number;
  order_no: string;
  ordoro_order_number?: string;
  customer_name: string;
  stage: string;
  owner_name: string;
  sku_preview: string;
  matched_sku?: string;
}

export interface TradeScanOrdoroLive {
  order_number: string;
  cart_order_id?: string;
  status: string;
  status_label: string;
  ship_to_name?: string;
  ship_to_company?: string;
  country?: string;
  shipping_address?: string;
  carrier?: string;
  tracking_number?: string;
  placed_date?: string;
  lines: Array<{
    sku: string;
    product_name: string;
    quantity: number;
    unit_price?: number;
  }>;
}

export interface TradeScanResolveResult {
  found: boolean;
  encrypted: boolean;
  match_type: string;
  match_label: string;
  display_code: string;
  query_code: string;
  order?: TradeOrder;
  matched_item?: TradeOrderItem;
  related_orders?: TradeScanOrderHit[];
  ordoro_live?: TradeScanOrdoroLive;
  message?: string;
}

const STAGE_LABELS: Record<string, string> = {
  inquiry: "询盘",
  supplier_quote: "供应商询价",
  quotation: "客户报价",
  purchase: "采购执行",
  receiving: "仓库到货",
  inspection: "质量检验",
  packing: "装箱贴标",
  forwarder: "发往货代",
  shipment: "国际发货",
  completed: "已完成",
  cancelled: "已取消",
};

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
}

export interface TradeScanModalProps {
  initialCode?: string;
  onClose: () => void;
  onOpenOrder: (orderId: number) => void;
  onSearchCode?: (query: string) => void;
}

export function TradeScanModal({
  initialCode = "",
  onClose,
  onOpenOrder,
  onSearchCode,
}: TradeScanModalProps) {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<TradeScanResolveResult | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraHint, setCameraHint] = useState("");

  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  const resolveCode = useCallback(async (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setLoading(true);
    setError("");
    try {
      const res = await api.post<TradeScanResolveResult>("/trade/scan/resolve", {
        code: clean,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "扫码识别失败");
      }
      setResult(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "扫码识别失败");
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialCode.trim()) {
      setCodeInput(initialCode.trim());
      void resolveCode(initialCode.trim());
    } else {
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [initialCode, resolveCode]);

  const startCamera = useCallback(async () => {
    setCameraHint("");
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
      }
    ).BarcodeDetector;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraHint("当前浏览器不支持摄像头调用，请直接使用扫码枪或手机 App 扫码");
      return;
    }
    if (!DetectorCtor) {
      setCameraHint("当前浏览器未内置扫码引擎（建议使用新版 Chrome / Edge 或 YaERP 手机 App 扫码）");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        void video.play();
        const detector = new DetectorCtor({
          formats: ["qr_code", "code_128", "code_39", "ean_13", "upc_a"],
        });
        let lastScan = 0;
        const tick = async () => {
          if (!streamRef.current || !videoRef.current) return;
          const now = Date.now();
          if (now - lastScan > 260 && videoRef.current.readyState >= 2) {
            lastScan = now;
            try {
              const found = await detector.detect(videoRef.current);
              const val = found[0]?.rawValue?.trim();
              if (val) {
                stopCamera();
                setCodeInput(val);
                void resolveCode(val);
                return;
              }
            } catch {
              // ignore transient frame error
            }
          }
          rafRef.current = requestAnimationFrame(() => void tick());
        };
        rafRef.current = requestAnimationFrame(() => void tick());
      }, 60);
    } catch {
      setCameraHint("无法打开摄像头（请检查浏览器摄像头权限，或直接使用扫码枪扫描输入）");
      stopCamera();
    }
  }, [resolveCode, stopCamera]);

  const matchedItem = result?.matched_item;
  const order = result?.order;
  const ordoroLive = result?.ordoro_live;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="扫码查产品与订单"
      className="fixed inset-0 z-[82] flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          stopCamera();
          onClose();
        }
      }}
    >
      <div className="flex max-h-[88dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
              <QrCode className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                扫码查产品 / 加密二维码解密
              </h3>
              <p className="text-[11px] text-slate-400">
                支持 YaERP AES-256 加密二维码、Ordoro 单号/条码、SKU 条码与快递运单号
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Input + Hardware Scanner / Camera Bar */}
        <div className="border-b border-slate-100 bg-slate-50/80 p-3.5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void resolveCode(codeInput);
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1">
              <ScanLine className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={inputRef}
                type="text"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
                placeholder="扫码枪直接扫描，或粘贴 YAERP1: 加密二维码 / Ordoro 单号 / SKU..."
                className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-8 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E]"
              />
              {codeInput && (
                <button
                  type="button"
                  onClick={() => {
                    setCodeInput("");
                    setResult(null);
                    setError("");
                    inputRef.current?.focus();
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => (cameraActive ? stopCamera() : void startCamera())}
              className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                cameraActive
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
              title="摄像头扫码"
            >
              {cameraActive ? (
                <>
                  <CameraOff className="h-3.5 w-3.5" />
                  停止
                </>
              ) : (
                <>
                  <Camera className="h-3.5 w-3.5" />
                  摄像头
                </>
              )}
            </button>
            <button
              type="submit"
              disabled={loading || !codeInput.trim()}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254668] disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              解析
            </button>
          </form>

          {cameraHint && (
            <p className="mt-2 text-[11px] text-amber-700">{cameraHint}</p>
          )}

          {cameraActive && (
            <div className="relative mt-2.5 overflow-hidden rounded-xl border border-slate-200 bg-black">
              <video
                ref={videoRef}
                muted
                playsInline
                className="h-52 w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-36 w-56 rounded-xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
              </div>
            </div>
          )}
        </div>

        {/* Result Area */}
        <div className="app-scroll min-h-[180px] flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-10 text-xs text-slate-500">
              <Loader2 className="h-6 w-6 animate-spin text-[#2F567E]" />
              <span className="mt-2">正在解密并检索产品与订单信息...</span>
            </div>
          ) : error ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : !result ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <Lock className="h-5 w-5" />
              </div>
              <p className="mt-2.5 text-xs font-semibold text-slate-700">
                等待扫码或输入编码
              </p>
              <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-slate-400">
                本系统生成的产品标签二维码均经过 AES-256-GCM 加密，微信/普通相机扫描仅显示乱码；使用本软件或手机 App 扫码即可立即还原产品与订单详情。
              </p>
            </div>
          ) : !result.found ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-bold">
                <AlertCircle className="h-4 w-4 text-amber-600" />
                <span>{result.match_label}</span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-amber-800">
                {result.message}
              </p>
              {onSearchCode && result.query_code && (
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    onClose();
                    onSearchCode(result.query_code);
                  }}
                  className="mt-3 inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 hover:bg-amber-50"
                >
                  <Search className="h-3.5 w-3.5" />
                  在业务单列表搜索「{result.query_code}」
                </button>
              )}
            </div>
          ) : order ? (
            <div className="space-y-3">
              {/* Verification Badge */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                    result.encrypted
                      ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                      : "bg-sky-50 text-[#2F567E] ring-1 ring-sky-200"
                  }`}
                >
                  {result.encrypted ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : (
                    <Package className="h-3.5 w-3.5" />
                  )}
                  {result.match_label}
                  {result.encrypted && " · 解密验证通过"}
                </span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {STAGE_LABELS[order.stage] || order.stage}
                </span>
              </div>

              {/* Matched Product Card */}
              {matchedItem && (
                <div className="rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.04] p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                        对应产品型号 / SKU
                      </div>
                      <div className="mt-0.5 break-all font-mono text-base font-bold text-slate-900">
                        {matchedItem.sku || matchedItem.product_name}
                      </div>
                      {matchedItem.product_name &&
                        matchedItem.product_name !== matchedItem.sku && (
                          <div className="mt-0.5 text-xs text-slate-600">
                            {matchedItem.product_name}
                          </div>
                        )}
                      {matchedItem.specification && (
                        <div className="mt-1 text-[11px] text-slate-500">
                          规格：{matchedItem.specification}
                        </div>
                      )}
                    </div>
                    <div className="shrink-0 rounded-xl bg-white px-3 py-2 text-center shadow-2xs ring-1 ring-slate-200/80">
                      <div className="text-[10px] text-slate-400">数量</div>
                      <div className="font-mono text-base font-bold text-[#2F567E]">
                        {Math.max(
                          0,
                          matchedItem.quantity -
                            (matchedItem.cancelled_quantity || 0),
                        )}{" "}
                        <span className="text-[11px] font-medium">
                          {matchedItem.unit || "PCS"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Order Summary Card */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs">
                <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                  <div>
                    <div className="text-[10px] text-slate-400">ERP 业务单号</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {order.order_no}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">客户 / 目的地</div>
                    <div className="truncate font-semibold text-slate-900">
                      {order.customer_name}
                      {order.destination_country
                        ? ` · ${order.destination_country}`
                        : ""}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">负责业务员</div>
                    <div className="font-medium text-slate-700">
                      {formatUserDisplayName(order.owner_name) || "-"}
                    </div>
                  </div>
                  {order.ordoro_order_number && (
                    <div>
                      <div className="text-[10px] text-slate-400">Ordoro 单号</div>
                      <div className="font-mono font-semibold text-[#2F567E]">
                        {order.ordoro_order_number}
                      </div>
                    </div>
                  )}
                </div>

                {(order.parcels || []).length > 0 && (
                  <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
                    <Truck className="h-3.5 w-3.5 text-slate-400" />
                    <span>
                      物流单号：
                      {(order.parcels || [])
                        .map((p) =>
                          [p.carrier, p.tracking_no].filter(Boolean).join(" "),
                        )
                        .filter(Boolean)
                        .join(" / ") || "待录运单"}
                    </span>
                  </div>
                )}

                <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      onClose();
                      onOpenOrder(order.id);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254668]"
                  >
                    打开完整订单详情
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Other matching orders if SKU appears in multiple orders */}
              {(result.related_orders || []).length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="mb-1.5 text-[11px] font-bold text-slate-600">
                    其他含此型号的订单（{result.related_orders!.length}）
                  </div>
                  <div className="space-y-1">
                    {result.related_orders!.map((hit) => (
                      <button
                        key={hit.order_id}
                        type="button"
                        onClick={() => {
                          stopCamera();
                          onClose();
                          onOpenOrder(hit.order_id);
                        }}
                        className="flex w-full items-center justify-between rounded-lg bg-white px-2.5 py-2 text-left text-xs shadow-2xs ring-1 ring-slate-200/70 transition hover:ring-[#2F567E]/50"
                      >
                        <div className="min-w-0">
                          <div className="font-mono font-semibold text-slate-900">
                            {hit.order_no}
                            {hit.ordoro_order_number && (
                              <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                                Ordoro {hit.ordoro_order_number}
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">
                            {hit.customer_name} · {hit.sku_preview}
                          </div>
                        </div>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : ordoroLive ? (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                  <Package className="h-3.5 w-3.5" />
                  {result.match_label}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {ordoroLive.status_label}
                </span>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                <div className="font-mono text-sm font-bold text-slate-900">
                  Ordoro #{ordoroLive.order_number}
                </div>
                <div className="text-slate-600">
                  收货人：
                  {[ordoroLive.ship_to_company, ordoroLive.ship_to_name, ordoroLive.country]
                    .filter(Boolean)
                    .join(" · ") || "-"}
                </div>
                {ordoroLive.tracking_number && (
                  <div className="text-slate-600">
                    物流：{ordoroLive.carrier} {ordoroLive.tracking_number}
                  </div>
                )}
                <div className="border-t border-slate-100 pt-2 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500">
                    产品明细（{ordoroLive.lines.length}）
                  </div>
                  {ordoroLive.lines.map((line, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-semibold text-slate-800">
                          {line.sku}
                        </div>
                        <div className="truncate text-[11px] text-slate-500">
                          {line.product_name}
                        </div>
                      </div>
                      <span className="ml-2 shrink-0 font-mono font-bold text-[#2F567E]">
                        ×{line.quantity}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
