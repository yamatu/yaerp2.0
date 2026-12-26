"use client";

import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { ClipboardPaste, ImagePlus, Loader2, Plus, Scale, Sparkles, Trash2, X } from "lucide-react";
import api from "@/lib/api";
import {
  requiredFieldClass,
  requiredFieldDataAttrs,
} from "@/lib/formValidation";
import { pickPhotosOrFallback } from "@/lib/nativePhotoBridge";
import { preparePhoto } from "@/lib/photoPrepare";

export interface OrderItemImageDraft {
  id: number;
  preview: string;
}

export interface OrderItemDraft {
  sku: string;
  specification: string;
  quantity: string;
  unit: string;
  target_price: string;
  weight_kg: string;
  description: string;
  source_callable_quote_id?: number;
  source_quote_code?: string;
  images: OrderItemImageDraft[];
}

const KNOWN_UNITS = [
  "件", "个", "只", "套", "台", "箱", "包", "袋", "米", "卷", "张", "对", "双", "瓶", "盒", "片", "条", "根", "块", "kg", "KG", "千克", "吨",
  "pcs", "PCS", "pc", "PC", "set", "SET", "sets", "SETS", "box", "BOX", "ctn", "CTN", "m", "M", "roll", "ROLL", "pair", "PAIR",
];

export function newOrderItem(): OrderItemDraft {
  return {
    sku: "",
    specification: "",
    quantity: "1",
    unit: "件",
    target_price: "",
    weight_kg: "",
    description: "",
    images: [],
  };
}

export function isFilledOrderItem(item: OrderItemDraft) {
  return Boolean(item.sku.trim()) && Number(item.quantity) > 0;
}

export function orderItemPayload(item: OrderItemDraft) {
  const sku = item.sku.trim();
  const weightVal = item.weight_kg.trim() ? Math.max(0, Number(item.weight_kg) || 0) : 0;
  return {
    sku,
    product_name: sku,
    specification: item.specification.trim(),
    description: item.description.trim(),
    quantity: Number(item.quantity),
    unit: item.unit.trim() || "件",
    target_price: Number(item.target_price || 0),
    ...(weightVal > 0 ? { weight_kg: weightVal } : {}),
    ...(item.source_callable_quote_id && item.source_callable_quote_id > 0
      ? { source_callable_quote_id: item.source_callable_quote_id }
      : {}),
    image_attachment_ids: item.images.map((image) => image.id),
  };
}

function isNumberToken(value: string) {
  return /^\d+(?:[.,]\d+)?$/.test(value.replace(/[$¥￥€£,]/g, "").trim()) && value.trim() !== "";
}

function toNumberText(value: string) {
  return value.replace(/[$¥￥€£\s]/g, "").replace(/,(?=\d{3}\b)/g, "").replace(",", ".");
}

// Accepts rows copied from Excel (tab separated) or typed by hand
// ("SKU  数量  单位  目标价  规格"); numbers and units are detected by shape.
export function parsePastedOrderItems(text: string): OrderItemDraft[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      let tokens = line.includes("\t")
        ? line.split("\t")
        : line.split(/\s{2,}|[,，;；|]/);
      tokens = tokens.map((token) => token.trim()).filter(Boolean);
      if (tokens.length === 1) {
        const qtyMatch = tokens[0].match(/^(.*?)\s*[x×*]\s*(\d+(?:\.\d+)?)\s*([^\d\s]*)$/i);
        if (qtyMatch) tokens = [qtyMatch[1], qtyMatch[2], qtyMatch[3]].filter(Boolean);
      }
      const item = newOrderItem();
      item.sku = tokens[0] || "";
      const numbers: string[] = [];
      const texts: string[] = [];
      for (const token of tokens.slice(1)) {
        const unitMatch = token.match(/^(\d+(?:\.\d+)?)\s*([^\d\s.]+)$/);
        if (unitMatch && KNOWN_UNITS.includes(unitMatch[2])) {
          numbers.push(unitMatch[1]);
          item.unit = unitMatch[2];
        } else if (isNumberToken(token)) {
          numbers.push(toNumberText(token));
        } else if (KNOWN_UNITS.includes(token)) {
          item.unit = token;
        } else {
          texts.push(token);
        }
      }
      if (numbers[0]) item.quantity = numbers[0];
      if (numbers[1]) item.target_price = numbers[1];
      item.specification = texts[0] || "";
      item.description = texts.slice(1).join(" ");
      return item;
    })
    .filter((item) => item.sku);
}

