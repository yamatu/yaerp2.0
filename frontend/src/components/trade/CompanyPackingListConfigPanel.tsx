"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileText,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  Star,
  Trash2,
  X,
} from "lucide-react";
import api from "@/lib/api";
import { pickPhotosOrFallback } from "@/lib/nativePhotoBridge";
import type {
  TradeCompanyPackingListConfig,
  TradeCompanyPackingListLayout,
  TradeCompanyPackingListProfile,
} from "@/types";

const LAYOUT_OPTIONS: {
  value: TradeCompanyPackingListLayout;
  label: string;
  desc: string;
}[] = [
  {
    value: "letter_2up",
    label: "Letter 横向双联（仿 Ordoro）",
    desc: "每页左右两栏，含顶部条码、TRAY 拣货号与虚线 SHIP TO 区块",
  },
  {
    value: "a4_standard",
    label: "A4 正式公司装箱单",
    desc: "完整发件/收件卡片、商品明细表、箱规总重汇总与签核栏",
  },
  {
    value: "thermal_4x6",
    label: "4×6 热敏装箱贴纸",
    desc: "100×150mm 紧凑排版，适合仓库热敏打印机直接出单贴箱",
  },
];

const ACCENT_PRESETS = [
  { label: "深岩灰", color: "#0F172A" },
  { label: "商务蓝", color: "#1E3A8A" },
  { label: "外贸青", color: "#2F567E" },
  { label: "深翠绿", color: "#065F46" },
  { label: "工业红", color: "#B91C1C" },
];

const DISPLAY_TOGGLES: {
  key: keyof Pick<
    TradeCompanyPackingListProfile,
    | "show_barcode"
    | "show_tray_number"
    | "show_ship_from"
    | "show_ship_to"
    | "show_shipping_method"
    | "clean_sku"
    | "show_item_description"
    | "show_unit"
    | "show_carton_summary"
    | "show_order_notes"
    | "show_signature_line"
    | "show_prices"
  >;
  label: string;
  hint: string;
}[] = [
  { key: "clean_sku", label: "自动去除型号杂词（仅留纯 SKU）", hint: "自动过滤 Sealed / Never Used / Surplus / Used 与冗余品牌词" },
  { key: "show_barcode", label: "顶部订单条形码（Code128）", hint: "扫码枪可直接扫描订单号核单" },
  { key: "show_tray_number", label: "拣货托盘号（TRAY #）", hint: "仿 Ordoro 拣货位标识，批量打印自动递增" },
  { key: "show_ship_from", label: "公司抬头与发货地址", hint: "展示公司 Logo/名称、地址与联系方式" },
  { key: "show_ship_to", label: "收件人（SHIP TO）区块", hint: "展示客户公司、联系人与收货地址" },
  { key: "show_shipping_method", label: "物流方式与运单号", hint: "展示贸易条款、承运商及物流运单号" },
  { key: "show_item_description", label: "商品描述 / 规格说明", hint: "在 SKU 旁展示补充规格信息" },
  { key: "show_unit", label: "显示数量单位（PCS / 套）", hint: "在数量栏附带商品计量单位" },
  { key: "show_carton_summary", label: "装箱箱规与毛重汇总", hint: "自动汇总本单打包箱数、尺寸（L×W×H）及总重量" },
  { key: "show_order_notes", label: "显示订单备注", hint: "在底部附带订单备注内容" },
  { key: "show_signature_line", label: "底部打包 / 质检 / 签收栏", hint: "适用于 A4 正式装箱单人工签核" },
  { key: "show_prices", label: "默认显示单价与金额合计", hint: "仅具备客户价格权限的账号生效，仓库/采购账号将自动隐藏" },
];

