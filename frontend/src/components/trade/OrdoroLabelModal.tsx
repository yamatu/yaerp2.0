"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Barcode as BarcodeIcon,
  Check,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  PackageCheck,
  Printer,
  RefreshCw,
  Tag,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { encodeCode128B } from "@/lib/code128";
import type { TradeOrder, TradeOrdoroOrderInfo } from "@/types";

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
  const [info, setInfo] = useState<TradeOrdoroOrderInfo | null>(null);
  const [infoLoading, setInfoLoading] = useState(true);
  const [pdfType, setPdfType] = useState<"single_page" | "multi_page">("single_page");
  const [ordoroNoInput, setOrdoroNoInput] = useState(
    order.ordoro_order_number || (order.import_key || "").replace(/^ordoro:/, ""),
  );
  const [linking, setLinking] = useState(false);
  const [linkNotice, setLinkNotice] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string>("");
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [selectedLines, setSelectedLines] = useState<Record<number, boolean>>({});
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
        const initial: Record<number, boolean> = {};
        res.data.lines.forEach((_, idx) => {
          initial[idx] = true;
        });
        setSelectedLines(initial);
      }
    } catch {
      // ignore; user can still link manually
    } finally {
      setInfoLoading(false);
    }
  }, [order.id]);

  const loadLabelPdf = useCallback(
    async (numberOverride?: string, format: "single_page" | "multi_page" = pdfType) => {
      const targetNo = (numberOverride ?? ordoroNoInput).trim();
      if (!targetNo) {
        revokePdf();
        setPdfError("当前订单尚未关联 Ordoro 单号，请在左侧填写并关联后再加载面单。");
        return;
      }
      setPdfLoading(true);
      setPdfError("");
      try {
        const params = new URLSearchParams({
          type: format,
          order_number: targetNo,
        });
        const response = await api.download(`/trade/orders/${order.id}/ordoro-label?${params.toString()}`);
        if (!response.ok) {
          let message = "读取 Ordoro 面单失败";
          try {
            const payload = (await response.json()) as { message?: string };
            if (payload.message) message = payload.message;
          } catch {
            // keep default
          }
          throw new Error(message);
        }
        const blob = await response.blob();
        revokePdf();
        const url = window.URL.createObjectURL(blob);
        pdfUrlRef.current = url;
        setPdfUrl(url);
      } catch (err) {
        revokePdf();
        setPdfError(err instanceof Error ? err.message : "读取 Ordoro 面单失败");
      } finally {
        setPdfLoading(false);
      }
    },
    [order.id, ordoroNoInput, pdfType, revokePdf],
  );

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  useEffect(() => {
    const initialNo = order.ordoro_order_number || (order.import_key || "").replace(/^ordoro:/, "");
    if (initialNo) {
      void loadLabelPdf(initialNo, pdfType);
    } else {
      setPdfError("当前订单尚未关联 Ordoro 单号，请填写 Ordoro 订单号并点击关联。");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, pdfType]);

  const saveLink = async () => {
    setLinking(true);
    setLinkNotice("");
    setPdfError("");
    try {
      const res = await api.put<TradeOrder>(`/trade/orders/${order.id}/ordoro-link`, {
        ordoro_order_number: ordoroNoInput.trim(),
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "关联失败");
      }
      onOrderUpdated?.(res.data);
      setLinkNotice(ordoroNoInput.trim() ? "Ordoro 单号已关联" : "已解除 Ordoro 单号关联");
      await loadInfo();
      if (ordoroNoInput.trim()) {
        await loadLabelPdf(ordoroNoInput.trim(), pdfType);
      } else {
        revokePdf();
      }
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "关联失败");
    } finally {
      setLinking(false);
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
    anchor.download = `ordoro-label-${ordoroNoInput.trim() || order.order_no}.pdf`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const printPickingSlip = () => {
    const printRows = (checkedLines.length > 0 ? checkedLines : lines)
      .map((line, index) => {
        const sku = line.sku || line.product_name || `ITEM-${index + 1}`;
        return `<tr>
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
      ${info?.carrier ? `<div><strong>承运商：</strong>${escapeHtml(info.carrier)}</div>` : ""}
    </div>
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;font-size:12px">
    <div><strong>客户：</strong>${escapeHtml(order.customer_name || "-")}<br/><strong>收货地址：</strong><div style="margin-top:3px;color:#334155">${address || "-"}</div></div>
    <div><strong>订单标题：</strong>${escapeHtml(order.title)}<br/><strong>负责人：</strong>${escapeHtml(order.owner_name || "-")}</div>
  </div>
  <table style="width:100%;border-collapse:collapse;border:1px solid #cbd5e1">
    <thead>
      <tr style="background:#f1f5f9;text-align:left;font-size:11px;color:#475569">
        <th style="padding:8px 10px">SKU</th>
        <th style="padding:8px 10px">条码</th>
        <th style="padding:8px 10px">产品名称</th>
        <th style="padding:8px 10px;text-align:right">数量</th>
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
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold text-slate-950">
                Ordoro 对应产品与面单打印
              </h2>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-medium text-slate-700">
                {order.order_no}
              </span>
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

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[440px_minmax(0,1fr)] lg:overflow-hidden">
          {/* Left: Product Verification & Ordoro Binding */}
          <div className="flex min-h-0 flex-col gap-4 border-b border-slate-200/80 bg-[#F8F9FB] p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r">
            <div className="rounded-xl border border-slate-200/90 bg-white p-3.5">
              <div className="text-xs font-semibold text-slate-800">Ordoro 订单号绑定</div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                支持拆分单（如 1-1-32332-1）或手动/Excel 订单绑定后直接打印对应物流面单
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <input
                  value={ordoroNoInput}
                  onChange={(e) => setOrdoroNoInput(e.target.value)}
                  placeholder="输入 Ordoro 单号，如 1-1-32597"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 font-mono text-xs text-slate-900 outline-none focus:border-slate-900 focus:bg-white"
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
            </div>

            {info?.warning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{info.warning}</span>
              </div>
            )}

            <div className="rounded-xl border border-slate-200/90 bg-white p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">物流与收件信息</span>
                {infoLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
              </div>
              <dl className="mt-2.5 space-y-1.5 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">承运商 / 运单</dt>
                  <dd className="font-mono font-medium text-slate-800">
                    {info?.tracking_number ? `${info.carrier || ""} ${info.tracking_number}`.trim() : "待生成运单"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-400">Ordoro 状态</dt>
                  <dd className="font-medium text-slate-700">{info?.status || "-"}</dd>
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
                  <PackageCheck className="h-4 w-4 text-slate-500" />
                  对应打包产品（{lines.length} 项）
                </div>
                <span className="text-[11px] text-slate-400">可勾选本次打包产品</span>
              </div>
              <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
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
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-slate-900"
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
                  打印产品配货单
                </button>
                {onOpenSKULabels && (
                  <button
                    type="button"
                    onClick={() => onOpenSKULabels(order.id)}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Tag className="h-3.5 w-3.5" />
                    SKU 箱唛标签
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Right: Ordoro Shipping Label PDF Preview */}
          <div className="flex min-h-[460px] flex-col bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPdfType("single_page")}
                  className={`rounded-md px-3 py-1 font-medium transition ${
                    pdfType === "single_page" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  热敏单联 (4×6)
                </button>
                <button
                  type="button"
                  onClick={() => setPdfType("multi_page")}
                  className={`rounded-md px-3 py-1 font-medium transition ${
                    pdfType === "multi_page" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  A4 多联排版
                </button>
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
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  <Printer className="h-3.5 w-3.5" />
                  打印物流面单
                </button>
              </div>
            </div>

            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100/70">
              {pdfLoading ? (
                <div className="flex flex-col items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-6 w-6 animate-spin text-slate-700" />
                  正在从 Ordoro 获取面单 PDF...
                </div>
              ) : pdfError ? (
                <div className="max-w-md px-6 text-center">
                  <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div className="text-sm font-medium text-slate-800">暂无可预览的 Ordoro 面单</div>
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