interface OrderItemsEditorProps {
  items: OrderItemDraft[];
  onChange: (items: OrderItemDraft[]) => void;
  onError?: (message: string) => void;
  onPickCallableQuote?: () => void;
  maxHeightClass?: string;
  showRequiredErrors?: boolean;
}

export function OrderItemsEditor({
  items,
  onChange,
  onError,
  onPickCallableQuote,
  maxHeightClass = "max-h-[48vh]",
  showRequiredErrors = false,
}: OrderItemsEditorProps) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [uploadingIndex, setUploadingIndex] = useState<number | null>(null);
  const [activeRowIndex, setActiveRowIndex] = useState<number>(0);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<number>(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const createdBlobUrlsRef = useRef<Set<string>>(new Set());
  const itemsRef = useRef<OrderItemDraft[]>(items);
  itemsRef.current = items;
  const uploadingRef = useRef(false);
  const mountedRef = useRef(true);

  const revokeImageUrls = (imgs: OrderItemImageDraft[] | undefined) => {
    if (!imgs) return;
    for (const img of imgs) {
      if (img.preview && createdBlobUrlsRef.current.has(img.preview)) {
        URL.revokeObjectURL(img.preview);
        createdBlobUrlsRef.current.delete(img.preview);
      }
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    const urls = createdBlobUrlsRef.current;
    return () => {
      mountedRef.current = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);

  const update = (index: number, patch: Partial<OrderItemDraft>) => {
    if (patch.images && items[index]) {
      const kept = new Set(patch.images.map((img) => img.preview));
      const removed = items[index].images.filter((img) => !kept.has(img.preview));
      revokeImageUrls(removed);
    }
    onChange(items.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));
  };

  const addRow = () => {
    onChange([...items, newOrderItem()]);
    window.setTimeout(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
      const inputs = scrollRef.current?.querySelectorAll<HTMLInputElement>("input[data-sku-input]");
      inputs?.[inputs.length - 1]?.focus();
    }, 30);
  };

  const removeRow = (index: number) => {
    revokeImageUrls(items[index]?.images);
    onChange(items.length === 1 ? [newOrderItem()] : items.filter((_, itemIndex) => itemIndex !== index));
  };

  const mergeParsed = (parsed: OrderItemDraft[], atIndex?: number) => {
    if (parsed.length === 0) return;
    const kept = items.filter((item, index) => index !== atIndex && (item.sku.trim() || item.images.length > 0));
    onChange([...kept, ...parsed]);
  };

  const applyPaste = () => {
    const parsed = parsePastedOrderItems(pasteText);
    if (parsed.length === 0) {
      onError?.("没有识别到产品，请每行一个 SKU，列之间用 Tab、逗号或两个空格分隔。");
      return;
    }
    mergeParsed(parsed);
    setPasteText("");
    setPasteOpen(false);
  };

  const uploadImageFiles = async (index: number, fileArray: File[]) => {
    if (fileArray.length === 0 || uploadingRef.current) return;
    uploadingRef.current = true;
    setUploadingIndex(index);
    const targetItemRef = itemsRef.current[index];
    const uploaded: OrderItemImageDraft[] = [];
    try {
      for (const file of fileArray) {
        if (!file.type.toLowerCase().startsWith("image/")) {
          throw new Error(`${file.name || "剪贴板文件"} 不是图片文件`);
        }
        const body = new FormData();
        body.append("file", await preparePhoto(file));
        const response = await api.form<{ id: number }>("/upload", body);
        if (!mountedRef.current) {
          revokeImageUrls(uploaded);
          return;
        }
        if (response.code !== 0 || !response.data?.id) {
          throw new Error(response.message || `上传 ${file.name || "图片"} 失败`);
        }
        const previewUrl = URL.createObjectURL(file);
        createdBlobUrlsRef.current.add(previewUrl);
        uploaded.push({ id: response.data.id, preview: previewUrl });
      }
      if (!mountedRef.current) {
        revokeImageUrls(uploaded);
        return;
      }
      const latestItems = itemsRef.current;
      const targetIdx = targetItemRef ? latestItems.indexOf(targetItemRef) : index;
      const resolvedIdx = targetIdx >= 0 ? targetIdx : index;
      if (resolvedIdx < 0 || resolvedIdx >= latestItems.length) {
        revokeImageUrls(uploaded);
        return;
      }
      onChange(
        latestItems.map((item, itemIndex) =>
          itemIndex === resolvedIdx ? { ...item, images: [...item.images, ...uploaded] } : item,
        ),
      );
    } catch (uploadError) {
      revokeImageUrls(uploaded);
      onError?.(uploadError instanceof Error ? uploadError.message : "上传询价图片失败");
    } finally {
      uploadingRef.current = false;
      if (mountedRef.current) {
        setUploadingIndex(null);
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const uploadImages = async (files: FileList | null) => {
    const index = uploadTargetRef.current;
    if (!files || files.length === 0) return;
    await uploadImageFiles(index, Array.from(files));
  };

  const handleRowPaste = (index: number, event: ClipboardEvent<HTMLElement>) => {
    const clipboardItems = Array.from(event.clipboardData?.items || []);
    const imageFiles = clipboardItems
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (imageFiles.length > 0) {
      event.preventDefault();
      void uploadImageFiles(index, imageFiles);
    }
  };

  const handleSkuPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const clipboardItems = Array.from(event.clipboardData?.items || []);
    const imageFiles = clipboardItems
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (imageFiles.length > 0) {
      event.preventDefault();
      void uploadImageFiles(index, imageFiles);
      return;
    }
    const text = event.clipboardData.getData("text");
    if (!/\r?\n/.test(text.trim()) && !text.includes("\t")) return;
    event.preventDefault();
    mergeParsed(parsePastedOrderItems(text), items[index].sku.trim() ? undefined : index);
  };

  const triggerRowImagePick = (index: number) => {
    setActiveRowIndex(index);
    uploadTargetRef.current = index;
    const skuText = itemsRef.current[index]?.sku?.trim();
    void pickPhotosOrFallback(
      {
        title: skuText ? `上传产品图 · ${skuText}` : `上传第 ${index + 1} 行产品图`,
        subtitle: "拍照或从相册选择产品参考图 / 实拍图",
        category: "product",
        multiple: true,
        maxCount: 6,
      },
      (files) => uploadImageFiles(index, files),
      () => fileInputRef.current?.click(),
    );
  };

  const filledCount = items.filter(isFilledOrderItem).length;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            询价产品
            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
              {filledCount} 个
            </span>
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            SKU 即型号；可从 Excel/微信批量粘贴多行，选中任意行后按 <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-600">Ctrl+V</kbd> 可直接粘贴客户发来的产品截图。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {onPickCallableQuote && (
            <button
              type="button"
              onClick={onPickCallableQuote}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/8 px-3 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/15"
            >
              <Sparkles className="h-3.5 w-3.5" />
              从采购核价调用
            </button>
          )}
          <button
            type="button"
            onClick={() => setPasteOpen((open) => !open)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${pasteOpen ? "border-sky-300 bg-sky-50 text-sky-700" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            批量粘贴
          </button>
          <button
            type="button"
            onClick={addRow}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            添加一行
          </button>
        </div>
      </div>

      {pasteOpen && (
        <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50/60 p-3">
          <textarea
            value={pasteText}
            onChange={(event) => setPasteText(event.target.value)}
            autoFocus
            className="min-h-28 w-full rounded-lg border border-sky-200 bg-white px-3 py-2 font-mono text-xs outline-none focus:border-sky-400"
            placeholder={"每行一个产品，列顺序：SKU  数量  单位  目标价  规格  备注\nAB-1001\t500\tpcs\t1.2\t黑色 304不锈钢\nAB-1002, 300, 套\nAB-1003 x 1000"}
          />
          <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
            <span>已识别 {parsePastedOrderItems(pasteText).length} 个产品，会追加到下方列表。</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-3 font-medium"
              >
                取消
              </button>
              <button
                type="button"
                onClick={applyPaste}
                className="h-8 rounded-lg bg-sky-700 px-3 font-semibold text-white hover:bg-sky-800"
              >
                导入
              </button>
            </div>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(event) => void uploadImages(event.target.files)}
      />

      {/* Mobile stacked item cards — zero horizontal table scrolling */}
      <div className={`mt-2 space-y-2.5 overflow-y-auto md:hidden ${maxHeightClass}`}>
        {items.map((item, index) => {
          const rowTouched = Boolean(
            item.specification.trim() || item.description.trim() || item.images.length > 0,
          );
          const skuMissing = !item.sku.trim() && ((index === 0 && filledCount === 0) || rowTouched);
          const skuError = showRequiredErrors && skuMissing;
          const qtyMissing = Boolean(item.sku.trim()) && !(Number(item.quantity) > 0);
          const qtyError = showRequiredErrors && qtyMissing;
          return (
            <div
              key={index}
              onFocus={() => setActiveRowIndex(index)}
              onPaste={(event) => handleRowPaste(index, event)}
              className={`space-y-2 rounded-xl border p-3 ${
                activeRowIndex === index
                  ? "border-[#2F567E]/40 bg-sky-50/25"
                  : "border-slate-200 bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-600">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                    #{index + 1}
                  </span>
                  <span>产品型号与图片</span>
                  {item.source_callable_quote_id && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E] ring-1 ring-sky-200">
                      <Sparkles className="h-2.5 w-2.5" />
                      已调用核价{item.source_quote_code ? ` ${item.source_quote_code}` : ""}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => removeRow(index)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-rose-500 hover:bg-rose-50"
                  title="删除产品"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {item.images.map((image) => (
                  <span
                    key={image.id}
                    className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={image.preview}
                      alt="客户参考图"
                      onClick={() => setLightboxUrl(image.preview)}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        update(index, {
                          images: item.images.filter((candidate) => candidate.id !== image.id),
                        });
                      }}
                      className="absolute right-0 top-0 flex h-4 w-4 items-center justify-center rounded-bl bg-slate-900/75 text-white"
                      title="移除图片"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => triggerRowImagePick(index)}
                  disabled={uploadingIndex !== null}
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-600 active:bg-slate-100 disabled:opacity-40"
                >
                  {uploadingIndex === index ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2F567E]" />
                  ) : (
                    <ImagePlus className="h-3.5 w-3.5 text-[#2F567E]" />
                  )}
                  <span>{item.images.length > 0 ? "加图" : "传产品图"}</span>
                </button>
              </div>
              <div>
                <div className="mb-1 text-[11px] font-medium text-slate-500">
                  SKU / 型号 <span className="text-rose-500">*</span>
                </div>
                <input
                  data-sku-input
                  value={item.sku}
                  onChange={(event) => update(index, { sku: event.target.value })}
                  onPaste={(event) => handleSkuPaste(index, event)}
                  {...requiredFieldDataAttrs(skuError, skuMissing)}
                  className={`h-9 w-full rounded-lg border px-2.5 text-sm font-medium outline-none transition ${requiredFieldClass({
                    missing: skuMissing,
                    error: skuError,
                    normalClass: "border-slate-200 bg-white focus:border-sky-400",
                  })}`}
                  placeholder="必填：产品 SKU / 型号"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">数量</div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.quantity}
                    onChange={(event) => update(index, { quantity: event.target.value })}
                    {...requiredFieldDataAttrs(qtyError, qtyMissing)}
                    className={`h-9 w-full rounded-lg border px-2 text-right text-sm tabular-nums outline-none transition ${requiredFieldClass({
                      missing: qtyMissing,
                      error: qtyError,
                      normalClass: "border-slate-200 bg-white focus:border-sky-400",
                    })}`}
                  />
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">单位</div>
                  <input
                    value={item.unit}
                    onChange={(event) => update(index, { unit: event.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-200 px-2 text-sm outline-none focus:border-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">参考报价 / 目标价</div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.target_price}
                    onChange={(event) => update(index, { target_price: event.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-200 px-2 text-right text-sm tabular-nums outline-none focus:border-sky-400"
                    placeholder="可选"
                  />
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">重量 (kg)</div>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.weight_kg}
                    onChange={(event) => update(index, { weight_kg: event.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-200 px-2 text-right text-sm tabular-nums outline-none focus:border-sky-400"
                    placeholder="选填 kg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={item.specification}
                  onChange={(event) => update(index, { specification: event.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-sky-400"
                  placeholder="规格 / 材质 / 颜色"
                />
                <input
                  value={item.description}
                  onChange={(event) => update(index, { description: event.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-sky-400"
                  placeholder="备注 / 包装要求"
                />
              </div>
            </div>
          );
        })}
      </div>

      <div
        ref={scrollRef}
        className={`mt-2 hidden overflow-auto rounded-lg border border-slate-200 md:block ${maxHeightClass}`}
      >
        <table className="w-full min-w-[860px] border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-slate-50 text-left text-xs text-slate-500 shadow-[0_1px_0_#e2e8f0]">
            <tr>
              <th className="w-10 px-2 py-2 text-center">#</th>
              <th className="w-36 px-2 py-2" title="客户发来的询价参考图（支持上传或 Ctrl+V 粘贴截图）">客户产品图</th>
              <th className="min-w-[180px] px-2 py-2">
                SKU<span className="text-rose-500"> *</span>
              </th>
              <th className="min-w-[160px] px-2 py-2">规格 / 材质 / 颜色</th>
              <th className="w-24 px-2 py-2">数量</th>
              <th className="w-20 px-2 py-2">单位</th>
              <th className="w-24 px-2 py-2">目标/对外价</th>
              <th className="w-24 px-2 py-2">
                <span className="inline-flex items-center gap-1">
                  <Scale className="h-3 w-3 text-slate-400" />
                  重量(kg)
                </span>
              </th>
              <th className="min-w-[160px] px-2 py-2">客户要求 / 备注</th>
              <th className="w-10 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr
                key={index}
                onFocus={() => setActiveRowIndex(index)}
                onPaste={(event) => handleRowPaste(index, event)}
                className={`border-t border-slate-100 align-middle transition ${activeRowIndex === index ? "bg-sky-50/35" : "hover:bg-slate-50/60"}`}
              >
                <td className="px-2 py-1.5 text-center text-xs font-semibold text-slate-400">{index + 1}</td>
                <td className="px-2 py-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    {item.images.slice(0, 3).map((image) => (
                      <span key={image.id} className="group relative h-9 w-9 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={image.preview}
                          alt="客户参考图"
                          onClick={() => setLightboxUrl(image.preview)}
                          className="h-full w-full cursor-zoom-in object-cover"
                        />
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            update(index, { images: item.images.filter((candidate) => candidate.id !== image.id) });
                          }}
                          className="absolute right-0 top-0 flex h-4 w-4 items-center justify-center rounded-bl bg-slate-900/75 text-white sm:hidden sm:group-hover:flex"
                          title="移除图片"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    ))}
                    {item.images.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setLightboxUrl(item.images[3].preview)}
                        className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-200"
                        title="点击查看更多图片"
                      >
                        +{item.images.length - 3}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => triggerRowImagePick(index)}
                      disabled={uploadingIndex !== null}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-dashed border-slate-300 bg-white text-slate-400 hover:border-sky-400 hover:text-sky-600 disabled:opacity-40"
                      title="上传客户发来的产品图片（也支持在该行直接 Ctrl+V 粘贴截图）"
                    >
                      {uploadingIndex === index ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </td>
                <td className="px-2 py-1.5">
                  {(() => {
                    const rowTouched = Boolean(item.specification.trim() || item.description.trim() || item.images.length > 0);
                    const skuMissing = !item.sku.trim() && ((index === 0 && filledCount === 0) || rowTouched);
                    const skuError = showRequiredErrors && skuMissing;
                    return (
                      <>
                        <input
                          data-sku-input
                          value={item.sku}
                          onChange={(event) => update(index, { sku: event.target.value })}
                          onPaste={(event) => handleSkuPaste(index, event)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                              event.preventDefault();
                              if (index === items.length - 1) addRow();
                            }
                          }}
                          {...requiredFieldDataAttrs(skuError, skuMissing)}
                          className={`h-8 w-full rounded-md border px-2 font-medium outline-none transition ${requiredFieldClass({
                            missing: skuMissing,
                            error: skuError,
                            normalClass: "border-slate-200 bg-white focus:border-sky-400",
                          })}`}
                          placeholder={skuMissing ? "必填：产品 SKU / 型号" : "产品 SKU"}
                        />
                        {item.source_callable_quote_id && (
                          <div className="mt-1 inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                            <Sparkles className="h-2.5 w-2.5" />
                            核价调用{item.source_quote_code ? ` · ${item.source_quote_code}` : ""}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </td>
                <td className="px-2 py-1.5">
                  <input
                    value={item.specification}
                    onChange={(event) => update(index, { specification: event.target.value })}
                    className="h-8 w-full rounded-md border border-slate-200 px-2 outline-none focus:border-sky-400"
                  />
                </td>
                <td className="px-2 py-1.5">
                  {(() => {
                    const qtyMissing = Boolean(item.sku.trim()) && !(Number(item.quantity) > 0);
                    const qtyError = showRequiredErrors && qtyMissing;
                    return (
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={item.quantity}
                        onChange={(event) => update(index, { quantity: event.target.value })}
                        {...requiredFieldDataAttrs(qtyError, qtyMissing)}
                        className={`h-8 w-full rounded-md border px-2 text-right tabular-nums outline-none transition ${requiredFieldClass({
                          missing: qtyMissing,
                          error: qtyError,
                          normalClass: "border-slate-200 bg-white focus:border-sky-400",
                        })}`}
                      />
                    );
                  })()}
                </td>
                <td className="px-2 py-1.5">
                  <input
                    value={item.unit}
                    onChange={(event) => update(index, { unit: event.target.value })}
                    className="h-8 w-full rounded-md border border-slate-200 px-2 outline-none focus:border-sky-400"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.target_price}
                    onChange={(event) => update(index, { target_price: event.target.value })}
                    className="h-8 w-full rounded-md border border-slate-200 px-2 text-right tabular-nums outline-none focus:border-sky-400"
                    placeholder="可选"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.weight_kg}
                    onChange={(event) => update(index, { weight_kg: event.target.value })}
                    className="h-8 w-full rounded-md border border-slate-200 px-2 text-right tabular-nums outline-none focus:border-sky-400"
                    placeholder="kg"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <input
                    value={item.description}
                    onChange={(event) => update(index, { description: event.target.value })}
                    className="h-8 w-full rounded-md border border-slate-200 px-2 outline-none focus:border-sky-400"
                    placeholder="包装、认证等"
                  />
                </td>
                <td className="px-2 py-1.5 text-center">
                  <button
                    type="button"
                    onClick={() => removeRow(index)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-rose-500 hover:bg-rose-50"
                    title="删除产品"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        onClick={addRow}
        className="mt-2 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 text-xs font-semibold text-slate-500 hover:border-sky-400 hover:text-sky-700"
      >
        <Plus className="h-3.5 w-3.5" />
        添加产品（在最后一行 SKU 按回车也可新增）
      </button>
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setLightboxUrl(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="客户参考图预览"
            className="max-h-[85vh] max-w-[90vw] rounded-lg bg-white object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
