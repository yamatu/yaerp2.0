"use client";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react";
import {
  Calculator,
  ExternalLink,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  Scale,
  Share2,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { tradeAPI } from "@/lib/api";
import {
  focusFirstInvalidAfterRender,
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { pickPhotosOrFallback } from "@/lib/nativePhotoBridge";
import { preparePhoto } from "@/lib/photoPrepare";
import {
  SUPPLIER_WEBSITE_CHIPS,
  detectWebsiteNameFromUrl,
  formatSalespersonOptionLabel,
} from "@/lib/trade/procurementHelpers";
import {
  calculateSupplierQuotePricing,
  currentYearMonth,
  resolveMonthlyExchangeRate,
  safeExternalHttpUrl,
} from "@/lib/tradeQuotePricing";
import { SupplierInlineSelect } from "@/components/trade/SupplierInlineSelect";
import type {
  TradePricingConfig,
  TradeProcurementQuote,
  TradeProcurementQuoteImage,
  TradeSalespersonOption,
  TradeSupplier,
} from "@/types";

const QUICK_MARKUPS = [10, 15, 20, 25, 30];
const QUICK_LEAD_DAYS = [1, 3, 5, 7, 14, 30];

interface PendingLocalPhoto {
  localId: string;
  file: File;
  previewUrl: string;
}

function defaultValidUntilDate() {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export interface ProcurementQuoteModalProps {
  quote?: TradeProcurementQuote | null;
  defaultSalespersonId?: number;
  defaultSku?: string;
  defaultProductName?: string;
  defaultOrderId?: number | null;
  defaultOrderItemId?: number | null;
  currentUserId?: number;
  salespersons: TradeSalespersonOption[];
  suppliers: TradeSupplier[];
  pricingConfig?: TradePricingConfig | null;
  canViewProfit?: boolean;
  onSaved: (saved: TradeProcurementQuote, isEdit: boolean) => void;
  onClose: () => void;
}

export function ProcurementQuoteModal({
  quote = null,
  defaultSalespersonId = 0,
  defaultSku = "",
  defaultProductName = "",
  defaultOrderId = null,
  defaultOrderItemId = null,
  currentUserId,
  salespersons,
  suppliers,
  pricingConfig,
  canViewProfit = false,
  onSaved,
  onClose,
}: ProcurementQuoteModalProps) {
  const isEdit = Boolean(quote?.id);
  const thisMonth = useMemo(() => currentYearMonth(), []);
  const initialCallableCur = (quote?.callable_currency || "USD").toUpperCase();
  const initialRate =
    quote?.exchange_rate && quote.exchange_rate > 0
      ? quote.exchange_rate
      : resolveMonthlyExchangeRate(pricingConfig, initialCallableCur, thisMonth);

  const [salespersonId, setSalespersonId] = useState<number>(() => {
    if (quote?.salesperson_id) return quote.salesperson_id;
    if (defaultSalespersonId > 0) return defaultSalespersonId;
    if (salespersons.length === 1) return salespersons[0].id;
    return 0;
  });
  const [sku, setSku] = useState(quote?.sku || defaultSku);
  const [productName, setProductName] = useState(quote?.product_name || defaultProductName);
  const [specification, setSpecification] = useState(quote?.specification || "");
  const [quantity, setQuantity] = useState(
    quote?.quantity && quote.quantity > 0 ? String(quote.quantity) : "1",
  );
  const [unit, setUnit] = useState(quote?.unit || "件");

  // Zone A: Internal procurement pricing (strictly hidden from sales)
  const [costCurrency, setCostCurrency] = useState((quote?.cost_currency || "CNY").toUpperCase());
  const [costUnitPrice, setCostUnitPrice] = useState(
    quote?.cost_unit_price && quote.cost_unit_price > 0 ? String(quote.cost_unit_price) : "",
  );
  const [supplierId, setSupplierId] = useState<number>(quote?.supplier_id || 0);
  const [supplierName, setSupplierName] = useState<string>(
    quote?.supplier_id ? "" : quote?.supplier_name || "",
  );
  const [supplierWebsiteName, setSupplierWebsiteName] = useState(
    quote?.supplier_website_name || "",
  );
  const [supplierLink, setSupplierLink] = useState(quote?.supplier_link || "");
  const [moq, setMoq] = useState(quote?.moq && quote.moq > 0 ? String(quote.moq) : "");
  const [internalNotes, setInternalNotes] = useState(quote?.internal_notes || "");

  // Zone B: External callable quote for salesperson (zero cost exposed)
  const [callableCurrency, setCallableCurrency] = useState(initialCallableCur);
  const [callableUnitPrice, setCallableUnitPrice] = useState(
    quote?.callable_unit_price && quote.callable_unit_price > 0
      ? String(quote.callable_unit_price)
      : "",
  );
  const [exchangeRate, setExchangeRate] = useState(String(initialRate));
  const [markupPercent, setMarkupPercent] = useState(
    quote?.markup_percent !== undefined && quote?.markup_percent !== null
      ? String(quote.markup_percent)
      : String(pricingConfig?.default_markup_percent ?? 15),
  );
  const [weightKg, setWeightKg] = useState(
    quote?.weight_kg && quote.weight_kg > 0 ? String(quote.weight_kg) : "",
  );
  const [leadTimeDays, setLeadTimeDays] = useState(
    quote?.lead_time_days && quote.lead_time_days > 0 ? String(quote.lead_time_days) : "3",
  );
  const [validUntil, setValidUntil] = useState(
    quote?.valid_until ? quote.valid_until.slice(0, 10) : defaultValidUntilDate(),
  );
  const [publicNotes, setPublicNotes] = useState(quote?.public_notes || "");

  // Images
  const [serverImages, setServerImages] = useState<TradeProcurementQuoteImage[]>(
    quote?.images || [],
  );
  const [pendingPhotos, setPendingPhotos] = useState<PendingLocalPhoto[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [deletingImageId, setDeletingImageId] = useState<number | null>(null);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogBodyRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const urls = blobUrlsRef.current;
    return () => {
      mountedRef.current = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        if (zoomUrl) {
          e.preventDefault();
          setZoomUrl(null);
          return;
        }
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving, zoomUrl]);

  const safeLink = safeExternalHttpUrl(supplierLink);

  const calcPreview = useMemo(() => {
    const costNum = Number(costUnitPrice) || 0;
    const rateNum =
      callableCurrency === "CNY"
        ? 1
        : Number(exchangeRate) > 0
          ? Number(exchangeRate)
          : resolveMonthlyExchangeRate(pricingConfig, callableCurrency, thisMonth);
    if (costNum <= 0 || rateNum <= 0) return null;
    return calculateSupplierQuotePricing({
      costCurrency,
      costUnitPrice: costNum,
      quoteCurrency: callableCurrency,
      exchangeRate: rateNum,
      markupPercent: Number(markupPercent) || 0,
      quotedUnitPrice: Number(callableUnitPrice) || 0,
      preferQuotedPrice: Number(callableUnitPrice) > 0,
      quantity: Math.max(1, Number(quantity) || 1),
      config: pricingConfig,
    });
  }, [
    costCurrency,
    costUnitPrice,
    callableCurrency,
    exchangeRate,
    markupPercent,
    callableUnitPrice,
    quantity,
    pricingConfig,
    thisMonth,
  ]);

  const applyCalculatedCallablePrice = (nextMarkupPct?: number) => {
    const costNum = Number(costUnitPrice) || 0;
    if (costNum <= 0) {
      setError("请先在上方填写供应商报价成本，再按汇率/加价率测算对外报价。");
      return;
    }
    const pct = nextMarkupPct !== undefined ? nextMarkupPct : Number(markupPercent) || 0;
    if (nextMarkupPct !== undefined) setMarkupPercent(String(nextMarkupPct));
    const rateNum =
      callableCurrency === "CNY"
        ? 1
        : Number(exchangeRate) > 0
          ? Number(exchangeRate)
          : resolveMonthlyExchangeRate(pricingConfig, callableCurrency, thisMonth);
    const calc = calculateSupplierQuotePricing({
      costCurrency,
      costUnitPrice: costNum,
      quoteCurrency: callableCurrency,
      exchangeRate: rateNum,
      markupPercent: pct,
      quantity: Math.max(1, Number(quantity) || 1),
      config: pricingConfig,
    });
    if (calc.quotedUnitPrice > 0) {
      setCallableUnitPrice(String(calc.quotedUnitPrice));
      setError("");
    }
  };

  const handleAddFiles = async (files: File[]) => {
    const imageFiles = files.filter((f) => f.type.toLowerCase().startsWith("image/"));
    if (imageFiles.length === 0) {
      setError("请选择图片文件。");
      return;
    }
    setError("");
    if (isEdit && quote?.id) {
      setUploadingPhotos(true);
      try {
        const added: TradeProcurementQuoteImage[] = [];
        for (const rawFile of imageFiles) {
          const prepared = await preparePhoto(rawFile);
          const res = await tradeAPI.uploadProcurementQuoteImage(quote.id, prepared);
          if (!mountedRef.current) return;
          if (res.code !== 0 || !res.data) {
            throw new Error(res.message || `上传 ${rawFile.name || "图片"} 失败`);
          }
          added.push(res.data);
        }
        if (mountedRef.current && added.length > 0) {
          setServerImages((prev) => [...prev, ...added]);
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(err instanceof Error ? err.message : "上传产品图片失败");
        }
      } finally {
        if (mountedRef.current) setUploadingPhotos(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
      return;
    }

    const nextPending: PendingLocalPhoto[] = imageFiles.map((file, idx) => {
      const previewUrl = URL.createObjectURL(file);
      blobUrlsRef.current.add(previewUrl);
      return {
        localId: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl,
      };
    });
    setPendingPhotos((prev) => [...prev, ...nextPending]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const triggerPhotoPick = () => {
    void pickPhotosOrFallback(
      {
        title: sku.trim() ? `上传产品图 · ${sku.trim()}` : "上传采购核价产品图",
        subtitle: "拍照或从相册选择，业务员调用报价时可直接看到这些图片",
        category: "product",
        multiple: true,
        maxCount: 8,
      },
      (files) => handleAddFiles(files),
      () => fileInputRef.current?.click(),
    );
  };

  const handleModalPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(event.clipboardData?.items || []);
    const files = items
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (files.length > 0) {
      event.preventDefault();
      void handleAddFiles(files);
    }
  };

  const removePendingPhoto = (localId: string) => {
    setPendingPhotos((prev) => {
      const target = prev.find((p) => p.localId === localId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
        blobUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((p) => p.localId !== localId);
    });
  };

  const removeServerImage = async (img: TradeProcurementQuoteImage) => {
    if (!quote?.id || deletingImageId !== null) return;
    setDeletingImageId(img.id);
    setError("");
    try {
      const res = await tradeAPI.deleteProcurementQuoteImage(quote.id, img.id);
      if (res.code !== 0) throw new Error(res.message || "删除图片失败");
      setServerImages((prev) => prev.filter((item) => item.id !== img.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除图片失败");
    } finally {
      setDeletingImageId(null);
    }
  };

  const handleSupplierLinkChange = (value: string) => {
    setSupplierLink(value);
    if (!supplierWebsiteName.trim()) {
      const detected = detectWebsiteNameFromUrl(value);
      if (detected) setSupplierWebsiteName(detected);
    }
  };

  const salespersonMissing = !(salespersonId > 0);
  const skuMissing = !sku.trim();
  const costMissing = !(Number(costUnitPrice) > 0);
  const callableMissing = !(Number(callableUnitPrice) > 0);

  const handleSubmit = async () => {
    setSubmitted(true);
    setError("");
    if (salespersonMissing || skuMissing || costMissing || callableMissing) {
      setError("请完善红框必填项：归属业务员、SKU 型号、供应商报价成本、对外可调用报价。");
      focusFirstInvalidAfterRender(() => dialogBodyRef.current);
      return;
    }
    if (supplierLink.trim() && !safeExternalHttpUrl(supplierLink)) {
      setError("淘宝 / 商品链接格式不正确，请输入 http:// 或 https:// 开头的网址。");
      return;
    }
    setSaving(true);
    try {
      const rateNum =
        callableCurrency === "CNY"
          ? 1
          : Number(exchangeRate) > 0
            ? Number(exchangeRate)
            : resolveMonthlyExchangeRate(pricingConfig, callableCurrency, thisMonth);
      const selectedSup = supplierId > 0 ? suppliers.find((s) => s.id === supplierId) : undefined;
      const payload = {
        salesperson_id: salespersonId,
        order_id: quote?.order_id ?? defaultOrderId ?? undefined,
        order_item_id: quote?.order_item_id ?? defaultOrderItemId ?? undefined,
        sku: sku.trim(),
        product_name: (productName.trim() || sku.trim()),
        specification: specification.trim(),
        quantity: Math.max(1, Number(quantity) || 1),
        unit: unit.trim() || "件",
        supplier_id: supplierId > 0 ? supplierId : undefined,
        supplier_name: selectedSup ? selectedSup.name : supplierName.trim(),
        supplier_website_name: supplierWebsiteName.trim(),
        supplier_link: safeExternalHttpUrl(supplierLink),
        cost_currency: costCurrency.trim().toUpperCase() || "CNY",
        cost_unit_price: Number(costUnitPrice) || 0,
        exchange_rate: rateNum,
        markup_percent: Number(markupPercent) || 0,
        callable_currency: callableCurrency.trim().toUpperCase() || "USD",
        callable_unit_price: Number(callableUnitPrice) || 0,
        weight_kg: weightKg.trim() ? Math.max(0, Number(weightKg) || 0) : 0,
        moq: moq.trim() ? Math.max(0, Number(moq) || 0) : 0,
        lead_time_days: Math.max(0, Number.parseInt(leadTimeDays, 10) || 0),
        valid_until: validUntil.trim() || undefined,
        internal_notes: internalNotes.trim(),
        public_notes: publicNotes.trim(),
      };

      const response =
        isEdit && quote?.id
          ? await tradeAPI.updateProcurementQuote(quote.id, payload)
          : await tradeAPI.createProcurementQuote(payload);
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || (isEdit ? "更新采购核价失败" : "保存采购核价失败"));
      }
      let savedRecord = response.data;
      if (!isEdit && pendingPhotos.length > 0 && savedRecord.id > 0) {
        const uploadedImgs: TradeProcurementQuoteImage[] = [];
        for (const photo of pendingPhotos) {
          const prepared = await preparePhoto(photo.file);
          const upRes = await tradeAPI.uploadProcurementQuoteImage(savedRecord.id, prepared);
          if (upRes.code === 0 && upRes.data) {
            uploadedImgs.push(upRes.data);
          }
        }
        savedRecord = {
          ...savedRecord,
          images: [...(savedRecord.images || []), ...uploadedImgs],
        };
      } else if (isEdit) {
        savedRecord = {
          ...savedRecord,
          images: serverImages,
        };
      }
      onSaved(savedRecord, isEdit);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存采购核价失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-movable-dialog
      className="fixed inset-0 z-[106] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        onPaste={handleModalPaste}
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-xl sm:pb-0"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 sm:text-base">
                {isEdit ? "编辑采购核价" : "新增采购核价"}
              </h2>
              {quote?.quote_code && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                  {quote.quote_code}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              上下分区录入：上方填供应商成本/网站/淘宝链接（绝对保密），下方填对外报价/重量/产品图（归属业务员可一键调用）。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div ref={dialogBodyRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
            >
              {error}
            </div>
          )}

          {/* Top Section: Salesperson Attribution + Product */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4">
            <div className="mb-3 flex items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[#2F567E] text-white">
                <UserCheck className="h-3.5 w-3.5" />
              </span>
              <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
                一、询价归属与产品型号
              </h3>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-700">
                <span>
                  询价 / 归属业务员 <span className="text-rose-500">*</span>
                </span>
                <select
                  aria-label="询价 / 归属业务员"
                  value={salespersonId}
                  onChange={(e) => setSalespersonId(Number(e.target.value))}
                  {...requiredFieldDataAttrs(submitted && salespersonMissing, salespersonMissing)}
                  className={`mt-1 h-10 w-full rounded-lg border px-2.5 text-sm font-medium outline-none transition ${requiredFieldClass({
                    missing: salespersonMissing,
                    error: submitted && salespersonMissing,
                    normalClass: "border-slate-200 bg-white focus:border-[#2F567E]",
                  })}`}
                >
                  <option value={0}>请选择是谁询的价（必填）</option>
                  {quote?.salesperson_id &&
                    !salespersons.some((sp) => sp.id === quote.salesperson_id) && (
                      <option value={quote.salesperson_id}>
                        {quote.salesperson_name || `用户 #${quote.salesperson_id}`}
                      </option>
                    )}
                  {salespersons.map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {formatSalespersonOptionLabel(sp, currentUserId)}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] font-normal text-slate-500">
                  归属后，该业务员可在「我的可调用报价」中直接调用下方对外报价、重量与图片。
                </span>
              </label>

              <label className="block text-xs font-semibold text-slate-700">
                <span>
                  SKU / 型号 <span className="text-rose-500">*</span>
                </span>
                <input
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="例如：MDS-B-V2-2020 / AU5589"
                  {...requiredFieldDataAttrs(submitted && skuMissing, skuMissing)}
                  className={`mt-1 h-10 w-full rounded-lg border px-3 font-mono text-sm font-semibold outline-none transition ${requiredFieldClass({
                    missing: skuMissing,
                    error: submitted && skuMissing,
                    normalClass: "border-slate-200 bg-white focus:border-[#2F567E]",
                  })}`}
                />
              </label>

              <label className="block text-xs font-medium text-slate-700">
                产品名称（选填）
                <input
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="留空默认与 SKU 一致"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E]"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  询价数量
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-right font-mono text-sm outline-none focus:border-[#2F567E]"
                  />
                </label>
                <label className="block text-xs font-medium text-slate-700">
                  单位
                  <input
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="件 / 台 / pcs"
                    className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm outline-none focus:border-[#2F567E]"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                规格 / 成色说明（选填）
                <input
                  value={specification}
                  onChange={(e) => setSpecification(e.target.value)}
                  placeholder="例如：全新原装 / 二手拆机保修3个月 / 220V"
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E]"
                />
              </label>
            </div>
          </section>

          {/* Zone A: Strictly Internal Procurement Cost & Supplier Info */}
          <section className="rounded-xl border-2 border-amber-200/90 bg-amber-50/45 p-3.5 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-600 text-white">
                  <Lock className="h-3.5 w-3.5" />
                </span>
                <h3 className="text-xs font-bold text-amber-950 sm:text-sm">
                  🔒 采购内部核价区（仅采购 / 老板可见，业务员绝对不可见）
                </h3>
              </div>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                成本严格隔离
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-semibold text-amber-950">
                  供应商报价成本 <span className="text-rose-500">*</span>
                </span>
                <div className="mt-1 flex gap-1.5">
                  <select
                    aria-label="成本币种"
                    value={costCurrency}
                    onChange={(e) => setCostCurrency(e.target.value)}
                    className="h-10 w-20 shrink-0 rounded-lg border border-amber-200 bg-white px-2 text-xs font-bold text-slate-800 outline-none focus:border-amber-500"
                  >
                    <option value="CNY">CNY</option>
                    <option value="USD">USD</option>
                    <option value="EUR">EUR</option>
                    <option value="HKD">HKD</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={costUnitPrice}
                    onChange={(e) => setCostUnitPrice(e.target.value)}
                    placeholder="填写供应商底价（单价）"
                    {...requiredFieldDataAttrs(submitted && costMissing, costMissing)}
                    className={`h-10 min-w-0 flex-1 rounded-lg border px-3 text-right font-mono text-sm font-bold outline-none transition ${requiredFieldClass({
                      missing: costMissing,
                      error: submitted && costMissing,
                      normalClass: "border-amber-200 bg-white focus:border-amber-500",
                    })}`}
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-amber-950">
                  供应商名称
                </span>
                <div className="mt-1">
                  <SupplierInlineSelect
                    suppliers={suppliers}
                    value={supplierId}
                    pendingName={supplierName}
                    onChange={(id, sup) => {
                      setSupplierId(id);
                      setSupplierName("");
                      if (sup?.website_name && !supplierWebsiteName.trim()) {
                        setSupplierWebsiteName(sup.website_name);
                      }
                    }}
                    onUseName={(name) => {
                      const match = suppliers.find(
                        (s) => s.name.trim().toLowerCase() === name.trim().toLowerCase(),
                      );
                      if (match) {
                        setSupplierId(match.id);
                        setSupplierName("");
                      } else {
                        setSupplierId(0);
                        setSupplierName(name);
                      }
                    }}
                  />
                </div>
              </div>

              <div className="sm:col-span-2">
                <span className="block text-xs font-semibold text-amber-950">
                  供应商网站名称
                </span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {SUPPLIER_WEBSITE_CHIPS.map((site) => {
                    const active = supplierWebsiteName.trim() === site;
                    return (
                      <button
                        key={site}
                        type="button"
                        onClick={() => setSupplierWebsiteName(active ? "" : site)}
                        className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                          active
                            ? "border-amber-600 bg-amber-600 text-white"
                            : "border-amber-200 bg-white text-amber-900 hover:bg-amber-100"
                        }`}
                      >
                        {site}
                      </button>
                    );
                  })}
                </div>
                <input
                  value={supplierWebsiteName}
                  onChange={(e) => setSupplierWebsiteName(e.target.value)}
                  placeholder="点上方快捷标签，或直接输入网站/平台名称（如：淘宝、1688、某某工控店）"
                  className="mt-2 h-9 w-full rounded-lg border border-amber-200 bg-white px-3 text-sm outline-none focus:border-amber-500"
                />
              </div>

              <div className="sm:col-span-2">
                <span className="block text-xs font-semibold text-amber-950">
                  淘宝 / 商品链接
                </span>
                <div className="mt-1 flex items-center gap-1.5">
                  <div className="relative min-w-0 flex-1">
                    <Link2 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-amber-600" />
                    <input
                      type="url"
                      value={supplierLink}
                      onChange={(e) => handleSupplierLinkChange(e.target.value)}
                      placeholder="粘贴淘宝 / 1688 / 闲鱼 / 供应商商品网址 https://..."
                      className="h-9 w-full rounded-lg border border-amber-200 bg-white pl-8 pr-3 text-sm outline-none focus:border-amber-500"
                    />
                  </div>
                  {safeLink && (
                    <a
                      href={safeLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      打开
                    </a>
                  )}
                </div>
              </div>

              <label className="block text-xs font-medium text-amber-950">
                起订量 MOQ（选填）
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={moq}
                  onChange={(e) => setMoq(e.target.value)}
                  placeholder="选填"
                  className="mt-1 h-9 w-full rounded-lg border border-amber-200 bg-white px-2.5 text-right font-mono text-sm outline-none focus:border-amber-500"
                />
              </label>

              <label className="block text-xs font-medium text-amber-950">
                采购内部备注（仅采购与老板可见）
                <input
                  value={internalNotes}
                  onChange={(e) => setInternalNotes(e.target.value)}
                  placeholder="如：供应商底价含票/可再砍50/店小二微信..."
                  className="mt-1 h-9 w-full rounded-lg border border-amber-200 bg-white px-3 text-sm outline-none focus:border-amber-500"
                />
              </label>
            </div>
          </section>

          {/* Zone B: External Callable Quote (Visible & One-Click Callable by Assigned Salesperson) */}
          <section className="rounded-xl border-2 border-sky-200/90 bg-sky-50/45 p-3.5 sm:p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[#2F567E] text-white">
                  <Share2 className="h-3.5 w-3.5" />
                </span>
                <h3 className="text-xs font-bold text-slate-900 sm:text-sm">
                  📢 给业务员的可调用报价区（业务员可见并一键调用，不含成本）
                </h3>
              </div>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                零成本透出
              </span>
            </div>
            <p className="mb-3 rounded-lg bg-white/80 px-2.5 py-1.5 text-[11px] text-slate-600 ring-1 ring-sky-200/70">
              业务员仅看到此区的「对外可调用报价、重量、产品图与对外说明」，绝不透出上方供应商成本、网站名称与淘宝链接。
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    对外可调用报价 <span className="text-rose-500">*</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="text-slate-500">参考汇率</span>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      disabled={callableCurrency === "CNY"}
                      value={callableCurrency === "CNY" ? "1" : exchangeRate}
                      onChange={(e) => setExchangeRate(e.target.value)}
                      className="h-6 w-16 rounded border border-sky-200 bg-white px-1.5 text-right font-mono text-[11px] outline-none disabled:bg-slate-100"
                    />
                    <span className="text-slate-500">加价%</span>
                    <input
                      type="number"
                      step="any"
                      value={markupPercent}
                      onChange={(e) => setMarkupPercent(e.target.value)}
                      className="h-6 w-14 rounded border border-emerald-300 bg-white px-1.5 text-right font-mono text-[11px] font-bold text-emerald-700 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => applyCalculatedCallablePrice()}
                      className="inline-flex h-6 items-center gap-1 rounded bg-[#2F567E] px-2 text-[11px] font-semibold text-white hover:bg-[#244465]"
                    >
                      <Calculator className="h-3 w-3" />
                      按汇率/加价率测算填入
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 flex gap-1.5">
                  <select
                    aria-label="对外报价币种"
                    value={callableCurrency}
                    onChange={(e) => {
                      const nextCur = e.target.value;
                      setCallableCurrency(nextCur);
                      setExchangeRate(
                        nextCur === "CNY"
                          ? "1"
                          : String(resolveMonthlyExchangeRate(pricingConfig, nextCur, thisMonth)),
                      );
                    }}
                    className="h-10 w-24 shrink-0 rounded-lg border border-sky-200 bg-white px-2 text-xs font-bold text-[#2F567E] outline-none focus:border-[#2F567E]"
                  >
                    <option value="USD">USD $</option>
                    <option value="CNY">CNY ¥</option>
                    <option value="EUR">EUR €</option>
                    <option value="GBP">GBP £</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={callableUnitPrice}
                    onChange={(e) => setCallableUnitPrice(e.target.value)}
                    placeholder="填写给业务员调用的对外单价"
                    {...requiredFieldDataAttrs(submitted && callableMissing, callableMissing)}
                    className={`h-10 min-w-0 flex-1 rounded-lg border px-3 text-right font-mono text-sm font-extrabold text-[#2F567E] outline-none transition ${requiredFieldClass({
                      missing: callableMissing,
                      error: submitted && callableMissing,
                      normalClass: "border-sky-200 bg-white focus:border-[#2F567E]",
                    })}`}
                  />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-slate-500">快捷测算：</span>
                    {QUICK_MARKUPS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => applyCalculatedCallablePrice(pct)}
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold transition ${
                          Number(markupPercent) === pct
                            ? "bg-emerald-600 text-white"
                            : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-emerald-50 hover:text-emerald-700"
                        }`}
                      >
                        +{pct}%
                      </button>
                    ))}
                  </div>
                  {canViewProfit && calcPreview && calcPreview.quotedUnitPrice > 0 && (
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[11px] font-bold ${
                        calcPreview.profitUnitCNY >= 0
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      预计单利 ¥{calcPreview.profitUnitCNY.toLocaleString("zh-CN")} · 毛利{" "}
                      {calcPreview.grossMarginPercent}%
                    </span>
                  )}
                </div>
              </div>

              <label className="block text-xs font-semibold text-slate-800">
                <span className="inline-flex items-center gap-1">
                  <Scale className="h-3.5 w-3.5 text-[#2F567E]" />
                  产品重量 (kg)
                </span>
                <div className="relative mt-1">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    placeholder="例如：2.5"
                    className="h-10 w-full rounded-lg border border-sky-200 bg-white pl-3 pr-10 text-right font-mono text-sm font-semibold outline-none focus:border-[#2F567E]"
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-slate-400">
                    kg
                  </span>
                </div>
              </label>

              <div>
                <span className="block text-xs font-semibold text-slate-800">交期 (天) / 有效期</span>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={leadTimeDays}
                    onChange={(e) => setLeadTimeDays(e.target.value.replace(/[^\d]/g, ""))}
                    placeholder="天数"
                    className="h-10 w-20 rounded-lg border border-sky-200 bg-white px-2 text-right font-mono text-sm font-bold outline-none focus:border-[#2F567E]"
                  />
                  <span className="text-xs text-slate-500">天</span>
                  <input
                    type="date"
                    value={validUntil}
                    onChange={(e) => setValidUntil(e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-lg border border-sky-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-[#2F567E]"
                  />
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {QUICK_LEAD_DAYS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setLeadTimeDays(String(d))}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        Number(leadTimeDays) === d
                          ? "bg-slate-800 text-white"
                          : "bg-white text-slate-500 ring-1 ring-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {d}天
                    </button>
                  ))}
                </div>
              </div>

              {/* Product Photos (Native Bridge + Ctrl+V Paste) */}
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    产品图片（支持上传 / Ctrl+V 粘贴 / 手机相册）
                  </span>
                  <span className="text-[11px] text-slate-500">
                    已选 {serverImages.length + pendingPhotos.length} 张
                  </span>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const list = e.target.files ? Array.from(e.target.files) : [];
                    if (list.length > 0) void handleAddFiles(list);
                  }}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  {serverImages.map((img) => (
                    <div
                      key={img.id}
                      className="relative h-16 w-16 overflow-hidden rounded-lg border border-sky-200 bg-white"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={img.thumbnail_url || img.url}
                        alt={img.filename || sku}
                        onClick={() => setZoomUrl(img.url || img.thumbnail_url)}
                        className="h-full w-full cursor-zoom-in object-cover"
                      />
                      <button
                        type="button"
                        disabled={deletingImageId === img.id}
                        onClick={() => void removeServerImage(img)}
                        className="absolute right-0 top-0 flex h-5 w-5 items-center justify-center rounded-bl bg-slate-900/75 text-white hover:bg-rose-600"
                        title="删除图片"
                      >
                        {deletingImageId === img.id ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-2.5 w-2.5" />
                        )}
                      </button>
                    </div>
                  ))}
                  {pendingPhotos.map((photo) => (
                    <div
                      key={photo.localId}
                      className="relative h-16 w-16 overflow-hidden rounded-lg border border-sky-300 bg-white"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.previewUrl}
                        alt="待上传产品图"
                        onClick={() => setZoomUrl(photo.previewUrl)}
                        className="h-full w-full cursor-zoom-in object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removePendingPhoto(photo.localId)}
                        className="absolute right-0 top-0 flex h-5 w-5 items-center justify-center rounded-bl bg-slate-900/75 text-white hover:bg-rose-600"
                        title="移除图片"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={uploadingPhotos || saving}
                    onClick={triggerPhotoPick}
                    className="inline-flex h-16 items-center gap-1.5 rounded-lg border border-dashed border-sky-400 bg-white px-3.5 text-xs font-semibold text-[#2F567E] transition hover:bg-sky-50 disabled:opacity-50"
                  >
                    {uploadingPhotos ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ImagePlus className="h-4 w-4" />
                    )}
                    <span>{uploadingPhotos ? "上传中..." : "上传 / 拍照 / 粘贴图"}</span>
                  </button>
                </div>
              </div>

              <label className="block text-xs font-medium text-slate-800 sm:col-span-2">
                给业务员说明（成色 / 货期 / 包装，业务员可见）
                <input
                  value={publicNotes}
                  onChange={(e) => setPublicNotes(e.target.value)}
                  placeholder="例如：全新原装盒装，3天发货，带出厂测试报告（请勿在此写供应商成本）"
                  className="mt-1 h-9 w-full rounded-lg border border-sky-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E]"
                />
              </label>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/80 px-4 py-3 sm:px-5">
          <span className="text-xs text-slate-500">
            保存后归属业务员立即可在「我的可调用报价」中一键调用（绝不透出成本）。
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={saving || uploadingPhotos}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white hover:bg-[#244465] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEdit ? "保存修改" : "保存采购核价"}
            </button>
          </div>
        </div>
      </div>

      {zoomUrl && (
        <div
          className="fixed inset-0 z-[125] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomUrl(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomUrl}
            alt="产品图预览"
            className="max-h-[88vh] max-w-[92vw] rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
