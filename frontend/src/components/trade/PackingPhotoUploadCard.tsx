"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import {
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  CheckSquare,
  ImagePlus,
  Images,
  Loader2,
  PackageCheck,
  UploadCloud,
  ZoomIn,
} from "lucide-react";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { pickPhotosOrFallback } from "@/lib/nativePhotoBridge";
import { preparePhoto } from "@/lib/photoPrepare";
import {
  PackingPhotoPickerModal,
  type CategorizedOrderPhoto,
} from "./OrderPhotoSections";
import type { TradeInspectionPhoto, TradeOrderItem } from "@/types";

const QUICK_TAGS_PACKING = [
  "外箱封箱",
  "称重磅单",
  "开箱清点",
  "箱贴标签",
  "打托装车",
];

const QUICK_TAGS_FORWARDER = [
  "快递面单",
  "发上海货代",
  "发宁波货代",
  "装车交接",
  "货代签收",
];

const QUICK_TAGS_INSPECTION = [
  "到货实拍",
  "型号铭牌",
  "外观细节",
  "测试通电",
  "异常问题",
];

interface PackingPhotoUploadCardProps {
  mode: "packing" | "forwarder" | "inspection" | "shipment" | "receiving";
  orderNo?: string;
  photos: TradeInspectionPhoto[];
  items: TradeOrderItem[];
  canUpload: boolean;
  uploading: boolean;
  onDirectUpload: (
    files: File[],
    itemID: number | null,
    note: string,
    onProgress: (done: number) => void,
    photoCategory?: "product" | "packing",
  ) => Promise<void>;
  onOpenCameraSheet: (itemID: number | null, photoCategory?: "product" | "packing") => void;
  onOpenGalleryPicker: (itemID: number | null, note: string, photoCategory?: "product" | "packing") => void;
  onPreviewPhoto: (photo: TradeInspectionPhoto) => void;
  onSavePackingPhotoIDs?: (attachmentIDs: number[]) => Promise<void>;
}