export function CompanyPackingListConfigPanel({
  onSaved,
  compact = false,
}: {
  onSaved?: (profiles: TradeCompanyPackingListProfile[]) => void;
  compact?: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [canManage, setCanManage] = useState(false);
  const [profiles, setProfiles] = useState<TradeCompanyPackingListProfile[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const logoInputRef = useRef<HTMLInputElement>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get<TradeCompanyPackingListConfig>("/trade/company-packing-lists");
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "加载公司装箱单配置失败");
      }
      const list = res.data.profiles || [];
      setCanManage(Boolean(res.data.can_manage));
      setProfiles(list);
      setSelectedId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list.find((p) => p.is_default)?.id || list[0]?.id || "";
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载公司装箱单配置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === selectedId) || profiles[0] || null,
    [profiles, selectedId],
  );

  const updateActive = (patch: Partial<TradeCompanyPackingListProfile>) => {
    if (!activeProfile) return;
    setProfiles((curr) =>
      curr.map((p) => (p.id === activeProfile.id ? { ...p, ...patch } : p)),
    );
    setNotice("");
  };

  const setAsDefault = (id: string) => {
    setProfiles((curr) => curr.map((p) => ({ ...p, is_default: p.id === id })));
    setNotice("");
  };

  const addProfile = (duplicate = false) => {
    const base = duplicate && activeProfile ? activeProfile : profiles[0];
    const newId = `profile-${Date.now()}`;
    const created: TradeCompanyPackingListProfile = base
      ? {
          ...base,
          id: newId,
          name: duplicate ? `${base.name} 副本` : `自定义公司装箱单 ${profiles.length + 1}`,
          is_default: profiles.length === 0,
        }
      : {
          id: newId,
          name: "公司标准装箱单",
          is_default: true,
          layout: "letter_2up",
          accent_color: "#0F172A",
          document_title: "PACKING LIST",
          company_name: "",
          company_subtitle: "",
          ship_from_address: "",
          phone: "",
          email: "",
          website: "",
          default_shipping_method: "Express Shipping (DHL / FedEx / UPS)",
          header_note: "",
          notes_label: "Notes",
          footer_text: "",
          show_barcode: true,
          show_tray_number: true,
          show_ship_from: true,
          show_ship_to: true,
          show_shipping_method: true,
          show_item_description: true,
          clean_sku: true,
          show_unit: false,
          show_prices: false,
          show_carton_summary: true,
          show_order_notes: true,
          show_signature_line: false,
        };
    setProfiles((curr) => [...curr, created]);
    setSelectedId(newId);
    setNotice("");
  };

  const deleteProfile = (id: string) => {
    if (profiles.length <= 1) {
      setError("至少保留一个公司装箱单模板");
      return;
    }
    const next = profiles.filter((p) => p.id !== id);
    if (!next.some((p) => p.is_default) && next[0]) {
      next[0] = { ...next[0], is_default: true };
    }
    setProfiles(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id || "");
    }
    setNotice("");
  };

  const handleUploadLogo = async (file: File) => {
    if (!activeProfile) return;
    setUploadingLogo(true);
    setError("");
    setNotice("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await api.form<{ attachment_id: number; url: string }>(
        "/trade/company-packing-lists/logo",
        formData,
      );
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "上传公司 Logo 失败");
      }
      updateActive({
        logo_attachment_id: res.data.attachment_id,
        logo_url: res.data.url,
      });
      setNotice("公司 Logo 已上传，请点击「保存装箱单配置」使其生效。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传公司 Logo 失败");
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSave = async () => {
    if (!canManage || profiles.length === 0) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await api.put<TradeCompanyPackingListConfig>("/trade/company-packing-lists", {
        profiles,
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存公司装箱单配置失败");
      }
      setProfiles(res.data.profiles || []);
      if (res.data.profiles.length > 0 && !res.data.profiles.some((p) => p.id === selectedId)) {
        setSelectedId(res.data.profiles[0].id);
      }
      setNotice("公司装箱单配置已保存，所有非 Ordoro 订单打印将立即应用最新模板。");
      onSaved?.(res.data.profiles || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存公司装箱单配置失败");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center text-sm text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        加载公司装箱单配置...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.04] px-3.5 py-2.5 text-xs text-slate-600">
        <div className="min-w-0">
          <div className="font-semibold text-slate-900">
            自定义公司装箱单模板（类 Ordoro 配置）
          </div>
          <p className="mt-0.5 leading-5">
            专为本公司自有订单定制，支持 Letter 双联（仿 Ordoro）、A4 正式单、4×6 热敏三种版式，可上传公司 Logo、配置发件抬头、页脚与展示开关，并默认自动净化型号中的 Sealed / Never Used / Surplus / Used 杂词。
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || uploadingLogo}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            保存装箱单配置
          </button>
        )}
      </div>

      {!canManage && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          当前账号为只读模式，仅管理员可修改和保存公司装箱单模板配置。
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Template Selector Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {profiles.map((p) => {
          const active = activeProfile?.id === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedId(p.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span className="max-w-[180px] truncate">{p.name}</span>
              {p.is_default && (
                <span
                  className={`rounded px-1 py-0.5 text-[10px] font-semibold ${
                    active ? "bg-white/20 text-white" : "bg-amber-100 text-amber-800"
                  }`}
                >
                  默认
                </span>
              )}
            </button>
          );
        })}
        {canManage && (
          <>
            <button
              type="button"
              onClick={() => addProfile(false)}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-600 hover:border-[#2F567E] hover:text-[#2F567E]"
            >
              <Plus className="h-3.5 w-3.5" />
              新建模板
            </button>
            {activeProfile && (
              <button
                type="button"
                onClick={() => addProfile(true)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                title="复制当前模板"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
            )}
          </>
        )}
      </div>

      {activeProfile && (
        <div className={`space-y-4 rounded-xl border border-slate-200 bg-white ${compact ? "p-3.5" : "p-4"}`}>
          {/* Profile Actions Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-3.5 w-3.5 rounded-full border border-slate-200"
                style={{ backgroundColor: activeProfile.accent_color || "#0F172A" }}
              />
              <span className="text-sm font-semibold text-slate-900">{activeProfile.name}</span>
            </div>
            {canManage && (
              <div className="flex items-center gap-1.5">
                {!activeProfile.is_default && (
                  <button
                    type="button"
                    onClick={() => setAsDefault(activeProfile.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 text-xs font-medium text-amber-800 hover:bg-amber-100"
                  >
                    <Star className="h-3 w-3" />
                    设为默认模板
                  </button>
                )}
                {profiles.length > 1 && (
                  <button
                    type="button"
                    onClick={() => deleteProfile(activeProfile.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3 w-3" />
                    删除
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 1. Basic & Layout */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-700">
              模板名称 *
              <input
                type="text"
                value={activeProfile.name}
                disabled={!canManage}
                onChange={(e) => updateActive({ name: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                placeholder="例如：公司标准装箱单（欧美出口）"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              单据标题（Document Title）
              <input
                type="text"
                value={activeProfile.document_title}
                disabled={!canManage}
                onChange={(e) => updateActive({ document_title: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                placeholder="PACKING LIST"
              />
            </label>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-700">纸张与版式风格</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {LAYOUT_OPTIONS.map((opt) => {
                const selected = activeProfile.layout === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={!canManage}
                    onClick={() => updateActive({ layout: opt.value })}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      selected
                        ? "border-[#2F567E] bg-[#2F567E]/[0.06] ring-1 ring-[#2F567E]/30"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    } disabled:cursor-default`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{opt.label}</div>
                    <div className="mt-0.5 text-[11px] leading-4 text-slate-500">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-700">品牌主色调</div>
            <div className="flex flex-wrap items-center gap-2">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.color}
                  type="button"
                  disabled={!canManage}
                  onClick={() => updateActive({ accent_color: preset.color })}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                    activeProfile.accent_color.toLowerCase() === preset.color.toLowerCase()
                      ? "border-slate-900 bg-slate-100 text-slate-900"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-black/10"
                    style={{ backgroundColor: preset.color }}
                  />
                  {preset.label}
                </button>
              ))}
              <input
                type="color"
                disabled={!canManage}
                value={/^#[0-9a-fA-F]{6}$/.test(activeProfile.accent_color) ? activeProfile.accent_color : "#0F172A"}
                onChange={(e) => updateActive({ accent_color: e.target.value.toUpperCase() })}
                className="h-8 w-10 cursor-pointer rounded border border-slate-200 bg-white p-0.5 disabled:cursor-not-allowed"
                title="自定义色号"
              />
            </div>
          </div>

          {/* 2. Brand / Logo / Ship From */}
          <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
            <div className="text-xs font-semibold text-slate-800">公司抬头与品牌 Logo（Ship From）</div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-16 w-36 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white p-1.5">
                {activeProfile.logo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={activeProfile.logo_url}
                    alt={activeProfile.company_name || "Company Logo"}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-center text-[11px] text-slate-400">
                    未上传 Logo<br />（自动渲染文字标）
                  </span>
                )}
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void handleUploadLogo(file);
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingLogo}
                    onClick={() =>
                      void pickPhotosOrFallback(
                        {
                          title: "上传公司 Logo",
                          subtitle: "用于公司装箱单抬头的品牌标识",
                          category: "gallery",
                          multiple: false,
                          maxCount: 1,
                        },
                        (files) => {
                          if (files[0]) void handleUploadLogo(files[0]);
                        },
                        () => logoInputRef.current?.click(),
                      )
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {uploadingLogo ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    {activeProfile.logo_url ? "更换公司 Logo" : "上传公司 Logo"}
                  </button>
                  {activeProfile.logo_attachment_id && (
                    <button
                      type="button"
                      onClick={() => updateActive({ logo_attachment_id: null, logo_url: "" })}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      移除 Logo
                    </button>
                  )}
                  <span className="text-[11px] text-slate-400">支持 PNG / JPG / WebP，≤ 5MB</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-slate-700">
                公司名称（Company Name）
                <input
                  type="text"
                  value={activeProfile.company_name}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ company_name: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="Vcocncspare Trading Co., Ltd."
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                公司副标题 / 标语（可选）
                <input
                  type="text"
                  value={activeProfile.company_subtitle}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ company_subtitle: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="Industrial Automation & Spare Parts"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
                发货地址 / 公司地址（支持多行）
                <textarea
                  rows={2}
                  value={activeProfile.ship_from_address}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ ship_from_address: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="Room XXX, Industrial Park, Shenzhen, Guangdong, China"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                联系电话（Phone）
                <input
                  type="text"
                  value={activeProfile.phone}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ phone: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="+86-..."
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                联系邮箱（Email）
                <input
                  type="text"
                  value={activeProfile.email}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ email: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="sales@company.com"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                公司官网（Website）
                <input
                  type="text"
                  value={activeProfile.website}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ website: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="www.company.com"
                />
              </label>
              <label className="block text-xs font-medium text-slate-700">
                默认物流方式文案
                <input
                  type="text"
                  value={activeProfile.default_shipping_method}
                  disabled={!canManage}
                  onChange={(e) => updateActive({ default_shipping_method: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                  placeholder="Express Shipping (DHL / FedEx / UPS)"
                />
              </label>
            </div>
          </div>

          {/* 3. Display Options (Ordoro-style checklist) */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-800">显示项开关（Ordoro 风格字段配置）</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DISPLAY_TOGGLES.map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50"
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-slate-800">{item.label}</span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-slate-500">{item.hint}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(activeProfile[item.key])}
                    disabled={!canManage}
                    onChange={(e) => updateActive({ [item.key]: e.target.checked })}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#2F567E]"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* 4. Custom Texts */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-slate-700">
              顶部提示文案（Header Note，可选）
              <input
                type="text"
                value={activeProfile.header_note}
                disabled={!canManage}
                onChange={(e) => updateActive({ header_note: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                placeholder="例如：MADE IN CHINA · FRAGILE HANDLE WITH CARE"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              备注栏标题（Notes Label）
              <input
                type="text"
                value={activeProfile.notes_label}
                disabled={!canManage}
                onChange={(e) => updateActive({ notes_label: e.target.value })}
                className="mt-1 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                placeholder="Customer Notes"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700 sm:col-span-2">
              页脚感谢语与售后信息（Footer Text，支持多行）
              <textarea
                rows={3}
                value={activeProfile.footer_text}
                disabled={!canManage}
                onChange={(e) => updateActive({ footer_text: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2F567E] disabled:bg-slate-50"
                placeholder="Thank you for choosing our company! For customer service please contact..."
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
