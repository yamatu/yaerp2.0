"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Camera,
  Check,
  CheckSquare,
  ImagePlus,
  Images,
  Loader2,
  PackageCheck,
  X,
  ZoomIn,
} from "lucide-react";
import api from "@/lib/api";
import { pickPhotosOrFallback } from "@/lib/nativePhotoBridge";
import { preparePhoto } from "@/lib/photoPrepare";
import type { TradeInspectionPhoto, TradeOrder } from "@/types";

export interface CategorizedOrderPhoto {
  key: string;
  attachmentID: number;
  url: string;
  thumbnailUrl: string;
  label: string;
  sublabel?: string;
  category: "product" | "packing";
}

export function splitOrderPhotos(order: TradeOrder): {
  packingPhotos: CategorizedOrderPhoto[];
  productPhotos: CategorizedOrderPhoto[];
  allPhotos: CategorizedOrderPhoto[];
} {
  const packingPhotos: CategorizedOrderPhoto[] = [];
  const productPhotos: CategorizedOrderPhoto[] = [];
  const seen = new Set<number>();

  // 1. Explicit packing photos from inspection_photos always go into the Packing (Box + Label) zone first
  for (const photo of order.inspection_photos || []) {
    if (photo.photo_category !== "packing") continue;
    const url = photo.attachment_url || photo.thumbnail_url;
    if (!url || seen.has(photo.attachment_id)) continue;
    seen.add(photo.attachment_id);
    packingPhotos.push({
      key: `att-${photo.attachment_id}`,
      attachmentID: photo.attachment_id,
      url,
      thumbnailUrl: photo.thumbnail_url || url,
      label: photo.note || photo.sku || "箱子 + 标签",
      sublabel: photo.sku || "装箱完成图",
      category: "packing",
    });
  }

  // 2. Product photos: item images (inquiry / item-linked product photos)
  for (const item of order.items || []) {
    for (const img of item.images || []) {
      const url = img.url || img.thumbnail_url;
      if (!url || seen.has(img.attachment_id)) continue;
      seen.add(img.attachment_id);
      productPhotos.push({
        key: `att-${img.attachment_id}`,
        attachmentID: img.attachment_id,
        url,
        thumbnailUrl: img.thumbnail_url || url,
        label: item.sku || item.product_name || "产品图",
        sublabel: img.source === "inspection" ? "到货实拍" : "产品图片",
        category: "product",
      });
    }
  }

  // 3. Remaining non-packing order-level inspection/product photos
  for (const photo of order.inspection_photos || []) {
    if (photo.photo_category === "packing") continue;
    const url = photo.attachment_url || photo.thumbnail_url;
    if (!url || seen.has(photo.attachment_id)) continue;
    seen.add(photo.attachment_id);
    productPhotos.push({
      key: `att-${photo.attachment_id}`,
      attachmentID: photo.attachment_id,
      url,
      thumbnailUrl: photo.thumbnail_url || url,
      label: photo.sku || photo.note || "产品实拍",
      sublabel: photo.note || "产品实拍",
      category: "product",
    });
  }

  return {
    packingPhotos,
    productPhotos,
    allPhotos: [...packingPhotos, ...productPhotos],
  };
}

export function canEditOrderPhotos(order: TradeOrder, isAdmin?: boolean, userId?: number): boolean {
  if (order.stage === "cancelled") return false;
  if (isAdmin) return true;
  if (userId && order.owner_id === userId) return true;
  if (order.access?.can_manage_inspection_photos) return true;
  if (
    order.can_operate_stage &&
    ["receiving", "inspection", "packing", "forwarder", "shipment"].includes(order.stage)
  ) {
    return true;
  }
  return false;
}

interface PackingPhotoPickerModalProps {
  open: boolean;
  orderNo: string;
  allPhotos: CategorizedOrderPhoto[];
  saving: boolean;
  error?: string;
  onClose: () => void;
  onSave: (selectedAttachmentIDs: number[]) => Promise<void>;
}

