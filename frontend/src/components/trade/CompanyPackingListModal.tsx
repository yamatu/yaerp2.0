"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  Download,
  ExternalLink,
  FileCheck2,
  Loader2,
  PackageCheck,
  Printer,
  RefreshCw,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { formatCustomerLabel } from "@/lib/trade/customerDisplay";
import { labelPartNumber } from "@/lib/trade/parts";
import { orderItemLabelQty } from "@/components/trade/labelCanvasModel";
import {
  isFlutterWebView,
  printOrOpenPDFBlob,
  saveOrDownloadPDFBlob,
} from "@/lib/trade/pdfBridge";
import { CompanyPackingListConfigPanel } from "@/components/trade/CompanyPackingListConfigPanel";
import type {
  TradeCompanyPackingListConfig,
  TradeCompanyPackingListLayout,
  TradeCompanyPackingListProfile,
  TradeOrder,
} from "@/types";

const LAYOUT_LABELS: Record<TradeCompanyPackingListLayout, string> = {
  letter_2up: "Letter 横向双联（仿 Ordoro）",
  a4_standard: "A4 正式公司装箱单",
  thermal_4x6: "4×6 热敏装箱贴纸",
};

export function CompanyPackingListModal({
  order,
  onClose,
}: {
  order: TradeOrder;
  onClose: () => void;
}) {
  const [config, setConfig] = useState<TradeCompanyPackingListConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [mode, setMode] = useState<"print" | "config">("print");
  const [mobileTab, setMobileTab] = useState<"preview" | "details">("preview");

  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [layout, setLayout] = useState<TradeCompanyPackingListLayout>("letter_2up");
  const [cleanSku, setCleanSku] = useState(true);
  const [showPrices, setShowPrices] = useState(false);
  const [showDesc, setShowDesc] = useState(true);
  const [showCartons, setShowCartons] = useState(true);
  const [showBarcode, setShowBarcode] = useState(true);

  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [configVersion, setConfigVersion] = useState(0);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pdfUrlRef = useRef("");
  const pdfBlobRef = useRef<Blob | null>(null);
  const mountedRef = useRef(true);
  const pdfSeqRef = useRef(0);

  const canViewPrices = Boolean(
    order.access?.can_view_customer_pricing && config?.can_view_prices !== false,
  );
  const inFlutterApp = useMemo(() => isFlutterWebView(), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const revokePdf = useCallback(() => {
    if (pdfUrlRef.current) {
      window.URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = "";
    }
    pdfBlobRef.current = null;
    setPdfUrl("");
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      revokePdf();
    };
  }, [revokePdf]);

  const applyProfileDefaults = useCallback(
    (profile: TradeCompanyPackingListProfile, allowPrices: boolean) => {
      setSelectedProfileId(profile.id);
      setLayout(profile.layout || "letter_2up");
      setCleanSku(profile.clean_sku !== false);
      setShowDesc(profile.show_item_description !== false);
      setShowCartons(profile.show_carton_summary !== false);
      setShowBarcode(profile.show_barcode !== false);
      setShowPrices(allowPrices ? Boolean(profile.show_prices) : false);
    },
    [],
  );

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    try {
      const res = await api.get<TradeCompanyPackingListConfig>("/trade/company-packing-lists");
      if (res.code === 0 && res.data) {
        setConfig(res.data);
        const list = res.data.profiles || [];
        const picked = list.find((p) => p.is_default) || list[0];
        if (picked) {
          const allowPrices = Boolean(
            order.access?.can_view_customer_pricing && res.data.can_view_prices,
          );
          applyProfileDefaults(picked, allowPrices);
        }
      }
    } catch {
      // still allow fallback render using backend default profile
    } finally {
      setConfigLoading(false);
    }
  }, [applyProfileDefaults, order.access?.can_view_customer_pricing]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const loadPdf = useCallback(async () => {
    const seq = ++pdfSeqRef.current;
    setPdfLoading(true);
    setPdfError("");
    try {
      const params = new URLSearchParams();
      if (selectedProfileId) params.set("profile_id", selectedProfileId);
      params.set("layout", layout);
      params.set("clean_sku", cleanSku ? "1" : "0");
      params.set("show_item_description", showDesc ? "1" : "0");
      params.set("show_carton_summary", showCartons ? "1" : "0");
      params.set("show_barcode", showBarcode ? "1" : "0");
      params.set("show_prices", canViewPrices && showPrices ? "1" : "0");
      const response = await api.download(
        `/trade/orders/${order.id}/company-packing-list?${params.toString()}`,
      );
      if (!mountedRef.current || seq !== pdfSeqRef.current) return;
      if (!response.ok) {
        let message = "生成公司装箱单 PDF 失败";
        try {
          const payload = (await response.json()) as { message?: string };
          if (payload.message) message = payload.message;
        } catch {
          // keep default
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      if (!mountedRef.current || seq !== pdfSeqRef.current) return;
      revokePdf();
      pdfBlobRef.current = blob;
      const url = window.URL.createObjectURL(blob);
      pdfUrlRef.current = url;
      setPdfUrl(url);
    } catch (err) {
      if (!mountedRef.current || seq !== pdfSeqRef.current) return;
      revokePdf();
      setPdfError(err instanceof Error ? err.message : "生成公司装箱单 PDF 失败");
    } finally {
      if (mountedRef.current && seq === pdfSeqRef.current) {
        setPdfLoading(false);
      }
    }
  }, [
    canViewPrices,
    cleanSku,
    layout,
    order.id,
    revokePdf,
    selectedProfileId,
    showBarcode,
    showCartons,
    showDesc,
    showPrices,
  ]);

  useEffect(() => {
    if (configLoading || mode !== "print") return;
    void loadPdf();
  }, [configLoading, configVersion, loadPdf, mode]);

  const activeItems = useMemo(() => {
    return (order.items || [])
      .map((item) => {
        const qty = orderItemLabelQty(item);
        const rawSku = (item.sku || item.product_name || "").trim();
        const cleaned = labelPartNumber(rawSku);
        return {
          id: item.id,
          rawSku,
          displaySku: cleanSku ? cleaned : rawSku,
          wasCleaned: Boolean(rawSku && cleaned && cleaned !== rawSku),
          productName: item.product_name,
          qty,
          unit: item.unit || "PCS",
        };
      })
      .filter((x) => x.qty > 0);
  }, [cleanSku, order.items]);

  const totalBoxes = useMemo(
    () => (order.packing_groups || []).reduce((sum, g) => sum + Math.max(1, g.copies || 1), 0),
    [order.packing_groups],
  );
  const totalWeight = useMemo(
    () =>
      (order.packing_groups || []).reduce(
        (sum, g) => sum + (g.weight_kg || 0) * Math.max(1, g.copies || 1),
        0,
      ),
    [order.packing_groups],
  );

  const activeProfile = useMemo(
    () => config?.profiles?.find((p) => p.id === selectedProfileId) || config?.profiles?.[0] || null,
    [config?.profiles, selectedProfileId],
  );

  const filename = `packing-list-${order.order_no}-${layout}.pdf`;

  const handleDownload = async () => {
    if (!pdfBlobRef.current) return;
    await saveOrDownloadPDFBlob(pdfBlobRef.current, filename, "save");
  };

  const handlePrint = async () => {
    await printOrOpenPDFBlob(pdfBlobRef.current, pdfUrl, iframeRef, filename);
  };

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[75] flex items-end justify-center bg-slate-950/50 backdrop-blur-[1px] sm:items-center sm:p-4"
    >
      <div
        role="dialog"
        aria-label="公司装箱单"
        className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-2xl sm:border sm:border-slate-200 sm:pb-0"
      >
        {/* Header */}
        <div className="flex flex-col gap-2 border-b border-slate-200/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3.5">
          <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h2 className="shrink-0 whitespace-nowrap text-base font-semibold text-slate-950">公司装箱单</h2>
                <span className="shrink-0 whitespace-nowrap rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">
                  {order.order_no}
                </span>
                {activeProfile && (
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[#2F567E]/25 bg-[#2F567E]/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#2F567E]">
                    <FileCheck2 className="h-3 w-3 shrink-0" />
                    {activeProfile.name} · {LAYOUT_LABELS[layout]}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {formatCustomerLabel(order) || "本公司订单"} · {order.title}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:hidden"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMode((prev) => (prev === "print" ? "config" : "print"))}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition ${
                mode === "config"
                  ? "border-[#2F567E] bg-[#2F567E] text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Settings2 className="h-3.5 w-3.5 shrink-0" />
              {mode === "config" ? "返回预览打印" : "配置公司装箱单"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:inline-flex"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {mode === "config" ? (
          <div className="min-h-0 flex-1 overflow-y-auto bg-[#F8F9FB] p-4 sm:p-5">
            <CompanyPackingListConfigPanel
              compact
              onSaved={(savedProfiles) => {
                setConfig((prev) => (prev ? { ...prev, profiles: savedProfiles } : prev));
                const nextProfile =
                  savedProfiles.find((p) => p.id === selectedProfileId) ||
                  savedProfiles.find((p) => p.is_default) ||
                  savedProfiles[0];
                if (nextProfile) {
                  applyProfileDefaults(nextProfile, canViewPrices);
                }
                setConfigVersion((v) => v + 1);
              }}
            />
          </div>
        ) : (
          <>
            {/* Mobile tab switch */}
            <div className="flex shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1.5 lg:hidden">
              <div className="grid w-full grid-cols-2 rounded-lg bg-slate-200/70 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setMobileTab("preview")}
                  className={`rounded-md py-1.5 transition ${
                    mobileTab === "preview" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
                  }`}
                >
                  装箱单预览
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTab("details")}
                  className={`rounded-md py-1.5 transition ${
                    mobileTab === "details" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"
                  }`}
                >
                  模板与产品核对 ({activeItems.length})
                </button>
              </div>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[430px_minmax(0,1fr)] lg:overflow-hidden">
              {/* Left Panel: Profile, Quick Options & Product Check */}
              <div
                className={`${
                  mobileTab === "details" ? "flex" : "hidden lg:flex"
                } min-h-0 flex-col gap-3.5 border-b border-slate-200/80 bg-[#F8F9FB] p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r`}
              >
                {/* Template picker */}
                {config?.profiles && config.profiles.length > 0 && (
                  <div className="rounded-xl border border-[#2F567E]/20 bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">公司装箱单模板</span>
                      <span className="text-[11px] text-slate-400">
                        共 {config.profiles.length} 套配置
                      </span>
                    </div>
                    <SelectDropdown
                      value={selectedProfileId || config.profiles[0].id}
                      onChange={(val) => {
                        const found = config.profiles.find((p) => p.id === val);
                        if (found) applyProfileDefaults(found, canViewPrices);
                      }}
                      ariaLabel="选择公司装箱单模板"
                      title="选择公司装箱单模板"
                      className="mt-2 h-9 w-full text-xs font-medium"
                      options={config.profiles.map((p) => ({
                        value: p.id,
                        label: p.name,
                        badge: p.is_default ? "默认" : undefined,
                      }))}
                    />
                  </div>
                )}

                {/* Quick layout & toggles */}
                <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="text-xs font-semibold text-slate-800">本次打印版式与选项</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(["letter_2up", "a4_standard", "thermal_4x6"] as const).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setLayout(key)}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                          layout === key
                            ? "border-[#2F567E] bg-[#2F567E] text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {key === "letter_2up"
                          ? "Letter 双联"
                          : key === "a4_standard"
                            ? "A4 正式单"
                            : "4×6 热敏"}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setCleanSku((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        cleanSku
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                          : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      净化型号 SKU
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBarcode((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        showBarcode
                          ? "border-[#2F567E]/30 bg-[#2F567E]/[0.08] text-[#2F567E]"
                          : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      顶部条码
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDesc((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        showDesc
                          ? "border-[#2F567E]/30 bg-[#2F567E]/[0.08] text-[#2F567E]"
                          : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      商品描述
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCartons((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        showCartons
                          ? "border-[#2F567E]/30 bg-[#2F567E]/[0.08] text-[#2F567E]"
                          : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      箱规与毛重
                    </button>
                    {canViewPrices && (
                      <button
                        type="button"
                        onClick={() => setShowPrices((v) => !v)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          showPrices
                            ? "border-amber-300 bg-amber-50 text-amber-800"
                            : "border-slate-200 bg-white text-slate-500"
                        }`}
                      >
                        显示金额
                      </button>
                    )}
                  </div>
                </div>

                {/* Shipment & Carton Summary */}
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                  <div className="mb-1.5 flex items-center justify-between font-semibold text-slate-800">
                    <span className="inline-flex items-center gap-1.5">
                      <Box className="h-3.5 w-3.5 text-[#2F567E]" />
                      收货与箱规概览
                    </span>
                    {totalBoxes > 0 && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                        {totalBoxes} 箱{totalWeight > 0 ? ` · ${totalWeight.toFixed(2)} kg` : ""}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1 text-slate-600">
                    {order.access?.can_view_customer !== false && (
                      <div>
                        <span className="text-slate-400">收件客户：</span>
                        <span className="font-medium text-slate-900">
                          {formatCustomerLabel(order) || "-"}
                        </span>
                      </div>
                    )}
                    {(order.shipping_address || order.destination_country) && (
                      <div className="line-clamp-2">
                        <span className="text-slate-400">收货地址：</span>
                        <span>{order.shipping_address || order.destination_country}</span>
                      </div>
                    )}
                    {(order.shipping_carrier || order.shipping_tracking_no) && (
                      <div>
                        <span className="text-slate-400">物流运单：</span>
                        <span className="font-mono text-slate-800">
                          {[order.shipping_carrier, order.shipping_tracking_no]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Product Checklist */}
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <PackageCheck className="h-3.5 w-3.5 text-[#2F567E]" />
                      打包产品核对 ({activeItems.length} 项)
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      共 {activeItems.reduce((s, i) => s + i.qty, 0)} 件
                    </span>
                  </div>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
                    {activeItems.map((item, idx) => (
                      <div
                        key={item.id || idx}
                        className="flex items-start justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="break-all font-mono font-semibold text-slate-900">
                              {item.displaySku}
                            </span>
                            {cleanSku && item.wasCleaned && (
                              <span
                                className="rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-medium text-emerald-700"
                                title={`原始标题：${item.rawSku}`}
                              >
                                已去杂词
                              </span>
                            )}
                          </div>
                          {showDesc && item.productName && item.productName !== item.displaySku && (
                            <div className="mt-0.5 truncate text-[11px] text-slate-500">
                              {item.productName}
                            </div>
                          )}
                        </div>
                        <span className="shrink-0 rounded-md bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#2F567E] ring-1 ring-slate-200">
                          ×{item.qty}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Panel: Live PDF Preview */}
              <div
                className={`${
                  mobileTab === "preview" ? "flex" : "hidden lg:flex"
                } min-h-[460px] flex-col bg-white p-3 sm:p-4`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500">{LAYOUT_LABELS[layout]}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void loadPdf()}
                      disabled={pdfLoading}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${pdfLoading ? "animate-spin" : ""}`} />
                      刷新
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownload()}
                      disabled={!pdfUrl}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载 PDF
                    </button>
                    {pdfUrl && !inFlutterApp && (
                      <button
                        type="button"
                        onClick={() => window.open(pdfUrl, "_blank", "noopener")}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        新窗口
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handlePrint()}
                      disabled={!pdfUrl}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      {inFlutterApp ? "打开 / 打印 PDF" : "打印装箱单"}
                    </button>
                  </div>
                </div>

                <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100/70">
                  {pdfLoading ? (
                    <div className="flex flex-col items-center gap-2 text-xs text-slate-500">
                      <Loader2 className="h-6 w-6 animate-spin text-[#2F567E]" />
                      正在渲染公司装箱单 PDF...
                    </div>
                  ) : pdfError ? (
                    <div className="max-w-md px-6 text-center">
                      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                        <AlertTriangle className="h-5 w-5" />
                      </div>
                      <div className="text-sm font-medium text-slate-800">装箱单生成失败</div>
                      <p className="mt-1 text-xs leading-5 text-slate-500">{pdfError}</p>
                    </div>
                  ) : pdfUrl ? (
                    inFlutterApp ? (
                      <div className="flex max-w-sm flex-col items-center gap-3 px-6 text-center">
                        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#2F567E]/10 text-[#2F567E]">
                          <FileCheck2 className="h-6 w-6" />
                        </div>
                        <div className="text-sm font-semibold text-slate-900">
                          公司装箱单 PDF 已生成
                        </div>
                        <p className="text-xs leading-5 text-slate-500">
                          点击下方按钮调用手机本地 PDF 查看器打开、分享或连接无线打印机打印。
                        </p>
                        <div className="flex flex-wrap justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handlePrint()}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white"
                          >
                            <Printer className="h-4 w-4" />
                            立即打开 / 打印
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownload()}
                            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700"
                          >
                            <Download className="h-4 w-4" />
                            保存到本地
                          </button>
                        </div>
                      </div>
                    ) : (
                      <iframe
                        ref={iframeRef}
                        src={pdfUrl}
                        title="公司装箱单预览"
                        className="h-full w-full min-h-[440px] border-0"
                      />
                    )
                  ) : null}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
