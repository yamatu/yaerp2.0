"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Barcode as BarcodeIcon,
  Check,
  Download,
  ExternalLink,
  FileCheck2,
  Link2,
  Loader2,
  PackageCheck,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Truck,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { encodeCode128B } from "@/lib/code128";
import type { TradeOrder, TradeOrdoroOrderInfo, TradeOrdoroSearchHit } from "@/types";

type LabelFormat =
  | "ordoro_packing_list"
  | "ordoro_packing_list_thermal"
  | "single_page"
  | "multi_page"
  | "combined"
  | "additional_docs";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function barcodeSvgHtml(value: string): string {
  const encoded = encodeCode128B(value);
  if (!encoded) return "";
  const rects = encoded.bars
    .map((bar) => `<rect x="${bar.x}" y="0" width="${bar.width}" height="36" fill="#0f172a" />`)
    .join("");
  return `<svg viewBox="0 0 ${encoded.modules} 36" preserveAspectRatio="none" style="width:150px;height:28px;display:block">${rects}</svg>`;
}

export function OrdoroLabelModal({
  order,
  onClose,
  onOrderUpdated,
  onOpenSKULabels,
}: {
  order: TradeOrder;
  onClose: () => void;
  onOrderUpdated?: (order: TradeOrder) => void;
  onOpenSKULabels?: (orderId: number) => void;
}) {
  const router = useRouter();
  const [info, setInfo] = useState<TradeOrdoroOrderInfo | null>(null);
  const [infoLoading, setInfoLoading] = useState(true);
  const [pdfType, setPdfType] = useState<LabelFormat>("ordoro_packing_list");
  const [packingListId, setPackingListId] = useState<number>(0);
  const [mobileTab, setMobileTab] = useState<"preview" | "details">("preview");
  const [ordoroNoInput, setOrdoroNoInput] = useState(
    order.ordoro_order_number || (order.import_key || "").replace(/^ordoro:/, ""),
  );
  const [linking, setLinking] = useState(false);
  const [linkNotice, setLinkNotice] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string>("");
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [labelSource, setLabelSource] = useState<"" | "ordoro" | "ordoro_packing_list" | "smart_generated">("");
  const [selectedLines, setSelectedLines] = useState<Record<number, boolean>>({});
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<TradeOrdoroSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pdfUrlRef = useRef("");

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
    setPdfUrl("");
  }, []);

  useEffect(() => () => revokePdf(), [revokePdf]);

  const loadInfo = useCallback(async () => {
    setInfoLoading(true);
    try {
      const res = await api.get<TradeOrdoroOrderInfo>(`/trade/orders/${order.id}/ordoro-info`);
      if (res.code === 0 && res.data) {
        setInfo(res.data);
        if (res.data.ordoro_order_number) {
          setOrdoroNoInput(res.data.ordoro_order_number);
        }
        if (res.data.default_packing_list_id) {
          setPackingListId((prev) => prev || res.data!.default_packing_list_id || 0);
        }
        const initial: Record<number, boolean> = {};
        res.data.lines.forEach((_, idx) => {
          initial[idx] = true;
        });
        setSelectedLines(initial);
      }
    } catch {
      // ignore; user can still link manually or print smart label
    } finally {
      setInfoLoading(false);
    }
  }, [order.id]);

  const loadLabelPdf = useCallback(
    async (numberOverride?: string, format: LabelFormat = pdfType, profileIdOverride?: number) => {
      const targetNo = (numberOverride ?? ordoroNoInput).trim();
      const targetProfileId = profileIdOverride ?? packingListId;
      setPdfLoading(true);
      setPdfError("");
      try {
        const params = new URLSearchParams({ type: format });
        if (targetNo) params.set("order_number", targetNo);
        if (targetProfileId > 0) params.set("packing_list_id", String(targetProfileId));
        const response = await api.download(`/trade/orders/${order.id}/ordoro-label?${params.toString()}`);
        if (!response.ok) {
          let message = "读取面单或装箱单 PDF 失败";
          try {
            const payload = (await response.json()) as { message?: string };
            if (payload.message) message = payload.message;
          } catch {
            // keep default
          }
          throw new Error(message);
        }
        const srcHeader = response.headers.get("X-Label-Source");
        setLabelSource(
          srcHeader === "ordoro"
            ? "ordoro"
            : srcHeader === "ordoro_packing_list"
              ? "ordoro_packing_list"
              : "smart_generated",
        );
        const blob = await response.blob();
        revokePdf();
        const url = window.URL.createObjectURL(blob);
        pdfUrlRef.current = url;
        setPdfUrl(url);
      } catch (err) {
        revokePdf();
        setLabelSource("");
        setPdfError(err instanceof Error ? err.message : "读取面单或装箱单 PDF 失败");
      } finally {
        setPdfLoading(false);
      }
    },
    [order.id, ordoroNoInput, packingListId, pdfType, revokePdf],
  );

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  useEffect(() => {
    const initialNo = order.ordoro_order_number || (order.import_key || "").replace(/^ordoro:/, "");
    void loadLabelPdf(initialNo, pdfType, packingListId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, pdfType, packingListId]);

  const saveLink = async (overrideNumber?: string) => {
    const targetNo = (overrideNumber ?? ordoroNoInput).trim();
    if (overrideNumber !== undefined) setOrdoroNoInput(targetNo);
    setLinking(true);
    setLinkNotice("");
    setPdfError("");
    try {
      const res = await api.put<TradeOrder>(`/trade/orders/${order.id}/ordoro-link`, {
        ordoro_order_number: targetNo,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "关联失败");
      }
      onOrderUpdated?.(res.data);
      setLinkNotice(targetNo ? `已关联 Ordoro 单号 ${targetNo}` : "已解除 Ordoro 单号关联");
      setSearchOpen(false);
      await loadInfo();
      await loadLabelPdf(targetNo, pdfType);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "关联失败");
    } finally {
      setLinking(false);
    }
  };

  const runOrdoroSearch = async (queryText?: string) => {
    setSearching(true);
    setSearchError("");
    try {
      const q = (queryText ?? searchQuery).trim();
      const res = await api.get<TradeOrdoroSearchHit[]>(
        `/trade/ordoro/search${q ? `?q=${encodeURIComponent(q)}` : ""}`,
      );
      if (res.code !== 0) throw new Error(res.message || "搜索 Ordoro 订单失败");
      setSearchHits(res.data || []);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "搜索 Ordoro 订单失败");
    } finally {
      setSearching(false);
    }
  };

  const lines = useMemo(() => {
    if (info?.lines && info.lines.length > 0) return info.lines;
    return (order.items || []).map((item) => ({
      sku: item.sku || item.product_name,
      product_name: item.product_name,
      quantity: item.quantity,
    }));
  }, [info, order.items]);

  const checkedLines = useMemo(
    () => lines.filter((_, idx) => selectedLines[idx] !== false),
    [lines, selectedLines],
  );

  const printLabelPdf = () => {
    if (!pdfUrl) return;
    try {
      const win = iframeRef.current?.contentWindow;
      if (win) {
        win.focus();
        win.print();
        return;
      }
    } catch {
      // cross-origin or browser viewer fallback
    }
    window.open(pdfUrl, "_blank", "noopener");
  };

  const downloadLabelPdf = () => {
    if (!pdfUrl) return;
    const anchor = document.createElement("a");
    anchor.href = pdfUrl;
    anchor.download = `label-${ordoroNoInput.trim() || order.order_no}-${pdfType}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const openCustomBoxLabelEditor = () => {
    if (onOpenSKULabels) {
      onOpenSKULabels(order.id);
      return;
    }
    onClose();
    router.push(`/trade/labels/${order.id}`);
  };

  const printPickingSlip = () => {
    const printRows = (checkedLines.length > 0 ? checkedLines : lines)
      .map((line, index) => {
        const sku = line.sku || line.product_name || `ITEM-${index + 1}`;
        return `<tr>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:center;font-weight:700">${index + 1}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-family:monospace;font-weight:700;font-size:13px">${escapeHtml(sku)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0">${barcodeSvgHtml(sku)}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155">${escapeHtml(line.product_name || "-")}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:700;font-size:14px">${line.quantity}</td>
          <td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:center;width:44px">☐</td>
        </tr>`;
      })
      .join("");
    const address = escapeHtml(info?.shipping_address || order.shipping_address || "").replace(/\n/g, "<br/>");
    const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>配货核对单 ${escapeHtml(order.order_no)}</title>
<style>
  @page { size: auto; margin: 12mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; color: #0f172a; margin: 0; }
</style></head><body>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px">
    <div>
      <div style="font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:1px">YaERP · Ordoro 对应产品配货核对单</div>
      <div style="font-size:20px;font-weight:700;margin-top:4px">${escapeHtml(order.order_no)} ${ordoroNoInput ? `· Ordoro ${escapeHtml(ordoroNoInput)}` : ""}</div>
    </div>
    <div style="text-align:right;font-size:12px">
      ${info?.tracking_number ? `<div><strong>运单号：</strong><span style="font-family:monospace">${escapeHtml(info.tracking_number)}</span></div>` : ""}
      ${info?.carrier ? `<div><strong>承运商：</strong>${escapeHtml(info.carrier)}${info.shipping_method ? ` · ${escapeHtml(info.shipping_method)}` : ""}</div>` : ""}
    </div>
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;font-size:12px">
    <div><strong>客户：</strong>${escapeHtml(order.customer_name || "-")}<br/><strong>收货地址：</strong><div style="margin-top:3px;color:#334155">${address || "-"}</div></div>
    <div><strong>订单标题：</strong>${escapeHtml(order.title)}<br/><strong>负责人：</strong>${escapeHtml(order.owner_name || "-")}</div>
  </div>
  <table style="width:100%;border-collapse:collapse;border:1px solid #cbd5e1">
    <thead>
      <tr style="background:#f1f5f9;text-align:left;font-size:11px;color:#475569">
        <th style="padding:8px 10px;text-align:center">No.</th>
        <th style="padding:8px 10px">Part number / SKU</th>
        <th style="padding:8px 10px">条码</th>
        <th style="padding:8px 10px">产品名称</th>
        <th style="padding:8px 10px;text-align:right">QTY</th>
        <th style="padding:8px 10px;text-align:center">核对</th>
      </tr>
    </thead>
    <tbody>${printRows}</tbody>
  </table>
  <script>window.onload = () => { window.print(); };</script>
</body></html>`;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.open();
    w.document.write(html);
    w.document.close();
  };

  return (
    <div data-movable-dialog className="fixed inset-0 z-[75] flex items-end justify-center bg-slate-950/50 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-label="Ordoro 对应产品与面单打印中心"
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl sm:border sm:border-slate-200"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold text-slate-950">
                Ordoro 对应产品与面单打印中心
              </h2>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">
                {order.order_no}
              </span>
              {labelSource === "ordoro" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <FileCheck2 className="h-3 w-3" />
                  Ordoro 官方承运商面单
                </span>
              )}
              {labelSource === "ordoro_packing_list" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <FileCheck2 className="h-3 w-3" />
                  Ordoro 原版配置装箱单
                  {info?.packing_lists?.find((p) => p.id === (packingListId || info.default_packing_list_id))?.name
                    ? ` · ${info.packing_lists.find((p) => p.id === (packingListId || info.default_packing_list_id))?.name}`
                    : ""}
                </span>
              )}
              {labelSource === "smart_generated" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-[#2F567E]">
                  <Sparkles className="h-3 w-3" />
                  智能面单 · 含运单条码与对应产品
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {order.customer_name} · {order.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mobile tab switch between PDF Preview and Order/Product Binding */}
        <div className="flex shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-1.5 lg:hidden">
          <div className="grid w-full grid-cols-2 rounded-lg bg-slate-200/70 p-0.5 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setMobileTab("preview")}
              className={`rounded-md py-1.5 transition ${mobileTab === "preview" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"}`}
            >
              装箱单 / 面单预览
            </button>
            <button
              type="button"
              onClick={() => setMobileTab("details")}
              className={`rounded-md py-1.5 transition ${mobileTab === "details" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600"}`}
            >
              Ordoro 绑定与商品 ({lines.length})
            </button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[440px_minmax(0,1fr)] lg:overflow-hidden">
          {/* Left: Product Verification & Ordoro Binding */}
          <div className={`${mobileTab === "details" ? "flex" : "hidden lg:flex"} min-h-0 flex-col gap-3.5 border-b border-slate-200/80 bg-[#F8F9FB] p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r`}>
            {info?.packing_lists && info.packing_lists.length > 0 && (
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-emerald-900">
                    Ordoro 后台装箱单模板（已同步）
                  </span>
                  {info.packing_lists.length > 1 ? (
                    <SelectDropdown
                      size="sm"
                      align="right"
                      value={String(packingListId || info.default_packing_list_id || info.packing_lists[0].id)}
                      onChange={(next) => setPackingListId(Number(next))}
                      ariaLabel="Ordoro 装箱单模板"
                      className="max-w-[200px] border-emerald-300 text-emerald-900"
                      options={info.packing_lists.map((p) => ({
                        value: String(p.id),
                        label: p.name,
                        badge: p.is_default ? "默认" : undefined,
                      }))}
                    />
                  ) : (
                    <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                      {info.packing_lists[0].name}
                    </span>
                  )}
                </div>
                {(() => {
                  const activeProfile =
                    info.packing_lists.find((p) => p.id === (packingListId || info.default_packing_list_id)) ||
                    info.packing_lists[0];
                  return (
                    <div className="mt-1.5 space-y-0.5 text-[11px] text-emerald-900/80">
                      {activeProfile.custom_text && <div className="truncate">{activeProfile.custom_text}</div>}
                      <div className="truncate">
                        {[activeProfile.phone, activeProfile.email, activeProfile.website].filter(Boolean).join(" · ")}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            <div className="rounded-xl border border-slate-200/90 bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800">Ordoro 订单号绑定</div>
                {info?.has_ordoro_account && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextOpen = !searchOpen;
                      setSearchOpen(nextOpen);
                      if (nextOpen && searchHits.length === 0) {
                        void runOrdoroSearch(ordoroNoInput || "");
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2F567E] hover:underline"
                  >
                    <Search className="h-3 w-3" />
                    {searchOpen ? "收起搜索" : "从 Ordoro 实时选单"}
                  </button>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                支持拆分单（如 1-1-32332-1）关联后拉取运单与产品；即使 Ordoro 未购买电子面单也能自动生成 4×6/A4 条码面单
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <input
                  value={ordoroNoInput}
                  onChange={(e) => setOrdoroNoInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void saveLink();
                  }}
                  placeholder="输入 Ordoro 单号，如 1-1-32443"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 outline-none focus:border-[#2F567E] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={() => void saveLink()}
                  disabled={linking}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {linking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                  关联并加载
                </button>
              </div>
              {linkNotice && (
                <div className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700">
                  <Check className="h-3.5 w-3.5" />
                  {linkNotice}
                </div>
              )}

              {info?.sibling_order_numbers && info.sibling_order_numbers.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                  <span>拆分关联单：</span>
                  {info.sibling_order_numbers.map((sib) => (
                    <button
                      key={sib}
                      type="button"
                      onClick={() => {
                        setOrdoroNoInput(sib);
                        void loadLabelPdf(sib, pdfType);
                      }}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[#2F567E] hover:bg-sky-50"
                    >
                      {sib}
                    </button>
                  ))}
                </div>
              )}

              {searchOpen && (
                <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void runOrdoroSearch();
                      }}
                      placeholder="按单号 / SKU / 收件人 / 运单号搜索…"
                      className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-[#2F567E]"
                    />
                    <button
                      type="button"
                      onClick={() => void runOrdoroSearch()}
                      disabled={searching}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-xs font-medium text-white hover:bg-[#254566] disabled:opacity-50"
                    >
                      {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                      搜单
                    </button>
                  </div>
                  {searchError && <div className="mt-2 text-xs text-rose-600">{searchError}</div>}
                  <div className="mt-2 max-h-44 space-y-1 overflow-y-auto">
                    {!searching && searchHits.length === 0 ? (
                      <div className="py-3 text-center text-[11px] text-slate-400">暂无匹配的 Ordoro 订单</div>
                    ) : (
                      searchHits.map((hit) => (
                        <button
                          key={hit.order_number}
                          type="button"
                          onClick={() => void saveLink(hit.order_number)}
                          className="w-full rounded-md border border-slate-200/80 bg-white px-2.5 py-2 text-left transition hover:border-[#2F567E]/40 hover:bg-sky-50/40"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-semibold text-[#2F567E]">{hit.order_number}</span>
                            <span className="text-[10.5px] text-slate-500">
                              {hit.status} {hit.has_label ? "· 官方面单" : "· 手动运单"}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-600">
                            {hit.ship_to_company || hit.ship_to_name || "-"} {hit.country ? `(${hit.country})` : ""}
                          </div>
                          {hit.lines.length > 0 && (
                            <div className="mt-0.5 truncate font-mono text-[10.5px] text-slate-400">
                              {hit.lines.map((l) => `${l.sku || l.product_name}×${l.quantity}`).join(" · ")}
                            </div>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {info?.warning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{info.warning}</span>
              </div>
            )}

            <div className="rounded-xl border border-slate-200/90 bg-white p-3.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Truck className="h-3.5 w-3.5 text-[#2F567E]" />
                  物流与收件信息
                </span>
                {infoLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              </div>
              <dl className="mt-2.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">承运商 / 运单</dt>
                  <dd className="text-right font-mono font-medium text-slate-800">
                    {info?.tracking_number ? (
                      info.tracking_url ? (
                        <a
                          href={info.tracking_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#2F567E] hover:underline"
                        >
                          {`${info.carrier || ""} ${info.tracking_number}`.trim()}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        `${info.carrier || ""} ${info.tracking_number}`.trim()
                      )
                    ) : (
                      "待生成运单"
                    )}
                  </dd>
                </div>
                {info?.shipping_method && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">运输方式</dt>
                    <dd className="font-medium text-slate-700">{info.shipping_method}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Ordoro 状态 / 电子面单</dt>
                  <dd className="font-medium text-slate-700">
                    {info?.status || "-"}
                    {info?.ordoro_order_number && (
                      <span className="ml-1.5 text-[11px] text-slate-400">
                        ({info.has_ordoro_label ? "已购电子面单" : "手动运单·已启用智能面单"})
                      </span>
                    )}
                  </dd>
                </div>
                {(info?.shipping_address || order.shipping_address) && (
                  <div className="pt-1">
                    <dt className="text-slate-400">收货地址</dt>
                    <dd className="mt-1 whitespace-pre-line rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] leading-5 text-slate-700">
                      {info?.shipping_address || order.shipping_address}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-200/90 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <PackageCheck className="h-4 w-4 text-[#2F567E]" />
                  对应打包产品（{lines.length} 项）
                </div>
                <span className="text-[11px] text-slate-400">可勾选本次打包产品</span>
              </div>
              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
                {lines.map((line, idx) => {
                  const checked = selectedLines[idx] !== false;
                  return (
                    <label
                      key={`${line.sku}-${idx}`}
                      className="flex cursor-pointer items-start gap-2.5 px-3.5 py-2.5 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedLines((prev) => ({ ...prev, [idx]: e.target.checked }))
                        }
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono text-xs font-semibold text-slate-900">
                            {line.sku || "-"}
                          </span>
                          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-slate-800">
                            × {line.quantity}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-500" title={line.product_name}>
                          {line.product_name}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2 border-t border-slate-100 p-3">
                <button
                  type="button"
                  onClick={printPickingSlip}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <BarcodeIcon className="h-3.5 w-3.5" />
                  配货核对单
                </button>
                <button
                  type="button"
                  onClick={openCustomBoxLabelEditor}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-[#2F567E] hover:bg-sky-100/80"
                >
                  <Tag className="h-3.5 w-3.5" />
                  自定义箱贴/装箱单
                </button>
              </div>
            </div>
          </div>

          {/* Right: Shipping Label & Packing List PDF Preview */}
          <div className={`${mobileTab === "preview" ? "flex" : "hidden lg:flex"} min-h-[460px] flex-col bg-white p-3 sm:p-4`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex max-w-full flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                {(
                  [
                    ["ordoro_packing_list", "Ordoro 原版装箱单"],
                    ["ordoro_packing_list_thermal", "Ordoro 装箱单 (4×6)"],
                    ["single_page", "热敏面单 (4×6)"],
                    ["multi_page", "A4 排版"],
                    ["combined", "面单 + 箱贴合打"],
                    ...(info?.has_additional_docs ? [["additional_docs", "报关单据"] as const] : []),
                  ] as ReadonlyArray<readonly [LabelFormat, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPdfType(val)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      pdfType === val ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void loadLabelPdf(ordoroNoInput, pdfType)}
                  disabled={pdfLoading}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${pdfLoading ? "animate-spin" : ""}`} />
                  刷新
                </button>
                <button
                  type="button"
                  onClick={downloadLabelPdf}
                  disabled={!pdfUrl}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载 PDF
                </button>
                {pdfUrl && (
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
                  onClick={printLabelPdf}
                  disabled={!pdfUrl}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
                >
                  <Printer className="h-3.5 w-3.5" />
                  打印面单
                </button>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100/70">
              {pdfLoading ? (
                <div className="flex flex-col items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-6 w-6 animate-spin text-[#2F567E]" />
                  正在准备高精度面单 PDF...
                </div>
              ) : pdfError ? (
                <div className="max-w-md px-6 text-center">
                  <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-medium text-slate-800">面单生成遇到问题</div>
                  <p className="mt-1 text-xs leading-5 text-slate-500">{pdfError}</p>
                </div>
              ) : pdfUrl ? (
                <iframe
                  ref={iframeRef}
                  src={pdfUrl}
                  title="Ordoro 物流面单预览"
                  className="h-full w-full min-h-[440px] border-0"
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