export function PackingPhotoPickerModal({
  open,
  orderNo,
  allPhotos,
  saving,
  error,
  onClose,
  onSave,
}: PackingPhotoPickerModalProps) {
  const [selectedIDs, setSelectedIDs] = useState<number[]>([]);

  useEffect(() => {
    if (!open) return;
    setSelectedIDs(
      allPhotos.filter((p) => p.category === "packing").map((p) => p.attachmentID),
    );
    document.body.classList.add("fab-hidden");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("fab-hidden");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, allPhotos, saving, onClose]);

  if (!open) return null;

  const selectedSet = new Set(selectedIDs);
  const toggle = (attID: number) => {
    setSelectedIDs((prev) =>
      prev.includes(attID) ? prev.filter((id) => id !== attID) : [...prev, attID],
    );
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/55 p-3 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="挑选装箱完成图（箱子+标签）"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 bg-emerald-50/60 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
              <PackageCheck className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                挑选「装箱完成图（箱子 + 标签）」 · {orderNo}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                点击勾选已打包好的箱子与贴标照片，未勾选的照片自动归入「产品实拍图」
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Grid */}
        <div className="app-scroll flex-1 overflow-y-auto p-4">
          {error && (
            <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {allPhotos.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              该订单还没有已上传的图片，请先上传照片后再挑选。
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {allPhotos.map((photo) => {
                const picked = selectedSet.has(photo.attachmentID);
                return (
                  <button
                    key={photo.key}
                    type="button"
                    disabled={saving}
                    onClick={() => toggle(photo.attachmentID)}
                    className={`group relative overflow-hidden rounded-xl border-2 text-left transition ${
                      picked
                        ? "border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-500/20"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="relative aspect-square overflow-hidden bg-slate-100">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.thumbnailUrl}
                        alt={photo.label}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-150 group-hover:scale-105"
                      />
                      <span
                        className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border-2 shadow-sm transition ${
                          picked
                            ? "border-white bg-emerald-600 text-white"
                            : "border-white/90 bg-slate-900/40 text-transparent"
                        }`}
                      >
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      </span>
                      {picked && (
                        <span className="absolute left-2 top-2 rounded-md bg-emerald-600/95 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                          装箱图
                        </span>
                      )}
                    </div>
                    <div className="px-2 py-1.5">
                      <div className="truncate text-[11px] font-medium text-slate-800">
                        {photo.label}
                      </div>
                      <div className="truncate text-[10px] text-slate-400">
                        {picked ? "将展示在装箱图区" : "留在产品图区"}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-5 py-3">
          <div className="text-xs text-slate-600">
            已勾选{" "}
            <strong className="font-bold text-emerald-700">{selectedIDs.length}</strong> 张作为装箱图，其余{" "}
            <strong className="font-semibold text-slate-800">
              {Math.max(0, allPhotos.length - selectedIDs.length)}
            </strong>{" "}
            张为产品实拍图
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSave(selectedIDs)}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PackageCheck className="h-3.5 w-3.5" />
              )}
              <span>保存装箱图归类</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface OrderPhotoSectionsProps {
  order: TradeOrder;
  canManage: boolean;
  compact?: boolean;
  onPreview: (photoKey: string) => void;
  onOrderUpdated: (updated: TradeOrder) => void;
  onOpenDetail?: () => void;
}

export function OrderPhotoSections({
  order,
  canManage,
  compact = false,
  onPreview,
  onOrderUpdated,
  onOpenDetail,
}: OrderPhotoSectionsProps) {
  const { packingPhotos, productPhotos, allPhotos } = useMemo(
    () => splitOrderPhotos(order),
    [order],
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [savingCategory, setSavingCategory] = useState(false);
  const [uploadingCategory, setUploadingCategory] = useState<"product" | "packing" | null>(null);
  const [localError, setLocalError] = useState("");
  const packingInputRef = useRef<HTMLInputElement>(null);
  const productInputRef = useRef<HTMLInputElement>(null);

  const savePackingSelection = async (attachmentIDs: number[]) => {
    setSavingCategory(true);
    setLocalError("");
    try {
      const res = await api.put<TradeOrder>(
        `/trade/orders/${order.id}/packing-photos`,
        { attachment_ids: attachmentIDs },
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存装箱图归类失败");
      }
      onOrderUpdated(res.data);
      setPickerOpen(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "保存装箱图归类失败");
    } finally {
      setSavingCategory(false);
    }
  };

  const toggleSinglePhotoCategory = async (photo: CategorizedOrderPhoto) => {
    if (savingCategory) return;
    const currentPackingIDs = packingPhotos.map((p) => p.attachmentID);
    const nextIDs =
      photo.category === "packing"
        ? currentPackingIDs.filter((id) => id !== photo.attachmentID)
        : [...currentPackingIDs, photo.attachmentID];
    await savePackingSelection(nextIDs);
  };

  const handleDirectUpload = async (files: File[], category: "product" | "packing") => {
    const valid = files.filter((f) => f.type.toLowerCase().startsWith("image/"));
    if (valid.length === 0) return;
    setUploadingCategory(category);
    setLocalError("");
    try {
      for (const rawFile of valid) {
        const prepared = await preparePhoto(rawFile, 0);
        const body = new FormData();
        body.append("file", prepared);
        body.append("photo_category", category);
        body.append("note", category === "packing" ? "箱子+标签装箱图" : "产品实拍图");
        const res = await api.form<TradeInspectionPhoto>(
          `/trade/orders/${order.id}/inspection-photos`,
          body,
        );
        if (res.code !== 0) {
          throw new Error(res.message || "上传照片失败");
        }
      }
      const latest = await api.get<TradeOrder>(`/trade/orders/${order.id}`);
      if (latest.code === 0 && latest.data) {
        onOrderUpdated(latest.data);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "上传照片失败");
    } finally {
      setUploadingCategory(null);
    }
  };

  const triggerDirectPhotoPick = (category: "product" | "packing") => {
    if (uploadingCategory) return;
    void pickPhotosOrFallback(
      {
        title: category === "packing" ? "上传装箱完成图" : "上传产品实拍图",
        subtitle:
          category === "packing"
            ? `${order.order_no} · 拍摄或选择打包好的箱子与标签照片`
            : `${order.order_no} · 拍摄或选择产品外观、铭牌或细节图`,
        category,
        multiple: true,
        maxCount: 9,
      },
      (files) => handleDirectUpload(files, category),
      () => (category === "packing" ? packingInputRef : productInputRef).current?.click(),
    );
  };

  const thumbSizeClass = compact ? "h-16 w-16" : "h-20 w-20";

  return (
    <div
      className={
        compact
          ? "space-y-2 pt-0.5"
          : "border-t border-slate-100 bg-slate-50/55 px-4 py-3"
      }
    >
      <input
        ref={packingInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          if (files.length > 0) void handleDirectUpload(files, "packing");
        }}
      />
      <input
        ref={productInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          if (files.length > 0) void handleDirectUpload(files, "product");
        }}
      />

      {localError && (
        <div className="mb-2 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
          <span>{localError}</span>
          <button type="button" onClick={() => setLocalError("")}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {allPhotos.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-200 bg-white/75 px-3 py-2 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Images className="h-3.5 w-3.5 text-slate-300" />
            暂未上传产品实拍或装箱图
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {canManage && (
              <>
                <button
                  type="button"
                  disabled={Boolean(uploadingCategory)}
                  onClick={() => triggerDirectPhotoPick("product")}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 transition hover:border-[#2F567E]/40 hover:text-[#2F567E] disabled:opacity-50 sm:h-7 sm:px-2"
                >
                  {uploadingCategory === "product" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Camera className="h-3 w-3" />
                  )}
                  上传产品图
                </button>
                <button
                  type="button"
                  disabled={Boolean(uploadingCategory)}
                  onClick={() => triggerDirectPhotoPick("packing")}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 sm:h-7 sm:px-2"
                >
                  {uploadingCategory === "packing" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <PackageCheck className="h-3 w-3" />
                  )}
                  上传装箱图（箱子+标签）
                </button>
              </>
            )}
            {!canManage && onOpenDetail && (
              <button
                type="button"
                onClick={onOpenDetail}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600"
              >
                查看详情
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className={compact ? "space-y-2" : "grid gap-3 lg:grid-cols-2"}>
          {/* Zone 1: 装箱完成图（箱子 + 标签） */}
          <div className="rounded-xl border border-emerald-200/85 bg-emerald-50/35 p-2.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-900">
                <PackageCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>装箱完成图（箱子 + 标签）</span>
                <span className="rounded-full bg-emerald-600/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-emerald-700">
                  {packingPhotos.length} 张
                </span>
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    disabled={savingCategory}
                    onClick={() => setPickerOpen(true)}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 text-[10px] font-semibold text-emerald-700 shadow-2xs transition hover:bg-emerald-50 disabled:opacity-50"
                    title="从当前订单已拍的照片中勾选放进装箱图区域"
                  >
                    <CheckSquare className="h-3 w-3" />
                    <span>{packingPhotos.length > 0 ? "调整选择" : "从已拍图挑选"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(uploadingCategory)}
                    onClick={() => triggerDirectPhotoPick("packing")}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2 text-[10px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:opacity-50 sm:h-6"
                    title="直接上传打包完成的箱子与标签照片"
                  >
                    {uploadingCategory === "packing" ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3 w-3" />
                    )}
                    <span>上传装箱图</span>
                  </button>
                </div>
              )}
            </div>

            {packingPhotos.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {packingPhotos.map((photo) => (
                  <div key={photo.key} className="group relative">
                    <button
                      type="button"
                      onClick={() => onPreview(photo.key)}
                      className={`relative block ${thumbSizeClass} overflow-hidden rounded-lg border-2 border-emerald-300/80 bg-white shadow-2xs transition hover:-translate-y-0.5 hover:border-emerald-500 hover:shadow-md`}
                      title={`装箱图：${photo.label}（点击放大查看）`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.thumbnailUrl}
                        alt={photo.label}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                      />
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/0 transition group-hover:bg-slate-950/25">
                        <ZoomIn className="h-5 w-5 text-white opacity-0 drop-shadow transition group-hover:opacity-100" />
                      </span>
                      <span className="absolute inset-x-0 bottom-0 truncate bg-emerald-950/75 px-1.5 py-0.5 text-left text-[9px] font-medium text-white">
                        {photo.label}
                      </span>
                    </button>
                    {canManage && !compact && (
                      <button
                        type="button"
                        disabled={savingCategory}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleSinglePhotoCategory(photo);
                        }}
                        className="absolute -right-1 -top-1 hidden h-5 items-center gap-0.5 rounded-full border border-slate-200 bg-white px-1.5 text-[9px] font-semibold text-slate-600 shadow-sm hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800 group-hover:inline-flex"
                        title="移回产品实拍图"
                      >
                        <ArrowLeftRight className="h-2.5 w-2.5" />
                        产品图
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-emerald-200 bg-white/75 px-3 py-3 text-[11px] text-emerald-800/80">
                <span>
                  尚未指定装箱完成图（货已打包好的箱子+标签样式）
                </span>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    className="inline-flex h-7 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    从已拍 {allPhotos.length} 张中挑选
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Zone 2: 产品实拍图 */}
          <div className="rounded-xl border border-slate-200/85 bg-white p-2.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <Images className="h-3.5 w-3.5 text-[#2F567E]" />
                <span>产品实拍图</span>
                <span className="rounded-full bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#2F567E]">
                  {productPhotos.length} 张
                </span>
                {!compact && (
                  <span className="font-normal text-slate-400">· 点击放大</span>
                )}
              </div>
              {canManage && (
                <button
                  type="button"
                  disabled={Boolean(uploadingCategory)}
                  onClick={() => triggerDirectPhotoPick("product")}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 text-[10px] font-semibold text-slate-600 transition hover:border-[#2F567E]/40 hover:bg-white hover:text-[#2F567E] disabled:opacity-50 sm:h-6"
                  title="上传产品外观、铭牌或细节实拍图"
                >
                  {uploadingCategory === "product" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Camera className="h-3 w-3" />
                  )}
                  <span>上传产品图</span>
                </button>
              )}
            </div>
            <p className="mb-2 text-[10px] leading-relaxed text-slate-500">
              已与上方产品明细图片双向自动同步，任意一处上传即可，可直接点「设为装箱图」
            </p>

            {productPhotos.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {productPhotos.map((photo) => (
                  <div key={photo.key} className="group relative">
                    <button
                      type="button"
                      onClick={() => onPreview(photo.key)}
                      className={`relative block ${thumbSizeClass} overflow-hidden rounded-lg border border-slate-200/90 bg-slate-100 shadow-2xs transition hover:-translate-y-0.5 hover:border-[#2F567E] hover:shadow-md`}
                      title={`产品图：${photo.label}（点击放大查看）`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.thumbnailUrl}
                        alt={photo.label}
                        loading="lazy"
                        className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                      />
                      <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/0 transition group-hover:bg-slate-950/25">
                        <ZoomIn className="h-5 w-5 text-white opacity-0 drop-shadow transition group-hover:opacity-100" />
                      </span>
                      <span className="absolute inset-x-0 bottom-0 truncate bg-slate-950/65 px-1.5 py-0.5 text-left text-[9px] font-medium text-white">
                        {photo.label}
                      </span>
                    </button>
                    {canManage && !compact && (
                      <button
                        type="button"
                        disabled={savingCategory}
                        onClick={(e) => {
                          e.stopPropagation();
                          void toggleSinglePhotoCategory(photo);
                        }}
                        className="absolute -right-1 -top-1 hidden h-5 items-center gap-0.5 rounded-full border border-emerald-300 bg-emerald-600 px-1.5 text-[9px] font-semibold text-white shadow-sm hover:bg-emerald-700 group-hover:inline-flex"
                        title="标记为装箱完成图（箱子+标签）"
                      >
                        <PackageCheck className="h-2.5 w-2.5" />
                        装箱图
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-center text-[11px] text-slate-400">
                当前全部图片均已归入装箱完成图
              </div>
            )}
          </div>
        </div>
      )}

      <PackingPhotoPickerModal
        open={pickerOpen}
        orderNo={order.order_no}
        allPhotos={allPhotos}
        saving={savingCategory}
        error={localError}
        onClose={() => setPickerOpen(false)}
        onSave={savePackingSelection}
      />
    </div>
  );
}