export function PackingPhotoUploadCard({
  mode,
  orderNo,
  photos,
  items,
  canUpload,
  uploading,
  onDirectUpload,
  onOpenCameraSheet,
  onOpenGalleryPicker,
  onPreviewPhoto,
  onSavePackingPhotoIDs,
}: PackingPhotoUploadCardProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const directCameraInputRef = useRef<HTMLInputElement>(null);
  const [selectedItemID, setSelectedItemID] = useState<string>("");
  const [note, setNote] = useState("");
  const [dragging, setDragging] = useState(false);
  const [localProgress, setLocalProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [localError, setLocalError] = useState("");
  const [filterKey, setFilterKey] = useState<string>("all");

  const isForwarderContext = mode === "forwarder";
  const isPackingContext = mode === "packing" || mode === "shipment" || isForwarderContext;
  const [uploadCategory, setUploadCategory] = useState<"product" | "packing">(() =>
    isPackingContext ? "packing" : "product",
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingCategory, setSavingCategory] = useState(false);

  useEffect(() => {
    setUploadCategory(isPackingContext ? "packing" : "product");
  }, [isPackingContext]);

  const quickTags = isForwarderContext
    ? QUICK_TAGS_FORWARDER
    : uploadCategory === "packing"
      ? QUICK_TAGS_PACKING
      : QUICK_TAGS_INSPECTION;

  const title = isForwarderContext
    ? "发往货代面单与交接照片"
    : isPackingContext
      ? "装箱与打包实拍照片"
      : "到货与质检实拍照片";
  const subtitle = isForwarderContext
    ? "可拍摄国内发往上海/宁波货代的快递底单、贴单外箱或交接装车照片，留底方便对账查件。"
    : isPackingContext
      ? "集中上传外箱封箱、称重磅单、箱贴与内部装箱照片；产品实拍图已与上方产品明细双向同步，可直接点「设为装箱图」。"
      : "上传到货实拍与质检细节图，已与上方产品明细图片双向自动同步，自动关联对应型号 SKU 并在产品报价库中优先展示。";

  const dedupedPhotos = useMemo(() => {
    const seen = new Set<number>();
    const out: TradeInspectionPhoto[] = [];
    for (const photo of photos) {
      if (photo.attachment_id && seen.has(photo.attachment_id)) continue;
      if (photo.attachment_id) seen.add(photo.attachment_id);
      out.push(photo);
    }
    return out;
  }, [photos]);

  const itemOptions = useMemo(
    () => [
      {
        value: "",
        label: isPackingContext
          ? "整单装箱 / 外箱图（不限单个型号）"
          : "整单质检图（不限单个型号）",
      },
      ...items.map((item) => ({
        value: String(item.id),
        label: `#${item.line_no} ${item.sku || item.product_name || "未填型号"}`,
        description:
          item.product_name && item.product_name !== item.sku
            ? item.product_name
            : undefined,
        badge: `${item.quantity} ${item.unit || "PCS"}`,
      })),
    ],
    [isPackingContext, items],
  );

  // Build SKU filter tabs when photos span multiple SKUs
  const filterTabs = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const p of dedupedPhotos) {
      const k = p.sku ? `sku:${p.sku}` : "whole";
      const label = p.sku || (isPackingContext ? "整单装箱" : "整单质检");
      const prev = counts.get(k);
      if (prev) prev.count += 1;
      else counts.set(k, { label, count: 1 });
    }
    return Array.from(counts.entries()).map(([key, val]) => ({
      key,
      label: val.label,
      count: val.count,
    }));
  }, [isPackingContext, dedupedPhotos]);

  const visiblePhotos = useMemo(() => {
    if (filterKey === "all") return dedupedPhotos;
    return dedupedPhotos.filter((p) =>
      filterKey === "whole" ? !p.sku : `sku:${p.sku}` === filterKey,
    );
  }, [filterKey, dedupedPhotos]);

  const handleFiles = async (rawFiles: File[]) => {
    const images = rawFiles.filter((f) =>
      f.type.toLowerCase().startsWith("image/"),
    );
    if (images.length === 0) {
      setLocalError("请选择或拖入图片文件（PNG / JPG / WEBP / HEIC）");
      return;
    }
    setLocalError("");
    setLocalProgress({ done: 0, total: images.length });
    try {
      const prepared: File[] = [];
      for (const file of images) {
        prepared.push(await preparePhoto(file, 0));
      }
      const targetItemID = selectedItemID ? Number(selectedItemID) : null;
      await onDirectUpload(
        prepared,
        targetItemID,
        note.trim(),
        (done) => {
          setLocalProgress({ done, total: prepared.length });
        },
        uploadCategory,
      );
      setNote("");
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "上传图片失败");
    } finally {
      setLocalProgress(null);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (!canUpload || uploading || localProgress) return;
    void handleFiles(Array.from(event.dataTransfer.files || []));
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!canUpload || uploading || localProgress) return;
    const clipItems = event.clipboardData?.items;
    if (!clipItems) return;
    const pasted: File[] = [];
    for (const item of Array.from(clipItems)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) pasted.push(file);
      }
    }
    if (pasted.length > 0) {
      event.preventDefault();
      void handleFiles(pasted);
    }
  };

  const busy = uploading || Boolean(localProgress);

  const triggerPhotoPick = (fallback: "camera" | "album" | "sheet") => {
    if (busy || !canUpload) return;
    const nativeCategory =
      uploadCategory === "packing"
        ? "packing"
        : mode === "inspection"
          ? "inspection"
          : "product";
    const nativeTitle =
      uploadCategory === "packing"
        ? "上传装箱完成图（箱子+标签）"
        : mode === "inspection"
          ? "上传到货 / 质检实拍图"
          : "上传产品实拍图";
    const nativeSubtitle = [orderNo, note.trim() || subtitle].filter(Boolean).join(" · ");
    void pickPhotosOrFallback(
      {
        title: nativeTitle,
        subtitle: nativeSubtitle,
        category: nativeCategory,
        multiple: true,
        maxCount: 9,
      },
      (files) => handleFiles(files),
      () => {
        if (fallback === "camera") directCameraInputRef.current?.click();
        else if (fallback === "album") fileInputRef.current?.click();
        else
          onOpenCameraSheet(
            selectedItemID ? Number(selectedItemID) : null,
            uploadCategory,
          );
      },
    );
  };

  return (
    <section
      id="trade-drawer-photos"
      className="mt-6 scroll-mt-14 overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-2xs"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
            {isPackingContext ? (
              <PackageCheck className="h-5 w-5" />
            ) : (
              <Images className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#2F567E]/10 px-2 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                {dedupedPhotos.length} 张
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
          </div>
        </div>
      </div>

      <div className="space-y-4 p-4">
        {/* Prominent Upload Studio Zone */}
        {canUpload && (
          <div
            onPaste={onPaste}
            className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5"
          >
            {/* Row 0: Explicit Photo Category Switcher (Packing Box+Label vs Bare Product) */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-3 py-2">
              <span className="text-[11px] font-semibold text-slate-600">
                上传归类：
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setUploadCategory("packing")}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    uploadCategory === "packing"
                      ? "border-emerald-500 bg-emerald-600 text-white shadow-2xs"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
                  }`}
                >
                  <PackageCheck className="h-3.5 w-3.5" />
                  装箱完成图（箱子 + 标签）
                </button>
                <button
                  type="button"
                  onClick={() => setUploadCategory("product")}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    uploadCategory === "product"
                      ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" />
                  产品实拍图（裸机 / 铭牌 / 细节）
                </button>
              </div>
            </div>

            {/* Row 1: Target SKU selector + Quick Note Chips */}
            <div className="grid gap-2.5 lg:grid-cols-[minmax(220px,280px)_minmax(0,1fr)]">
              <div>
                <div className="mb-1 text-[11px] font-semibold text-slate-500">
                  关联型号（可选）
                </div>
                <SelectDropdown
                  value={selectedItemID}
                  onChange={setSelectedItemID}
                  options={itemOptions}
                  ariaLabel="选择图片关联型号"
                  searchPlaceholder="搜索订单内 SKU..."
                  className="w-full"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
                  <span>照片标签 / 说明</span>
                  <span className="font-normal text-slate-400">点选快捷标签或手动输入</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="如：第1箱封箱前、称重 12.5kg..."
                    className="h-9 min-w-[160px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800 outline-none focus:border-[#2F567E] focus:ring-2 focus:ring-[#2F567E]/10"
                  />
                  <div className="flex flex-wrap gap-1">
                    {quickTags.map((tag) => {
                      const active = note === tag;
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setNote(active ? "" : tag)}
                          className={`h-7 rounded-md border px-2 text-[11px] font-medium transition ${
                            active
                              ? "border-[#2F567E] bg-[#2F567E] text-white"
                              : "border-slate-200 bg-white text-slate-600 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Row 2: Large Unmistakable Dropzone */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!busy) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              tabIndex={0}
              className={`group relative flex min-h-[146px] flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-center transition focus:outline-none focus:ring-2 focus:ring-[#2F567E]/25 ${
                dragging
                  ? "border-[#2F567E] bg-[#2F567E]/[0.08] shadow-inner"
                  : "border-[#2F567E]/35 bg-gradient-to-b from-[#2F567E]/[0.03] to-white hover:border-[#2F567E]/70 hover:bg-[#2F567E]/[0.04]"
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = "";
                  if (files.length > 0) void handleFiles(files);
                }}
              />
              <input
                ref={directCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  e.target.value = "";
                  if (files.length > 0) void handleFiles(files);
                }}
              />

              {busy ? (
                <div className="flex flex-col items-center gap-2">
                  <Loader2 className="h-8 w-8 animate-spin text-[#2F567E]" />
                  <div className="text-sm font-semibold text-slate-800">
                    {localProgress
                      ? `正在上传装箱照片 (${localProgress.done} / ${localProgress.total})...`
                      : "正在上传并归档图片..."}
                  </div>
                  {localProgress && localProgress.total > 0 && (
                    <div className="h-1.5 w-48 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-[#2F567E] transition-all"
                        style={{
                          width: `${Math.max(12, Math.round((localProgress.done / localProgress.total) * 100))}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2F567E]/10 text-[#2F567E] transition group-hover:scale-105 sm:h-12 sm:w-12">
                    <UploadCloud className="h-5 w-5 sm:h-6 sm:w-6" />
                  </div>
                  <div className="mt-2 text-sm font-semibold text-slate-900">
                    {dragging
                      ? "松开鼠标，立即批量上传照片"
                      : "上传装箱 / 实拍照片"}
                  </div>
                  <p className="mt-1 hidden text-xs text-slate-500 sm:block">
                    支持拖拽多图上传、直接{" "}
                    <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                      Ctrl + V
                    </kbd>{" "}
                    粘贴微信/电脑截图，自动优化清晰度并归档
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 sm:hidden">
                    支持手机直接拍照或相册多选，自动压缩归档
                  </p>

                  {/* Phone 2-column primary camera + album touch buttons */}
                  <div className="mt-3.5 grid w-full grid-cols-2 gap-2 sm:hidden">
                    <button
                      type="button"
                      onClick={() => triggerPhotoPick("camera")}
                      className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white shadow-sm active:scale-[0.98] ${
                        uploadCategory === "packing" ? "bg-emerald-600" : "bg-[#2F567E]"
                      }`}
                    >
                      <Camera className="h-4 w-4" />
                      {uploadCategory === "packing" ? "拍装箱图" : "直接拍照"}
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerPhotoPick("album")}
                      className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-3 text-xs font-semibold text-[#2F567E] active:scale-[0.98]"
                    >
                      <ImagePlus className="h-4 w-4" />
                      相册多选
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerPhotoPick("sheet")}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50/70 px-3 text-xs font-medium text-teal-800 active:scale-[0.98]"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      旋转预处理
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenGalleryPicker(
                          selectedItemID ? Number(selectedItemID) : null,
                          note.trim(),
                          uploadCategory,
                        )
                      }
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 active:scale-[0.98]"
                    >
                      <Images className="h-3.5 w-3.5" />
                      系统图库
                    </button>
                  </div>

                  {/* Desktop inline action cluster */}
                  <div className="mt-4 hidden flex-wrap items-center justify-center gap-2 sm:flex">
                    <button
                      type="button"
                      onClick={() => triggerPhotoPick("album")}
                      className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold text-white shadow-sm transition active:scale-[0.98] ${
                        uploadCategory === "packing"
                          ? "bg-emerald-600 hover:bg-emerald-700"
                          : "bg-[#2F567E] hover:bg-[#254668]"
                      }`}
                    >
                      <ImagePlus className="h-4 w-4" />
                      {uploadCategory === "packing"
                        ? "上传装箱图（箱子+标签）"
                        : "上传产品实拍图（支持多选）"}
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerPhotoPick("sheet")}
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/80 px-3.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100/80 active:scale-[0.98]"
                    >
                      <Camera className="h-4 w-4" />
                      拍照 / 旋转预处理
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenGalleryPicker(
                          selectedItemID ? Number(selectedItemID) : null,
                          note.trim(),
                          uploadCategory,
                        )
                      }
                      className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 transition hover:border-[#2F567E]/40 hover:text-[#2F567E] active:scale-[0.98]"
                    >
                      <Images className="h-4 w-4" />
                      从系统图库关联
                    </button>
                  </div>
                </>
              )}
            </div>

            {localError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {localError}
              </div>
            )}
          </div>
        )}

        {/* Filter Chips when multiple groups exist */}
        {filterTabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterKey("all")}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                filterKey === "all"
                  ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              全部照片 ({dedupedPhotos.length})
            </button>
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilterKey(tab.key)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  filterKey === tab.key
                    ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>
        )}

        {/* Separated Uploaded Photos: Packing (Box + Label) vs Product Real Photos */}
        {(() => {
          const packingList = visiblePhotos.filter((p) => p.photo_category === "packing");
          const productList = visiblePhotos.filter((p) => p.photo_category !== "packing");
          const allPickerPhotos: CategorizedOrderPhoto[] = dedupedPhotos.map((p) => ({
            key: `att-${p.attachment_id}`,
            attachmentID: p.attachment_id,
            url: p.attachment_url,
            thumbnailUrl: p.thumbnail_url || p.attachment_url,
            label: p.note || p.sku || p.filename || "实拍图",
            sublabel: p.sku || undefined,
            category: p.photo_category === "packing" ? "packing" : "product",
          }));

          const handleToggleSingle = async (photo: TradeInspectionPhoto) => {
            if (!onSavePackingPhotoIDs || savingCategory) return;
            setSavingCategory(true);
            setLocalError("");
            try {
              const currentIDs = dedupedPhotos
                .filter((p) => p.photo_category === "packing")
                .map((p) => p.attachment_id);
              const nextIDs =
                photo.photo_category === "packing"
                  ? currentIDs.filter((id) => id !== photo.attachment_id)
                  : [...currentIDs, photo.attachment_id];
              await onSavePackingPhotoIDs(nextIDs);
            } catch (err) {
              setLocalError(err instanceof Error ? err.message : "切换图片分类失败");
            } finally {
              setSavingCategory(false);
            }
          };

          const handleSavePicker = async (selectedIDs: number[]) => {
            if (!onSavePackingPhotoIDs) return;
            setSavingCategory(true);
            setLocalError("");
            try {
              await onSavePackingPhotoIDs(selectedIDs);
              setPickerOpen(false);
            } catch (err) {
              setLocalError(err instanceof Error ? err.message : "保存装箱图归类失败");
            } finally {
              setSavingCategory(false);
            }
          };

          const renderCard = (photo: TradeInspectionPhoto, isPacking: boolean) => (
            <div
              key={photo.id}
              className={`group relative overflow-hidden rounded-xl border bg-white text-left transition hover:shadow-md ${
                isPacking
                  ? "border-emerald-200/90 hover:border-emerald-400"
                  : "border-slate-200/90 hover:border-[#2F567E]/50"
              }`}
            >
              <button
                type="button"
                onClick={() => onPreviewPhoto(photo)}
                className="block w-full text-left"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.thumbnail_url || photo.attachment_url}
                    alt={photo.filename}
                    className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                  />
                  <span
                    className={`absolute left-2 top-2 max-w-[78%] truncate rounded-md px-1.5 py-0.5 font-mono text-[10px] font-medium text-white backdrop-blur-xs ${
                      isPacking ? "bg-emerald-700/90" : "bg-slate-900/70"
                    }`}
                  >
                    {isPacking ? "装箱图" : photo.sku || "产品实拍"}
                  </span>
                  <span className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-slate-700 opacity-0 shadow-sm transition group-hover:opacity-100">
                    <ZoomIn className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="px-2.5 py-2">
                  <div className="truncate text-xs font-medium text-slate-800">
                    {photo.note || photo.filename || (isPacking ? "箱子+标签装箱图" : "产品实拍图片")}
                  </div>
                  <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-slate-400">
                    <span className="truncate">
                      {formatUserDisplayName(photo.uploaded_by_name) || "已归档"}
                    </span>
                    <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                  </div>
                </div>
              </button>
              {canUpload && onSavePackingPhotoIDs && (
                <button
                  type="button"
                  disabled={savingCategory}
                  onClick={() => void handleToggleSingle(photo)}
                  className={`absolute right-2 top-2 inline-flex h-6 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold shadow-sm transition disabled:opacity-50 ${
                    isPacking
                      ? "border-slate-200 bg-white/95 text-slate-700 hover:bg-amber-50 hover:text-amber-800"
                      : "border-emerald-300 bg-emerald-600/95 text-white hover:bg-emerald-700"
                  }`}
                  title={isPacking ? "移回产品实拍图" : "标记为装箱完成图（箱子+标签）"}
                >
                  <ArrowLeftRight className="h-2.5 w-2.5" />
                  <span>{isPacking ? "移回产品图" : "设为装箱图"}</span>
                </button>
              )}
            </div>
          );

          if (visiblePhotos.length === 0) {
            return !canUpload ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400">
                暂未上传产品实拍或装箱照片
              </div>
            ) : null;
          }

          return (
            <div className="space-y-4">
              {/* Sub-section 1: 装箱完成图（箱子 + 标签） */}
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/30 p-3">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                    <PackageCheck className="h-4 w-4 text-emerald-600" />
                    <span>装箱完成图（箱子 + 标签）</span>
                    <span className="rounded-full bg-emerald-600/15 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                      {packingList.length} 张
                    </span>
                  </div>
                  {canUpload && onSavePackingPhotoIDs && photos.length > 0 && (
                    <button
                      type="button"
                      disabled={savingCategory}
                      onClick={() => setPickerOpen(true)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 text-xs font-semibold text-emerald-700 shadow-2xs transition hover:bg-emerald-50 disabled:opacity-50"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      <span>{packingList.length > 0 ? "调整已选装箱图" : "从已拍图片挑选装箱图"}</span>
                    </button>
                  )}
                </div>
                {packingList.length > 0 ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {packingList.map((p) => renderCard(p, true))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-emerald-200 bg-white/75 px-3 py-4 text-center text-xs text-emerald-800/75">
                    暂未指定装箱图（箱子+标签），可直接选择「装箱完成图」上传，或点击右上角从已拍图片中勾选。
                  </div>
                )}
              </div>

              {/* Sub-section 2: 产品实拍图 */}
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-3">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Images className="h-4 w-4 text-[#2F567E]" />
                    <span>产品实拍图</span>
                    <span className="rounded-full bg-[#2F567E]/10 px-2 py-0.5 text-[11px] font-bold text-[#2F567E]">
                      {productList.length} 张
                    </span>
                    <span className="text-[11px] font-normal text-slate-500">
                      · 已与上方产品明细图片双向自动同步，任意一处上传即可，可直接点「设为装箱图」
                    </span>
                  </div>
                </div>
                {productList.length > 0 ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                    {productList.map((p) => renderCard(p, false))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-white/75 px-3 py-4 text-center text-xs text-slate-400">
                    当前照片均已归入装箱完成图
                  </div>
                )}
              </div>

              <PackingPhotoPickerModal
                open={pickerOpen}
                orderNo={orderNo || ""}
                allPhotos={allPickerPhotos}
                saving={savingCategory}
                error={localError}
                onClose={() => setPickerOpen(false)}
                onSave={handleSavePicker}
              />
            </div>
          );
        })()}
      </div>
    </section>
  );
}
