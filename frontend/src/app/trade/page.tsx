"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Fragment, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightCircle,
  Ban,
  BarChart3,
  BookOpen,
  Bot,
  Boxes,
  BriefcaseBusiness,
  Calculator,
  Camera,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDollarSign,
  ClipboardCheck,
  Clock3,
  CloudDownload,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Globe2,
  History,
  Home,
  ImagePlus,
  Images,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Ship,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Truck,
  UserPlus,
  UserRound,
  Users,
  Wallet,
  Warehouse,
  X,
  type LucideIcon,
} from "lucide-react";
import { labelPartNumber } from "@/lib/trade/parts";
import {
  collectMissingCount,
  focusFirstInvalidAfterRender,
  isBlank,
  requiredFieldClass,
  requiredFieldDataAttrs,
  scrollAndFocusFirstInvalid,
} from "@/lib/formValidation";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { openFloatingChannelWindow } from "@/components/channels/FloatingChannelWrapper";
import { buildRoleAwareOrdersCsv } from "@/lib/trade/format";
import {
  MOBILE_QUERY,
  useBodyClass,
  useHistoryLayer,
  useMediaQuery,
} from "@/hooks/useMobileGestures";
import { CurrencySearchEnhancer } from "@/components/trade/CurrencyCombobox";
import { CustomerCombobox } from "@/components/trade/CustomerCombobox";
import {
  CustomerFormModal,
  type CustomerDraft,
} from "@/components/trade/CustomerFormModal";
import {
  OrderItemsEditor,
  isFilledOrderItem,
  newOrderItem,
  orderItemPayload,
  type OrderItemDraft,
} from "@/components/trade/OrderItemsEditor";
import { PackingGroupsModal } from "@/components/trade/PackingGroupsModal";
import { PackingPhotoUploadCard } from "@/components/trade/PackingPhotoUploadCard";
import { OrderPhotoSections, canEditOrderPhotos } from "@/components/trade/OrderPhotoSections";
import { SelectDropdown } from "@/components/ui/SelectDropdown";
import { PaymentProofPanel } from "@/components/trade/PaymentProofPanel";
import { PhotoCaptureSheet } from "@/components/trade/PhotoCaptureSheet";
import { QuoteHistoryView } from "@/components/trade/QuoteHistoryView";
import { TradeQuotesWorkspace } from "@/components/trade/TradeQuotesWorkspace";
import {
  ConvertQuoteToOrderModal,
  TradeQuoteFollowupPanel,
  TradeQuoteFollowupQuickModal,
  getFollowupUrgency,
} from "@/components/trade/TradeQuoteFollowupPanel";
import { StageFlowActions } from "@/components/trade/StageFlowActions";
import {
  ConfirmedOrderModal,
  OrderPricingModal,
} from "@/components/trade/TradePricingEditor";
const QuoteSheetBindingsModal = dynamic(
  () => import("@/components/trade/QuoteSheetBindingsModal").then((m) => m.QuoteSheetBindingsModal),
  { ssr: false },
);
const QuoteSheetPickerModal = dynamic(
  () => import("@/components/trade/QuoteSheetPickerModal").then((m) => m.QuoteSheetPickerModal),
  { ssr: false },
);
const SupplierRequoteModal = dynamic(
  () => import("@/components/trade/SupplierRequoteModal").then((m) => m.SupplierRequoteModal),
  { ssr: false },
);
const ProcurementQuoteModal = dynamic(
  () => import("@/components/trade/ProcurementQuoteModal").then((m) => m.ProcurementQuoteModal),
  { ssr: false },
);
const CallableQuotePickerModal = dynamic(
  () => import("@/components/trade/CallableQuotePickerModal").then((m) => m.CallableQuotePickerModal),
  { ssr: false },
);
const TradePricingConfigPanel = dynamic(
  () => import("@/components/trade/TradePricingConfigPanel").then((m) => m.TradePricingConfigPanel),
  { ssr: false },
);
import {
  DEFAULT_TRADE_PRICING_CONFIG,
  currentYearMonth,
  resolveMonthlyExchangeRate,
  safeExternalHttpUrl,
  tradeQuoteAdjustModeLabel,
} from "@/lib/tradeQuotePricing";
import { InlineQuotePriceTrigger } from "@/components/trade/InlineQuotePriceTrigger";
import { TradeOrderTrackingSection } from "@/components/trade/TradeTrackingCard";
const TradeTrackingSettingsModal = dynamic(
  () => import("@/components/trade/TradeTrackingSettingsModal").then((m) => m.TradeTrackingSettingsModal),
  { ssr: false },
);
const TradeProfitSupplementModal = dynamic(
  () => import("@/components/trade/TradeProfitSupplementModal").then((m) => m.TradeProfitSupplementModal),
  { ssr: false },
);
import {
  getItemReceivingGap,
  getOrderProfitMissingFields,
  getOrderReceivingProgress,
  isCompletedOrderIncomplete,
} from "@/lib/trade/completeness";
import { TradeShortageModal } from "@/components/trade/TradeShortageModal";
import { TradeCustomerCreditModal } from "@/components/trade/TradeCustomerCreditModal";
const TradeInteractiveGuide = dynamic(
  () => import("@/components/trade/TradeInteractiveGuide").then((m) => m.TradeInteractiveGuide),
  { ssr: false },
);
import type { TradeGuideRoleId } from "@/components/trade/TradeInteractiveGuide";
import { ProfitWarnings } from "@/components/trade/ProfitWarnings";
import { EditableCell } from "@/components/trade/EditableCell";
import { TradeParcelsPanel } from "@/components/trade/TradeParcelsPanel";
import {
  TradeForwarderPanel,
  getForwarderBadgeInfo,
  isDomesticOrder,
  normalizeForwarderStatus,
} from "@/components/trade/TradeForwarderPanel";
const TradeBatchForwarderModal = dynamic(
  () => import("@/components/trade/TradeBatchForwarderModal").then((m) => m.TradeBatchForwarderModal),
  { ssr: false },
);
const TradeBossPanel = dynamic(
  () => import("@/components/trade/TradeBossPanel").then((m) => m.TradeBossPanel),
  { ssr: false },
);
import {
  MonthExchangeRateModal,
  OrderSheetImportModal,
} from "@/components/trade/OrderSheetImportModal";
const OrdoroImportModal = dynamic(
  () => import("@/components/trade/OrdoroImportModal").then((m) => m.OrdoroImportModal),
  { ssr: false },
);
const FreightPasteSyncModal = dynamic(
  () => import("@/components/trade/FreightPasteSyncModal").then((m) => m.FreightPasteSyncModal),
  { ssr: false },
);
import { OrdoroAccountsPanel } from "@/components/trade/OrdoroAccountsPanel";
import { OrdoroAutoSyncStatusPill } from "@/components/trade/OrdoroAutoSyncStatusPill";
const OrdoroAutoSyncModal = dynamic(
  () => import("@/components/trade/OrdoroAutoSyncPanel").then((m) => m.OrdoroAutoSyncModal),
  { ssr: false },
);
const TradePurchaseWorkbench = dynamic(
  () => import("@/components/trade/TradePurchaseWorkbench").then((m) => m.TradePurchaseWorkbench),
  { ssr: false },
);
import { TradePurchaseOrderPanel } from "@/components/trade/TradePurchaseOrderPanel";
import { TradeErpConnectionsStrip } from "@/components/trade/TradeErpConnectionsStrip";
import { getItemEffectiveQty } from "@/components/trade/TradePurchaseHelpers";
import { CompanyPackingListConfigPanel } from "@/components/trade/CompanyPackingListConfigPanel";
import {
  canPrintOrderPackingList,
  isFlutterWebView,
  isOrdoroOrder,
  saveOrDownloadBlob,
  saveOrDownloadPDFBlob,
} from "@/lib/trade/pdfBridge";
import { pickPhotosOrFallback } from "@/lib/nativePhotoBridge";
import { preparePhoto } from "@/lib/photoPrepare";
const OrdoroLabelModal = dynamic(
  () => import("@/components/trade/OrdoroLabelModal").then((m) => m.OrdoroLabelModal),
  { ssr: false },
);
const CompanyPackingListModal = dynamic(
  () => import("@/components/trade/CompanyPackingListModal").then((m) => m.CompanyPackingListModal),
  { ssr: false },
);
const ProductLabelEditorModal = dynamic(
  () => import("@/components/trade/ProductLabelEditorModal").then((m) => m.ProductLabelEditorModal),
  { ssr: false },
);
const TradeScanModal = dynamic(
  () => import("@/components/trade/TradeScanModal").then((m) => m.TradeScanModal),
  { ssr: false },
);
import { TradePeriodSelector } from "@/components/trade/TradePeriodSelector";
import { TradeActiveFiltersBar } from "@/components/trade/TradeActiveFiltersBar";
import { TradeOrderDetailSkeleton } from "@/components/trade/TradeOrderDetailSkeleton";
import {
  TradeOrderDetailCache,
  buildTradeActiveFilterChips,
  type ActiveFilterChipKey,
} from "@/lib/trade/activeFilters";
import TradeEmptyOrdersNotice from "@/components/trade/TradeEmptyOrdersNotice";
import TradeOrderQuickFilters, {
  type OrderQuickFilter,
  type OrdersViewMode,
  type TableDensity,
} from "@/components/trade/TradeOrderQuickFilters";
import TradeKanbanBoard from "@/components/trade/TradeKanbanBoard";
import TradeBulkActionBar from "@/components/trade/TradeBulkActionBar";
import { URL_QUERY_CHANGED_EVENT } from "@/components/nav/appModules";
import { OrderDealInfo, formatDealDay } from "@/components/trade/OrderDealInfo";
import {
  currentSettlementMonth,
  formatSettlementMonth,
  settlementRangeLabel,
  shiftSettlementMonth,
} from "@/lib/tradeSettlement";
import {
  TradeImageViewer,
  type TradeImageTarget,
} from "@/components/trade/TradeImageViewer";
import {
  cleanDisplayText,
  collectDuplicateCustomerNameKeys,
  dedupeDisplayParts,
  formatCustomerLabel,
  formatCustomerSubtitle,
  formatSupplierSubtitle,
  getDistinctCompanyName,
  normalizeDisplayKey,
} from "@/lib/trade/customerDisplay";
import { formatUserDisplayName } from "@/lib/formatUserName";
import { amountValue, parseAmountText } from "@/lib/tradeNumbers";
import {
  CustomerQuoteRoundModal,
  type CustomerQuoteRoundPayload,
} from "@/components/trade/CustomerQuoteRoundModal";
import {
  SupplierQuoteBatchModal,
  isFilledSupplierQuote,
  supplierQuoteDraftForItem,
  type SupplierQuoteDraft,
  type TradeItemAvailabilityChange,
} from "@/components/trade/SupplierQuoteBatchModal";
import {
  tradeActiveItems,
  tradeItemDeclined,
  tradeItemExcluded,
  tradeItemUnavailable,
  tradeItemUnavailableReason,
} from "@/lib/tradeItems";
import {
  SUPPLIER_WEBSITE_CHIPS,
  formatSalespersonOptionLabel,
  mapCallableQuoteToDraftItem,
  resolveCustomerCooperationStage,
} from "@/lib/trade/procurementHelpers";
import { WhatsAppAvatarImage } from "@/components/whatsapp/WhatsAppAvatarImage";
import api, { tradeAPI } from "@/lib/api";
import { getStoredUser, isAdmin, isReadOnlyImpersonation } from "@/lib/auth";
import { setReturnTarget } from "@/lib/returnNavigation";
import { wsClient } from "@/lib/ws";
import type {
  AIAssistant,
  AITradeOrderImportDraft,
  AITradeOrderImportItem,
  PageData,
  TradeCallableQuote,
  TradeCustomer,
  TradeCustomerDeleteRequest,
  TradeCustomerQuoteRound,
  TradeCustomerQuoteStatus,
  TradeAccessProfile,
  TradeDashboard,
  TradeInspectionPhoto,
  GalleryImage,
  TradeModules,
  TradeOrdoroStatus,
  TradeOrder,
  TradeOwnerVisibility,
  TradeOrderItem,
  TradePaymentProof,
  TradePaymentRecordAccess,
  TradePIProfile,
  TradePISellerProfile,
  TradePosition,
  TradeQuoteSheetBatchMatchResponse,
  TradeQuoteSheetBatchSummary,
  TradeQuoteSheetMatch,
  TradeSalespersonOption,
  TradeSettings,
  TradeSettlementMonth,
  TradeStage,
  TradeSupplier,
  TradeSupplierQuote,
  User,
  WhatsAppAccount,
  WhatsAppChat,
} from "@/types";

interface StageDefinition {
  key: Exclude<TradeStage, "cancelled">;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  color: string;
  background: string;
}

interface OrderDraft {
  customer_id: number;
  owner_id: number;
  title: string;
  priority: TradeOrder["priority"];
  quote_deadline: string;
  currency: string;
  destination_country: string;
  destination_port: string;
  delivery_scope: "international" | "domestic";
  payment_method: string;
  notes: string;
}

interface SupplierDraft {
  name: string;
  website_name: string;
  company_name: string;
  contact_name: string;
  phone: string;
  email: string;
  whatsapp: string;
  country: string;
  default_currency: string;
  payment_method: string;
  notes: string;
}

interface CustomerQuoteStatusDraft {
  quote: TradeCustomerQuoteRound;
  status: Exclude<TradeCustomerQuoteStatus, "draft" | "superseded">;
  customer_feedback: string;
  notes: string;
  /** Products the customer buys; applied when the round is accepted. */
  selected_item_ids: number[];
}

interface StageDataField {
  key: string;
  label: string;
  source: "item" | "workflow";
  type?: "text" | "number" | "date" | "select";
  options?: string[];
}


interface ProfitSettingsDraft {
  additional_cost_amount: string;
  additional_cost_notes: string;
  item_rates: Record<number, string>;
  item_currencies: Record<number, string>;
}

interface TradePIDraft {
  quote_id: number;
  issue_date: string;
  valid_until: string;
  payment_method: string;
  delivery_terms: string;
  delivery_time: string;
  notes: string;
}

function tradePISellerProfile(profile: TradePIProfile): TradePISellerProfile {
  return {
    company_name: profile.company_name,
    address: profile.address,
    contact_name: profile.contact_name,
    phone: profile.phone,
    email: profile.email,
    tax_id: profile.tax_id,
  };
}

interface UploadedAttachment {
  id: number;
  filename: string;
  mime_type: string;
  size: number;
}

type TradeView = "orders" | "procurement" | "quotes" | "products" | "customers" | "suppliers" | "boss";
type SettingsTab =
  | "modules"
  | "pricing"
  | "positions"
  | "payment_permissions"
  | "payments"
  | "pi"
  | "company_packing"
  | "ordoro";

const MODULE_OPTIONS: Array<{
  key: Exclude<keyof TradeModules, "show_legacy_stages" | "settlement_start_day">;
  label: string;
  description: string;
}> = [
  {
    key: "quotation",
    label: "询价与报价",
    description:
      "客户询价、供应商询价、对客报价轮次、PI 和产品报价库。关闭后直接「录入成交订单」。",
  },
  {
    key: "purchase",
    label: "采购跟踪",
    description: "记录向哪个供应商采购、采购状态。",
  },
  {
    key: "receiving",
    label: "仓库到货",
    description: "登记每个产品的到货数量和库位。",
  },
  {
    key: "inspection",
    label: "质量检验",
    description: "合格数量和质检照片。",
  },
  {
    key: "packing",
    label: "装箱贴标",
    description: "装箱分组、箱数和外箱标签打印。",
  },
  {
    key: "forwarder",
    label: "发往货代",
    description: "走 DHL/FedEx 等国际快递之前，先登记发往上海/宁波等货代及国内单号。",
  },
  {
    key: "shipment",
    label: "国际发货",
    description: "DHL / FedEx / UPS 国际物流单号和实际运费（计入利润）。",
  },
];

const TRADE_STATE_KEY = "yaerp:trade:workspace-state:v3";

function defaultTradePIProfile(): TradePIProfile {
  return {
    company_name: "YAERP Trading Co., Ltd.",
    address: "",
    contact_name: "",
    phone: "",
    email: "",
    tax_id: "",
    bank_name: "",
    bank_address: "",
    account_name: "YAERP Trading Co., Ltd.",
    account_number: "",
    swift_code: "",
    beneficiary_address: "",
    bank_details_image_attachment_id: undefined,
    bank_details_image_url: "",
    default_notes:
      "All banking charges outside the beneficiary bank are for the buyer's account.",
  };
}

function defaultPaymentRecordAccess(
  userID: number,
  positions: TradePosition[],
): TradePaymentRecordAccess {
  if (
    positions.some(
      (position) =>
        position.code === "manager" &&
        position.members.some((member) => member.user_id === userID),
    )
  ) {
    return "all";
  }
  const eligibleCodes = new Set(["sales", "quotation"]);
  return positions.some(
    (position) =>
      eligibleCodes.has(position.code) &&
      position.members.some((member) => member.user_id === userID),
  )
    ? "own"
    : "none";
}

function formatTradeInputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatTradeDestination(...values: Array<string | undefined>) {
  const seen = new Set<string>();
  return values
    .map((value) => value?.trim() || "")
    .filter((value) => {
      if (!value) return false;
      const key = value.toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(" · ");
}

function itemSKU(item: { sku?: string; product_name?: string; line_no?: number }) {
  return labelPartNumber(
    item.sku?.trim() ||
    item.product_name?.trim() ||
    (item.line_no ? `第 ${item.line_no} 行` : "-")
  );
}

function itemExtraName(item: { sku?: string; product_name?: string }) {
  const name = item.product_name?.trim() || "";
  return name && name !== (item.sku?.trim() || "") ? name : "";
}

function tradeDownloadFilename(disposition: string | null, fallback: string) {
  if (!disposition) return fallback;
  const utf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (utf8) {
    try {
      return decodeURIComponent(utf8);
    } catch {
      return utf8;
    }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] || fallback;
}

const VALID_QUERY_STAGE_FILTERS: ReadonlySet<TradeStage | "all"> = new Set([
  "all",
  "inquiry",
  "supplier_quote",
  "quotation",
  "purchase",
  "receiving",
  "inspection",
  "packing",
  "forwarder",
  "shipment",
  "completed",
  "cancelled",
]);

function parseTradeStageQueryParam(raw: string | null): TradeStage | "all" | null {
  const normalized = raw?.trim().toLowerCase() || "";
  if (!normalized) return null;
  return VALID_QUERY_STAGE_FILTERS.has(normalized as TradeStage | "all")
    ? (normalized as TradeStage | "all")
    : null;
}

function triggerTradeDownload(blob: Blob, filename: string) {
  void saveOrDownloadBlob(
    blob,
    filename,
    blob.type || (filename.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream"),
    "save",
  );
}

const STAGES: StageDefinition[] = [
  {
    key: "inquiry",
    label: "客户询价",
    shortLabel: "询价",
    icon: MessageCircle,
    color: "text-amber-700",
    background: "bg-amber-50",
  },
  {
    key: "supplier_quote",
    label: "供应商询价",
    shortLabel: "供应商",
    icon: Store,
    color: "text-pink-700",
    background: "bg-pink-50",
  },
  {
    key: "quotation",
    label: "对客报价与议价",
    shortLabel: "报价议价",
    icon: CircleDollarSign,
    color: "text-sky-700",
    background: "bg-sky-50",
  },
  {
    key: "purchase",
    label: "采购执行",
    shortLabel: "采购",
    icon: ShoppingCart,
    color: "text-violet-700",
    background: "bg-violet-50",
  },
  {
    key: "receiving",
    label: "仓库到货",
    shortLabel: "到货",
    icon: Warehouse,
    color: "text-cyan-700",
    background: "bg-cyan-50",
  },
  {
    key: "inspection",
    label: "质量检验",
    shortLabel: "质检",
    icon: ClipboardCheck,
    color: "text-teal-700",
    background: "bg-teal-50",
  },
  {
    key: "packing",
    label: "装箱贴标",
    shortLabel: "装箱",
    icon: Boxes,
    color: "text-orange-700",
    background: "bg-orange-50",
  },
  {
    key: "forwarder",
    label: "发往货代",
    shortLabel: "货代",
    icon: Truck,
    color: "text-indigo-700",
    background: "bg-indigo-50",
  },
  {
    key: "shipment",
    label: "国际发货",
    shortLabel: "国际发货",
    icon: Ship,
    color: "text-blue-700",
    background: "bg-blue-50",
  },
  {
    key: "completed",
    label: "业务完成",
    shortLabel: "完成",
    icon: PackageCheck,
    color: "text-emerald-700",
    background: "bg-emerald-50",
  },
];

const PRIORITY_LABELS: Record<TradeOrder["priority"], string> = {
  low: "低",
  normal: "普通",
  high: "高",
  urgent: "紧急",
};

const SOURCE_LABELS: Record<TradeCustomer["source"], string> = {
  manual: "手工录入",
  whatsapp: "WhatsApp",
  email: "邮件",
  website: "官网",
  exhibition: "展会",
  referral: "客户转介绍",
  marketplace: "电商平台",
  other: "其他",
};

const CUSTOMER_STATUS_LABELS: Record<TradeCustomer["status"], string> = {
  lead: "潜在客户",
  active: "合作中",
  inactive: "暂停合作",
  blocked: "停止合作",
};

function newAIImportItem(): AITradeOrderImportItem {
  return {
    sku: "",
    product_name: "",
    description: "",
    specification: "",
    quantity: 1,
    unit: "件",
    sales_unit_price: 0,
    supplier_name: "",
    purchase_currency: "",
    purchase_unit_price: 0,
  };
}

function newOrderDraft(
  customerId = 0,
  paymentMethod = "T/T 电汇",
  ownerId = 0,
): OrderDraft {
  const deadline = new Date();
  deadline.setDate(deadline.getDate() + 3);
  return {
    customer_id: customerId,
    owner_id: ownerId,
    title: "",
    priority: "normal",
    quote_deadline: deadline.toISOString().slice(0, 10),
    currency: "USD",
    destination_country: "",
    destination_port: "",
    delivery_scope: "international",
    payment_method: paymentMethod,
    notes: "",
  };
}

function newSupplierDraft(paymentMethod = "T/T 电汇"): SupplierDraft {
  return {
    name: "",
    website_name: "",
    company_name: "",
    contact_name: "",
    phone: "",
    email: "",
    whatsapp: "",
    country: "",
    default_currency: "CNY",
    payment_method: paymentMethod,
    notes: "",
  };
}


function defaultSupplierQuoteCurrency(supplier?: TradeSupplier) {
  if (!supplier) return "CNY";
  const country = supplier.country.trim().toLowerCase();
  const domestic =
    !country ||
    ["cn", "china", "prc"].includes(country) ||
    country.includes("中国") ||
    country.includes("大陆");
  if (domestic) return "CNY";
  return supplier.default_currency?.trim().toUpperCase() || "CNY";
}

const customerQuoteStatusLabels: Record<TradeCustomerQuoteStatus, string> = {
  draft: "草稿",
  sent: "已向客户报价",
  negotiating: "客户议价中",
  accepted: "客户已接受",
  rejected: "客户已拒绝",
  superseded: "已被新报价替代",
};

const customerQuoteStatusStyles: Record<TradeCustomerQuoteStatus, string> = {
  draft: "bg-slate-100 text-slate-600",
  sent: "bg-sky-50 text-sky-700",
  negotiating: "bg-amber-50 text-amber-700",
  accepted: "bg-emerald-50 text-emerald-700",
  rejected: "bg-rose-50 text-rose-700",
  superseded: "bg-slate-100 text-slate-400",
};

const STAGE_DATA_FIELDS: Partial<Record<TradeStage, StageDataField[]>> = {
  inquiry: [
    { key: "sku", label: "SKU", source: "item" },
    { key: "specification", label: "规格", source: "item" },
    { key: "quantity", label: "数量", source: "item", type: "number" },
    { key: "unit", label: "单位", source: "item" },
    { key: "target_price", label: "目标价", source: "item", type: "number" },
    { key: "description", label: "客户要求", source: "item" },
    {
      key: "status",
      label: "询价状态",
      source: "item",
      type: "select",
      options: ["待询价", "已询价", "无法报价"],
    },
  ],
  purchase: [
    { key: "supplier_name", label: "供应商", source: "item" },
    {
      key: "purchase_currency",
      label: "采购币种",
      source: "item",
      type: "select",
      options: ["CNY", "USD", "EUR", "HKD", "GBP", "JPY"],
    },
    { key: "purchase_price", label: "采购单价", source: "item", type: "number" },
    {
      key: "cost_exchange_rate",
      label: "成本换算率",
      source: "workflow",
      type: "number",
    },
    {
      key: "purchase_status",
      label: "采购状态",
      source: "workflow",
      type: "select",
      options: ["待采购", "部分采购", "已采购", "没买到"],
    },
  ],
  receiving: [
    {
      key: "received_quantity",
      label: "实到数量",
      source: "item",
      type: "number",
    },
    { key: "warehouse_location", label: "库位", source: "workflow" },
    {
      key: "received_date",
      label: "到货日期",
      source: "workflow",
      type: "date",
    },
    {
      key: "receipt_status",
      label: "到货状态",
      source: "workflow",
      type: "select",
      options: ["待到货", "部分到货", "全部到货", "数量异常"],
    },
  ],
  inspection: [
    {
      key: "sample_qty",
      label: "抽检数量",
      source: "workflow",
      type: "number",
    },
    {
      key: "accepted_quantity",
      label: "合格数量",
      source: "item",
      type: "number",
    },
    {
      key: "inspection_result",
      label: "质检结论",
      source: "workflow",
      type: "select",
      options: ["待检", "合格", "返工", "拒收"],
    },
    { key: "inspection_issue", label: "问题描述", source: "workflow" },
    { key: "inspector", label: "质检员", source: "workflow" },
    {
      key: "inspection_date",
      label: "质检日期",
      source: "workflow",
      type: "date",
    },
  ],
  packing: [
    { key: "carton_no", label: "箱号", source: "workflow" },
    {
      key: "packed_quantity",
      label: "装箱数量",
      source: "item",
      type: "number",
    },
    { key: "carton_count", label: "箱数", source: "item", type: "number" },
    { key: "carton_size", label: "箱规", source: "workflow" },
    { key: "gross_weight", label: "毛重/kg", source: "item", type: "number" },
    { key: "net_weight", label: "净重/kg", source: "item", type: "number" },
    { key: "hs_code", label: "HS Code", source: "item" },
    { key: "marks", label: "唛头", source: "workflow" },
  ],
};

const STATUS_FIELD_KEYS = [
  "status",
  "purchase_status",
  "receipt_status",
  "inspection_result",
];

// Shown in their own columns, or kept out of the table (cost currency and
// rate only matter for non-CNY purchases and keep their stored values).
const INLINE_HIDDEN_FIELDS = [
  "sku",
  "specification",
  "quantity",
  "purchase_currency",
  "cost_exchange_rate",
  ...STATUS_FIELD_KEYS,
];

function stageFieldMissing(item: TradeOrderItem, key: string) {
  const qty = Math.max(0, item.quantity - (item.cancelled_quantity || 0));
  if (!qty || tradeItemExcluded(item)) return false;
  switch (key) {
    case "received_quantity":
      return (item.received_quantity || 0) < qty;
    case "accepted_quantity":
      return (item.accepted_quantity || 0) < (item.received_quantity || qty);
    case "packed_quantity":
      return (item.packed_quantity || 0) < (item.accepted_quantity || item.received_quantity || qty);
    case "carton_count":
      return !item.carton_count;
    case "purchase_price":
      return !item.purchase_price;
    default:
      return false;
  }
}

// Formal sea-freight / customs-declaration packing columns are unused in daily
// DHL/Ordoro/domestic courier fulfillment (carton dimensions & actual/volumetric
// weight already live in "装箱组合与抛重"). Hidden by default unless toggled on.
const PACKING_CUSTOMS_EXTRA_KEYS = new Set([
  "carton_no",
  "carton_size",
  "gross_weight",
  "net_weight",
  "hs_code",
  "marks",
]);

function orderHasLegacyPackingCustomsData(order: TradeOrder | null | undefined): boolean {
  if (!order?.items?.length) return false;
  return order.items.some((it) => {
    const wf = it.workflow_data || {};
    return Boolean(
      (it.hs_code || "").trim() ||
        (Number(it.net_weight) || 0) > 0 ||
        String(wf.marks || "").trim() ||
        String(wf.carton_size || "").trim() ||
        String(wf.carton_no || "").trim(),
    );
  });
}

function stageColumnsFor(
  stage: TradeStage,
  order: TradeOrder,
  showPackingCustoms = false,
): StageDataField[] {
  const access = order.access;
  return (STAGE_DATA_FIELDS[stage] || []).filter((field) => {
    if (INLINE_HIDDEN_FIELDS.includes(field.key)) return false;
    if (stage === "packing" && !showPackingCustoms && PACKING_CUSTOMS_EXTRA_KEYS.has(field.key)) {
      return false;
    }
    if (field.key === "supplier_name") return Boolean(access?.can_view_supplier);
    if (field.key === "purchase_price") return Boolean(access?.can_view_supplier_pricing);
    if (field.key === "target_price") return Boolean(access?.can_view_customer_pricing);
    if (stage === "receiving") return Boolean(access?.can_view_receiving);
    if (stage === "inspection") return Boolean(access?.can_view_inspection);
    if (stage === "packing") return Boolean(access?.can_view_packing);
    return true;
  });
}

function stageAtOrAfter(stage: TradeStage, target: TradeStage) {
  const index = STAGES.findIndex((item) => item.key === stage);
  return index >= 0 && index >= STAGES.findIndex((item) => item.key === target);
}

function safeDetailViewStage(stage: TradeStage | undefined | null): Exclude<TradeStage, "cancelled"> {
  if (!stage || stage === "cancelled") return "completed";
  return stage;
}

function stageItemValue(item: TradeOrderItem, field: StageDataField) {
  // Purchases are paid in CNY unless another currency was recorded.
  if (field.key === "purchase_currency")
    return (item.purchase_currency || "CNY").toUpperCase();
  const value =
    field.source === "workflow"
      ? item.workflow_data?.[field.key]
      : item[field.key as keyof TradeOrderItem];
  return value === null || value === undefined ? "" : String(value);
}

// Older orders used 已下单/生产中/已完成; they all count as 已采购.
function normalizePurchaseStatus(status: string) {
  if (["已采购", "已下单", "生产中", "已完成"].includes(status)) return "已采购";
  if (status === "部分采购") return "部分采购";
  if (status === "没买到") return "没买到";
  return "待采购";
}

function stageItemStatus(stage: TradeStage, item: TradeOrderItem) {
  const workflow = item.workflow_data || {};
  switch (stage) {
    case "inquiry":
      return item.status === "pending" ? "待询价" : item.status || "待询价";
    case "supplier_quote":
      return item.supplier_name ? "已采用供应商" : "待供应商报价";
    case "quotation":
      return item.quoted_price > 0 ? item.status || "已报价" : "待对客报价";
    case "purchase":
      return normalizePurchaseStatus(String(workflow.purchase_status || item.status || ""));
    case "receiving":
      return String(
        workflow.receipt_status ||
          (item.received_quantity > 0
            ? item.received_quantity >= item.quantity - (item.cancelled_quantity || 0)
              ? "全部到货"
              : "部分到货"
            : "待到货"),
      );
    case "inspection":
      return String(workflow.inspection_result || "待检");
    case "packing":
      return item.packed_quantity > 0 ? "装箱中" : "待装箱";
    case "forwarder":
      return "发往货代";
    case "shipment":
      return "国际发货";
    case "completed":
      return "已完成";
    default:
      return item.status || "-";
  }
}

function resolveInspectionItemID(
  order: Pick<TradeOrder, "items">,
  selectedItemID: number | "" | null,
): number | "" {
  const items = order.items || [];
  if (selectedItemID === "") return "";
  if (
    selectedItemID !== null &&
    items.some((item) => item.id === selectedItemID)
  ) {
    return selectedItemID;
  }
  return items[0]?.id || "";
}

const CANCELLED_STAGE_DEF = {
  key: "cancelled" as const,
  label: "取消订单",
  shortLabel: "已取消",
  icon: Ban,
  color: "text-rose-700",
  background: "bg-rose-50",
};

function isOrderItemCancelled(item: TradeOrderItem): boolean {
  const qty = Number(item.quantity) || 0;
  const cancelledQty = Number(item.cancelled_quantity) || 0;
  if (qty > 0 && cancelledQty >= qty) return true;
  const status = (item.status || "").trim();
  if (status === "没买到") return true;
  if (Boolean(item.workflow_data?.supplier_unavailable)) return true;
  if (Boolean(item.workflow_data?.customer_declined)) return true;
  return false;
}

function isOrderEffectivelyCancelled(
  order: Pick<TradeOrder, "stage" | "items"> | null | undefined,
): boolean {
  if (!order) return false;
  if (order.stage === "cancelled") return true;
  if (order.stage === "completed") return false;
  const items = order.items || [];
  if (items.length === 0) return false;
  return items.every(isOrderItemCancelled);
}

function orderCancelReasonLabel(
  order: Pick<TradeOrder, "stage" | "items"> | null | undefined,
): string {
  if (!order) return "客户已取消";
  const items = order.items || [];
  if (items.some((it) => (Number(it.cancelled_quantity) || 0) > 0 && it.cancel_settlement === "credit")) {
    return "缺货转挂账取消";
  }
  if (items.some((it) => (Number(it.cancelled_quantity) || 0) > 0 && it.cancel_settlement === "refunded")) {
    return "缺货退款取消";
  }
  if (
    order.stage !== "cancelled" &&
    items.some((it) => (it.status || "").trim() === "没买到" || Boolean(it.workflow_data?.supplier_unavailable))
  ) {
    return "全单没买到";
  }
  return "客户已取消";
}

function stageDefinition(
  stage: TradeStage,
  order?: Pick<TradeOrder, "delivery_scope"> | null,
) {
  if (stage === "cancelled") return CANCELLED_STAGE_DEF;
  const found = STAGES.find((item) => item.key === stage);
  if (found && stage === "forwarder" && isDomesticOrder(order)) {
    return {
      ...found,
      label: "国内发货",
      shortLabel: "国内发货",
      color: "text-emerald-700",
      background: "bg-emerald-50",
    };
  }
  return found;
}

// The server skips stages whose module is switched off.
function nextStage(order: Pick<TradeOrder, "next_stage">): TradeStage | null {
  return order.next_stage || null;
}

function previousStage(order: Pick<TradeOrder, "prev_stage">): TradeStage | null {
  return order.prev_stage || null;
}

const DEFAULT_TRADE_MODULES: TradeModules = {
  quotation: true,
  purchase: true,
  receiving: true,
  inspection: true,
  packing: true,
  forwarder: true,
  shipment: true,
};

const QUOTE_STAGES: TradeStage[] = ["inquiry", "supplier_quote", "quotation"];

const DEFAULT_OWNER_VISIBILITY: TradeOwnerVisibility = {
  receiving: true,
  inspection: true,
  packing: true,
  forwarder: true,
};

const OWNER_VISIBILITY_OPTIONS: Array<{
  key: keyof TradeOwnerVisibility;
  label: string;
  description: string;
}> = [
  { key: "receiving", label: "到货资料", description: "实到数量、库位、到货日期和到货状态。" },
  { key: "inspection", label: "质检资料和照片", description: "合格数量、质检结论和到货 / 质检实拍照片。" },
  { key: "packing", label: "装箱资料", description: "装箱数量、箱数、箱规、重量和装箱分组。" },
  { key: "forwarder", label: "发往货代资料", description: "发往上海/宁波等货代网点、国内快递单号和货代签收状态。" },
];

function tradeStageEnabled(stage: TradeStage, modules: TradeModules) {
  if (QUOTE_STAGES.includes(stage)) return modules.quotation;
  if (stage === "purchase") return modules.purchase;
  if (stage === "receiving") return modules.receiving;
  if (stage === "inspection") return modules.inspection;
  if (stage === "packing") return modules.packing;
  if (stage === "forwarder") return modules.forwarder !== false;
  if (stage === "shipment") return modules.shipment;
  return true;
}

function formatDate(value?: string) {
  if (!value) return "未设置";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });
}

function formatMoney(currency: string, value: number) {
  if (!value) return "-";
  return `${currency} ${value.toLocaleString("zh-CN", { maximumFractionDigits: 4 })}`;
}

function formatFinancialMoney(currency: string, value: number) {
  return `${currency} ${Number(value || 0).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function quoteMarginLabel(quote: TradeCustomerQuoteRound) {
  const margins = quote.items
    .map((item) => item.margin_percent || 0)
    .filter((margin) => margin > 0);
  if (margins.length === 0) return formatPercent(quote.profit_margin_percent);
  const low = Math.min(...margins);
  const high = Math.max(...margins);
  return low === high
    ? formatPercent(low)
    : `${formatPercent(low)}–${formatPercent(high)}`;
}

function formatPercent(value: number) {
  return `${Number(value || 0).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}%`;
}

function priorityClass(priority: TradeOrder["priority"]) {
  switch (priority) {
    case "urgent":
      return "bg-rose-50 text-rose-700";
    case "high":
      return "bg-orange-50 text-orange-700";
    case "low":
      return "bg-slate-100 text-slate-500";
    default:
      return "bg-sky-50 text-sky-700";
  }
}

function readTradeWorkspaceState() {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(
      window.localStorage.getItem(TRADE_STATE_KEY) || "null",
    ) as {
      activeView?: TradeView;
      search?: string;
      stageFilter?: TradeStage | "all";
      showOnlyMine?: boolean;
      ownerFilter?: number | "all";
      customerFilter?: number | "all";
      monthChoice?: string | null;
      monthChosenIn?: string;
      detailOrderId?: number;
      scrollY?: number;
    } | null;
  } catch {
    return null;
  }
}

function tradeOrdersPath(month: string) {
  return month === "all"
    ? "/trade/orders?kind=orders"
    : `/trade/orders?kind=orders&month=${encodeURIComponent(month)}`;
}

// A month picked in the list is kept while the calendar month lasts; a new
// month opens on the current settlement cycle again.
function calendarMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export default function TradeWorkspacePage() {
  return (
    <AuthGuard>
      <TradeWorkspacePageContent />
    </AuthGuard>
  );
}

function TradeWorkspacePageContent() {
  const router = useRouter();
  const profile = getStoredUser();
  const adminMode = isAdmin(profile);
  const readOnlyImpersonation = isReadOnlyImpersonation(profile);
  const detailOrderIDRef = useRef<number | null>(null);
  const loadSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);
  const settingsOpenRef = useRef(false);
  const quotationEnabledRef = useRef(true);
  const realtimeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoredRef = useRef(false);
  const initialRestoredRef = useRef(false);
  const listScrollYRef = useRef<number | null>(null);
  const scrollPersistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const detailDrawerScrollRef = useRef<HTMLDivElement | null>(null);
  const pendingOrderRef = useRef(false);
  const [workspaceRestored, setWorkspaceRestored] = useState(false);

  const [dashboard, setDashboard] = useState<TradeDashboard | null>(null);
  const [tradeAccess, setTradeAccess] = useState<TradeAccessProfile | null>(
    null,
  );
  const [customers, setCustomers] = useState<TradeCustomer[]>([]);
  const [unconvertedCustomers, setUnconvertedCustomers] = useState<TradeCustomer[]>([]);
  const [salespersons, setSalespersons] = useState<TradeSalespersonOption[]>([]);
  const [customerPoolTab, setCustomerPoolTab] = useState<"cooperating" | "unconverted">("cooperating");
  const [customerOwnerFilter, setCustomerOwnerFilter] = useState<number>(0);
  const [customerModalDefaultOwnerId, setCustomerModalDefaultOwnerId] = useState<number>(0);
  const [standaloneProcQuoteOpen, setStandaloneProcQuoteOpen] = useState(false);
  const [procQuoteRefreshSignal, setProcQuoteRefreshSignal] = useState(0);
  const [orderCallablePickerOpen, setOrderCallablePickerOpen] = useState(false);
  const [confirmedOrderInitialCallableQuote, setConfirmedOrderInitialCallableQuote] =
    useState<TradeCallableQuote | null>(null);
  const [confirmedOrderInitialCustomerID, setConfirmedOrderInitialCustomerID] = useState<number>(0);
  const allCustomers = useMemo(() => {
    const seen = new Set<number>();
    const merged: TradeCustomer[] = [];
    for (const c of customers) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        merged.push(c);
      }
    }
    for (const c of unconvertedCustomers) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        merged.push(c);
      }
    }
    return merged;
  }, [customers, unconvertedCustomers]);
  const canManageTradeAll = Boolean(
    tradeAccess?.is_admin || tradeAccess?.is_manager || tradeAccess?.can_view_profit,
  );
  const canManageProcurementQuotes = Boolean(
    tradeAccess?.can_view_supplier_pricing || tradeAccess?.is_admin || tradeAccess?.is_manager,
  );
  const canSyncFreightPaste = Boolean(
    tradeAccess &&
      !readOnlyImpersonation &&
      (tradeAccess.is_admin ||
        tradeAccess.is_manager ||
        tradeAccess.can_view_profit ||
        tradeAccess.can_create_orders ||
        (tradeAccess.position_codes || []).some(
          (code) => code === "forwarder" || code === "logistics" || code === "sales",
        )),
  );
  const canViewBossPanel = Boolean(tradeAccess?.can_view_boss_panel);
  const canViewProcurementWorkbench = Boolean(
    tradeAccess &&
      (tradeAccess.can_view_all_orders ||
        (tradeAccess.can_view_supplier_pricing && !tradeAccess.can_view_customer_pricing)),
  );
  const [customerDeleteRequests, setCustomerDeleteRequests] = useState<
    TradeCustomerDeleteRequest[]
  >([]);
  const [orders, setOrders] = useState<TradeOrder[]>([]);
  const [suppliers, setSuppliers] = useState<TradeSupplier[]>([]);
  const [positions, setPositions] = useState<TradePosition[]>([]);
  const [settings, setSettings] = useState<TradeSettings>({
    payment_methods: ["T/T 电汇"],
    payment_record_permissions: [],
    pi_profile: defaultTradePIProfile(),
  });
  const modules = settings.modules || DEFAULT_TRADE_MODULES;
  const ownerVisibility = settings.owner_visibility || DEFAULT_OWNER_VISIBILITY;
  const settlementStartDay = modules.settlement_start_day || 1;
  const currentMonth = currentSettlementMonth(settlementStartDay);
  // null follows the current settlement cycle; "all" lists every month.
  const [monthChoice, setMonthChoice] = useState<string | null>(null);
  const orderMonth = monthChoice ?? currentMonth;
  const orderMonthRef = useRef(orderMonth);
  const [settlementMonths, setSettlementMonths] = useState<TradeSettlementMonth[]>([]);
  const [sheetImportOpen, setSheetImportOpen] = useState(false);
  const [freightPasteOpen, setFreightPasteOpen] = useState(false);
  const [ordoroConfigured, setOrdoroConfigured] = useState(false);
  const [ordoroImportOpen, setOrdoroImportOpen] = useState(false);
  const [ordoroAutoSyncOpen, setOrdoroAutoSyncOpen] = useState(false);
  const [procurementRefreshSignal, setProcurementRefreshSignal] = useState(0);
  const [quoteSheetLookupInitialQuery, setQuoteSheetLookupInitialQuery] = useState("");
  const procurementDefaultAppliedRef = useRef(false);
  const [syncingOrdersSheet, setSyncingOrdersSheet] = useState(false);
  const [ordoroLabelOrder, setOrdoroLabelOrder] = useState<TradeOrder | null>(null);
  const [companyPackingOrder, setCompanyPackingOrder] = useState<TradeOrder | null>(null);
  const [productLabelOrder, setProductLabelOrder] = useState<TradeOrder | null>(null);
  const [scanModalState, setScanModalState] = useState<{ open: boolean; initialCode?: string }>({ open: false });
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [batchPrintingLabels, setBatchPrintingLabels] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const importMenuRef = useRef<HTMLDivElement>(null);
  const [headerToolsMenuOpen, setHeaderToolsMenuOpen] = useState(false);
  const headerToolsMenuRef = useRef<HTMLDivElement>(null);
  const [detailMoreActionsOpen, setDetailMoreActionsOpen] = useState(false);
  const detailMoreActionsRef = useRef<HTMLDivElement>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const isPhone = useMediaQuery(MOBILE_QUERY);
  const [monthRateOpen, setMonthRateOpen] = useState(false);
  const [confirmedOrderOpen, setConfirmedOrderOpen] = useState(false);
  const [quoteSheetBindingsOpen, setQuoteSheetBindingsOpen] = useState(false);
  const [quoteBindingsVersion, setQuoteBindingsVersion] = useState(0);
  const [quoteSheetLookupOpen, setQuoteSheetLookupOpen] = useState(false);
  const [quotePickerTargetItem, setQuotePickerTargetItem] = useState<TradeOrderItem | null>(null);
  const [orderQuoteMatches, setOrderQuoteMatches] = useState<Record<string, TradeQuoteSheetBatchSummary>>({});
  const [orderQuoteBindingCount, setOrderQuoteBindingCount] = useState(0);
  const [loadingOrderQuoteMatches, setLoadingOrderQuoteMatches] = useState(false);
  const [syncingBulkQuotes, setSyncingBulkQuotes] = useState(false);
  const [trackingSettingsOpen, setTrackingSettingsOpen] = useState(false);
  const [domesticFreightEditing, setDomesticFreightEditing] = useState(false);
  const [domesticFreightDraft, setDomesticFreightDraft] = useState("");
  const [domesticFreightNoteDraft, setDomesticFreightNoteDraft] = useState("");
  const [savingDomesticFreight, setSavingDomesticFreight] = useState(false);
  const [switchingDeliveryScope, setSwitchingDeliveryScope] = useState(false);
  const [pricingOrder, setPricingOrder] = useState<{
    order: TradeOrder;
    convert: boolean;
    modeOverride?: "itemized" | "ordoro_bundled";
  } | null>(null);
  const [shortageItem, setShortageItem] = useState<TradeOrderItem | null>(null);
  const [creditModalCustomer, setCreditModalCustomer] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideInitialRole, setGuideInitialRole] = useState<TradeGuideRoleId | undefined>(undefined);
  const [savingModules, setSavingModules] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeView, setActiveView] = useState<TradeView>("orders");
  const [orderQuickFilter, setOrderQuickFilter] = useState<OrderQuickFilter>("all");
  const [tableDensity, setTableDensity] = useState<TableDensity>("comfortable");
  const [ordersViewMode, setOrdersViewMode] = useState<OrdersViewMode>("table");
  const updateOrdersViewMode = useCallback((next: OrdersViewMode) => {
    setOrdersViewMode(next);
    try {
      window.localStorage.setItem("yaerp:trade-orders-view-mode", next);
    } catch {
      // ignore
    }
  }, []);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("yaerp:trade-orders-view-mode");
      if (saved === "kanban" || saved === "table") setOrdersViewMode(saved);
    } catch {
      // ignore
    }
  }, []);
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<TradeStage | "all">("all");
  const [receivingSubFilter, setReceivingSubFilter] = useState<"all" | "incomplete" | "complete">("all");
  const [completedSubFilter, setCompletedSubFilter] = useState<"all" | "incomplete" | "complete">("all");
  const [supplementModalOrder, setSupplementModalOrder] = useState<TradeOrder | null>(null);
  const [showPackingCustomsFields, setShowPackingCustomsFields] = useState(false);
  const [showOnlyMine, setShowOnlyMine] = useState(false);
  const [ownerFilter, setOwnerFilter] = useState<number | "all">("all");
  const [customerFilter, setCustomerFilter] = useState<number | "all">("all");
  const [expandedOrderIds, setExpandedOrderIds] = useState<number[]>([]);
  const expandedOrderIdSet = useMemo(
    () => new Set(expandedOrderIds),
    [expandedOrderIds],
  );
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const toggleOrderExpanded = useCallback((orderId: number) => {
    setExpandedOrderIds((curr) =>
      curr.includes(orderId)
        ? curr.filter((id) => id !== orderId)
        : [...curr, orderId],
    );
  }, []);

  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] =
    useState<TradeCustomer | null>(null);
  const [updatingCustomerOwnerID, setUpdatingCustomerOwnerID] = useState<
    number | null
  >(null);
  const [customerMode, setCustomerMode] = useState<"manual" | "whatsapp">(
    "manual",
  );
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [customerDeleteTarget, setCustomerDeleteTarget] =
    useState<TradeCustomer | null>(null);
  const [customerDeleteReason, setCustomerDeleteReason] = useState("");
  const [deletingCustomer, setDeletingCustomer] = useState(false);
  const [sessionCreatedCustomerIDs, setSessionCreatedCustomerIDs] = useState<
    number[]
  >([]);
  const [lastCreatedCustomerID, setLastCreatedCustomerID] = useState<number>(0);
  const [customerDeleteApprovalsOpen, setCustomerDeleteApprovalsOpen] =
    useState(false);
  const [decidingCustomerDeleteID, setDecidingCustomerDeleteID] = useState<
    number | null
  >(null);
  const [whatsAppAccount, setWhatsAppAccount] =
    useState<WhatsAppAccount | null>(null);
  const [whatsAppChats, setWhatsAppChats] = useState<WhatsAppChat[]>([]);
  const [whatsAppLoading, setWhatsAppLoading] = useState(false);

  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderModalSubmitted, setOrderModalSubmitted] = useState(false);
  const orderModalRef = useRef<HTMLDivElement>(null);
  const [quotes, setQuotes] = useState<TradeOrder[]>([]);
  const [followupModalOrder, setFollowupModalOrder] = useState<TradeOrder | null>(null);
  const [convertModalOrder, setConvertModalOrder] = useState<TradeOrder | null>(null);
  const [orderDraft, setOrderDraft] = useState<OrderDraft>(() =>
    newOrderDraft(),
  );
  const [orderItems, setOrderItems] = useState<OrderItemDraft[]>([
    newOrderItem(),
  ]);
  const [savingOrder, setSavingOrder] = useState(false);
  const [contractImage,setContractImage] = useState<File | null>(null);
  const [contractSheets,setContractSheets] = useState<string[]>([]);
  const [sheetName,setSheetName] = useState("");
  const contractBook=useRef<import("xlsx").WorkBook | null>(null);
  const [readingContract,setReadingContract]=useState(false);
  const [paidContract,setPaidContract]=useState(true);
  const [aiImportOpen, setAIImportOpen] = useState(false);
  const [aiImportRawText, setAIImportRawText] = useState("");
  const [aiImportDraft, setAIImportDraft] =
    useState<AITradeOrderImportDraft | null>(null);
  const [aiImportAssistants, setAIImportAssistants] = useState<AIAssistant[]>(
    [],
  );
  const [aiImportAssistantID, setAIImportAssistantID] = useState<number | "">(
    "",
  );
  const [parsingAIImport, setParsingAIImport] = useState(false);
  const [applyingAIImport, setApplyingAIImport] = useState(false);
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [itemModalSubmitted, setItemModalSubmitted] = useState(false);
  const itemModalRef = useRef<HTMLDivElement>(null);
  const [additionalItems, setAdditionalItems] = useState<OrderItemDraft[]>([
    newOrderItem(),
  ]);
  const [savingItems, setSavingItems] = useState(false);

  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [supplierModalSubmitted, setSupplierModalSubmitted] = useState(false);
  const supplierModalRef = useRef<HTMLDivElement>(null);
  const [stageErrorHighlight, setStageErrorHighlight] = useState(false);
  const [supplierDraft, setSupplierDraft] = useState<SupplierDraft>(() =>
    newSupplierDraft(),
  );
  const [savingSupplier, setSavingSupplier] = useState(false);
  const [editingSupplierID, setEditingSupplierID] = useState<number | null>(
    null,
  );
  const [deletingSupplierID, setDeletingSupplierID] = useState<number | null>(
    null,
  );

  const [quoteModalOpen, setQuoteModalOpen] = useState(false);
  const [quoteDrafts, setQuoteDrafts] = useState<SupplierQuoteDraft[]>([]);
  const [editingSupplierQuoteID, setEditingSupplierQuoteID] = useState<
    number | null
  >(null);
  const [requoteParentQuote, setRequoteParentQuote] =
    useState<TradeSupplierQuote | null>(null);
  const [savingQuote, setSavingQuote] = useState(false);
  const [customerQuoteModalOpen, setCustomerQuoteModalOpen] = useState(false);
  const [customerQuoteSource, setCustomerQuoteSource] = useState<
    TradeCustomerQuoteRound | undefined
  >(undefined);
  const [customerQuoteEditing, setCustomerQuoteEditing] = useState<
    TradeCustomerQuoteRound | undefined
  >(undefined);
  const [savingCustomerQuote, setSavingCustomerQuote] = useState(false);
  const [customerQuoteStatusDraft, setCustomerQuoteStatusDraft] =
    useState<CustomerQuoteStatusDraft | null>(null);
  const [savingCustomerQuoteStatus, setSavingCustomerQuoteStatus] =
    useState(false);
  const [packingGroupsOpen, setPackingGroupsOpen] = useState(false);
  const [orderItemDeleteTarget, setOrderItemDeleteTarget] =
    useState<TradeOrderItem | null>(null);
  const [deletingOrderItem, setDeletingOrderItem] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  settingsOpenRef.current = settingsOpen;
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("modules");
  const [positionsDraft, setPositionsDraft] = useState<
    Record<string, number[]>
  >({});
  const [positionUserSearch, setPositionUserSearch] = useState("");
  const [paymentPermissionSearch, setPaymentPermissionSearch] = useState("");
  const [paymentRecordPermissionsDraft, setPaymentRecordPermissionsDraft] =
    useState<Record<number, TradePaymentRecordAccess>>({});
  const [paymentMethodsText, setPaymentMethodsText] = useState("");
  const [piProfileDraft, setPIProfileDraft] = useState<TradePIProfile>(
    defaultTradePIProfile,
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [uploadingPIBankImage, setUploadingPIBankImage] = useState(false);
  const piBankImageInputRef = useRef<HTMLInputElement>(null);

  const [detailOrder, setDetailOrder] = useState<TradeOrder | null>(null);
  const [detailViewStage, setDetailViewStage] = useState<
    Exclude<TradeStage, "cancelled">
  >("inquiry");
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailHydrated, setDetailHydrated] = useState(false);
  const [detailSyncing, setDetailSyncing] = useState(false);
  const [pendingDetailOrderId, setPendingDetailOrderId] = useState<number | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailCacheRef = useRef<TradeOrderDetailCache<TradeOrder>>(
    new TradeOrderDetailCache<TradeOrder>(25, 30_000),
  );
  const quoteMatchCacheRef = useRef<
    Map<string, { bindingCount: number; results: Record<string, TradeQuoteSheetBatchSummary> }>
  >(new Map());
  const usersLoadedRef = useRef(false);
  const lastOrdersRefreshAtRef = useRef(0);
  const lastLocalOrderMutationRef = useRef<{ id: number; at: number } | null>(null);
  const [flowing, setFlowing] = useState(false);
  const [completingAIImport, setCompletingAIImport] = useState(false);
  const [parcelDirty,setParcelDirty]=useState(false);
  const [forwarderDirty,setForwarderDirty]=useState(false);
  const [batchForwarderOpen,setBatchForwarderOpen]=useState(false);
  const [cancelOrderOpen,setCancelOrderOpen]=useState(false);
  const [cancelOrderReason,setCancelOrderReason]=useState("客户主动取消订单");
  const [cancellingOrder,setCancellingOrder]=useState(false);
  const [savingStage,setSavingStage]=useState(false);
  const stageQueue=useRef(Promise.resolve());
  const lastStageSave=useRef<TradeOrder|null>(null);
  const [advanceNote, setAdvanceNote] = useState("");
  const [inspectionItemID, setInspectionItemID] = useState<
    number | "" | null
  >(null);
  const [inspectionNote, setInspectionNote] = useState("");
  const [inspectionPhotoCategory, setInspectionPhotoCategory] = useState<"product" | "packing">("product");
  const [photoSheet, setPhotoSheet] = useState<{
    kind: "inspection" | "inquiry";
    itemID: number | null;
    photoCategory?: "product" | "packing";
  } | null>(null);
  const [uploadingInspection, setUploadingInspection] = useState(false);

  const [galleryPickerOpen, setGalleryPickerOpen] = useState(false);
  const [galleryImages, setGalleryImages] = useState<GalleryImage[]>([]);
  const [gallerySelectedIDs, setGallerySelectedIDs] = useState<number[]>([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [linkingGalleryImages, setLinkingGalleryImages] = useState(false);
  const [imageViewer, setImageViewer] = useState<TradeImageTarget | null>(null);
  const [inlineImageViewer, setInlineImageViewer] = useState<{
    order: TradeOrder;
    target: TradeImageTarget;
  } | null>(null);
  const [paymentQuoteID, setPaymentQuoteID] = useState<number | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<
    "unpaid" | "partial" | "paid"
  >("unpaid");
  const [paymentCurrency, setPaymentCurrency] = useState("");
  const [paidAmount, setPaidAmount] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const [uploadingPaymentProof, setUploadingPaymentProof] = useState(false);
  const [deletingPaymentProofID, setDeletingPaymentProofID] = useState<number | null>(null);
  const [profitSettingsOpen, setProfitSettingsOpen] = useState(false);
  const [profitSettingsDraft, setProfitSettingsDraft] =
    useState<ProfitSettingsDraft | null>(null);
  const [savingProfitSettings, setSavingProfitSettings] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TradeOrder | null>(null);
  const [deletingOrder, setDeletingOrder] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(false);
  const [returnToPurchaseOpen, setReturnToPurchaseOpen] = useState(false);
  const [returnToPurchaseReason, setReturnToPurchaseReason] = useState("");
  const [returningToPurchase, setReturningToPurchase] = useState(false);
  const [piModalOpen, setPIModalOpen] = useState(false);
  const [piDraft, setPIDraft] = useState<TradePIDraft | null>(null);
  const [piPreviewURL, setPIPreviewURL] = useState("");
  const [piSellerEditorOpen, setPISellerEditorOpen] = useState(false);
  const [piSellerDraft, setPISellerDraft] = useState<TradePISellerProfile>(() =>
    tradePISellerProfile(defaultTradePIProfile()),
  );
  const [savingPISeller, setSavingPISeller] = useState(false);
  const [uploadingPIQuoteBankImage, setUploadingPIQuoteBankImage] =
    useState(false);
  const piQuoteBankImageInputRef = useRef<HTMLInputElement>(null);
  const [piAction, setPIAction] = useState<
    "preview" | "download" | "send" | null
  >(null);
  const [customerOnlyCredit, setCustomerOnlyCredit] = useState(false);
  const [mobileStatsExpanded, setMobileStatsExpanded] = useState(false);
  const [mobileToolsSheetOpen, setMobileToolsSheetOpen] = useState<"import" | "tools" | null>(null);
  const [cardUploadingOrderId, setCardUploadingOrderId] = useState<number | null>(null);
  const cardPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const cardPhotoTargetRef = useRef<{ order: TradeOrder; item?: TradeOrderItem } | null>(null);

  const patchOrderInList = useCallback((updated: TradeOrder) => {
    detailCacheRef.current.invalidate(updated.id);
    setOrders((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
    setQuotes((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)));
  }, []);

  const refreshOrdersAndDashboard = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    lastOrdersRefreshAtRef.current = Date.now();
    try {
      const requestedMonth = orderMonthRef.current;
      const [dashboardRes, ordersRes, quotesRes, monthsRes] = await Promise.all([
        api.get<TradeDashboard>("/trade/dashboard"),
        api.get<TradeOrder[]>(tradeOrdersPath(requestedMonth)),
        api.get<TradeOrder[]>("/trade/orders?kind=quotes"),
        api.get<TradeSettlementMonth[]>("/trade/settlement-months"),
      ]);
      if (seq !== refreshSeqRef.current) return;
      if (dashboardRes.code === 0 && dashboardRes.data) setDashboard(dashboardRes.data);
      if (ordersRes.code === 0 && orderMonthRef.current === requestedMonth) setOrders(ordersRes.data || []);
      if (quotesRes.code === 0) setQuotes(quotesRes.data || []);
      if (monthsRes.code === 0 && monthsRes.data) setSettlementMonths(monthsRes.data);
    } catch {
      // non-fatal background sync
    }
  }, []);

  const loadData = useCallback(
    async (quiet = false) => {
      const seq = ++loadSeqRef.current;
      detailCacheRef.current.clear();
      lastOrdersRefreshAtRef.current = Date.now();
      if (quiet) setRefreshing(true);
      else setLoading(true);
      setError("");
      try {
        const requests = [
          api.get<TradeAccessProfile>("/trade/access"),
          api.get<TradeDashboard>("/trade/dashboard"),
          tradeAPI.listCustomers({ cooperation_stage: "cooperating" }),
          tradeAPI.listCustomers({ cooperation_stage: "unconverted" }),
          tradeAPI.listSalespersons().catch(() => ({ code: 0, message: "", data: [] as TradeSalespersonOption[] })),
          api.get<TradeOrder[]>(tradeOrdersPath(orderMonthRef.current)),
          api.get<TradeOrder[]>("/trade/orders?kind=quotes"),
          api.get<TradeSupplier[]>("/trade/suppliers"),
          api.get<TradePosition[]>("/trade/positions"),
          api.get<TradeSettings>("/trade/settings"),
          api.get<TradeCustomerDeleteRequest[]>(
            "/trade/customer-delete-requests?status=pending",
          ),
          api.get<TradeSettlementMonth[]>("/trade/settlement-months"),
        ] as const;
        const requestedMonth = orderMonthRef.current;
        const [
          accessResponse,
          dashboardResponse,
          customerResponse,
          unconvertedCustomerResponse,
          salespersonResponse,
          orderResponse,
          quotesResponse,
          supplierResponse,
          positionResponse,
          settingsResponse,
          customerDeleteResponse,
          monthsResponse,
        ] = await Promise.all(requests);
        if (seq !== loadSeqRef.current) return;
        const responses = [
          accessResponse,
          dashboardResponse,
          customerResponse,
          orderResponse,
          quotesResponse,
          supplierResponse,
          positionResponse,
          settingsResponse,
          customerDeleteResponse,
          monthsResponse,
        ];
        const failed = responses.find((response) => response.code !== 0);
        if (failed) throw new Error(failed.message || "加载外贸业务数据失败");
        setTradeAccess(accessResponse.data || null);
        setDashboard(dashboardResponse.data || null);
        setCustomers(customerResponse.data || []);
        if (unconvertedCustomerResponse.code === 0) {
          setUnconvertedCustomers(unconvertedCustomerResponse.data || []);
        }
        if (salespersonResponse.code === 0 && Array.isArray(salespersonResponse.data)) {
          setSalespersons(salespersonResponse.data);
        }
        // The month may have changed while loading; that switch loads its own list.
        if (orderMonthRef.current === requestedMonth)
          setOrders(orderResponse.data || []);
        setQuotes(quotesResponse.data || []);
        setSettlementMonths(monthsResponse.data || []);
        setSuppliers(supplierResponse.data || []);
        setPositions(positionResponse.data || []);
        setCustomerDeleteRequests(customerDeleteResponse.data || []);
        const loadedSettings = settingsResponse.data || {
          payment_methods: ["T/T 电汇"],
          payment_record_permissions: [],
          pi_profile: defaultTradePIProfile(),
        };
        loadedSettings.pi_profile = {
          ...defaultTradePIProfile(),
          ...(loadedSettings.pi_profile || {}),
        };
        loadedSettings.payment_record_permissions =
          loadedSettings.payment_record_permissions || [];
        quotationEnabledRef.current = loadedSettings.modules?.quotation !== false;
        setSettings(loadedSettings);
        if (!settingsOpenRef.current) {
          setPaymentMethodsText(
            (loadedSettings.payment_methods || []).join("\n"),
          );
          setPIProfileDraft(loadedSettings.pi_profile);
          const configuredPaymentPermissions = Object.fromEntries(
            loadedSettings.payment_record_permissions.map((permission) => [
              permission.user_id,
              permission.access,
            ]),
          ) as Record<number, TradePaymentRecordAccess>;
          setPaymentRecordPermissionsDraft(configuredPaymentPermissions);
          setPositionsDraft(
            Object.fromEntries(
              (positionResponse.data || []).map((position) => [
                position.code,
                position.members.map((member) => member.user_id),
              ]),
            ),
          );
        }
        if (adminMode && (!quiet || !usersLoadedRef.current)) {
          const userResponse = await api.get<PageData<User>>("/users?page=1&size=1000");
          if (seq !== loadSeqRef.current) return;
          if (userResponse.code === 0) {
            usersLoadedRef.current = true;
            const availableUsers = (userResponse.data?.list || []).filter(
              (user) => user.status === 1,
            );
            setUsers(availableUsers);
            if (!settingsOpenRef.current) {
              setPaymentRecordPermissionsDraft((current) => {
                const next: Record<number, TradePaymentRecordAccess> = {};
                availableUsers.forEach((user) => {
                  next[user.id] =
                    current[user.id] ??
                    defaultPaymentRecordAccess(
                      user.id,
                      positionResponse.data || [],
                    );
                });
                return next;
              });
            }
          }
        }
      } catch (loadError) {
        if (seq !== loadSeqRef.current) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "加载外贸业务数据失败",
        );
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [adminMode],
  );

  const detailSeqRef = useRef(0);
  const prefetchInFlightRef = useRef<Map<number, Promise<TradeOrder | null>>>(new Map());
  const openOrderByIDRef = useRef<(orderID: number) => Promise<void>>(async () => {});

  const loadOrderDetail = useCallback(
    async (orderID: number, showLoader = true, silentIfMissing = false): Promise<TradeOrder | null> => {
      const seq = ++detailSeqRef.current;
      if (showLoader) {
        detailAbortRef.current?.abort();
      }
      const controller = new AbortController();
      if (showLoader) {
        detailAbortRef.current = controller;
        setDetailLoading(true);
      }
      setDetailSyncing(true);
      try {
        let loadedOrder: TradeOrder | null = null;
        const inflightPrefetch = prefetchInFlightRef.current.get(orderID);
        if (inflightPrefetch) {
          loadedOrder = await inflightPrefetch;
          if (seq !== detailSeqRef.current || controller.signal.aborted) return null;
        }
        if (!loadedOrder) {
          const response = await api.get<TradeOrder>(`/trade/orders/${orderID}`, {
            signal: controller.signal,
          });
          if (seq !== detailSeqRef.current) return null;
          if (response.code !== 0 || !response.data) {
            if (silentIfMissing) {
              setDetailOrder(null);
              setPendingDetailOrderId(null);
              setDetailHydrated(false);
              detailOrderIDRef.current = null;
              const saved = readTradeWorkspaceState() || {};
              window.localStorage.setItem(
                TRADE_STATE_KEY,
                JSON.stringify({ ...saved, detailOrderId: undefined }),
              );
              return null;
            }
            throw new Error(response.message || "加载业务单详情失败");
          }
          loadedOrder = response.data;
        }
        const isSwitchingOrder = detailOrderIDRef.current !== loadedOrder.id;
        setDetailOrder(loadedOrder);
        setDetailHydrated(true);
        setPendingDetailOrderId(null);
        // Only reset the viewed stage tab when opening a different order so background
        // WebSocket refreshes never yank the user away from the tab they are inspecting.
        if (isSwitchingOrder || showLoader) {
          setDetailViewStage(safeDetailViewStage(loadedOrder.stage));
        }
        detailOrderIDRef.current = loadedOrder.id;
        setInspectionItemID((current) =>
          resolveInspectionItemID(loadedOrder!, current),
        );
        patchOrderInList(loadedOrder);
        detailCacheRef.current.set(loadedOrder.id, loadedOrder);
        return loadedOrder;
      } catch (detailError) {
        if (
          seq !== detailSeqRef.current ||
          (detailError instanceof DOMException && detailError.name === "AbortError")
        ) {
          return null;
        }
        setDetailOrder(null);
        setPendingDetailOrderId(null);
        setDetailHydrated(false);
        detailOrderIDRef.current = null;
        setError(
          detailError instanceof Error
            ? detailError.message
            : "加载业务单详情失败",
        );
        return null;
      } finally {
        if (seq === detailSeqRef.current) {
          setDetailSyncing(false);
          if (showLoader) setDetailLoading(false);
          if (detailAbortRef.current === controller) {
            detailAbortRef.current = null;
          }
        }
      }
    },
    [patchOrderInList],
  );

  useEffect(() => {
    return () => {
      detailAbortRef.current?.abort();
    };
  }, []);

  const prefetchOrderDetail = useCallback((orderID: number) => {
    if (!orderID || detailCacheRef.current.get(orderID) || prefetchInFlightRef.current.has(orderID)) return;
    const promise = api
      .get<TradeOrder>(`/trade/orders/${orderID}`)
      .then((res) => {
        if (res.code === 0 && res.data) {
          detailCacheRef.current.set(res.data.id, res.data);
          return res.data;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        if (prefetchInFlightRef.current.get(orderID) === promise) {
          prefetchInFlightRef.current.delete(orderID);
        }
      });
    prefetchInFlightRef.current.set(orderID, promise);
  }, []);

  useEffect(() => {
    const saved = readTradeWorkspaceState();
    const initParams = new URLSearchParams(window.location.search);
    const queryView = initParams.get("view");
    const queryStage = parseTradeStageQueryParam(initParams.get("stage"));
    if (queryStage) {
      setActiveView("orders");
      setStageFilter(queryStage);
      setReceivingSubFilter("all");
      setCompletedSubFilter("all");
    } else {
      if (saved?.activeView && !queryView) setActiveView(saved.activeView);
      if (saved?.stageFilter) setStageFilter(saved.stageFilter);
    }
    if (typeof saved?.search === "string") setSearch(saved.search);
    if (typeof saved?.showOnlyMine === "boolean")
      setShowOnlyMine(saved.showOnlyMine);
    if (saved?.ownerFilter) setOwnerFilter(saved.ownerFilter);
    if (saved?.customerFilter) setCustomerFilter(saved.customerFilter);
    if (saved?.monthChoice && saved.monthChosenIn === calendarMonthKey()) {
      setMonthChoice(saved.monthChoice);
      orderMonthRef.current = saved.monthChoice;
    }
    if (typeof saved?.scrollY === "number" && saved.scrollY > 0) {
      listScrollYRef.current = Math.round(saved.scrollY);
    }
    const querySearch = initParams.get("search")?.trim();
    if (querySearch) {
      setSearch(querySearch);
    }
    const rawQueryOrderID = initParams.get("orderId") || initParams.get("order");
    const queryOrderID = Number(rawQueryOrderID);
    const restoredOrderID =
      Number.isInteger(queryOrderID) && queryOrderID > 0
        ? queryOrderID
        : saved?.detailOrderId;
    if (restoredOrderID) detailOrderIDRef.current = restoredOrderID;
    if (rawQueryOrderID) {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("orderId");
      cleanUrl.searchParams.delete("order");
      window.history.replaceState({}, "", cleanUrl.toString());
    }
    restoredRef.current = true;
    setWorkspaceRestored(true);
  }, []);

  // Respond to live deep-link query changes (e.g. App scanner ?search= or order push ?order=)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleLiveQuery = () => {
      const params = new URLSearchParams(window.location.search);
      const qStage = parseTradeStageQueryParam(params.get("stage"));
      if (qStage) {
        setActiveView("orders");
        setStageFilter(qStage);
        setReceivingSubFilter("all");
        setCompletedSubFilter("all");
      }
      const qSearch = params.get("search")?.trim();
      if (qSearch) {
        setSearch(qSearch);
        setActiveView("orders");
      }
      const rawQOrderID = params.get("orderId") || params.get("order");
      const qOrderID = Number(rawQOrderID);
      if (Number.isInteger(qOrderID) && qOrderID > 0) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("orderId");
        cleanUrl.searchParams.delete("order");
        window.history.replaceState({}, "", cleanUrl.toString());
        void openOrderByIDRef.current(qOrderID);
      }
    };
    window.addEventListener(URL_QUERY_CHANGED_EVENT, handleLiveQuery);
    return () => window.removeEventListener(URL_QUERY_CHANGED_EVENT, handleLiveQuery);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (orderMonthRef.current === orderMonth) return;
    orderMonthRef.current = orderMonth;
    let cancelled = false;
    setRefreshing(true);
    void api
      .get<TradeOrder[]>(tradeOrdersPath(orderMonth))
      .then((response) => {
        if (cancelled || orderMonthRef.current !== orderMonth) return;
        if (response.code !== 0) {
          setError(response.message || "加载业务单失败");
          return;
        }
        setOrders(response.data || []);
      })
      .finally(() => {
        if (!cancelled) setRefreshing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderMonth]);

  // Prune batch-selected order IDs whenever the visible order list reloads or month switches.
  useEffect(() => {
    setSelectedOrderIds((prev) => {
      if (prev.length === 0) return prev;
      const valid = new Set(orders.map((o) => o.id));
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [orders]);

  // Quick action from the global command palette: open the new-inquiry modal.
  // The request may arrive before this page mounts, so it is also persisted.
  useEffect(() => {
    try {
      if (
        window.sessionStorage.getItem("yaerp:pending-create-trade-order") ===
        "1"
      ) {
        pendingOrderRef.current = true;
        window.sessionStorage.removeItem("yaerp:pending-create-trade-order");
      }
    } catch {
      // Ignore storage failures.
    }

    const handleCreateRequest = () => {
      pendingOrderRef.current = true;
      try {
        window.sessionStorage.removeItem("yaerp:pending-create-trade-order");
      } catch {
        // Ignore storage failures.
      }
    };

    window.addEventListener("yaerp:create-trade-order", handleCreateRequest);
    return () =>
      window.removeEventListener(
        "yaerp:create-trade-order",
        handleCreateRequest,
      );
  }, []);

  useEffect(
    () => () => {
      if (piPreviewURL) window.URL.revokeObjectURL(piPreviewURL);
    },
    [piPreviewURL],
  );

  useEffect(() => {
    try {
      const savedDensity = window.localStorage.getItem("yaerp:trade-table-density");
      if (savedDensity === "compact" || savedDensity === "comfortable") {
        setTableDensity(savedDensity);
      }
    } catch {
      // ignore
    }
  }, []);

  const updateTableDensity = useCallback((next: TableDensity) => {
    setTableDensity(next);
    try {
      window.localStorage.setItem("yaerp:trade-table-density", next);
    } catch {
      // ignore
    }
  }, []);

  // Sync sub-module view & quick actions with URL query (?view=...&action=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncUrlParams = () => {
      const params = new URLSearchParams(window.location.search);
      const viewParam = params.get("view");
      if (
        viewParam === "orders" ||
        viewParam === "procurement" ||
        viewParam === "quotes" ||
        viewParam === "products" ||
        viewParam === "customers" ||
        viewParam === "suppliers" ||
        viewParam === "boss"
      ) {
        setActiveView(viewParam);
      }
      const stageParam = parseTradeStageQueryParam(params.get("stage"));
      if (stageParam) {
        setActiveView("orders");
        setStageFilter(stageParam);
        setReceivingSubFilter("all");
        setCompletedSubFilter("all");
      }
      const actionParam = params.get("action");
      if (actionParam === "new-deal") {
        setConfirmedOrderOpen(true);
      } else if (actionParam === "new-quote") {
        setOrderModalOpen(true);
      } else if (actionParam === "ordoro-import") {
        setOrdoroImportOpen(true);
      } else if (actionParam === "sheet-import") {
        setSheetImportOpen(true);
      }
      const tourParam = params.get("tour");
      const tourRoleParam = params.get("role") as TradeGuideRoleId | null;
      const validTourRoles: TradeGuideRoleId[] = [
        "boss",
        "sales",
        "buyer",
        "receiving",
        "inspection",
        "packing",
        "shipment",
      ];
      if (tourParam === "1" || (tourParam && validTourRoles.includes(tourParam as TradeGuideRoleId))) {
        const resolvedRole =
          tourParam !== "1" && validTourRoles.includes(tourParam as TradeGuideRoleId)
            ? (tourParam as TradeGuideRoleId)
            : tourRoleParam && validTourRoles.includes(tourRoleParam)
              ? tourRoleParam
              : undefined;
        if (resolvedRole) {
          setGuideInitialRole(resolvedRole);
        }
        setGuideOpen(true);
      }
      if (actionParam || tourParam) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("action");
        cleanUrl.searchParams.delete("tour");
        cleanUrl.searchParams.delete("role");
        window.history.replaceState({}, "", cleanUrl.toString());
      }
    };
    syncUrlParams();
    window.addEventListener("popstate", syncUrlParams);
    window.addEventListener(URL_QUERY_CHANGED_EVENT, syncUrlParams);
    return () => {
      window.removeEventListener("popstate", syncUrlParams);
      window.removeEventListener(URL_QUERY_CHANGED_EVENT, syncUrlParams);
    };
  }, []);

  const switchTradeView = useCallback((next: TradeView) => {
    setActiveView(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("view", next);
      url.searchParams.delete("stage");
      window.history.replaceState({}, "", url.toString());
      window.dispatchEvent(new Event(URL_QUERY_CHANGED_EVENT));
    }
  }, []);

  useEffect(() => {
    if (!tradeAccess) return;
    if (
      !procurementDefaultAppliedRef.current &&
      tradeAccess.is_procurement_only &&
      typeof window !== "undefined"
    ) {
      procurementDefaultAppliedRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const saved = readTradeWorkspaceState();
      if (!params.get("view") && !params.get("order") && !params.get("orderId") && !detailOrderIDRef.current && !saved?.activeView) {
        setActiveView("procurement");
        return;
      }
    }
    if (activeView === "procurement" && !canViewProcurementWorkbench)
      setActiveView("orders");
    if (activeView === "customers" && !tradeAccess.can_view_customers)
      setActiveView("orders");
    if (activeView === "suppliers" && !tradeAccess.can_view_suppliers)
      setActiveView("orders");
    if (activeView === "boss" && !canViewBossPanel)
      setActiveView("orders");
  }, [activeView, canViewBossPanel, canViewProcurementWorkbench, tradeAccess]);

  useEffect(() => {
    if (loading || !restoredRef.current || initialRestoredRef.current) return;
    initialRestoredRef.current = true;
    const orderID = detailOrderIDRef.current;
    if (orderID) void loadOrderDetail(orderID, true, true);
    const savedScrollY = listScrollYRef.current;
    if (typeof savedScrollY === "number" && savedScrollY > 0) {
      requestAnimationFrame(() => {
        window.scrollTo({
          top: savedScrollY,
          behavior: "instant" as ScrollBehavior,
        });
      });
    }
  }, [loadOrderDetail, loading]);

  const workspacePersistRef = useRef({
    activeView,
    search,
    stageFilter,
    showOnlyMine,
    ownerFilter,
    customerFilter,
    monthChoice,
    workspaceRestored,
  });
  workspacePersistRef.current = {
    activeView,
    search,
    stageFilter,
    showOnlyMine,
    ownerFilter,
    customerFilter,
    monthChoice,
    workspaceRestored,
  };

  const persistWorkspaceState = useCallback(() => {
    const snap = workspacePersistRef.current;
    if (!restoredRef.current || !snap.workspaceRestored) return;
    const effectiveScrollY =
      !initialRestoredRef.current || detailOrderIDRef.current
        ? (listScrollYRef.current ?? Math.round(window.scrollY))
        : Math.round(window.scrollY);
    try {
      window.localStorage.setItem(
        TRADE_STATE_KEY,
        JSON.stringify({
          activeView: snap.activeView,
          search: snap.search,
          stageFilter: snap.stageFilter,
          showOnlyMine: snap.showOnlyMine,
          ownerFilter: snap.ownerFilter,
          customerFilter: snap.customerFilter,
          monthChoice: snap.monthChoice,
          monthChosenIn: calendarMonthKey(),
          detailOrderId: detailOrderIDRef.current || undefined,
          scrollY: effectiveScrollY,
        }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    if (!workspaceRestored) return;
    const timer = window.setTimeout(() => {
      persistWorkspaceState();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    activeView,
    customerFilter,
    monthChoice,
    ownerFilter,
    persistWorkspaceState,
    search,
    showOnlyMine,
    stageFilter,
    workspaceRestored,
  ]);

  useEffect(() => {
    if (!workspaceRestored) return;
    const handleScroll = () => {
      if (!initialRestoredRef.current || detailOrderIDRef.current) return;
      listScrollYRef.current = Math.round(window.scrollY);
      if (scrollPersistTimerRef.current) {
        clearTimeout(scrollPersistTimerRef.current);
      }
      scrollPersistTimerRef.current = setTimeout(() => {
        scrollPersistTimerRef.current = null;
        persistWorkspaceState();
      }, 180);
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (scrollPersistTimerRef.current) {
        clearTimeout(scrollPersistTimerRef.current);
        scrollPersistTimerRef.current = null;
      }
    };
  }, [persistWorkspaceState, workspaceRestored]);

  useEffect(() => {
    window.addEventListener("pagehide", persistWorkspaceState);
    return () => window.removeEventListener("pagehide", persistWorkspaceState);
  }, [persistWorkspaceState]);

  useEffect(() => {
    wsClient.connect();
    let pendingDetailOrderId: number | null = null;
    const unsubscribe = wsClient.on("trade_order_updated", (message) => {
      if (message.orderId) {
        detailCacheRef.current.invalidate(message.orderId);
      } else {
        detailCacheRef.current.clear();
      }
      if (message.orderId && detailOrderIDRef.current === message.orderId) {
        pendingDetailOrderId = message.orderId;
      }
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
      realtimeTimerRef.current = setTimeout(() => {
        const detailToRefresh = pendingDetailOrderId;
        pendingDetailOrderId = null;
        const now = Date.now();
        // Skip duplicate burst when this same tab just refreshed orders within 800ms
        // after its own mutation (prevents HTTP/1.1 6-connection pool starvation).
        if (now - lastOrdersRefreshAtRef.current >= 800) {
          void refreshOrdersAndDashboard();
        }
        setProcurementRefreshSignal((n) => n + 1);
        const recentLocalMutation = lastLocalOrderMutationRef.current;
        const isSelfEcho = Boolean(
          detailToRefresh &&
            recentLocalMutation &&
            recentLocalMutation.id === detailToRefresh &&
            now - recentLocalMutation.at < 1500,
        );
        if (detailToRefresh && detailOrderIDRef.current === detailToRefresh && !isSelfEcho) {
          void loadOrderDetail(detailToRefresh, false);
        }
      }, 180);
    });
    return () => {
      unsubscribe();
      if (realtimeTimerRef.current) clearTimeout(realtimeTimerRef.current);
    };
  }, [refreshOrdersAndDashboard, loadOrderDetail]);

  const loadWhatsApp = useCallback(async () => {
    setWhatsAppLoading(true);
    setError("");
    try {
      const accountResponse =
        await api.get<WhatsAppAccount>("/whatsapp/account");
      const account =
        accountResponse.code === 0 ? accountResponse.data || null : null;
      setWhatsAppAccount(account);
      if (account?.status !== "ready") {
        setWhatsAppChats([]);
        return;
      }
      const chatsResponse = await api.get<WhatsAppChat[]>("/whatsapp/chats");
      if (chatsResponse.code !== 0)
        throw new Error(chatsResponse.message || "读取 WhatsApp 会话失败");
      setWhatsAppChats(
        (chatsResponse.data || []).filter((chat) => !chat.isGroup),
      );
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "读取 WhatsApp 会话失败",
      );
    } finally {
      setWhatsAppLoading(false);
    }
  }, []);

  const handleSearchChange = useCallback(
    (nextValue: string, forceOrderClear = false) => {
      setSearch(nextValue);
      if ((activeView === "orders" || forceOrderClear) && nextValue.trim().length > 0) {
        // Automatically clear stage, quick-view, owner, customer, and "mine"
        // filters while strictly preserving the chosen settlement month.
        setStageFilter("all");
        setOrderQuickFilter("all");
        setOwnerFilter("all");
        setCustomerFilter("all");
        setShowOnlyMine(false);
      }
    },
    [activeView],
  );

  const baseScopedOrders = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (showOnlyMine && profile?.id && order.owner_id !== profile.id)
        return false;
      if (ownerFilter !== "all" && order.owner_id !== ownerFilter) return false;
      if (customerFilter !== "all" && order.customer_id !== customerFilter)
        return false;
      const effectivelyCancelled = isOrderEffectivelyCancelled(order);
      const hasOrdoro = isOrdoroOrder(order);
      if (orderQuickFilter === "actionable" && (!order.can_operate_stage || effectivelyCancelled))
        return false;
      if (orderQuickFilter === "forwarder_pending") {
        const fwStatus = normalizeForwarderStatus(order.forwarder_status);
        if (effectivelyCancelled || order.stage !== "forwarder" || fwStatus !== "待发货代") return false;
      }
      if (orderQuickFilter === "forwarder_shanghai") {
        if (!(order.forwarder_hub || "").includes("上海")) return false;
      }
      if (orderQuickFilter === "forwarder_ningbo") {
        if (!(order.forwarder_hub || "").includes("宁波")) return false;
      }
      if (
        orderQuickFilter === "urgent" &&
        order.priority !== "urgent" &&
        order.priority !== "high"
      )
        return false;
      if (orderQuickFilter === "ordoro_linked" && !hasOrdoro) return false;
      if (orderQuickFilter === "ordoro_unlinked" && hasOrdoro) return false;
      if (
        orderQuickFilter === "missing_rate" &&
        !(
          order.stage !== "cancelled" &&
          Boolean(order.deal_date) &&
          (order.currency || "USD").toUpperCase() !== "CNY" &&
          !(order.quote_exchange_rate_cny > 0)
        )
      )
        return false;
      if (!keyword) return true;
      const baseMatched = [
        order.order_no,
        order.title,
        order.customer_name,
        order.customer_company,
        order.destination_country,
        order.destination_port,
        order.owner_name,
        order.sku_preview,
        order.shipping_address,
        order.ordoro_order_number,
        order.forwarder_hub,
        order.forwarder_name,
        order.forwarder_status,
        order.domestic_carrier,
        order.domestic_tracking_no,
        order.shipping_carrier,
        order.shipping_tracking_no,
      ].some((value) => value?.toLowerCase().includes(keyword));
      if (baseMatched) return true;
      return (order.items || []).some((item) =>
        [
          item.sku,
          item.product_name,
          item.specification,
          item.description,
          item.supplier_name,
        ].some((value) => value?.toLowerCase().includes(keyword)),
      );
    });
  }, [
    customerFilter,
    orderQuickFilter,
    orders,
    ownerFilter,
    profile?.id,
    search,
    showOnlyMine,
  ]);

  const filteredOrders = useMemo(() => {
    return baseScopedOrders.filter((order) => {
      const effectivelyCancelled = isOrderEffectivelyCancelled(order);
      const effectiveStage: TradeStage = effectivelyCancelled ? "cancelled" : order.stage;
      if (stageFilter !== "all" && effectiveStage !== stageFilter) return false;
      if (stageFilter === "receiving" && receivingSubFilter !== "all") {
        if (order.access?.can_view_receiving === false) return false;
        const prog = getOrderReceivingProgress(order);
        if (prog.state === "empty") return false;
        if (receivingSubFilter === "incomplete" && prog.state === "complete") return false;
        if (receivingSubFilter === "complete" && prog.state !== "complete") return false;
      }
      if (stageFilter === "completed" && completedSubFilter !== "all") {
        const incomplete = isCompletedOrderIncomplete(order);
        if (completedSubFilter === "incomplete" && !incomplete) return false;
        if (completedSubFilter === "complete" && incomplete) return false;
      }
      return true;
    });
  }, [
    baseScopedOrders,
    completedSubFilter,
    receivingSubFilter,
    stageFilter,
  ]);

  const selectedOrderIdSet = useMemo(() => new Set(selectedOrderIds), [selectedOrderIds]);

  const receivingStageStats = useMemo(() => {
    let total = 0;
    let incomplete = 0;
    let complete = 0;
    for (const order of baseScopedOrders) {
      if (
        isOrderEffectivelyCancelled(order) ||
        order.stage !== "receiving" ||
        order.access?.can_view_receiving === false
      ) {
        continue;
      }
      const prog = getOrderReceivingProgress(order);
      if (prog.state === "empty") continue;
      total += 1;
      if (prog.state === "complete") complete += 1;
      else incomplete += 1;
    }
    return { total, incomplete, complete };
  }, [baseScopedOrders]);

  const completedProfitStats = useMemo(() => {
    let total = 0;
    let incomplete = 0;
    let complete = 0;
    let missingFreight = 0;
    let missingPurchase = 0;
    let missingRate = 0;
    let missingSales = 0;
    for (const order of baseScopedOrders) {
      if (isOrderEffectivelyCancelled(order) || order.stage !== "completed") continue;
      total += 1;
      const missing = getOrderProfitMissingFields(order);
      if (missing.length === 0) {
        complete += 1;
        continue;
      }
      incomplete += 1;
      if (missing.some((m) => m.code === "actual_freight" || m.code === "actual_freight_rate")) missingFreight += 1;
      if (missing.some((m) => m.code === "purchase_price" || m.code === "cost_rate")) missingPurchase += 1;
      if (missing.some((m) => m.code === "exchange_rate")) missingRate += 1;
      if (missing.some((m) => m.code === "sales_price" || m.code === "quoted_freight")) missingSales += 1;
    }
    return { total, incomplete, complete, missingFreight, missingPurchase, missingRate, missingSales };
  }, [baseScopedOrders]);

  const quickFilterCounts = useMemo(() => {
    let actionable = 0;
    let forwarderPending = 0;
    let forwarderShanghai = 0;
    let forwarderNingbo = 0;
    let urgent = 0;
    let ordoroLinked = 0;
    let ordoroUnlinked = 0;
    let missingRate = 0;
    orders.forEach((order) => {
      const effectivelyCancelled = isOrderEffectivelyCancelled(order);
      if (order.can_operate_stage && !effectivelyCancelled) actionable += 1;
      if (
        !effectivelyCancelled &&
        order.stage === "forwarder" &&
        normalizeForwarderStatus(order.forwarder_status) === "待发货代"
      ) {
        forwarderPending += 1;
      }
      if ((order.forwarder_hub || "").includes("上海")) forwarderShanghai += 1;
      if ((order.forwarder_hub || "").includes("宁波")) forwarderNingbo += 1;
      if (order.priority === "urgent" || order.priority === "high") urgent += 1;
      const hasOrdoro = isOrdoroOrder(order);
      if (hasOrdoro) ordoroLinked += 1;
      else ordoroUnlinked += 1;
      if (
        order.stage !== "cancelled" &&
        Boolean(order.deal_date) &&
        (order.currency || "USD").toUpperCase() !== "CNY" &&
        !(order.quote_exchange_rate_cny > 0)
      ) {
        missingRate += 1;
      }
    });
    return {
      actionable,
      forwarderPending,
      forwarderShanghai,
      forwarderNingbo,
      urgent,
      ordoroLinked,
      ordoroUnlinked,
      missingRate,
    };
  }, [orders]);

  const exportOrdersCsv = useCallback((rows: TradeOrder[], filenamePrefix: string) => {
    const csvContent = buildRoleAwareOrdersCsv({
      rows,
      stageLabel: (stage) => stageDefinition(stage)?.label || stage,
      formatDestination: formatTradeDestination,
      formatDealDate: formatDealDay,
      canViewCustomerIdentity: tradeAccess?.can_view_customers !== false,
      canViewCustomerPricing: tradeAccess?.can_view_customer_pricing !== false,
    });
    const blob = new Blob([csvContent], {
      type: "text/csv;charset=utf-8",
    });
    triggerTradeDownload(
      blob,
      `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }, [tradeAccess?.can_view_customer_pricing, tradeAccess?.can_view_customers]);

  const latestActiveSettlementMonth = useMemo(() => {
    const candidates = settlementMonths
      .filter((m) => m.orders > 0 && m.month !== orderMonth)
      .sort((a, b) => b.month.localeCompare(a.month));
    if (candidates.length === 0) return null;
    return {
      month: candidates[0].month,
      label: formatSettlementMonth(candidates[0].month),
      count: candidates[0].orders,
    };
  }, [orderMonth, settlementMonths]);

  const totalOrdersAcrossMonths = useMemo(
    () => settlementMonths.reduce((sum, item) => sum + (item.orders || 0), 0),
    [settlementMonths],
  );

  const orderStageCounts = useMemo(() => {
    const counts: Partial<Record<TradeStage, number>> = {};
    baseScopedOrders.forEach((order) => {
      const effectiveStage: TradeStage = isOrderEffectivelyCancelled(order)
        ? "cancelled"
        : order.stage;
      counts[effectiveStage] = (counts[effectiveStage] || 0) + 1;
    });
    return counts;
  }, [baseScopedOrders]);

  const inProgressOrdersCount = useMemo(
    () =>
      baseScopedOrders.filter(
        (order) =>
          !isOrderEffectivelyCancelled(order) && order.stage !== "completed",
      ).length,
    [baseScopedOrders],
  );

  // Deals of the listed month as filtered on screen: goods and amounts per
  // currency, the CNY total at each order's rate, and orders still lacking one.
  const monthSummary = useMemo(() => {
    const goods = new Map<string, number>();
    const totals = new Map<string, number>();
    let deals = 0;
    let cny = 0;
    let missingRate = 0;
    filteredOrders.forEach((order) => {
      if (order.stage === "cancelled" || !order.deal_date) return;
      deals += 1;
      const currency = order.currency || "USD";
      goods.set(currency, (goods.get(currency) || 0) + (order.quoted_goods_amount || 0));
      totals.set(currency, (totals.get(currency) || 0) + (order.total_amount || 0));
      if (currency === "CNY") cny += order.total_amount || 0;
      else if (order.quote_exchange_rate_cny > 0)
        cny += (order.total_amount || 0) * order.quote_exchange_rate_cny;
      else missingRate += 1;
    });
    return { deals, goods, totals, cny, missingRate };
  }, [filteredOrders]);

  const monthOptions = useMemo(() => {
    const counts = new Map(settlementMonths.map((item) => [item.month, item.orders]));
    [currentMonth, orderMonth].forEach((month) => {
      if (month !== "all" && !counts.has(month)) counts.set(month, 0);
    });
    return Array.from(counts, ([month, count]) => ({ month, count })).sort((left, right) =>
      right.month.localeCompare(left.month),
    );
  }, [currentMonth, orderMonth, settlementMonths]);

  const chooseMonth = useCallback(
    (month: string) => setMonthChoice(month === currentMonth ? null : month),
    [currentMonth],
  );

  // Re-checked when the settings close, where admins open Ordoro for staff.
  useEffect(() => {
    if (!tradeAccess?.can_create_orders || settingsOpen) return;
    let cancelled = false;
    void api
      .get<TradeOrdoroStatus>("/trade/ordoro/status")
      .then((response) => {
        if (!cancelled) setOrdoroConfigured(Boolean(response.data?.configured));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [tradeAccess?.can_create_orders, settingsOpen]);

  const orderOwners = useMemo(() => {
    const byID = new Map<number, string>();
    orders.forEach((order) => {
      if (order.owner_id > 0) byID.set(order.owner_id, order.owner_name);
    });
    return Array.from(byID, ([id, name]) => ({ id, name })).sort(
      (left, right) => left.name.localeCompare(right.name, "zh-CN"),
    );
  }, [orders]);

  const pendingCustomerDeleteByCustomer = useMemo(
    () =>
      new Map(
        customerDeleteRequests
          .filter((request) => request.status === "pending")
          .map((request) => [request.customer_id, request]),
      ),
    [customerDeleteRequests],
  );

  const activeCustomerPoolList = useMemo(
    () => (customerPoolTab === "unconverted" ? unconvertedCustomers : customers),
    [customerPoolTab, customers, unconvertedCustomers],
  );

  const filteredCustomers = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return activeCustomerPoolList.filter((customer) => {
      if (showOnlyMine && profile?.id && customer.owner_id !== profile.id)
        return false;
      if (customerOwnerFilter > 0 && customer.owner_id !== customerOwnerFilter)
        return false;
      if (
        customerPoolTab === "cooperating" &&
        customerOnlyCredit &&
        !(customer.credit_balances && customer.credit_balances.some((cb) => cb.balance > 0))
      )
        return false;
      if (!keyword) return true;
      return [
        customer.customer_code,
        customer.name,
        customer.company_name,
        customer.contact_name,
        customer.email,
        customer.phone,
        customer.country,
        customer.owner_name,
      ].some((value) => value?.toLowerCase().includes(keyword));
    });
  }, [
    activeCustomerPoolList,
    customerOnlyCredit,
    customerOwnerFilter,
    customerPoolTab,
    profile?.id,
    search,
    showOnlyMine,
  ]);

  const filteredSuppliers = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    return suppliers.filter((supplier) => {
      if (showOnlyMine && profile?.id && supplier.owner_id !== profile.id)
        return false;
      if (!keyword) return true;
      return [
        supplier.supplier_code,
        supplier.name,
        supplier.company_name,
        supplier.contact_name,
        supplier.phone,
        supplier.email,
        supplier.whatsapp,
        supplier.country,
      ].some((value) => value?.toLowerCase().includes(keyword));
    });
  }, [profile?.id, search, showOnlyMine, suppliers]);

  const filteredPositionUsers = useMemo(() => {
    const keyword = positionUserSearch.trim().toLowerCase();
    if (!keyword) return users;
    return users.filter((user) =>
      [user.username, user.email].some((value) =>
        value?.toLowerCase().includes(keyword),
      ),
    );
  }, [positionUserSearch, users]);
  const filteredPaymentPermissionUsers = useMemo(() => {
    const keyword = paymentPermissionSearch.trim().toLowerCase();
    if (!keyword) return users;
    return users.filter((user) =>
      [user.username, user.email].some((value) =>
        value?.toLowerCase().includes(keyword),
      ),
    );
  }, [paymentPermissionSearch, users]);
  const inspectorOptions = useMemo(() => {
    const options = new Map<string, string>();
    users.forEach((user) => options.set(user.username, user.email || ""));
    positions.forEach((position) =>
      position.members.forEach((member) =>
        options.set(member.username, position.name),
      ),
    );
    if (profile?.username)
      options.set(profile.username, profile.email || "当前账号");
    return Array.from(options, ([username, description]) => ({
      username,
      description,
    }));
  }, [positions, profile?.email, profile?.username, users]);

  const visibleTimelineEvents = useMemo(() => {
    const events = detailOrder?.events || [];
    if (timelineExpanded || events.length <= 4) return events;
    return events.slice(-4);
  }, [detailOrder?.events, timelineExpanded]);

  const selectedPIQuote = useMemo(
    () =>
      (detailOrder?.customer_quotes || []).find(
        (quote) => quote.id === piDraft?.quote_id,
      ) || null,
    [detailOrder?.customer_quotes, piDraft?.quote_id],
  );

  const selectedPIBankImageURL =
    selectedPIQuote?.pi_bank_details_image_url ||
    settings.pi_profile.bank_details_image_url ||
    "";
  const selectedPIUsesQuoteBankImage = Boolean(
    selectedPIQuote?.pi_bank_details_image_attachment_id,
  );
  const selectedPISellerProfile =
    selectedPIQuote?.pi_seller_profile || tradePISellerProfile(settings.pi_profile);

  const openCustomerModal = (
    mode: "manual" | "whatsapp" = "manual",
    defaultOwnerId = 0,
  ) => {
    setEditingCustomer(null);
    setCustomerMode(mode);
    setCustomerModalDefaultOwnerId(defaultOwnerId);
    setCustomerModalOpen(true);
    setError("");
  };

  const openEditCustomer = (customer: TradeCustomer) => {
    setEditingCustomer(customer);
    setCustomerModalOpen(true);
    setError("");
  };

  const isNewlyCreatedCustomer = useCallback(
    (customer: TradeCustomer | null | undefined) => {
      if (!customer) return false;
      if (sessionCreatedCustomerIDs.includes(customer.id)) return true;
      const createdAt = customer.created_at
        ? new Date(customer.created_at).getTime()
        : 0;
      if (!createdAt || Number.isNaN(createdAt)) return false;
      return Date.now() - createdAt <= 24 * 60 * 60 * 1000;
    },
    [sessionCreatedCustomerIDs],
  );

  const canDirectDeleteCustomer = useCallback(
    (customer: TradeCustomer | null | undefined) => {
      if (!customer || readOnlyImpersonation) return false;
      if (tradeAccess?.is_admin) return true;
      if (!tradeAccess?.can_create_customers) return false;
      if (!profile?.id || customer.owner_id !== profile.id) return false;
      if ((customer.order_count || 0) > 0) return false;
      if ((customer.credit_balances?.length || 0) > 0) return false;
      return isNewlyCreatedCustomer(customer);
    },
    [isNewlyCreatedCustomer, profile?.id, readOnlyImpersonation, tradeAccess],
  );

  const saveCustomer = async (customerDraft: CustomerDraft) => {
    const cleanedName = cleanDisplayText(customerDraft.name);
    if (!cleanedName) return setError("请输入客户名称。");
    setSavingCustomer(true);
    setError("");
    try {
      const payload = {
        ...customerDraft,
        owner_id:
          canManageTradeAll && customerDraft.owner_id && customerDraft.owner_id > 0
            ? customerDraft.owner_id
            : undefined,
        name: cleanedName,
        company_name: getDistinctCompanyName(cleanedName, customerDraft.company_name),
        contact_name: cleanDisplayText(customerDraft.contact_name),
        tags: customerDraft.tags
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
      };
      const response = editingCustomer
        ? await api.put<TradeCustomer>(
            `/trade/customers/${editingCustomer.id}`,
            payload,
          )
        : await api.post<TradeCustomer>("/trade/customers", payload);
      if (response.code !== 0 || !response.data)
        throw new Error(
          response.message || (editingCustomer ? "更新客户失败" : "创建客户失败"),
        );
      setCustomerModalOpen(false);
      setNotice(
        editingCustomer
          ? `客户「${response.data.name}」资料已更新。`
          : response.data.integration_warning ||
              `客户「${response.data.name}」已建档。`,
      );
      const saved = response.data;
      if (!editingCustomer) {
        const alreadyExisted = allCustomers.some((item) => item.id === saved.id);
        setOrderDraft((current) => ({
          ...current,
          customer_id: saved.id,
        }));
        setLastCreatedCustomerID(saved.id);
        if (!alreadyExisted && !saved.integration_warning) {
          setSessionCreatedCustomerIDs((current) =>
            current.includes(saved.id) ? current : [saved.id, ...current],
          );
        }
      }
      const savedStage = resolveCustomerCooperationStage(saved);
      if (savedStage === "cooperating") {
        setCustomers((current) =>
          editingCustomer
            ? current.map((item) => (item.id === saved.id ? saved : item))
            : [saved, ...current.filter((item) => item.id !== saved.id)],
        );
        setUnconvertedCustomers((current) => current.filter((item) => item.id !== saved.id));
      } else {
        setUnconvertedCustomers((current) =>
          editingCustomer
            ? current.map((item) => (item.id === saved.id ? saved : item))
            : [saved, ...current.filter((item) => item.id !== saved.id)],
        );
        setCustomers((current) => current.filter((item) => item.id !== saved.id));
      }
      setEditingCustomer(null);
      void loadData(true);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : editingCustomer
            ? "更新客户失败"
            : "创建客户失败",
      );
    } finally {
      setSavingCustomer(false);
    }
  };

  const updateCustomerOwner = async (
    customer: TradeCustomer,
    nextOwnerID: number,
  ) => {
    if (
      !canManageTradeAll ||
      readOnlyImpersonation ||
      !nextOwnerID ||
      nextOwnerID === customer.owner_id ||
      updatingCustomerOwnerID === customer.id
    ) {
      return;
    }
    setUpdatingCustomerOwnerID(customer.id);
    setError("");
    try {
      const response = await api.put<TradeCustomer>(
        `/trade/customers/${customer.id}/owner`,
        { owner_id: nextOwnerID },
      );
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "修改客户负责人失败");
      }
      const updated = response.data;
      setCustomers((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setUnconvertedCustomers((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(
        `客户「${updated.name}」负责人已修改为 ${formatUserDisplayName(updated.owner_name) || `#${updated.owner_id}`}。`,
      );
      void loadData(true);
    } catch (ownerErr) {
      setError(
        ownerErr instanceof Error ? ownerErr.message : "修改客户负责人失败",
      );
    } finally {
      setUpdatingCustomerOwnerID(null);
    }
  };

  const openCustomerDelete = (customer: TradeCustomer) => {
    setCustomerDeleteTarget(customer);
    setCustomerDeleteReason("");
    setError("");
  };

  const submitCustomerDelete = async () => {
    if (!customerDeleteTarget) return;
    const directDelete = canDirectDeleteCustomer(customerDeleteTarget);
    if (!directDelete && !customerDeleteReason.trim()) {
      setError("请填写删除客户的原因，管理员审批时会看到这段说明。");
      return;
    }
    setDeletingCustomer(true);
    setError("");
    try {
      const deletedID = customerDeleteTarget.id;
      const deletedName = customerDeleteTarget.name;
      const response = directDelete
        ? await api.delete<TradeCustomerDeleteRequest>(
            `/trade/customers/${deletedID}`,
          )
        : await api.post<TradeCustomerDeleteRequest>(
            `/trade/customers/${deletedID}/delete-request`,
            { reason: customerDeleteReason.trim() },
          );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "提交客户删除操作失败");
      setNotice(
        directDelete
          ? tradeAccess?.is_admin
            ? `客户「${deletedName}」已删除，历史订单和客户频道仍然保留。`
            : `刚新建的客户「${deletedName}」已删除。`
          : `客户「${deletedName}」的删除申请已提交，等待管理员审批。`,
      );
      if (directDelete) {
        setCustomers((current) => current.filter((item) => item.id !== deletedID));
        setUnconvertedCustomers((current) => current.filter((item) => item.id !== deletedID));
        setSessionCreatedCustomerIDs((current) =>
          current.filter((id) => id !== deletedID),
        );
        setOrderDraft((current) =>
          current.customer_id === deletedID
            ? { ...current, customer_id: 0 }
            : current,
        );
        setLastCreatedCustomerID((current) =>
          current === deletedID ? 0 : current,
        );
        if (customerFilter === deletedID) {
          setCustomerFilter("all");
        }
      }
      setCustomerDeleteTarget(null);
      setCustomerDeleteReason("");
      await loadData(true);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "提交客户删除操作失败",
      );
    } finally {
      setDeletingCustomer(false);
    }
  };

  const rejectCustomerDelete = async (
    request: TradeCustomerDeleteRequest,
  ) => {
    if (!window.confirm(`确认拒绝删除客户「${request.customer_name}」吗？`))
      return;
    setDecidingCustomerDeleteID(request.id);
    setError("");
    try {
      const response = await api.put<TradeCustomerDeleteRequest>(
        `/trade/customer-delete-requests/${request.id}/decision`,
        { decision: "reject", comment: "管理员拒绝删除申请" },
      );
      if (response.code !== 0)
        throw new Error(response.message || "拒绝删除申请失败");
      setNotice(`已拒绝客户「${request.customer_name}」的删除申请。`);
      if (customerDeleteRequests.length <= 1)
        setCustomerDeleteApprovalsOpen(false);
      await loadData(true);
    } catch (decisionError) {
      setError(
        decisionError instanceof Error
          ? decisionError.message
          : "拒绝删除申请失败",
      );
    } finally {
      setDecidingCustomerDeleteID(null);
    }
  };

  const approveCustomerDelete = (request: TradeCustomerDeleteRequest) => {
    const customer = allCustomers.find((item) => item.id === request.customer_id);
    if (!customer) {
      setError("客户资料已经不存在，请刷新页面后重试。");
      return;
    }
    setCustomerDeleteApprovalsOpen(false);
    openCustomerDelete(customer);
  };

  const openOrderModal = (
    customerID = 0,
    initialCallableQuote?: TradeCallableQuote | null,
  ) => {
    if (allCustomers.length === 0) {
      openCustomerModal("manual", profile?.id || 0);
      setNotice("请先建立客户档案，再创建询价业务单。");
      return;
    }
    const selectedID = customerID || orderDraft.customer_id || allCustomers[0].id;
    const nextDraft = newOrderDraft(selectedID, settings.payment_methods[0], profile?.id || 0);
    if (initialCallableQuote?.callable_currency) {
      nextDraft.currency = initialCallableQuote.callable_currency.toUpperCase();
    }
    setOrderDraft(nextDraft);
    if (initialCallableQuote) {
      const mapped = mapCallableQuoteToDraftItem(initialCallableQuote);
      setOrderItems([
        {
          ...newOrderItem(),
          sku: mapped.sku,
          specification: mapped.specification,
          quantity: mapped.quantity,
          unit: mapped.unit,
          target_price: mapped.target_price,
          weight_kg: mapped.weight_kg,
          description: mapped.description,
          source_callable_quote_id: mapped.source_callable_quote_id,
          source_quote_code: mapped.source_quote_code,
          images: mapped.images,
        },
      ]);
    } else {
      setOrderItems([newOrderItem()]);
    }
    setOrderModalSubmitted(false);
    setOrderModalOpen(true);
    setError("");
  };

  const openConfirmedOrderWithCustomer = (customerID: number) => {
    setConfirmedOrderInitialCallableQuote(null);
    setConfirmedOrderInitialCustomerID(customerID);
    setConfirmedOrderOpen(true);
  };

  const openConfirmedOrderWithCallable = (callableQuote: TradeCallableQuote) => {
    setConfirmedOrderInitialCustomerID(0);
    setConfirmedOrderInitialCallableQuote(callableQuote);
    setConfirmedOrderOpen(true);
  };

  const applyCallableQuoteToOrderModal = (callableQuote: TradeCallableQuote) => {
    const mapped = mapCallableQuoteToDraftItem(callableQuote);
    const nextItem: OrderItemDraft = {
      ...newOrderItem(),
      sku: mapped.sku,
      specification: mapped.specification,
      quantity: mapped.quantity,
      unit: mapped.unit,
      target_price: mapped.target_price,
      weight_kg: mapped.weight_kg,
      description: mapped.description,
      source_callable_quote_id: mapped.source_callable_quote_id,
      source_quote_code: mapped.source_quote_code,
      images: mapped.images,
    };
    const hasFilled = orderItems.some((it) => it.sku.trim() || it.images.length > 0);
    if (!hasFilled && callableQuote.callable_currency) {
      setOrderDraft((current) => ({
        ...current,
        currency: callableQuote.callable_currency.toUpperCase(),
      }));
    }
    setOrderItems((prev) => {
      const blankIdx = prev.findIndex((it) => !it.sku.trim() && it.images.length === 0);
      if (blankIdx >= 0) {
        return prev.map((it, i) => (i === blankIdx ? nextItem : it));
      }
      return [...prev, nextItem];
    });
    setOrderCallablePickerOpen(false);
    setNotice(`已调用核价「${mapped.sku}」（对外价 ${callableQuote.callable_currency} ${callableQuote.callable_unit_price}${callableQuote.weight_kg > 0 ? ` · ${callableQuote.weight_kg}kg` : ""}）。`);
  };

  const assignQuoteOrderOwner = async (quoteOrder: TradeOrder, nextOwnerID: number) => {
    if (!nextOwnerID || nextOwnerID === quoteOrder.owner_id || readOnlyImpersonation) return;
    setError("");
    try {
      const res = await tradeAPI.updateOrderOwner(quoteOrder.id, nextOwnerID);
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "修改询价业务员失败");
      }
      const updated = res.data;
      setQuotes((prev) => prev.map((q) => (q.id === updated.id ? updated : q)));
      if (detailOrderIDRef.current === updated.id) {
        setDetailOrder(updated);
      }
      setNotice(
        `报价单 ${updated.order_no} 的询价业务员已更新为 ${formatUserDisplayName(updated.owner_name) || `#${updated.owner_id}`}。`,
      );
      void loadData(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改询价业务员失败");
    }
  };

  // Quick action from the palette: open the modal once access is confirmed.
  useEffect(() => {
    if (!pendingOrderRef.current) return;
    if (!tradeAccess?.can_create_orders || !settings.modules) return;
    pendingOrderRef.current = false;
    if (settings.modules.quotation) openOrderModal();
    else setConfirmedOrderOpen(true);
  }, [tradeAccess?.can_create_orders, openOrderModal, settings.modules]);

  const openAIImport = async () => {
    setAIImportOpen(true);
    setContractImage(null);
    setContractSheets([]);
    contractBook.current=null;
    setPaidContract(true);
    setAIImportDraft(null);
    setAIImportRawText("");
    setError("");
    try {
      const response = await api.get<AIAssistant[]>("/ai/assistants");
      if (response.code !== 0)
        throw new Error(response.message || "加载 AI 助手失败");
      const assistants = response.data || [];
      setAIImportAssistants(assistants);
      const preferred =
        assistants.find((assistant) => assistant.is_default) || assistants[0];
      setAIImportAssistantID(preferred?.id || "");
    } catch (assistantError) {
      setAIImportAssistants([]);
      setAIImportAssistantID("");
      setNotice(
        assistantError instanceof Error
          ? `${assistantError.message}，仍可使用本地规则识别。`
          : "AI 助手加载失败，仍可使用本地规则识别。",
      );
    }
  };

  const chooseContractSheet = async (name: string) => {
    setAIImportDraft(null);
    setSheetName(name);
    const XLSX = await import("xlsx");
    const sheet = contractBook.current?.Sheets[name];
    if (!sheet) throw new Error("请重新选择工作表");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      blankrows: false,
      defval: "",
    });
    const text = rows
      .map((row) =>
        row
          .map((cell) =>
            String(cell ?? "")
              .replace(/[\t\r\n]+/g, " ")
              .trim(),
          )
          .join("\t")
          .trimEnd(),
      )
      .filter(Boolean)
      .join("\n");
    if (!text || text.length > 100000) throw new Error("工作表为空或超过 10 万字符，请选择单份合同。");
    setAIImportRawText(text);
  };
  const readContract = async (file: File) => {
    setReadingContract(true);
    setError("");
    setAIImportDraft(null);
    setContractImage(null);
    setContractSheets([]);
    setAIImportRawText("");
    try {
      if (file.type.startsWith("image/")) {
        if (file.size > 8 * 1024 * 1024) throw new Error("合同图片不能超过 8 MB");
        setContractImage(file);
        const vision = aiImportAssistants.find((a) => a.supports_vision);
        if (vision) setAIImportAssistantID(vision.id);
      } else {
        if (file.size > 20 * 1024 * 1024) throw new Error("合同 Excel 不能超过 20 MB");
        const XLSX = await import("xlsx");
        const book = XLSX.read(await file.arrayBuffer(), { type: "array" });
        contractBook.current = book;
        setContractSheets(book.SheetNames);
        await chooseContractSheet(book.SheetNames[0]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "合同读取失败");
    } finally {
      setReadingContract(false);
    }
  };
  const contractStage = paidContract
    ? (["purchase", "receiving", "inspection", "packing", "forwarder", "shipment", "completed"] as const).find((st) =>
        tradeStageEnabled(st, modules),
      ) || "completed"
    : "receiving";
  const contractSum =
    aiImportDraft?.items.reduce((v, row) => v + Number(row.quantity) * Number(row.sales_unit_price), 0) || 0;

  const parseAIImport = async () => {
    if (!aiImportRawText.trim() && !contractImage) {
      setError("请先粘贴聊天、报价或付款资料。");
      return;
    }
    setParsingAIImport(true);
    setError("");
    try {
      let attachmentID:number|undefined;
      if (contractImage) {
        const form=new FormData();
        form.append("file",contractImage);
        const upload=await api.form<UploadedAttachment>("/upload",form);
        if(upload.code!==0||!upload.data)throw new Error(upload.message||"合同图片上传失败");
        attachmentID=upload.data.id;
      }
      const response = await api.post<AITradeOrderImportDraft>(
        "/ai/erp/import/preview",
        {
          assistant_id: aiImportAssistantID || undefined,
          raw_text: aiImportRawText,
          sheet: contractSheets.length>0,
          attachment_id: attachmentID,
          target_stage: contractStage,
          paid_contract: paidContract,
        },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "AI 订单识别失败");
      setAIImportDraft(response.data);
    } catch (parseError) {
      setError(
        parseError instanceof Error ? parseError.message : "AI 订单识别失败",
      );
    } finally {
      setParsingAIImport(false);
    }
  };

  const updateAIImportItem = (
    index: number,
    key: keyof AITradeOrderImportItem,
    value: string | number,
  ) => {
    setAIImportDraft((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item, itemIndex) =>
              itemIndex === index ? { ...item, [key]: value } : item,
            ),
          }
        : current,
    );
  };

  const applyAIImport = async () => {
    if (!aiImportDraft) return;
    if (!aiImportDraft.customer_id && !aiImportDraft.customer_name.trim()) {
      setError("请先选择已有客户，或补充未匹配客户的名称。");
      return;
    }
    if (
      !aiImportDraft.title.trim() ||
      aiImportDraft.items.length === 0 ||
      aiImportDraft.items.some(
        (item) =>
          !(item.sku.trim() || item.product_name.trim()) ||
          Number(item.quantity) <= 0,
      )
    ) {
      setError("请补全订单主题、产品 SKU 和有效数量后再创建。");
      return;
    }
    if (paidContract) {
      const missing = aiImportDraft.items.findIndex(item => !item.sku.trim() || item.sales_unit_price <= 0);
      if (missing >= 0) {
        setError(`第 ${missing + 1} 行请填写型号和销售单价。`);
        return;
      }
      if (Math.abs(contractSum-aiImportDraft.goods_amount)>0.005 ||
          Math.abs(contractSum+aiImportDraft.shipping_cost+(aiImportDraft.payment_fee_amount||0)-aiImportDraft.total_amount)>0.005) {
        setError("请核对商品金额与明细小计，并确认货款、运费和手续费之和等于含费总额。");
        return;
      }
    }
    setApplyingAIImport(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>("/ai/erp/import/apply", {
        draft: {
          ...aiImportDraft,
          paid_contract: paidContract,
          items: aiImportDraft.items.map((item) => ({
            ...item,
            sku: item.sku.trim() || item.product_name.trim(),
            product_name: item.product_name.trim() || item.sku.trim(),
          })),
        },
      });
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "AI 建单失败");
      setAIImportOpen(false);
      setAIImportDraft(null);
      setAIImportRawText("");
      setDetailOrder(response.data);
      detailOrderIDRef.current = response.data.id;
      setDetailViewStage(safeDetailViewStage(response.data.stage));
      setNotice(
        `${response.data.order_no} 已创建，当前环节为${stageDefinition(response.data.stage)?.label}。`,
      );
      await loadData(true);
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "AI 建单失败");
    } finally {
      setApplyingAIImport(false);
    }
  };

  const openAddItems = () => {
    if (!detailOrder?.access?.can_add_items) {
      setError("当前流程阶段或岗位没有新增产品的权限。");
      return;
    }
    setAdditionalItems([newOrderItem()]);
    setItemModalSubmitted(false);
    setItemModalOpen(true);
    setError("");
  };

  const saveAdditionalItems = async () => {
    if (!detailOrder) return;
    setItemModalSubmitted(true);
    const validItems = additionalItems.filter(isFilledOrderItem);
    if (validItems.length === 0) {
      setError("请至少填写一行有效的 SKU 和数量。");
      focusFirstInvalidAfterRender(() => itemModalRef.current);
      return;
    }
    setSavingItems(true);
    setError("");
    try {
      const existingIDs = new Set(
        (detailOrder.items || []).map((item) => item.id),
      );
      const response = await api.post<TradeOrder>(
        `/trade/orders/${detailOrder.id}/items`,
        {
          items: validItems.map(orderItemPayload),
        },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "新增产品失败");
      const addedItems = (response.data.items || []).filter(
        (item) => !existingIDs.has(item.id),
      );
      setDetailOrder(response.data);
      setItemModalOpen(false);
      setAdditionalItems([newOrderItem()]);
      if (quoteModalOpen && addedItems.length > 0) {
        setQuoteDrafts((current) => [
          ...current,
          ...addedItems.map((item) =>
            supplierQuoteDraftForItem(item.id, settings.pricing_config, detailOrder?.currency || "USD"),
          ),
        ]);
      }
      setNotice(
        `已新增 ${validItems.length} 个产品，后续报价、采购、到货、质检和装箱环节会自动带出。`,
      );
      await loadData(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "新增产品失败");
    } finally {
      setSavingItems(false);
    }
  };

  const stageDraftForItem = (
    stage: TradeStage,
    item: TradeOrderItem,
  ): Record<string, string> => {
    const fields = STAGE_DATA_FIELDS[stage] || [];
    return Object.fromEntries(
      fields.map((field) => {
        let value = stageItemValue(item, field);
        if (field.key === "purchase_status")
          value = normalizePurchaseStatus(value || item.status);
        if (!value && field.key === "sample_qty")
          value = String(item.received_quantity || item.quantity || 0);
        if (!value && field.key === "accepted_quantity")
          value = String(item.received_quantity || item.quantity || 0);
        if (!value && ["received_date", "inspection_date"].includes(field.key))
          value = new Date().toISOString().slice(0, 10);
        if (!value && field.key === "inspector") value = profile?.username || "";
        if (
          !value &&
          ["purchase_status", "receipt_status", "inspection_result"].includes(
            field.key,
          )
        ) {
          value = stageItemStatus(stage, item);
        }
        // A rarer purchase currency is kept as recorded, not reset to CNY.
        if (
          field.type === "select" &&
          field.key !== "purchase_currency" &&
          field.options?.length &&
          !field.options.includes(value)
        ) {
          value = field.options[0];
        }
        return [field.key, value];
      }),
    );
  };

  const stagePayloadForItem = (
    stage: TradeStage,
    item: TradeOrderItem,
    draft: Record<string, string>,
  ) => {
    const fields = STAGE_DATA_FIELDS[stage] || [];
    const payload: Record<string, unknown> = {
      order_item_id: item.id,
      workflow_data: {},
    };
    const workflowData = payload.workflow_data as Record<string, unknown>;
    fields.forEach((field) => {
      const rawValue = draft[field.key] || "";
      const value =
        field.type === "number" ? amountValue(rawValue) : rawValue.trim();
      if (field.source === "workflow") workflowData[field.key] = value;
      else payload[field.key] = value;
    });
    if (typeof payload.sku === "string" && !itemExtraName(item)) {
      payload.product_name = payload.sku;
    }
    return payload;
  };

  const applyEditedOrder = async (order: TradeOrder) => {
    lastLocalOrderMutationRef.current = { id: order.id, at: Date.now() };
    setDetailOrder(order);
    setDetailHydrated(true);
    patchOrderInList(order);
    detailCacheRef.current.set(order.id, order);
    void refreshOrdersAndDashboard();
  };

  // One field of one product in the current stage, saved like the modal does.
  const saveStageCell = async (item: TradeOrderItem, key: string, value: string) => {
    if (!detailOrder) return;
    const orderID = detailOrder.id;
    const stage = detailOrder.stage;
    setSavingStage(true);
    const pending = stageQueue.current
      .then(async () => {
        const prev = lastStageSave.current;
        const fresh =
          prev?.id === orderID && prev.stage === stage
            ? prev.items?.find((row) => row.id === item.id) || item
            : item;
        const draft = { ...stageDraftForItem(stage, fresh), [key]: value };
        // A manual quantity correction takes precedence over a previous "all received" shortcut.
        if (stage === "receiving" && key === "received_quantity" && draft.receipt_status !== "数量异常") {
          draft.receipt_status =
            Number(value) >= fresh.quantity - (fresh.cancelled_quantity || 0)
              ? "全部到货"
              : Number(value) > 0
                ? "部分到货"
                : "待到货";
        }
        if (
          stage === "inspection" &&
          key === "accepted_quantity" &&
          draft.inspection_result === "合格" &&
          Number(value) < (fresh.received_quantity || fresh.quantity - (fresh.cancelled_quantity || 0))
        ) {
          draft.inspection_result = "待检";
        }
        if (
          stage === "purchase" &&
          key === "purchase_price" &&
          Number(value) > 0
        ) {
          // Never auto-flip 待采购 -> 已采购 just because a cost estimate was typed;
          // procurement must explicitly confirm purchase before advancing to 到货.
          draft.purchase_currency ||= "CNY";
        }
        const response = await api.put<TradeOrder>(`/trade/orders/${orderID}/stage-data`, {
          items: [stagePayloadForItem(stage, fresh, draft)],
        });
        if (response.code !== 0 || !response.data) throw new Error(response.message || "保存失败");
        lastStageSave.current = response.data;
        if (detailOrderIDRef.current === orderID) {
          setDetailOrder(response.data);
          patchOrderInList(response.data);
          setError("");
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "保存失败");
      });
    stageQueue.current = pending;
    await pending;
    if (stageQueue.current === pending) {
      lastStageSave.current = null;
      setSavingStage(false);
    }
  };

  // Product, price, freight and cost of one line, through the pricing API.

  const savePricingCell = async (
    item: TradeOrderItem,
    patch: Record<string, string | number>,
  ) => {
    if (!detailOrder) return;
    setError("");
    const response = await api.put<TradeOrder>(
      `/trade/orders/${detailOrder.id}/pricing`,
      {
        items: [
          {
            order_item_id: item.id,
            sku: item.sku || item.product_name,
            product_name: item.product_name,
            specification: item.specification,
            quantity: item.quantity,
            unit: item.unit,
            sales_price: item.quoted_price,
            freight_amount: item.freight_amount || 0,
            supplier_name: item.supplier_name,
            supplier_link: item.supplier_link ?? "",
            weight_kg: item.weight_kg ?? 0,
            purchase_currency: item.purchase_currency || "CNY",
            purchase_price: item.purchase_price,
            ...patch,
          },
        ],
      },
    );
    if (response.code !== 0 || !response.data) {
      setError(response.message || "保存失败");
      return;
    }
    await applyEditedOrder(response.data);
  };

  const renderStatusCell = (item: TradeOrderItem) => {
    const statusField = editableStageFields.find((field) =>
      STATUS_FIELD_KEYS.includes(field.key),
    );
    const status = stageItemStatus(detailViewStage, item);
    const badge = (
      <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">
        {status}
      </span>
    );
    if (!statusField) return badge;
    return (
      <EditableCell
        label={`第 ${item.line_no} 行${statusField.label}`}
        type="select"
        options={statusField.options || []}
        value={status}
        display={badge}
        onSave={(value) => saveStageCell(item, statusField.key, value)}
      />
    );
  };

  // compact: phone cards, where values sit under their label.
  const renderStageFieldCell = (
    item: TradeOrderItem,
    field: StageDataField,
    compact = false,
  ) => {
    const value = stageItemValue(item, field);
    const editable =
      editableStageFields.some((candidate) => candidate.key === field.key) &&
      !(tradeItemExcluded(item) && detailOrder?.stage !== "purchase") && (item.cancelled_quantity||0)<item.quantity;
    const missing = editable && stageFieldMissing(item,field.key);
    const display = missing && !Number(value) ? <span className="font-semibold text-rose-600">待填</span> :
      field.key === "purchase_price"
        ? item.purchase_price > 0
          ? formatMoney(item.purchase_currency || "CNY", item.purchase_price)
          : "-"
        : value || (editable ? <span className="text-slate-300">填写</span> : "-");
    return (
      <EditableCell
        label={`第 ${item.line_no} 行${field.label}`}
        type={field.type === "number" || field.type === "select" || field.type === "date" ? field.type : "text"}
        options={field.options || []}
        align={field.type === "number" && !compact ? "right" : undefined}
        value={value}
        display={display}
        disabled={!editable}
        missing={missing}
        error={stageErrorHighlight && missing}
        onSave={(next) => saveStageCell(item, field.key, next)}
      />
    );
  };

  // A product the purchaser could not buy is refunded to the customer and can
  // be taken out of the order.
  const removeNotBoughtItem = async (item: TradeOrderItem) => {
    if (!detailOrder) return;
    if (!window.confirm(`删除第 ${item.line_no} 行「${itemSKU(item)}」？这个产品没买到，删除后不再出现在订单里。`))
      return;
    setError("");
    const response = await api.put<TradeOrder>(
      `/trade/orders/${detailOrder.id}/pricing`,
      { items: [], removed_item_ids: [item.id] },
    );
    if (response.code !== 0 || !response.data) {
      setError(response.message || "删除产品失败");
      return;
    }
    setNotice(`已删除没买到的产品 ${itemSKU(item)}，订单金额已重新计算。`);
    await applyEditedOrder(response.data);
  };

  const deleteOrderItem = async () => {
    if (!detailOrder || !orderItemDeleteTarget) return;
    setDeletingOrderItem(true);
    setError("");
    try {
      const response = await api.delete<TradeOrder>(
        `/trade/orders/${detailOrder.id}/items/${orderItemDeleteTarget.id}`,
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "删除订单产品失败");
      setDetailOrder(response.data);
      setOrderItemDeleteTarget(null);
      setNotice("产品已从订单中删除，行号和订单金额已同步更新。");
      await loadData(true);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "删除订单产品失败",
      );
    } finally {
      setDeletingOrderItem(false);
    }
  };

  const saveOrder = async (submitToSourcing = true) => {
    setOrderModalSubmitted(true);
    const validItems = orderItems.filter(isFilledOrderItem);
    if (!orderDraft.customer_id || validItems.length === 0) {
      setError("请选择客户，并至少录入一行报价产品。");
      focusFirstInvalidAfterRender(() => orderModalRef.current);
      return;
    }
    setSavingOrder(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>("/trade/orders", {
        ...orderDraft,
        owner_id:
          (canManageTradeAll || canManageProcurementQuotes) && orderDraft.owner_id > 0
            ? orderDraft.owner_id
            : undefined,
        title: orderDraft.title.trim(),
        payment_terms: orderDraft.payment_method,
        submit_to_sourcing: submitToSourcing,
        items: validItems.map(orderItemPayload),
      });
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "创建客户报价失败");
      setOrderModalOpen(false);
      switchTradeView("quotes");
      setDetailOrder(response.data);
      detailOrderIDRef.current = response.data.id;
      setNotice(
        submitToSourcing
          ? `客户报价 ${response.data.order_no} 已创建（${validItems.length} 个型号），已推送采购录入采购价。`
          : `客户报价草稿 ${response.data.order_no} 已保存（${validItems.length} 个型号）。`,
      );
      await loadData(true);
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "创建客户报价失败",
      );
    } finally {
      setSavingOrder(false);
    }
  };

  const saveSupplier = async () => {
    setSupplierModalSubmitted(true);
    if (!supplierDraft.name.trim()) {
      setError("请输入供应商名称。");
      focusFirstInvalidAfterRender(() => supplierModalRef.current);
      return;
    }
    setSavingSupplier(true);
    setError("");
    try {
      const isEditing = editingSupplierID !== null;
      const endpoint = isEditing
        ? `/trade/suppliers/${editingSupplierID}`
        : "/trade/suppliers";
      const response = isEditing
        ? await api.put<TradeSupplier>(endpoint, supplierDraft)
        : await api.post<TradeSupplier>(endpoint, supplierDraft);
      if (response.code !== 0 || !response.data)
        throw new Error(
          response.message || (isEditing ? "更新供应商失败" : "创建供应商失败"),
        );
      setSupplierModalOpen(false);
      setEditingSupplierID(null);
      setNotice(
        `供应商「${response.data.name}」已${isEditing ? "更新" : "录入"}。`,
      );
      await loadData(true);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : editingSupplierID
            ? "更新供应商失败"
            : "创建供应商失败",
      );
    } finally {
      setSavingSupplier(false);
    }
  };

  const closeSupplierModal = () => {
    if (savingSupplier) return;
    setSupplierModalOpen(false);
    setEditingSupplierID(null);
  };

  const openNewSupplierModal = (paymentMethod = paymentOptions[0]) => {
    setEditingSupplierID(null);
    setSupplierDraft(newSupplierDraft(paymentMethod));
    setSupplierModalSubmitted(false);
    setSupplierModalOpen(true);
  };

  const openEditSupplierModal = (supplier: TradeSupplier) => {
    setEditingSupplierID(supplier.id);
    setSupplierDraft({
      name: supplier.name || "",
      website_name: supplier.website_name || "",
      company_name: supplier.company_name || "",
      contact_name: supplier.contact_name || "",
      phone: supplier.phone || "",
      email: supplier.email || "",
      whatsapp: supplier.whatsapp || "",
      country: supplier.country || "",
      default_currency: supplier.default_currency || "CNY",
      payment_method: supplier.payment_method || paymentOptions[0] || "",
      notes: supplier.notes || "",
    });
    setSupplierModalSubmitted(false);
    setSupplierModalOpen(true);
  };

  const deleteSupplier = async (supplier: TradeSupplier) => {
    if (
      !window.confirm(
        `确定删除供应商「${supplier.name}」吗？删除后无法恢复；已有历史报价的供应商不能直接删除。`,
      )
    ) {
      return;
    }
    setDeletingSupplierID(supplier.id);
    setError("");
    try {
      const response = await api.delete(`/trade/suppliers/${supplier.id}`);
      if (response.code !== 0)
        throw new Error(response.message || "删除供应商失败");
      setNotice(`供应商「${supplier.name}」已删除。`);
      await loadData(true);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "删除供应商失败",
      );
    } finally {
      setDeletingSupplierID(null);
    }
  };

  const captureListScrollY = useCallback(() => {
    if (!detailOrderIDRef.current) {
      listScrollYRef.current = Math.round(window.scrollY);
    }
  }, []);

  const openOrderDetail = useCallback(async (order: TradeOrder): Promise<TradeOrder | null> => {
    captureListScrollY();
    const cached = detailCacheRef.current.get(order.id);
    const initialOrder = cached || order;
    setPendingDetailOrderId(null);
    setDetailOrder(initialOrder);
    setDetailHydrated(Boolean(cached));
    setDetailLoading(false);
    setDetailSyncing(true);
    setDetailViewStage(safeDetailViewStage(initialOrder.stage));
    setShowPackingCustomsFields(orderHasLegacyPackingCustomsData(initialOrder));
    detailOrderIDRef.current = order.id;
    setAdvanceNote("");
    setInspectionItemID(null);
    setInspectionNote("");
    setTimelineExpanded(false);
    persistWorkspaceState();
    requestAnimationFrame(() => {
      if (detailDrawerScrollRef.current) {
        detailDrawerScrollRef.current.scrollTop = 0;
      }
    });
    return loadOrderDetail(order.id, !cached);
  }, [captureListScrollY, loadOrderDetail, persistWorkspaceState]);

  const handleKanbanOpenOrder = useCallback(
    (order: TradeOrder) => {
      void openOrderDetail(order);
    },
    [openOrderDetail],
  );

  const handleKanbanOpenOrdoroLabel = useCallback((order: TradeOrder) => {
    if (isOrdoroOrder(order)) {
      setOrdoroLabelOrder(order);
    } else {
      setCompanyPackingOrder(order);
    }
  }, []);

  const openOrderSupplement = async (order: TradeOrder, preferFull = false) => {
    const missing = getOrderProfitMissingFields(order);
    const needsItemPricing =
      preferFull ||
      missing.some((m) => m.code === "purchase_price" || m.code === "sales_price" || m.code === "cost_rate");
    const canOpenPricingModal = Boolean(
      order.access?.can_view_profit ||
        (profile?.id && order.owner_id === profile.id && order.access?.can_view_customer_pricing && missing.some((m) => m.code === "sales_price")),
    );
    if (canOpenPricingModal && needsItemPricing) {
      try {
        const res = await api.get<TradeOrder>(`/trade/orders/${order.id}`);
        if (res.code === 0 && res.data) {
          setPricingOrder({ order: res.data, convert: false });
          return;
        }
      } catch {
        // Fallback to list order snapshot
      }
      setPricingOrder({ order, convert: false });
      return;
    }
    setSupplementModalOrder(order);
  };

  const openOrderByID = async (orderID: number) => {
    const cached = detailCacheRef.current.get(orderID);
    const order =
      cached ||
      orders.find((candidate) => candidate.id === orderID) ||
      quotes.find((candidate) => candidate.id === orderID);
    if (order) {
      await openOrderDetail(order);
      return;
    }
    captureListScrollY();
    setDetailOrder(null);
    setDetailHydrated(false);
    setPendingDetailOrderId(orderID);
    detailOrderIDRef.current = orderID;
    persistWorkspaceState();
    requestAnimationFrame(() => {
      if (detailDrawerScrollRef.current) {
        detailDrawerScrollRef.current.scrollTop = 0;
      }
    });
    await loadOrderDetail(orderID, true);
  };

  const closeOrderDetail = useCallback(() => {
    const targetScrollY = listScrollYRef.current;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    detailSeqRef.current += 1;
    setDetailOrder(null);
    setPendingDetailOrderId(null);
    setDetailHydrated(false);
    setDetailSyncing(false);
    setDetailLoading(false);
    detailOrderIDRef.current = null;
    setInspectionItemID(null);
    setTimelineExpanded(false);
    if (targetScrollY !== null && Math.abs(window.scrollY - targetScrollY) > 2) {
      window.scrollTo({
        top: targetScrollY,
        behavior: "instant" as ScrollBehavior,
      });
    }
    persistWorkspaceState();
    if (targetScrollY !== null) {
      let userInteracted = false;
      const markUserInteracted = () => {
        userInteracted = true;
      };
      const cleanupInteractionListeners = () => {
        window.removeEventListener("wheel", markUserInteracted);
        window.removeEventListener("touchstart", markUserInteracted);
        window.removeEventListener("keydown", markUserInteracted);
      };
      window.addEventListener("wheel", markUserInteracted, { passive: true });
      window.addEventListener("touchstart", markUserInteracted, { passive: true });
      window.addEventListener("keydown", markUserInteracted, { passive: true });

      const restoreIfDrifted = () => {
        if (userInteracted) return;
        if (Math.abs(window.scrollY - targetScrollY) > 2) {
          window.scrollTo({
            top: targetScrollY,
            behavior: "instant" as ScrollBehavior,
          });
        }
      };
      requestAnimationFrame(restoreIfDrifted);
      // Guard against browser history scroll restoration after useHistoryLayer's queued history.go(-1).
      window.setTimeout(() => {
        restoreIfDrifted();
        cleanupInteractionListeners();
      }, 60);
    }
  }, [persistWorkspaceState]);

  const closeMobileFilter = useCallback(() => setMobileFilterOpen(false), []);
  useHistoryLayer(mobileFilterOpen, closeMobileFilter);
  useHistoryLayer(Boolean(detailOrder || pendingDetailOrderId), closeOrderDetail);
  useBodyClass(
    "fab-hidden",
    isPhone &&
      (Boolean(detailOrder || pendingDetailOrderId) ||
        mobileFilterOpen ||
        (activeView === "orders" && Boolean(tradeAccess?.can_create_orders)) ||
        (activeView === "customers" && Boolean(tradeAccess?.can_create_customers))),
  );

  const viewCustomerOrders = (customer: TradeCustomer) => {
    setCustomerFilter(customer.id);
    setOwnerFilter("all");
    setShowOnlyMine(false);
    setStageFilter("all");
    setSearch("");
    setActiveView("orders");
    setNotice(`正在查看客户「${customer.name}」的往来订单。`);
  };

  const openPIModal = () => {
    if (!detailOrder?.access?.can_generate_pi) {
      setError("当前账号没有生成客户 PI 的权限。");
      return;
    }
    const quotes = (detailOrder.customer_quotes || []).filter(
      (quote) => quote.status !== "draft" && quote.status !== "rejected",
    );
    const selected =
      quotes.find((quote) => quote.status === "accepted") || quotes[0];
    if (!selected) {
      setError("请先创建并发送一轮对客报价，再生成 PI。");
      return;
    }
    const today = new Date();
    const validUntil = new Date(today);
    validUntil.setDate(validUntil.getDate() + 14);
    const destination = formatTradeDestination(
      detailOrder.incoterm,
      detailOrder.destination_country,
      detailOrder.destination_port,
    );
    setPIDraft({
      quote_id: selected.id,
      issue_date: formatTradeInputDate(today),
      valid_until: formatTradeInputDate(validUntil),
      payment_method:
        detailOrder.payment_method ||
        detailOrder.payment_terms ||
        settings.payment_methods[0] ||
        "",
      delivery_terms: destination,
      delivery_time: "",
      notes: "",
    });
    setPIPreviewURL("");
    setPISellerEditorOpen(false);
    setPIModalOpen(true);
    setError("");
  };

  const closePIModal = () => {
    setPIModalOpen(false);
    setPIDraft(null);
    setPIPreviewURL("");
    setPISellerEditorOpen(false);
  };

  const updatePIDraft = (patch: Partial<TradePIDraft>) => {
    setPIDraft((current) => (current ? { ...current, ...patch } : current));
    setPIPreviewURL("");
  };

  const openPISellerEditor = () => {
    setPISellerDraft({ ...selectedPISellerProfile });
    setPISellerEditorOpen(true);
  };

  const savePISellerProfile = async () => {
    if (!detailOrder || !selectedPIQuote) return;
    if (!piSellerDraft.company_name.trim()) {
      setError("卖方公司名称不能为空。");
      return;
    }
    setSavingPISeller(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(
        `/trade/orders/${detailOrder.id}/customer-quotes/${selectedPIQuote.id}/pi-seller-profile`,
        { profile: piSellerDraft },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存本次 PI 卖方资料失败");
      setDetailOrder(response.data);
      setPIPreviewURL("");
      setPISellerEditorOpen(false);
      setNotice(`第 ${selectedPIQuote.round_no} 轮 PI 卖方资料已保存。`);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "保存本次 PI 卖方资料失败",
      );
    } finally {
      setSavingPISeller(false);
    }
  };

  const uploadPIQuoteBankImage = async (file?: File) => {
    if (!file || !detailOrder || !selectedPIQuote) return;
    if (!file.type.toLowerCase().startsWith("image/")) {
      setError("PI 收款信息仅支持图片文件。");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("PI 收款信息图片不能超过 20MB。");
      return;
    }
    setUploadingPIQuoteBankImage(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await api.form<TradeOrder>(
        `/trade/orders/${detailOrder.id}/customer-quotes/${selectedPIQuote.id}/pi-bank-image`,
        body,
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存本次 PI 收款图片失败");
      setDetailOrder(response.data);
      setPIPreviewURL("");
      setNotice(
        `第 ${selectedPIQuote.round_no} 轮报价的 PI 收款图片已保存。`,
      );
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "保存本次 PI 收款图片失败",
      );
    } finally {
      setUploadingPIQuoteBankImage(false);
      if (piQuoteBankImageInputRef.current)
        piQuoteBankImageInputRef.current.value = "";
    }
  };

  const removePIQuoteBankImage = async () => {
    if (!detailOrder || !selectedPIQuote) return;
    setUploadingPIQuoteBankImage(true);
    setError("");
    try {
      const response = await api.delete<TradeOrder>(
        `/trade/orders/${detailOrder.id}/customer-quotes/${selectedPIQuote.id}/pi-bank-image`,
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "移除本次 PI 收款图片失败");
      setDetailOrder(response.data);
      setPIPreviewURL("");
      setNotice(
        settings.pi_profile.bank_details_image_attachment_id
          ? "本次 PI 收款图片已移除，现已恢复使用默认银行图片。"
          : "本次 PI 收款图片已移除，现已恢复使用结构化银行资料。",
      );
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "移除本次 PI 收款图片失败",
      );
    } finally {
      setUploadingPIQuoteBankImage(false);
    }
  };

  const loadPIBlob = async (download: boolean) => {
    if (!detailOrder || !piDraft) throw new Error("PI 参数不完整。");
    const response = await api.download(
      `/trade/orders/${detailOrder.id}/pi/pdf${download ? "?download=1" : ""}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(piDraft),
      },
    );
    if (!response.ok) {
      let message = "生成 PI PDF 失败。";
      try {
        const body = (await response.json()) as { message?: string };
        if (body.message) message = body.message;
      } catch {
        // Binary endpoints may not return JSON for transport errors.
      }
      throw new Error(message);
    }
    return { response, blob: await response.blob() };
  };

  const piPreviewSeqRef = useRef(0);
  const tradeMountedRef = useRef(true);
  useEffect(() => {
    tradeMountedRef.current = true;
    return () => {
      tradeMountedRef.current = false;
    };
  }, []);

  const previewPI = async () => {
    const seq = ++piPreviewSeqRef.current;
    setPIAction("preview");
    setError("");
    try {
      const { response, blob } = await loadPIBlob(false);
      if (!tradeMountedRef.current || seq !== piPreviewSeqRef.current) return;
      if (isFlutterWebView()) {
        const filename = tradeDownloadFilename(
          response.headers.get("Content-Disposition"),
          `PI-${detailOrder?.order_no || "preview"}.pdf`,
        );
        await saveOrDownloadPDFBlob(blob, filename, "open");
        return;
      }
      setPIPreviewURL(window.URL.createObjectURL(blob));
    } catch (previewError) {
      if (!tradeMountedRef.current || seq !== piPreviewSeqRef.current) return;
      setError(
        previewError instanceof Error
          ? previewError.message
          : "预览 PI PDF 失败。",
      );
    } finally {
      if (tradeMountedRef.current && seq === piPreviewSeqRef.current) {
        setPIAction(null);
      }
    }
  };

  useEffect(() => {
    if (!importMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (!importMenuRef.current?.contains(event.target as Node)) {
        setImportMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [importMenuOpen]);

  useEffect(() => {
    if (!headerToolsMenuOpen) return;
    const close = (event: PointerEvent) => {
      if (!headerToolsMenuRef.current?.contains(event.target as Node)) {
        setHeaderToolsMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [headerToolsMenuOpen]);

  useEffect(() => {
    if (!detailMoreActionsOpen) return;
    const close = (event: PointerEvent) => {
      if (!detailMoreActionsRef.current?.contains(event.target as Node)) {
        setDetailMoreActionsOpen(false);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [detailMoreActionsOpen]);

  const printBatchCompanyPackingLists = async () => {
    if (selectedOrderIds.length === 0) return;
    setBatchPrintingLabels(true);
    setError("");
    try {
      const response = await api.download("/trade/company-packing-lists/batch", {
        method: "POST",
        body: JSON.stringify({ order_ids: selectedOrderIds, options: {} }),
      });
      if (!response.ok) {
        let message = "批量生成公司装箱单失败。";
        try {
          const body = (await response.json()) as { message?: string };
          if (body.message) message = body.message;
        } catch {
          // keep fallback
        }
        throw new Error(message);
      }
      const pdf = new Blob([await response.blob()], { type: "application/pdf" });
      await saveOrDownloadPDFBlob(
        pdf,
        `company-packing-lists-batch-${selectedOrderIds.length}.pdf`,
        "print",
      );
    } catch (batchError) {
      setError(
        batchError instanceof Error ? batchError.message : "批量生成公司装箱单失败。",
      );
    } finally {
      setBatchPrintingLabels(false);
    }
  };

  const printBatchOrdoroLabels = async (type: "ordoro_packing_list" | "single_page" | "multi_page") => {
    if (selectedOrderIds.length === 0) return;
    const target = window.open("", "_blank");
    setBatchPrintingLabels(true);
    setError("");
    try {
      const response = await api.download("/trade/ordoro/labels/batch", {
        method: "POST",
        body: JSON.stringify({ order_ids: selectedOrderIds, pdf_type: type }),
      });
      if (!response.ok) {
        let message = "批量读取 Ordoro 面单失败。";
        try {
          const body = (await response.json()) as { message?: string };
          if (body.message) message = body.message;
        } catch {
          // keep fallback
        }
        throw new Error(message);
      }
      const pdf = new Blob([await response.blob()], { type: "application/pdf" });
      if (target) {
        const url = window.URL.createObjectURL(pdf);
        target.location.href = url;
        window.setTimeout(() => window.URL.revokeObjectURL(url), 60_000);
      } else {
        triggerTradeDownload(pdf, `ordoro-labels-batch-${selectedOrderIds.length}.pdf`);
      }
    } catch (batchError) {
      target?.close();
      setError(batchError instanceof Error ? batchError.message : "批量读取 Ordoro 面单失败。");
    } finally {
      setBatchPrintingLabels(false);
    }
  };

  const downloadPI = async () => {
    if (!detailOrder) return;
    setPIAction("download");
    setError("");
    try {
      const { response, blob } = await loadPIBlob(true);
      triggerTradeDownload(
        blob,
        tradeDownloadFilename(
          response.headers.get("Content-Disposition"),
          `PI-${detailOrder.order_no}.pdf`,
        ),
      );
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "下载 PI PDF 失败。",
      );
    } finally {
      setPIAction(null);
    }
  };

  const sendPI = async () => {
    if (!detailOrder || !piDraft) return;
    setPIAction("send");
    setError("");
    try {
      const response = await api.post(
        `/trade/orders/${detailOrder.id}/pi/send`,
        piDraft,
      );
      if (response.code !== 0)
        throw new Error(response.message || "发送 PI 失败。");
      closePIModal();
      setNotice(
        `PI 已发送到客户「${detailOrder.customer_name}」的频道；如频道已联动 WhatsApp，将继续发送给客户。`,
      );
    } catch (sendError) {
      setError(
        sendError instanceof Error ? sendError.message : "发送 PI 失败。",
      );
    } finally {
      setPIAction(null);
    }
  };

  const openProfitSettings = () => {
    if (!detailOrder?.access?.can_view_profit) return;
    const itemRates = Object.fromEntries(
      (detailOrder.profit_summary?.lines || []).map((line) => [
        line.order_item_id,
        line.cost_exchange_rate > 0 ? String(line.cost_exchange_rate) : "",
      ]),
    );
    setProfitSettingsDraft({
      additional_cost_amount: String(detailOrder.additional_cost_amount || 0),
      additional_cost_notes: detailOrder.additional_cost_notes || "",
      item_rates: itemRates,
      item_currencies: Object.fromEntries(
        (detailOrder.items || []).map((item) => [
          item.id,
          (item.purchase_currency || "CNY").toUpperCase(),
        ]),
      ),
    });
    setProfitSettingsOpen(true);
    setError("");
  };

  const saveProfitSettings = async () => {
    if (!detailOrder || !profitSettingsDraft) return;
    setSavingProfitSettings(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(
        `/trade/orders/${detailOrder.id}/profit-settings`,
        {
          additional_cost_amount: Number(
            profitSettingsDraft.additional_cost_amount || 0,
          ),
          additional_cost_notes:
            profitSettingsDraft.additional_cost_notes.trim(),
          item_rates: (detailOrder.items || []).map((item) => ({
            order_item_id: item.id,
            rate: Number(profitSettingsDraft.item_rates[item.id] || 0),
            currency: profitSettingsDraft.item_currencies[item.id] || "CNY",
          })),
        },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存利润设置失败");
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setProfitSettingsOpen(false);
      setProfitSettingsDraft(null);
      setNotice("成本、汇率和利润汇总已更新。");
      void refreshOrdersAndDashboard();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "保存利润设置失败",
      );
    } finally {
      setSavingProfitSettings(false);
    }
  };

  const deleteOrder = async () => {
    if (!deleteTarget) return;
    setDeletingOrder(true);
    setError("");
    try {
      const response = await api.delete(`/trade/orders/${deleteTarget.id}`);
      if (response.code !== 0)
        throw new Error(response.message || "删除业务订单失败");
      lastLocalOrderMutationRef.current = { id: deleteTarget.id, at: Date.now() };
      detailCacheRef.current.invalidate(deleteTarget.id);
      if (detailOrderIDRef.current === deleteTarget.id) closeOrderDetail();
      setDeleteTarget(null);
      setNotice(
        `业务订单 ${deleteTarget.order_no} 已移入回收站，30 天内可完整还原。`,
      );
      await refreshOrdersAndDashboard();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "删除业务订单失败",
      );
    } finally {
      setDeletingOrder(false);
    }
  };

  const flowOrder = async (
    targetStage: TradeStage,
    noteOverride?: string,
    options?: { skipDirtyCheck?: boolean },
  ): Promise<boolean> => {
    if (readOnlyImpersonation) {
      setError("当前处于只读代操作视角，无法推进或变更订单状态。");
      return false;
    }
    if (
      !detailOrder ||
      flowing ||
      savingStage ||
      uploadingInspection ||
      (!options?.skipDirtyCheck && (parcelDirty || forwarderDirty))
    ) {
      return false;
    }
    setFlowing(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>(
        `/trade/orders/${detailOrder.id}/advance`,
        { to_stage: targetStage, note: (noteOverride ?? advanceNote).trim() },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "流转业务流程失败");
      const handedOff = response.data.access?.scope_label === "任务已交接";
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      patchOrderInList(response.data);
      if (!handedOff) {
        detailCacheRef.current.set(response.data.id, response.data);
      }
      setDetailOrder(handedOff ? null : response.data);
      setDetailHydrated(!handedOff);
      if (!handedOff) {
        setDetailViewStage(
          response.data.stage === "cancelled"
            ? "purchase"
            : (response.data.stage as Exclude<TradeStage, "cancelled">),
        );
      }
      detailOrderIDRef.current = handedOff ? null : response.data.id;
      setAdvanceNote("");
      requestAnimationFrame(()=>detailDrawerScrollRef.current?.scrollTo({top:0}));
      setNotice(
        targetStage === "cancelled"
          ? `${response.data.order_no} 已标记为取消订单。`
          : `${response.data.order_no} 已进入${stageDefinition(targetStage)?.label || targetStage}阶段${handedOff ? "，任务已交接给下一岗位。" : "。"}`,
      );
      void refreshOrdersAndDashboard();
      return true;
    } catch (flowError) {
      setError(
        flowError instanceof Error ? flowError.message : "流转业务流程失败",
      );
      return false;
    } finally {
      setFlowing(false);
    }
  };

  const confirmCancelOrder = async () => {
    if (!detailOrder || cancellingOrder || readOnlyImpersonation) return;
    setCancellingOrder(true);
    try {
      const ok = await flowOrder("cancelled", cancelOrderReason.trim() || "客户取消订单", {
        skipDirtyCheck: true,
      });
      if (ok) setCancelOrderOpen(false);
    } finally {
      setCancellingOrder(false);
    }
  };

  const saveModules = async (next: TradeModules) => {
    const previous = modules;
    setSavingModules(true);
    setError("");
    setSettings((current) => ({ ...current, modules: next }));
    try {
      const response = await api.put<TradeSettings>("/trade/modules", next);
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存功能模块失败");
      setSettings((current) => ({
        ...current,
        modules: response.data?.modules || next,
      }));
      setNotice("功能模块已更新，订单流程会自动跳过关闭的环节。");
      await loadData(true);
      if (detailOrderIDRef.current)
        await loadOrderDetail(detailOrderIDRef.current, false, true);
    } catch (saveError) {
      setSettings((current) => ({ ...current, modules: previous }));
      setError(
        saveError instanceof Error ? saveError.message : "保存功能模块失败",
      );
    } finally {
      setSavingModules(false);
    }
  };

  const saveOwnerVisibility = async (next: TradeOwnerVisibility) => {
    const previous = ownerVisibility;
    setSavingModules(true);
    setError("");
    setSettings((current) => ({ ...current, owner_visibility: next }));
    try {
      const response = await api.put<TradeSettings>("/trade/owner-visibility", next);
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存查看权限失败");
      setSettings((current) => ({
        ...current,
        owner_visibility: response.data?.owner_visibility || next,
      }));
      setNotice("业务员的查看权限已更新。");
      await loadData(true);
    } catch (saveError) {
      setSettings((current) => ({ ...current, owner_visibility: previous }));
      setError(
        saveError instanceof Error ? saveError.message : "保存查看权限失败",
      );
    } finally {
      setSavingModules(false);
    }
  };

  const handleConfirmedOrderCreated = async (order: TradeOrder) => {
    setConfirmedOrderOpen(false);
    setConfirmedOrderInitialCallableQuote(null);
    setConfirmedOrderInitialCustomerID(0);
    setNotice(
      `成交订单 ${order.order_no} 已录入，客户已自动转入「合作中客户」，当前阶段：${stageDefinition(order.stage)?.label || order.stage}。`,
    );
    lastLocalOrderMutationRef.current = { id: order.id, at: Date.now() };
    setDetailOrder(order);
    setDetailHydrated(true);
    detailCacheRef.current.set(order.id, order);
    setDetailViewStage(safeDetailViewStage(order.stage));
    detailOrderIDRef.current = order.id;
    await Promise.all([refreshOrdersAndDashboard(), loadData(true)]);
  };

  const handlePricingSaved = async (order: TradeOrder, convert: boolean) => {
    setPricingOrder(null);
    let current = order;
    if (convert && order.next_stage) {
      const response = await api.post<TradeOrder>(
        `/trade/orders/${order.id}/advance`,
        { to_stage: order.next_stage, note: "报价单转为成交订单" },
      );
      if (response.code !== 0 || !response.data) {
        setDetailOrder(order);
        setError(response.message || "售价与成本已保存，但转为成交订单失败");
        await loadData(true);
        return;
      }
      current = response.data;
    }
    setDetailOrder(current);
    setDetailHydrated(true);
    patchOrderInList(current);
    detailCacheRef.current.set(current.id, current);
    setDetailViewStage(safeDetailViewStage(current.stage));
    setNotice(
      convert
        ? `${current.order_no} 已转为成交订单，当前阶段：${stageDefinition(current.stage)?.label || current.stage}。`
        : "售价与成本已保存，利润已重新计算。",
    );
    await refreshOrdersAndDashboard();
  };

  const completeAIImport = async () => {
    if (!detailOrder || completingAIImport) return;
    setCompletingAIImport(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>(
        `/trade/orders/${detailOrder.id}/ai-import/complete`,
      );
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "确认 AI 导入资料失败");
      }
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setNotice("AI 导入待补标记已清除，现在可以按正常流程继续推进。");
      void refreshOrdersAndDashboard();
    } catch (completeError) {
      setError(
        completeError instanceof Error
          ? completeError.message
          : "确认 AI 导入资料失败",
      );
    } finally {
      setCompletingAIImport(false);
    }
  };

  const returnOrderToPurchase = async () => {
    if (!detailOrder || !returnToPurchaseReason.trim()) {
      setError("请填写发错货、采购错误或需要重购的具体原因。");
      return;
    }
    setReturningToPurchase(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>(
        `/trade/orders/${detailOrder.id}/return-to-purchase`,
        { reason: returnToPurchaseReason.trim() },
      );
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "退回采购失败");
      }
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setDetailViewStage("purchase");
      setReturnToPurchaseOpen(false);
      setReturnToPurchaseReason("");
      setNotice("订单已标记采购异常并退回采购环节，采购岗位已收到提醒。");
      void refreshOrdersAndDashboard();
    } catch (returnError) {
      setError(
        returnError instanceof Error ? returnError.message : "退回采购失败",
      );
    } finally {
      setReturningToPurchase(false);
    }
  };

  const saveSupplierQuote = async (
    availability: TradeItemAvailabilityChange[] = [],
    syncToSheet = true,
    salespersonId?: number,
  ) => {
    if (!detailOrder) return;
    const unavailableIDs = new Set(
      (detailOrder.items || [])
        .filter((item) => {
          const change = availability.find(
            (candidate) => candidate.order_item_id === item.id,
          );
          return change ? change.unavailable : tradeItemUnavailable(item);
        })
        .map((item) => item.id),
    );
    const filledDrafts = quoteDrafts.filter(
      (draft) =>
        isFilledSupplierQuote(draft) && !unavailableIDs.has(draft.order_item_id),
    );
    if (filledDrafts.length === 0 && availability.length === 0)
      return setError("请至少为一个产品填写供应商和单价，或标记无法报价。");
    if (editingSupplierQuoteID && !filledDrafts[0]?.supplier_id)
      return setError("修改报价时请从列表中选择已有供应商。");
    for (let idx = 0; idx < filledDrafts.length; idx += 1) {
      const d = filledDrafts[idx];
      const lead = Number.parseInt(d.lead_time_days, 10);
      if (!Number.isFinite(lead) || lead <= 0) {
        return setError(`第 ${idx + 1} 条报价请填写确切的交期天数（正整数，如 3、7、14）。`);
      }
      if (d.supplier_link.trim() && !safeExternalHttpUrl(d.supplier_link)) {
        return setError(`第 ${idx + 1} 条报价的供应商/商品链接无效，请填写 http:// 或 https:// 网址。`);
      }
    }
    setSavingQuote(true);
    setError("");
    try {
      const quotes = filledDrafts.map((draft) => {
        const quoteCur = (draft.quote_currency || "USD").trim().toUpperCase();
        const rateNum =
          quoteCur === "CNY"
            ? 1
            : Number(draft.exchange_rate) > 0
              ? Number(draft.exchange_rate)
              : resolveMonthlyExchangeRate(settings.pricing_config, quoteCur);
        return {
          order_item_id: draft.order_item_id,
          supplier_id: draft.supplier_id,
          supplier_name: draft.supplier_id ? "" : draft.supplier_name.trim(),
          supplier_website_name: draft.supplier_website_name.trim(),
          supplier_link: safeExternalHttpUrl(draft.supplier_link),
          salesperson_id: salespersonId || detailOrder.owner_id || undefined,
          currency: (draft.currency || "CNY").trim().toUpperCase(),
          unit_price: Number(draft.unit_price || 0),
          quote_currency: quoteCur,
          exchange_rate: rateNum,
          markup_percent: Number(draft.markup_percent || 0),
          quoted_unit_price: Number(draft.quoted_unit_price || 0),
          weight_kg: draft.weight_kg.trim() ? Math.max(0, Number(draft.weight_kg) || 0) : 0,
          moq: Number(draft.moq || 0),
          lead_time_days: Number.parseInt(draft.lead_time_days, 10) || 1,
          valid_until: draft.valid_until,
          notes: draft.notes,
        };
      });
      let message = "供应商报价已更新。";
      if (editingSupplierQuoteID) {
        const response = await api.put<TradeOrder>(
          `/trade/orders/${detailOrder.id}/supplier-quotes/${editingSupplierQuoteID}`,
          quotes[0],
        );
        if (response.code !== 0 || !response.data)
          throw new Error(response.message || "保存供应商报价失败");
        setDetailOrder(response.data);
      } else {
        const response = await api.post<{
          order: TradeOrder;
          saved_quotes: number;
          created_suppliers: TradeSupplier[];
          unavailable_items: number;
          synced_sheet_rows?: number;
          sync_warning?: string;
        }>(`/trade/orders/${detailOrder.id}/supplier-quotes/entry`, {
          quotes,
          availability,
          sync_to_sheet: syncToSheet,
          ...(salespersonId && salespersonId > 0 ? { salesperson_id: salespersonId } : {}),
        });
        if (response.code !== 0 || !response.data)
          throw new Error(response.message || "保存供应商报价失败");
        setDetailOrder(response.data.order);
        const created = response.data.created_suppliers || [];
        message =
          [
            response.data.saved_quotes > 0 &&
              `已保存 ${response.data.saved_quotes} 条采购报价`,
            (response.data.synced_sheet_rows || 0) > 0 &&
              `已自增写入关联报价表 ${response.data.synced_sheet_rows} 行`,
            response.data.sync_warning && response.data.sync_warning,
            created.length > 0 &&
              `自动新增供应商 ${created.map((supplier) => supplier.name).join("、")}`,
            availability.length > 0 &&
              `当前共 ${response.data.unavailable_items} 项产品无法报价`,
          ]
            .filter(Boolean)
            .join("；") + "。";
      }
      setQuoteModalOpen(false);
      setEditingSupplierQuoteID(null);
      setNotice(message);
      await loadData(true);
    } catch (quoteError) {
      setError(
        quoteError instanceof Error ? quoteError.message : "保存供应商报价失败",
      );
    } finally {
      setSavingQuote(false);
    }
  };

  const deleteSupplierQuote = async (quoteID: number) => {
    if (!detailOrder) return;
    if (!window.confirm("确认删除这条供应商报价吗？")) return;
    setError("");
    try {
      const response = await api.delete<TradeOrder>(
        `/trade/orders/${detailOrder.id}/supplier-quotes/${quoteID}`,
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "删除供应商报价失败");
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setNotice("供应商报价已删除。");
      void refreshOrdersAndDashboard();
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "删除供应商报价失败",
      );
    }
  };

  const selectSupplierQuote = async (quoteID: number) => {
    if (!detailOrder) return;
    setError("");
    try {
      const response = await api.post<TradeOrder>(
        `/trade/orders/${detailOrder.id}/supplier-quotes/${quoteID}/select`,
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "采用供应商报价失败");
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setNotice("已采用该供应商报价，采购资料已同步。");
      void refreshOrdersAndDashboard();
    } catch (selectError) {
      setError(
        selectError instanceof Error
          ? selectError.message
          : "采用供应商报价失败",
      );
    }
  };

  const copyOrderModel = async (model: string) => {
    const value = model.trim();
    if (!value) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = value;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        textarea.remove();
        if (!copied) throw new Error("copy failed");
      }
      setNotice(`已复制型号：${value}`);
      setError("");
    } catch {
      setError("复制型号失败，请检查浏览器剪贴板权限。");
    }
  };

  const openCustomerQuoteModal = (
    source?: TradeCustomerQuoteRound,
    editing?: TradeCustomerQuoteRound,
  ) => {
    if (!detailOrder) return;
    setCustomerQuoteSource(source);
    setCustomerQuoteEditing(editing);
    setCustomerQuoteModalOpen(true);
    setError("");
  };

  const saveCustomerQuoteRound = async (payload: CustomerQuoteRoundPayload) => {
    if (!detailOrder) return;
    setSavingCustomerQuote(true);
    setError("");
    try {
      const response = customerQuoteEditing
        ? await api.put<TradeOrder>(
            `/trade/orders/${detailOrder.id}/customer-quotes/${customerQuoteEditing.id}`,
            payload,
          )
        : await api.post<TradeOrder>(
            `/trade/orders/${detailOrder.id}/customer-quotes`,
            payload,
          );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存对客报价失败");
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setCustomerQuoteModalOpen(false);
      const unpriced = payload.items.filter(
        (item) => !(item.unit_price > 0),
      ).length;
      setNotice(
        payload.status === "sent"
          ? "报价已标记为向客户发送。客户确定要哪些产品后，点「客户接受」勾选客户下单的产品。"
          : `对客报价草稿已保存${unpriced > 0 ? `，还有 ${unpriced} 项未填对客单价` : ""}，可以随时点「继续编辑」。`,
      );
      void refreshOrdersAndDashboard();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "保存对客报价失败",
      );
    } finally {
      setSavingCustomerQuote(false);
    }
  };

  const openCustomerQuoteStatus = (
    quote: TradeCustomerQuoteRound,
    status: CustomerQuoteStatusDraft["status"],
  ) => {
    setCustomerQuoteStatusDraft({
      quote,
      status,
      customer_feedback: quote.customer_feedback || "",
      notes: quote.notes || "",
      // The salesman ticks exactly what the customer ordered.
      selected_item_ids: [],
    });
    setError("");
  };

  const saveCustomerQuoteStatus = async () => {
    if (!detailOrder || !customerQuoteStatusDraft) return;
    if (
      customerQuoteStatusDraft.status === "negotiating" &&
      !customerQuoteStatusDraft.customer_feedback.trim()
    ) {
      setError("请记录客户砍价、目标价或其他议价反馈。");
      return;
    }
    if (
      customerQuoteStatusDraft.status === "accepted" &&
      customerQuoteStatusDraft.selected_item_ids.length === 0
    ) {
      setError("请至少勾选一项客户采购的产品。");
      return;
    }
    setSavingCustomerQuoteStatus(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(
        `/trade/orders/${detailOrder.id}/customer-quotes/${customerQuoteStatusDraft.quote.id}/status`,
        {
          status: customerQuoteStatusDraft.status,
          customer_feedback: customerQuoteStatusDraft.customer_feedback.trim(),
          notes: customerQuoteStatusDraft.notes.trim(),
          ...(customerQuoteStatusDraft.status === "accepted"
            ? { selected_item_ids: customerQuoteStatusDraft.selected_item_ids }
            : {}),
        },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "更新报价状态失败");
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setCustomerQuoteStatusDraft(null);
      setNotice(
        `第 ${customerQuoteStatusDraft.quote.round_no} 轮报价已更新为“${customerQuoteStatusLabels[customerQuoteStatusDraft.status]}”。` +
          (customerQuoteStatusDraft.status === "accepted"
            ? `客户下单 ${customerQuoteStatusDraft.selected_item_ids.length} / ${customerQuoteStatusDraft.quote.items.length} 项，其余产品报价保留在报价库。`
            : ""),
      );
      void refreshOrdersAndDashboard();
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "更新报价状态失败",
      );
    } finally {
      setSavingCustomerQuoteStatus(false);
    }
  };

  const openPaymentEditor = (quote: TradeCustomerQuoteRound) => {
    setPaymentQuoteID(quote.id);
    setPaymentStatus(quote.payment_status || "unpaid");
    setPaymentCurrency(quote.payment_currency || quote.currency || "USD");
    setPaidAmount(quote.paid_amount ? String(quote.paid_amount) : "");
    setError("");
  };

  const saveCustomerPayment = async () => {
    if (!detailOrder || !paymentQuoteID) return;
    setSavingPayment(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(
        `/trade/orders/${detailOrder.id}/customer-quotes/${paymentQuoteID}/payment`,
        {
          payment_status: paymentStatus,
          payment_currency: paymentCurrency.trim().toUpperCase(),
          paid_amount: Number(paidAmount || 0),
        },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存付款信息失败");
      lastLocalOrderMutationRef.current = { id: response.data.id, at: Date.now() };
      setDetailOrder(response.data);
      setDetailHydrated(true);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setPaymentQuoteID(null);
      setNotice("客户付款信息已保存。");
      void refreshOrdersAndDashboard();
    } catch (paymentError) {
      setError(
        paymentError instanceof Error ? paymentError.message : "保存付款信息失败",
      );
    } finally {
      setSavingPayment(false);
    }
  };

  const uploadCustomerPaymentProofs = async (
    quoteID: number,
    files: File[],
  ) => {
    if (!detailOrder || files.length === 0) return;
    setUploadingPaymentProof(true);
    setError("");
    try {
      for (const file of files) {
        const body = new FormData();
        body.append("file", file);
        const response = await api.form<TradePaymentProof>(
          `/trade/orders/${detailOrder.id}/customer-quotes/${quoteID}/payment-proofs`,
          body,
        );
        if (response.code !== 0)
          throw new Error(
            response.message || `上传付款凭证 ${file.name} 失败`,
          );
      }
      await loadOrderDetail(detailOrder.id, false);
      setNotice(
        files.length > 1
          ? `已上传 ${files.length} 份付款凭证并关联报价轮次。`
          : "客户付款凭证已上传并关联报价轮次。",
      );
    } catch (proofError) {
      setError(
        proofError instanceof Error ? proofError.message : "上传付款凭证失败",
      );
    } finally {
      setUploadingPaymentProof(false);
    }
  };

  const deleteCustomerPaymentProof = async (proof: TradePaymentProof) => {
    if (!detailOrder || !tradeAccess?.is_admin) return;
    if (!window.confirm(`确定删除付款凭证「${proof.filename || `#${proof.id}`}」吗？删除后可在回收站保留 30 天。`)) return;
    setDeletingPaymentProofID(proof.id);
    setError("");
    try {
      const response = await api.delete(
        `/trade/orders/${detailOrder.id}/payment-proofs/${proof.id}`,
      );
      if (response.code !== 0)
        throw new Error(response.message || "删除付款凭证失败");
      await loadOrderDetail(detailOrder.id, false);
      setNotice("付款凭证已移入回收站，30 天内可由管理员还原。");
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "删除付款凭证失败",
      );
    } finally {
      setDeletingPaymentProofID(null);
    }
  };


  const uploadInspectionFiles = async (
    files: File[],
    itemID: number | null,
    note: string,
    onProgress: (done: number) => void,
    photoCategory?: "product" | "packing",
  ) => {
    if (!detailOrder) return;
    const effectiveCategory =
      photoCategory ||
      photoSheet?.photoCategory ||
      (["packing", "forwarder", "shipment"].includes(detailViewStage) ? "packing" : "product");
    setUploadingInspection(true);
    setError("");
    try {
      for (const [index, file] of files.entries()) {
        const body = new FormData();
        body.append("file", file);
        if (itemID) body.append("order_item_id", String(itemID));
        body.append("note", note);
        body.append("photo_category", effectiveCategory);
        const response = await api.form<TradeInspectionPhoto>(
          `/trade/orders/${detailOrder.id}/inspection-photos`,
          body,
        );
        if (response.code !== 0)
          throw new Error(response.message || `上传第 ${index + 1} 张照片失败`);
        onProgress(index + 1);
      }
      await loadOrderDetail(detailOrder.id, false);
      void loadData(true);
      setNotice(
        effectiveCategory === "packing"
          ? `已上传 ${files.length} 张装箱完成图（箱子 + 标签）。`
          : `已上传 ${files.length} 张产品实拍照片，产品报价库会优先展示这些实拍图。`,
      );
    } finally {
      setUploadingInspection(false);
    }
  };

  const saveDetailPackingPhotoIDs = async (attachmentIDs: number[]) => {
    if (!detailOrder) return;
    const response = await api.put<TradeOrder>(
      `/trade/orders/${detailOrder.id}/packing-photos`,
      { attachment_ids: attachmentIDs },
    );
    if (response.code !== 0 || !response.data) {
      throw new Error(response.message || "保存装箱图归类失败");
    }
    setDetailOrder(response.data);
    patchOrderInList(response.data);
    detailCacheRef.current.set(response.data.id, response.data);
    setNotice(
      attachmentIDs.length > 0
        ? `已将 ${attachmentIDs.length} 张照片归入「装箱完成图（箱子+标签）」。`
        : "已清空装箱完成图，全部图片已移回「产品实拍图」。",
    );
  };

  const uploadOrderQuickPhotos = async (
    order: TradeOrder,
    files: File[],
    item?: TradeOrderItem,
  ) => {
    const images = files.filter((f) => f.type.toLowerCase().startsWith("image/"));
    if (images.length === 0) return;
    setCardUploadingOrderId(order.id);
    setError("");
    try {
      const isPackingStage =
        !item && ["packing", "forwarder", "shipment"].includes(order.stage);
      const photoCategory: "product" | "packing" = isPackingStage ? "packing" : "product";
      for (const rawFile of images) {
        const prepared = await preparePhoto(rawFile, 0);
        const body = new FormData();
        body.append("file", prepared);
        if (item) {
          const response = await api.form<TradeOrder>(
            `/trade/orders/${order.id}/items/${item.id}/images`,
            body,
          );
          if (response.code !== 0) {
            throw new Error(response.message || "上传产品图片失败");
          }
        } else {
          body.append("photo_category", photoCategory);
          body.append("note", isPackingStage ? "箱子+标签装箱图" : "产品实拍图");
          const response = await api.form<TradeInspectionPhoto>(
            `/trade/orders/${order.id}/inspection-photos`,
            body,
          );
          if (response.code !== 0) {
            throw new Error(response.message || "上传订单照片失败");
          }
        }
      }
      const latest = await api.get<TradeOrder>(`/trade/orders/${order.id}`);
      if (latest.code === 0 && latest.data) {
        patchOrderInList(latest.data);
        if (detailOrder?.id === latest.data.id) {
          setDetailOrder(latest.data);
          detailCacheRef.current.set(latest.data.id, latest.data);
        }
      }
      setNotice(
        item
          ? `${order.order_no} · ${itemSKU(item)} 已上传 ${images.length} 张图片并同步至实拍区。`
          : `${order.order_no} 已上传 ${images.length} 张${isPackingStage ? "装箱完成图" : "产品实拍图"}。`,
      );
    } catch (uploadErr) {
      setError(uploadErr instanceof Error ? uploadErr.message : "上传照片失败");
    } finally {
      setCardUploadingOrderId(null);
    }
  };

  const triggerOrderCardPhotoUpload = (order: TradeOrder, item?: TradeOrderItem) => {
    if (cardUploadingOrderId !== null) return;
    const isPackingStage =
      !item && ["packing", "forwarder", "shipment"].includes(order.stage);
    const category = isPackingStage
      ? "packing"
      : order.stage === "inspection"
        ? "inspection"
        : "product";
    void pickPhotosOrFallback(
      {
        title: item
          ? `上传产品图 · ${itemSKU(item)}`
          : isPackingStage
            ? `上传装箱图 · ${order.order_no}`
            : `上传实拍图 · ${order.order_no}`,
        subtitle: item
          ? `${order.order_no} · 上传后自动同步产品明细与实拍区`
          : isPackingStage
            ? "拍摄或选择箱子与标签照片"
            : "拍摄或选择产品外观、铭牌与细节实拍",
        category,
        multiple: true,
        maxCount: 9,
      },
      (files) => uploadOrderQuickPhotos(order, files, item),
      () => {
        cardPhotoTargetRef.current = { order, item };
        cardPhotoInputRef.current?.click();
      },
    );
  };

  const uploadInquiryFiles = async (
    files: File[],
    itemID: number | null,
    _note: string,
    onProgress: (done: number) => void,
  ) => {
    if (!detailOrder || !itemID) throw new Error("请选择对应的产品 SKU");
    let latest: TradeOrder | null = null;
    for (const [index, file] of files.entries()) {
      const body = new FormData();
      body.append("file", file);
      const response = await api.form<TradeOrder>(
        `/trade/orders/${detailOrder.id}/items/${itemID}/images`,
        body,
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || `上传第 ${index + 1} 张图片失败`);
      latest = response.data;
      onProgress(index + 1);
    }
    if (latest) {
      setDetailOrder(latest);
      patchOrderInList(latest);
      detailCacheRef.current.set(latest.id, latest);
    }
    setNotice("产品图片已保存，并已自动同步到「产品实拍图」。");
  };

  const deleteItemImage = async (
    itemID: number,
    imageID: number,
    source: string = "inquiry",
  ) => {
    if (!detailOrder) return;
    if (!window.confirm("确认移除这张产品图片吗？（同步的产品实拍图也会一并移除）")) return;
    setError("");
    try {
      const endpoint =
        source === "inspection"
          ? `/trade/orders/${detailOrder.id}/inspection-photos/${imageID}`
          : `/trade/orders/${detailOrder.id}/items/${itemID}/images/${imageID}`;
      const response = await api.delete<TradeOrder>(endpoint);
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "移除产品图片失败");
      setDetailOrder(response.data);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : "移除产品图片失败",
      );
    }
  };

  const openInspectionGalleryPicker = async (
    itemOverride?: number | null,
    noteOverride?: string,
    categoryOverride?: "product" | "packing",
  ) => {
    if (!detailOrder) return;
    if (noteOverride !== undefined) setInspectionNote(noteOverride);
    if (categoryOverride) setInspectionPhotoCategory(categoryOverride);
    const effectiveItemID = resolveInspectionItemID(
      detailOrder,
      itemOverride === undefined ? inspectionItemID : itemOverride ?? "",
    );
    if (effectiveItemID !== inspectionItemID)
      setInspectionItemID(effectiveItemID);
    setGalleryPickerOpen(true);
    setGallerySelectedIDs([]);
    setGalleryLoading(true);
    setError("");
    try {
      const response = await api.get<{
        list: GalleryImage[];
        total: number;
        page: number;
        size: number;
      }>("/attachments/images?page=1&size=100");
      if (response.code !== 0)
        throw new Error(response.message || "加载图库失败");
      setGalleryImages(response.data?.list || []);
    } catch (galleryError) {
      setError(
        galleryError instanceof Error ? galleryError.message : "加载图库失败",
      );
    } finally {
      setGalleryLoading(false);
    }
  };

  const linkInspectionGalleryImages = async () => {
    if (!detailOrder || gallerySelectedIDs.length === 0) return;
    const effectiveItemID = resolveInspectionItemID(
      detailOrder,
      inspectionItemID,
    );
    if (effectiveItemID !== inspectionItemID)
      setInspectionItemID(effectiveItemID);
    setLinkingGalleryImages(true);
    setError("");
    try {
      const response = await api.post<TradeOrder>(
        `/trade/orders/${detailOrder.id}/inspection-photos/link`,
        {
          order_item_id: effectiveItemID || undefined,
          attachment_ids: gallerySelectedIDs,
          note: inspectionNote.trim(),
          photo_category: inspectionPhotoCategory,
        },
      );
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "关联图库图片失败");
      setDetailOrder(response.data);
      patchOrderInList(response.data);
      detailCacheRef.current.set(response.data.id, response.data);
      setGalleryPickerOpen(false);
      setGallerySelectedIDs([]);
      setNotice(
        inspectionPhotoCategory === "packing"
          ? `已关联 ${gallerySelectedIDs.length} 张图库图片到「装箱完成图（箱子+标签）」。`
          : `已关联 ${gallerySelectedIDs.length} 张图库图片到产品实拍记录。`,
      );
    } catch (linkError) {
      setError(
        linkError instanceof Error ? linkError.message : "关联图库图片失败",
      );
    } finally {
      setLinkingGalleryImages(false);
    }
  };

  const savePositionAssignments = async () => {
    setSavingSettings(true);
    setError("");
    try {
      const response = await api.put<TradePosition[]>(
        "/trade/positions/assignments",
        { assignments: positionsDraft },
      );
      if (response.code !== 0)
        throw new Error(response.message || "保存职位配置失败");
      setPositions(response.data || []);
      setNotice("职位配置已保存。一个员工可以同时属于多个职位。");
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "保存职位配置失败",
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const uploadPIBankDetailsImage = async (file?: File) => {
    if (!file) return;
    if (!file.type.toLowerCase().startsWith("image/")) {
      setError("PI 银行信息仅支持图片文件。");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("PI 银行信息图片不能超过 20MB。");
      return;
    }
    setUploadingPIBankImage(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await api.form<UploadedAttachment>("/upload", body);
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "上传银行信息图片失败");
      const urlResponse = await api.get<{ url: string }>(
        `/files/${response.data.id}`,
      );
      const imageURL =
        urlResponse.code === 0 && urlResponse.data?.url
          ? urlResponse.data.url
          : `/api/files/${response.data.id}/content`;
      setPIProfileDraft((current) => ({
        ...current,
        bank_details_image_attachment_id: response.data?.id,
        bank_details_image_url: imageURL,
      }));
      setNotice("银行账户图片已上传，请保存设置后应用到 PI。");
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "上传银行信息图片失败",
      );
    } finally {
      setUploadingPIBankImage(false);
      if (piBankImageInputRef.current) piBankImageInputRef.current.value = "";
    }
  };

  const saveTradeSettings = async () => {
    setSavingSettings(true);
    setError("");
    try {
      const paymentMethods = paymentMethodsText
        .split(/\n|,|，/)
        .map((value) => value.trim())
        .filter(Boolean);
      const response = await api.put<TradeSettings>("/trade/settings", {
        payment_methods: paymentMethods,
        payment_record_permissions: Object.entries(
          paymentRecordPermissionsDraft,
        ).map(([userID, access]) => ({
          user_id: Number(userID),
          access,
        })),
        pi_profile: piProfileDraft,
      });
      if (response.code !== 0 || !response.data)
        throw new Error(response.message || "保存外贸设置失败");
      setSettings(response.data);
      setPaymentMethodsText(response.data.payment_methods.join("\n"));
      setPaymentRecordPermissionsDraft(
        Object.fromEntries(
          (response.data.payment_record_permissions || []).map(
            (permission) => [permission.user_id, permission.access],
          ),
        ) as Record<number, TradePaymentRecordAccess>,
      );
      setPIProfileDraft({
        ...defaultTradePIProfile(),
        ...(response.data.pi_profile || {}),
      });
      setNotice(
        settingsTab === "pi"
          ? "PI 公司抬头与收款资料已保存。"
          : settingsTab === "payment_permissions"
            ? "员工付款记录权限已保存。"
            : "常用付款方式已保存。",
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "保存外贸设置失败",
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const rememberAndNavigate = (target: string) => {
    persistWorkspaceState();
    setReturnTarget("/trade");
    router.push(target);
  };

  const openChannel = (channelID?: number) => {
    if (!channelID) return;
    if (profile?.id)
      localStorage.setItem(
        `yaerp:channels:${profile.id}:active-channel`,
        String(channelID),
      );
    if (typeof window !== "undefined" && window.innerWidth >= 768) {
      openFloatingChannelWindow({ channelId: channelID });
      return;
    }
    rememberAndNavigate("/channels");
  };

  const activeQuotesCount = useMemo(
    () => quotes.filter((q) => q.stage !== "cancelled").length,
    [quotes],
  );
  const dueFollowupCount = useMemo(
    () =>
      quotes.filter((q) => {
        const u = getFollowupUrgency(q);
        return u.level === "overdue" || u.level === "today";
      }).length,
    [quotes],
  );
  const overdueQuoteAlertCount = Math.max(
    dashboard?.overdue_quote_count || 0,
    dueFollowupCount,
  );

  // 「成交订单」tab focuses on fulfillment stages; pre-deal quotations live in 「客户报价」.
  const visibleStages = useMemo(
    () =>
      STAGES.filter(
        (stage) =>
          !QUOTE_STAGES.includes(stage.key) &&
          (tradeStageEnabled(stage.key, modules) ||
            (modules.show_legacy_stages &&
              (dashboard?.stage_counts?.[stage.key] || 0) > 0)),
      ),
    [modules, dashboard?.stage_counts],
  );

  const selectedOwnerDisplayName = useMemo(() => {
    if (ownerFilter === "all") return "";
    const match = orderOwners.find((o) => o.id === ownerFilter);
    return formatUserDisplayName(match?.name) || `用户 #${ownerFilter}`;
  }, [orderOwners, ownerFilter]);

  const selectedCustomerDisplayName = useMemo(() => {
    if (customerFilter === "all") return "";
    const match = customers.find((c) => c.id === customerFilter);
    return cleanDisplayText(match?.name) || match?.customer_code || `客户 #${customerFilter}`;
  }, [customerFilter, customers]);

  const activeStageFilterLabel = useMemo(() => {
    if (stageFilter === "all") return "";
    if (stageFilter === "cancelled") return "已取消";
    return stageDefinition(stageFilter)?.shortLabel || stageFilter;
  }, [stageFilter]);

  const activeFilterChips = useMemo(
    () =>
      buildTradeActiveFilterChips({
        activeView,
        orderMonth,
        currentMonth,
        search,
        showOnlyMine,
        ownerFilter,
        ownerLabel: selectedOwnerDisplayName,
        customerFilter,
        customerLabel: selectedCustomerDisplayName,
        stageFilter,
        stageLabel: activeStageFilterLabel,
        receivingSubFilter,
        completedSubFilter,
        orderQuickFilter,
        customerOnlyCredit,
      }),
    [
      activeStageFilterLabel,
      activeView,
      completedSubFilter,
      currentMonth,
      customerFilter,
      customerOnlyCredit,
      orderMonth,
      orderQuickFilter,
      ownerFilter,
      receivingSubFilter,
      search,
      selectedCustomerDisplayName,
      selectedOwnerDisplayName,
      showOnlyMine,
      stageFilter,
    ],
  );

  const removeActiveFilterChip = useCallback((key: ActiveFilterChipKey) => {
    switch (key) {
      case "month":
        setMonthChoice(null);
        break;
      case "search":
        setSearch("");
        break;
      case "mine":
        setShowOnlyMine(false);
        break;
      case "owner":
        setOwnerFilter("all");
        break;
      case "customer":
        setCustomerFilter("all");
        break;
      case "stage":
        setStageFilter("all");
        setReceivingSubFilter("all");
        setCompletedSubFilter("all");
        break;
      case "receiving_sub":
        setReceivingSubFilter("all");
        break;
      case "completed_sub":
        setCompletedSubFilter("all");
        break;
      case "quick_filter":
        setOrderQuickFilter("all");
        break;
      case "customer_credit":
        setCustomerOnlyCredit(false);
        break;
    }
  }, []);

  const clearAllActiveFilters = useCallback(() => {
    setSearch("");
    setShowOnlyMine(false);
    if (activeView === "orders") {
      setMonthChoice(null);
      setStageFilter("all");
      setOrderQuickFilter("all");
      setReceivingSubFilter("all");
      setCompletedSubFilter("all");
      setOwnerFilter("all");
      setCustomerFilter("all");
    } else if (activeView === "customers") {
      setCustomerOnlyCredit(false);
    }
  }, [activeView]);
  // Admins/managers edit prices and cost; the order's salesperson edits the
  // selling side only (the server ignores cost fields from them).
  // Staff edit products only until the order reaches receiving; returning it
  // to purchasing unlocks them again.
  const canEditDetailPricing = Boolean(
    !readOnlyImpersonation &&
      detailOrder &&
      detailOrder.stage !== "cancelled" &&
      (detailOrder.access?.can_view_profit ||
        (detailOrder.owner_id === profile?.id &&
          detailOrder.access?.can_view_customer_pricing &&
          !stageAtOrAfter(detailOrder.stage, "receiving"))),
  );
  const canEditCost = Boolean(
    !readOnlyImpersonation &&
      detailOrder?.access?.can_view_profit &&
      detailOrder.stage !== "cancelled",
  );
  // Fields of the stage on screen that this user may change right now.
  const editableStageFields =
    !readOnlyImpersonation &&
    detailOrder &&
    detailViewStage === detailOrder.stage &&
    detailOrder.can_operate_stage
      ? STAGE_DATA_FIELDS[detailOrder.stage] || []
      : [];
  const showFinancial = ["quotation", "inquiry", "completed"].includes(detailViewStage);
  const showPacking = ["packing", "forwarder", "shipment", "completed"].includes(detailViewStage);
  const showPhotos =
    (["receiving", "inspection", "packing", "forwarder", "shipment"].includes(detailViewStage) ||
      (detailViewStage === "completed" && (detailOrder?.inspection_photos || []).length > 0)) &&
    Boolean(
      detailOrder?.access?.can_view_inspection ||
      detailOrder?.access?.can_view_packing ||
      detailOrder?.access?.can_view_forwarder ||
      (detailViewStage === "receiving" && detailOrder?.access?.can_view_receiving),
    );
  const canHandleMoney = showFinancial || detailViewStage === "purchase";
  const stagePending = savingStage || uploadingInspection || parcelDirty || forwarderDirty;
  const blockers = parcelDirty
    ? ["请先保存包裹资料"]
    : forwarderDirty
      ? [isDomesticOrder(detailOrder) ? "请先保存国内发货资料" : "请先保存发往货代资料"]
      : detailOrder?.advance_blockers || [];
  useEffect(() => {
    setStageErrorHighlight(false);
  }, [detailOrder?.id, detailViewStage]);

  const goToTask = (msg: string) => {
    if (!detailOrder) return;
    const proof = msg.includes("付款凭证");
    const packingGroupBlocker =
      detailOrder.stage === "packing" &&
      (msg.includes("装箱组合") || msg.includes("箱组") || (detailOrder.packing_groups || []).length === 0);
    const id = proof
      ? "quotation"
      : msg.includes("照片")
        ? "photos"
        : msg.includes("导入")
          ? "import"
          : packingGroupBlocker
            ? "packing"
            : detailOrder.stage === "forwarder"
              ? "forwarder"
              : detailOrder.stage === "shipment"
                ? "shipment"
                : detailOrder.stage === "supplier_quote"
                  ? "quotes"
                  : detailOrder.stage === "quotation"
                    ? "quotation"
                    : "items";
    setStageErrorHighlight(true);
    setDetailViewStage(proof ? "quotation" : safeDetailViewStage(detailOrder.stage));
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const sectionEl = document.getElementById("trade-drawer-" + id);
        const focused = scrollAndFocusFirstInvalid(
          sectionEl || detailDrawerScrollRef.current,
          { preferMissing: true },
        );
        if (!focused) {
          sectionEl?.scrollIntoView({ block: "start", behavior: "smooth" });
        }
      });
    });
  };

  const stageColumns = detailOrder
    ? stageColumnsFor(detailViewStage, detailOrder, showPackingCustomsFields)
    : [];
  const canEditPurchaseStage = editableStageFields.some(
    (field) => field.key === "purchase_price",
  );
  const canSyncInlineQuotes = Boolean(
    detailOrder &&
      detailOrder.stage !== "cancelled" &&
      detailOrder.access?.can_view_supplier_pricing &&
      (canEditCost || canEditPurchaseStage || detailOrder.access?.can_edit_procurement),
  );
  const detailOrderSkuKey = useMemo(
    () =>
      (detailOrder?.items || [])
        .map((it) => itemSKU(it).trim())
        .filter(Boolean)
        .join("|"),
    [detailOrder?.items],
  );
  const detailNeedsInlineQuoteMatches = Boolean(
    detailHydrated &&
      detailOrder?.id &&
      canSyncInlineQuotes &&
      detailOrderSkuKey &&
      (detailViewStage === "purchase" ||
        detailViewStage === "supplier_quote" ||
        detailViewStage === "quotation" ||
        (detailViewStage === "completed" &&
          (detailOrder.items || []).some(
            (it) =>
              !tradeItemExcluded(it) &&
              Math.max(0, (it.quantity || 0) - (it.cancelled_quantity || 0)) > 0 &&
              !(it.purchase_price > 0),
          ))),
  );
  useEffect(() => {
    if (!detailNeedsInlineQuoteMatches || !detailOrder) {
      if (!detailOrder?.id) setOrderQuoteMatches({});
      return;
    }
    const skus = Array.from(
      new Set(
        (detailOrder.items || [])
          .map((it) => itemSKU(it).trim())
          .filter(Boolean),
      ),
    );
    if (skus.length === 0) return;
    const cacheKey = `${quoteBindingsVersion}:${[...skus].sort().join("|")}`;
    const cached = quoteMatchCacheRef.current.get(cacheKey);
    if (cached) {
      setOrderQuoteBindingCount(cached.bindingCount);
      setOrderQuoteMatches(cached.results);
      setLoadingOrderQuoteMatches(false);
      return;
    }
    let cancelled = false;
    setLoadingOrderQuoteMatches(true);
    void api
      .post<TradeQuoteSheetBatchMatchResponse>("/trade/quote-sheets/batch-match", {
        skus,
        per_sku_limit: 5,
      })
      .then((res) => {
        if (cancelled) return;
        if (res.code === 0 && res.data) {
          const bindingCount = res.data.binding_count || 0;
          const results = res.data.results || {};
          if (quoteMatchCacheRef.current.size > 40) {
            quoteMatchCacheRef.current.clear();
          }
          quoteMatchCacheRef.current.set(cacheKey, { bindingCount, results });
          setOrderQuoteBindingCount(bindingCount);
          setOrderQuoteMatches(results);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingOrderQuoteMatches(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailNeedsInlineQuoteMatches, detailOrder, quoteBindingsVersion]);

  const applyQuoteMatchToOrderItem = async (
    item: TradeOrderItem,
    match: TradeQuoteSheetMatch,
  ) => {
    if (!detailOrder) return;
    const nextPrice = match.supplier_price && match.supplier_price > 0 ? match.supplier_price : item.purchase_price;
    const nextCurrency = (match.supplier_currency || item.purchase_currency || "CNY").toUpperCase();
    const nextSupplier = (match.supplier_name || "").trim() || item.supplier_name || "";
    const nextLink = safeExternalHttpUrl(match.supplier_link) || item.supplier_link || "";
    const parsedMatchWeight = match.weight_kg ? Number(match.weight_kg.replace(/[^\d.]/g, "")) : 0;
    const nextWeight = Number.isFinite(parsedMatchWeight) && parsedMatchWeight > 0 ? parsedMatchWeight : item.weight_kg || 0;
    if (canEditCost) {
      await savePricingCell(item, {
        supplier_name: nextSupplier,
        supplier_link: nextLink,
        weight_kg: nextWeight,
        purchase_currency: nextCurrency,
        purchase_price: nextPrice,
      });
      setNotice(
        `已从报价表同步第 ${item.line_no} 行：${nextSupplier ? `${nextSupplier} · ` : ""}${nextCurrency} ${nextPrice}${nextLink ? "（已关联商品链接）" : ""}`,
      );
      return;
    }
    if (canEditPurchaseStage) {
      setSavingStage(true);
      try {
        const draft: Record<string, string> = {
          ...stageDraftForItem(detailOrder.stage, item),
          supplier_name: nextSupplier,
          purchase_currency: nextCurrency,
          purchase_price: nextPrice > 0 ? String(nextPrice) : "",
        };
        const stagePayload = {
          ...stagePayloadForItem(detailOrder.stage, item, draft),
          supplier_link: nextLink,
          weight_kg: nextWeight,
        };
        const response = await api.put<TradeOrder>(`/trade/orders/${detailOrder.id}/stage-data`, {
          items: [stagePayload],
        });
        if (response.code !== 0 || !response.data) {
          throw new Error(response.message || "同步采购单价失败");
        }
        await applyEditedOrder(response.data);
        setNotice(
          `已从报价表同步第 ${item.line_no} 行：${nextSupplier ? `${nextSupplier} · ` : ""}${nextCurrency} ${nextPrice}`,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "同步采购单价失败");
      } finally {
        setSavingStage(false);
      }
    }
  };

  const matchedQuoteItemCount = useMemo(() => {
    if (!detailOrder || !canSyncInlineQuotes) return 0;
    return (detailOrder.items || []).filter((item) => {
      const summary = orderQuoteMatches[itemSKU(item).trim()];
      return Boolean(summary && summary.match_count > 0 && (summary.latest_supplier_price || 0) > 0);
    }).length;
  }, [canSyncInlineQuotes, detailOrder, orderQuoteMatches]);

  const showHeaderQuoteBulkSync = Boolean(
    canSyncInlineQuotes &&
      matchedQuoteItemCount > 0 &&
      (detailViewStage === "purchase" ||
        detailViewStage === "supplier_quote" ||
        detailViewStage === "quotation" ||
        (detailViewStage === "completed" &&
          (detailOrder?.items || []).some(
            (it) =>
              !tradeItemExcluded(it) &&
              Math.max(0, (it.quantity || 0) - (it.cancelled_quantity || 0)) > 0 &&
              !(it.purchase_price > 0),
          ))),
  );

  const bulkSyncOrderQuotes = async (mode: "latest_empty" | "lowest_empty" | "latest_all") => {
    if (!detailOrder || !canSyncInlineQuotes || syncingBulkQuotes) return;
    const candidates = (detailOrder.items || [])
      .map((item) => {
        if (
          tradeItemExcluded(item) ||
          Math.max(0, (Number(item.quantity) || 0) - (Number(item.cancelled_quantity) || 0)) <= 0
        ) {
          return null;
        }
        const summary = orderQuoteMatches[itemSKU(item).trim()];
        if (!summary || !summary.top_matches?.length) return null;
        if (mode !== "latest_all" && item.purchase_price > 0) return null;
        let picked: TradeQuoteSheetMatch | undefined;
        if (mode === "lowest_empty") {
          const targetCur = (item.purchase_currency || summary.latest_supplier_currency || "CNY").toUpperCase();
          const sameCurMatches = summary.top_matches.filter(
            (m) => (m.supplier_price ?? 0) > 0 && (m.supplier_currency || "CNY").toUpperCase() === targetCur,
          );
          const pool = sameCurMatches.length > 0
            ? sameCurMatches
            : summary.top_matches.filter((m) => (m.supplier_price ?? 0) > 0);
          picked = [...pool].sort((a, b) => (a.supplier_price ?? 9e9) - (b.supplier_price ?? 9e9))[0];
        } else {
          picked = summary.top_matches.find((m) => (m.supplier_price ?? 0) > 0) || summary.top_matches[0];
        }
        if (!picked || !(picked.supplier_price && picked.supplier_price > 0)) return null;
        return { item, match: picked };
      })
      .filter((entry): entry is { item: TradeOrderItem; match: TradeQuoteSheetMatch } => entry !== null);

    if (candidates.length === 0) {
      setNotice(
        mode === "latest_all"
          ? "当前订单没有可从关联报价表同步的型号。"
          : "所有已匹配型号都已填写采购单价（如需更新可点「覆盖同步」）。",
      );
      return;
    }

    setSyncingBulkQuotes(true);
    setError("");
    try {
      let response;
      if (canEditCost) {
        response = await api.put<TradeOrder>(`/trade/orders/${detailOrder.id}/pricing`, {
          items: candidates.map(({ item, match }) => ({
            order_item_id: item.id,
            sku: item.sku || item.product_name,
            product_name: item.product_name,
            specification: item.specification,
            quantity: item.quantity,
            unit: item.unit,
            sales_price: item.quoted_price,
            freight_amount: item.freight_amount || 0,
            supplier_name: (match.supplier_name || "").trim() || item.supplier_name || "",
            supplier_link: safeExternalHttpUrl(match.supplier_link) || item.supplier_link || "",
            weight_kg:
              match.weight_kg && Number(match.weight_kg.replace(/[^\d.]/g, "")) > 0
                ? Number(match.weight_kg.replace(/[^\d.]/g, ""))
                : item.weight_kg || 0,
            purchase_currency: (match.supplier_currency || item.purchase_currency || "CNY").toUpperCase(),
            purchase_price: match.supplier_price || item.purchase_price,
          })),
        });
      } else {
        response = await api.put<TradeOrder>(`/trade/orders/${detailOrder.id}/stage-data`, {
          items: candidates.map(({ item, match }) => {
            const draft: Record<string, string> = {
              ...stageDraftForItem(detailOrder.stage, item),
              supplier_name: (match.supplier_name || "").trim() || item.supplier_name || "",
              purchase_currency: (match.supplier_currency || item.purchase_currency || "CNY").toUpperCase(),
              purchase_price: String(match.supplier_price || item.purchase_price),
            };
            return {
              ...stagePayloadForItem(detailOrder.stage, item, draft),
              supplier_link: safeExternalHttpUrl(match.supplier_link) || item.supplier_link || "",
              weight_kg:
                match.weight_kg && Number(match.weight_kg.replace(/[^\d.]/g, "")) > 0
                  ? Number(match.weight_kg.replace(/[^\d.]/g, ""))
                  : item.weight_kg || 0,
            };
          }),
        });
      }
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "批量同步报价表采购单价失败");
      }
      await applyEditedOrder(response.data);
      setNotice(`已从关联报价表一键同步 ${candidates.length} 个型号的供应商与采购单价。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "批量同步失败");
    } finally {
      setSyncingBulkQuotes(false);
    }
  };

  const saveQuickDomesticFreight = async () => {
    if (!detailOrder || savingDomesticFreight) return;
    const parsed = Number(domesticFreightDraft.trim() === "" ? "0" : domesticFreightDraft);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("国内物流费必须为不小于 0 的数字");
      return;
    }
    setSavingDomesticFreight(true);
    setError("");
    try {
      const res = await api.put<TradeOrder>(`/trade/orders/${detailOrder.id}/profit-supplement`, {
        actual_freight_currency: "CNY",
        actual_freight_amount: parsed,
        actual_freight_to_cny_rate: 1,
        actual_freight_confirmed: true,
        actual_freight_notes: domesticFreightNoteDraft.trim() || (parsed === 0 ? "客户到付/免运费" : "国内快递费"),
      });
      if (res.code !== 0 || !res.data) {
        throw new Error(res.message || "保存国内物流费失败");
      }
      await applyEditedOrder(res.data);
      setDomesticFreightEditing(false);
      setNotice(parsed > 0 ? `已更新国内物流费 CNY ${parsed.toFixed(2)}` : "已标记为国内到付 / 免运费");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存国内物流费失败");
    } finally {
      setSavingDomesticFreight(false);
    }
  };

  openOrderByIDRef.current = openOrderByID;

  const orderTrackingKey = useMemo(() => {
    if (!detailOrder) return "";
    const parts: string[] = [];
    const dom = (detailOrder.domestic_tracking_no || detailOrder.shipment?.domestic_tracking_no || "").trim();
    if (dom) parts.push(dom);
    for (const p of detailOrder.parcels || []) {
      const t = (p.tracking_no || "").trim();
      if (t) parts.push(t);
    }
    return parts.join("|");
  }, [detailOrder]);

  const hasOrderTrackingNumbers = orderTrackingKey.length > 0;
  const showSupplierColumns = Boolean(
    (canHandleMoney || detailViewStage==="supplier_quote") && detailOrder?.access?.can_view_supplier &&
      !stageColumns.some((field) => field.key === "supplier_name") &&
      (detailOrder.access.can_view_profit ||
        detailOrder.access.can_view_supplier_pricing ||
        detailViewStage === "supplier_quote"),
  );
  const showPurchaseColumn = Boolean(
    (canHandleMoney || detailViewStage==="supplier_quote") && detailOrder?.access?.can_view_supplier_pricing &&
      !stageColumns.some((field) => field.key === "purchase_price") &&
      (detailOrder.access.can_view_profit ||
        detailOrder.access.can_view_supplier_pricing ||
        detailViewStage === "supplier_quote"),
  );
  const shipmentEditable = Boolean(
    !readOnlyImpersonation &&
      detailOrder?.stage === "shipment" &&
      detailOrder.can_operate_stage,
  );
  const forwarderEditable = Boolean(
    !readOnlyImpersonation &&
      detailOrder &&
      detailOrder.stage !== "cancelled" &&
      ((detailOrder.stage === "forwarder" && detailOrder.can_operate_stage) ||
        (stageAtOrAfter(detailOrder.stage, "packing") &&
          (detailOrder.access?.can_view_profit ||
            (detailOrder.stage !== "completed" &&
              (tradeAccess?.position_codes?.includes("forwarder") ||
                tradeAccess?.position_codes?.includes("logistics") ||
                (isDomesticOrder(detailOrder) && detailOrder.owner_id === profile?.id) ||
                (detailOrder.stage === "packing" &&
                  tradeAccess?.position_codes?.includes("packing"))))))),
  );
  const canSwitchDeliveryScope = Boolean(
    !readOnlyImpersonation &&
      detailOrder &&
      detailOrder.stage !== "cancelled" &&
      (canManageTradeAll ||
        detailOrder.owner_id === profile?.id ||
        tradeAccess?.position_codes?.includes("packing") ||
        tradeAccess?.position_codes?.includes("forwarder") ||
        tradeAccess?.position_codes?.includes("logistics")),
  );
  const switchOrderDeliveryScope = async (
    order: TradeOrder,
    nextScope: "international" | "domestic",
  ) => {
    if (switchingDeliveryScope) return;
    setSwitchingDeliveryScope(true);
    setError("");
    try {
      const response = await api.put<TradeOrder>(
        `/trade/orders/${order.id}/delivery-scope`,
        { delivery_scope: nextScope },
      );
      if (response.code !== 0 || !response.data) {
        throw new Error(response.message || "切换发货方式失败");
      }
      const updated = response.data;
      setDetailOrder(updated);
      patchOrderInList(updated);
      if (nextScope === "domestic" && detailViewStage === "shipment") {
        setDetailViewStage(safeDetailViewStage(updated.stage));
      }
      setNotice(
        nextScope === "domestic"
          ? `${updated.order_no} 已切换为「发国内（免国外物流）」，自动跳过国际发货环节。`
          : `${updated.order_no} 已切换为「国际物流发货」。`,
      );
      void refreshOrdersAndDashboard();
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换发货方式失败");
    } finally {
      setSwitchingDeliveryScope(false);
    }
  };
  const canDeleteEarlyItems = Boolean(
    detailOrder?.access?.can_add_items &&
      QUOTE_STAGES.includes(detailOrder.stage),
  );
  const detailStages = STAGES.filter(
    (stage) =>
      !(isDomesticOrder(detailOrder) && stage.key === "shipment" && detailOrder?.stage !== "shipment") &&
      (tradeStageEnabled(stage.key, modules) ||
        stage.key === detailOrder?.stage ||
        stage.key === detailViewStage),
  );
  const workflowSummary = STAGES.filter((stage) =>
    tradeStageEnabled(stage.key, modules),
  )
    .filter((stage) => stage.key !== "completed")
    .map((stage) => stage.shortLabel);

  const paymentOptions = settings.payment_methods.length
    ? settings.payment_methods
    : ["T/T 电汇"];

  return (
      <div className="min-h-[calc(100dvh-var(--mobile-tabbar-offset)-var(--mobile-impersonation-offset))] bg-[#F8F9FB] text-slate-900 md:min-h-[calc(100dvh-var(--app-topbar-height))]">
        <CurrencySearchEnhancer />
        <datalist id="trade-payment-options">
          {paymentOptions.map((method) => (
            <option key={method} value={method} />
          ))}
        </datalist>

        <header
          data-yaerp-trade-header="true"
          className="sticky top-[var(--mobile-impersonation-offset)] z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur md:top-[var(--app-topbar-height)]"
        >
          <div className="mx-auto flex min-h-12 max-w-[1680px] flex-wrap items-center justify-between gap-x-2 gap-y-2 px-3 py-2 md:gap-x-3 md:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Link
                href="/"
                className="yaerp-hide-in-apk inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 md:hidden"
                title="返回工作台"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="yaerp-hide-in-apk hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-white sm:flex md:hidden">
                <BriefcaseBusiness className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold tracking-tight text-slate-950 md:text-base">外贸业务中心</h1>
                <p className="truncate text-[11px] text-slate-500">
                  {tradeAccess?.scope_label ||
                    [
                      modules.quotation ? "" : "成交订单",
                      ...workflowSummary,
                      "利润核算",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                </p>
              </div>
            </div>
            <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setScanModalState({ open: true, initialCode: "" })}
                className="yaerp-hide-in-apk inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50/80 px-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 sm:px-2.5"
                title="扫描或输入 YaERP 加密二维码、Ordoro 条码或 SKU 查询对应产品与订单"
              >
                <QrCode className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">扫码查单</span>
              </button>
              {(tradeAccess?.can_view_supplier_pricing || tradeAccess?.can_view_customer_pricing) && (
                <button
                  type="button"
                  onClick={() => setQuoteSheetLookupOpen(true)}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-teal-200 bg-teal-50/80 px-2 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 sm:px-2.5"
                  title={
                    adminMode
                      ? "在已关联的历史报价表中按型号速查不同时间与供应商价格"
                      : "输入具体产品型号（≥3位）速查历史采购参考价与历史对客报价"
                  }
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">
                    {adminMode ? "查报价表" : "查型号参考价"}
                  </span>
                </button>
              )}
              {(ordoroConfigured || adminMode) && (
                <OrdoroAutoSyncStatusPill
                  configured={ordoroConfigured || adminMode}
                  readOnly={readOnlyImpersonation}
                  onClick={() => setOrdoroAutoSyncOpen(true)}
                  onSynced={() => void loadData(true)}
                />
              )}
              {/* Secondary Tools & Config Dropdown — prevents desktop header overflow */}
              <div ref={headerToolsMenuRef} className="relative">
                <button
                  type="button"
                  data-tour="trade-settings-btn"
                  onClick={() => setHeaderToolsMenuOpen((open) => !open)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-xs font-medium transition sm:px-2.5 ${
                    headerToolsMenuOpen
                      ? "border-[#2F567E] bg-[#2F567E]/8 text-[#2F567E]"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                  title="工具、汇率、物流接口、引导与流程权限设置"
                >
                  <Settings className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  <span className="hidden md:inline">工具与设置</span>
                  <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                </button>
                {headerToolsMenuOpen && (
                  <div className="absolute right-0 top-full z-40 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/12 ring-1 ring-slate-900/[0.04]">
                    {canSyncFreightPaste && (
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderToolsMenuOpen(false);
                          setFreightPasteOpen(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-teal-800 hover:bg-teal-50"
                      >
                        <Truck className="h-3.5 w-3.5 shrink-0 text-teal-600" />
                        <span>粘贴同步货代运费</span>
                      </button>
                    )}
                    {tradeAccess?.can_create_customers && !readOnlyImpersonation && (
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderToolsMenuOpen(false);
                          openCustomerModal("manual");
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <UserPlus className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        <span>录入新客户</span>
                      </button>
                    )}
                    {(adminMode || canManageTradeAll) && (
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderToolsMenuOpen(false);
                          setSettingsTab("pricing");
                          setSettingsOpen(true);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-sky-50"
                      >
                        <span className="flex items-center gap-2.5">
                          <Calculator className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                          <span>本月汇率与报价策略</span>
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-[#2F567E]">
                          $1=¥{resolveMonthlyExchangeRate(settings.pricing_config, "USD", currentYearMonth())}
                        </span>
                      </button>
                    )}
                    {adminMode && (
                      <>
                        <div className="my-1 border-t border-slate-100" />
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderToolsMenuOpen(false);
                            setSettingsOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Settings className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                          <span>流程模块、职位与权限设置</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderToolsMenuOpen(false);
                            setQuoteSheetBindingsOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                          <span>关联历史报价表</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderToolsMenuOpen(false);
                            setTrackingSettingsOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Truck className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                          <span>物流跟踪 API 接口设置</span>
                        </button>
                      </>
                    )}
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderToolsMenuOpen(false);
                        setGuideInitialRole(undefined);
                        setGuideOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Compass className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                      <span>分岗位实景操作引导</span>
                    </button>
                    <Link
                      href="/trade/guide"
                      onClick={() => setHeaderToolsMenuOpen(false)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      <span>外贸 ERP 完整岗位手册</span>
                    </Link>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void loadData(true)}
                disabled={refreshing}
                className="yaerp-hide-in-apk inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                title="刷新业务数据"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
              </button>
              {tradeAccess?.can_create_orders && !readOnlyImpersonation && (
                <div data-tour="trade-create-actions" className="flex items-center gap-1.5 sm:gap-2">
                  <div ref={importMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setImportMenuOpen((open) => !open)}
                    className="inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-slate-200/90 bg-white px-2 text-xs font-medium leading-none text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/40 hover:text-indigo-800 sm:gap-1.5 sm:px-2.5"
                  >
                    <CloudDownload className="h-3.5 w-3.5 shrink-0 text-indigo-500/80" />
                    <span className="sm:hidden">导入</span>
                    <span className="hidden sm:inline">导入订单</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </button>
                  {importMenuOpen && (
                    <div className="absolute right-0 top-full z-40 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/12 ring-1 ring-slate-900/[0.04]">
                      <div className="px-2.5 py-1.5 text-[11px] font-semibold tracking-wide text-slate-400">
                        选择导入方式
                      </div>
                      {ordoroConfigured ? (
                        <button
                          type="button"
                          onClick={() => {
                            setImportMenuOpen(false);
                            setOrdoroImportOpen(true);
                          }}
                          className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-[#2F567E]/[0.06]"
                        >
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
                            <CloudDownload className="h-4 w-4" />
                          </span>
                          <span>
                            <span className="block text-xs font-semibold text-slate-900">从 Ordoro 同步导入</span>
                            <span className="block text-[11px] text-slate-400">自动识别已导入订单与运单号</span>
                          </span>
                        </button>
                      ) : adminMode ? (
                        <button
                          type="button"
                          onClick={() => {
                            setImportMenuOpen(false);
                            setSettingsTab("ordoro");
                            setSettingsOpen(true);
                          }}
                          className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-slate-50"
                        >
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
                            <CloudDownload className="h-4 w-4" />
                          </span>
                          <span>
                            <span className="block text-xs font-semibold text-slate-700">配置 Ordoro API 密钥</span>
                            <span className="block text-[11px] text-slate-400">当前账号尚未配置 Ordoro，点击开通</span>
                          </span>
                        </button>
                      ) : null}
                      {(ordoroConfigured || adminMode) && (
                        <button
                          type="button"
                          onClick={() => {
                            setImportMenuOpen(false);
                            setOrdoroAutoSyncOpen(true);
                          }}
                          className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-[#2F567E]/[0.06]"
                        >
                          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-[#2F567E]">
                            <RefreshCw className="h-4 w-4" />
                          </span>
                          <span>
                            <span className="block text-xs font-semibold text-slate-900">Ordoro 自动定时同步</span>
                            <span className="block text-[11px] text-slate-400">自动导入已付款订单与回写 DHL/UPS 运单</span>
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setImportMenuOpen(false);
                          setFreightPasteOpen(true);
                        }}
                        className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-teal-50/70"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                          <Truck className="h-4 w-4" />
                        </span>
                        <span>
                          <span className="block text-xs font-semibold text-slate-900">粘贴匹配货代运费（推荐）</span>
                          <span className="block text-[11px] text-slate-400">免上传表格 · 复制型号/整行自动同步</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImportMenuOpen(false);
                          setSheetImportOpen(true);
                        }}
                        className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-[#2F567E]/[0.06]"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                          <FileSpreadsheet className="h-4 w-4" />
                        </span>
                        <span>
                          <span className="block text-xs font-semibold text-slate-900">导入月度 Excel 订单表</span>
                          <span className="block text-[11px] text-slate-400">批量解析订单金额、地址与打包图</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImportMenuOpen(false);
                          void openAIImport();
                        }}
                        className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-[#2F567E]/[0.06]"
                      >
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-[#2F567E]">
                          <Sparkles className="h-4 w-4" />
                        </span>
                        <span>
                          <span className="block text-xs font-semibold text-slate-900">合同导入</span>
                          <span className="block text-[11px] text-slate-400">图片、Excel 工作表或粘贴文本</span>
                        </span>
                      </button>
                    </div>
                  )}
                  </div>
                  {(modules.quotation || activeView === "quotes") && (
                    <button
                      type="button"
                      onClick={() => openOrderModal()}
                      className={`hidden h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold leading-none transition sm:inline-flex ${
                        activeView === "quotes"
                          ? "bg-[#2F567E] text-white shadow-2xs hover:bg-[#254668]"
                          : "border border-sky-200 bg-sky-50/60 text-[#2F567E] hover:bg-sky-100/70"
                      }`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>新建报价</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      activeView === "quotes" ? openOrderModal() : setConfirmedOrderOpen(true)
                    }
                    className={`inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold leading-none transition sm:px-3 ${
                      activeView === "quotes"
                        ? "border border-slate-200/90 bg-white text-slate-700 hover:bg-slate-50"
                        : "bg-[#2F567E] text-white shadow-2xs hover:bg-[#254668]"
                    }`}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span className="sm:hidden">{activeView === "quotes" ? "报价" : "录单"}</span>
                    <span className="hidden sm:inline">录入成交订单</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-[1600px] px-2 pt-1.5 pb-20 sm:pb-3 md:p-5">
          <input
            ref={cardPhotoInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files || []);
              event.target.value = "";
              const target = cardPhotoTargetRef.current;
              cardPhotoTargetRef.current = null;
              if (target && files.length > 0) {
                void uploadOrderQuickPhotos(target.order, files, target.item);
              }
            }}
          />

          {/* APK-only ultra-compact 1-line quick action bar (replaces hidden web header actions with zero top whitespace) */}
          <div className="yaerp-apk-only-flex mb-1.5 items-center gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none] md:hidden">
            {tradeAccess?.can_create_orders && !readOnlyImpersonation && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    activeView === "quotes" ? openOrderModal() : setConfirmedOrderOpen(true)
                  }
                  className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#2F567E] px-2.5 text-xs font-semibold text-white shadow-2xs active:scale-[0.98]"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>{activeView === "quotes" ? "新建报价" : "录单"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileToolsSheetOpen("import")}
                  className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50/75 px-2.5 text-xs font-semibold text-indigo-800 active:scale-[0.98]"
                >
                  <CloudDownload className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                  <span>{ordoroConfigured ? "Ordoro / 导入" : "导入"}</span>
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                </button>
              </>
            )}
            {(tradeAccess?.can_view_supplier_pricing || tradeAccess?.can_view_customer_pricing) && (
              <button
                type="button"
                onClick={() => setQuoteSheetLookupOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-teal-200 bg-teal-50/80 px-2.5 text-xs font-semibold text-teal-800 active:scale-[0.98]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
                <span>{adminMode ? "查报价表" : "查参考价"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileToolsSheetOpen("tools")}
              className="ml-auto inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 active:scale-[0.98]"
            >
              <Settings className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <span>工具</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
            </button>
          </div>

          {(error || notice) && (
            <div
              className={`mb-2 flex items-start justify-between gap-2.5 rounded-lg border px-3 py-2 text-xs sm:mb-3 sm:px-4 sm:py-3 sm:text-sm ${error ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}
            >
              <span>{error || notice}</span>
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setNotice("");
                }}
                className="shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            {/* Tier 1: Primary Workspace Tabs + Prominent Period Control Pill */}
            <div className="flex flex-col gap-1.5 border-b border-slate-200 px-2 py-1.5 md:gap-2.5 md:px-3 md:py-2.5 lg:flex-row lg:items-center lg:justify-between">
              <div data-tour="trade-view-tabs" className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-0.5 md:p-1 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                <button
                  type="button"
                  onClick={() => switchTradeView("orders")}
                  className={`inline-flex h-7 shrink-0 items-center justify-center rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:px-3.5 md:text-xs ${activeView === "orders" ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80" : "text-slate-500 hover:text-slate-800"}`}
                >
                  成交订单
                </button>
                {canViewProcurementWorkbench && (
                  <button
                    type="button"
                    data-tour="trade-tab-procurement"
                    onClick={() => switchTradeView("procurement")}
                    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:gap-1.5 md:px-3.5 md:text-xs ${activeView === "procurement" ? "bg-white text-[#2F567E] shadow-2xs ring-1 ring-[#2F567E]/25" : "text-slate-500 hover:text-slate-800"}`}
                    title="跨月全量待采购队列"
                  >
                    <ShoppingCart className="h-3.5 w-3.5" />
                    <span>采购工作台</span>
                    {(dashboard?.purchase_count || 0) > 0 && (
                      <span
                        className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                          activeView === "procurement"
                            ? "bg-[#2F567E] text-white"
                            : "bg-violet-100 text-violet-700"
                        }`}
                      >
                        {dashboard?.purchase_count}
                      </span>
                    )}
                  </button>
                )}
                {(modules.quotation ||
                  quotes.length > 0 ||
                  activeView === "quotes" ||
                  Boolean(
                    tradeAccess?.is_admin ||
                      tradeAccess?.is_manager ||
                      tradeAccess?.can_view_supplier_pricing ||
                      tradeAccess?.can_create_orders,
                  )) && (
                  <button
                    type="button"
                    data-tour="trade-tab-quotes"
                    onClick={() => switchTradeView("quotes")}
                    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:gap-1.5 md:px-3.5 md:text-xs ${activeView === "quotes" ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80" : "text-slate-500 hover:text-slate-800"}`}
                  >
                    <span>客户报价</span>
                    {activeQuotesCount > 0 && (
                      <span
                        className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                          dueFollowupCount > 0
                            ? "bg-rose-500 text-white"
                            : activeView === "quotes"
                              ? "bg-[#2F567E]/15 text-[#2F567E]"
                              : "bg-slate-200 text-slate-600"
                        }`}
                        title={dueFollowupCount > 0 ? `${dueFollowupCount} 条报价今日或逾期需跟进` : undefined}
                      >
                        {activeQuotesCount}
                      </span>
                    )}
                  </button>
                )}
                {(modules.quotation ||
                  activeView === "products" ||
                  Boolean(
                    tradeAccess?.is_admin ||
                      tradeAccess?.is_manager ||
                      tradeAccess?.can_view_supplier_pricing ||
                      tradeAccess?.can_view_customer_pricing ||
                      tradeAccess?.can_create_orders,
                  )) && (
                  <button
                    type="button"
                    data-tour="trade-tab-quote-library"
                    onClick={() => switchTradeView("products")}
                    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:gap-1.5 md:px-3.5 md:text-xs ${activeView === "products" ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80" : "text-slate-500 hover:text-slate-800"}`}
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>{tradeAccess?.is_procurement_only ? "采购核价库" : "核价与报价库"}</span>
                  </button>
                )}
                {tradeAccess?.can_view_customers && (
                  <button
                    type="button"
                    data-tour="trade-tab-customers"
                    onClick={() => switchTradeView("customers")}
                    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:gap-1.5 md:px-3.5 md:text-xs ${activeView === "customers" ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80" : "text-slate-500 hover:text-slate-800"}`}
                  >
                    <span>客户</span>
                    {(customers.length || dashboard?.cooperating_customer_count || dashboard?.customer_count || 0) > 0 && (
                      <span
                        className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                          activeView === "customers"
                            ? "bg-[#2F567E]/15 text-[#2F567E]"
                            : "bg-slate-200/90 text-slate-600"
                        }`}
                        title="合作中客户数量"
                      >
                        {customers.length || dashboard?.cooperating_customer_count || dashboard?.customer_count}
                      </span>
                    )}
                  </button>
                )}
                {tradeAccess?.can_view_suppliers && (
                  <button
                    type="button"
                    data-tour="trade-tab-suppliers"
                    onClick={() => switchTradeView("suppliers")}
                    className={`inline-flex h-7 shrink-0 items-center justify-center rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:px-3.5 md:text-xs ${activeView === "suppliers" ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80" : "text-slate-500 hover:text-slate-800"}`}
                  >
                    供应商
                  </button>
                )}
                {canViewBossPanel && (
                  <button
                    type="button"
                    data-tour="trade-tab-boss"
                    onClick={() => switchTradeView("boss")}
                    className={`inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-md px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:gap-1.5 md:px-3.5 md:text-xs ${activeView === "boss" ? "bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200/80" : "text-slate-500 hover:text-slate-800"}`}
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                    <span>老板面板</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                {modules.quotation && overdueQuoteAlertCount > 0 && activeView !== "quotes" && (
                  <button
                    type="button"
                    onClick={() => switchTradeView("quotes")}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                    title="点击前往「客户报价」跟进逾期报价"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                    <span>报价逾期 {overdueQuoteAlertCount}</span>
                  </button>
                )}
                {activeView === "orders" && (
                  <TradePeriodSelector
                    orderMonth={orderMonth}
                    currentMonth={currentMonth}
                    monthOptions={monthOptions}
                    totalOrdersAcrossMonths={totalOrdersAcrossMonths}
                    onSelectMonth={chooseMonth}
                    onSelectAllMonths={() => setMonthChoice("all")}
                    onReturnCurrentMonth={() => setMonthChoice(null)}
                  />
                )}
                {activeView === "customers" &&
                  tradeAccess?.is_admin && (
                    <button
                      type="button"
                      onClick={() => setCustomerDeleteApprovalsOpen(true)}
                      className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium ${customerDeleteRequests.length > 0 ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 text-slate-500"}`}
                      title="审批员工提交的客户删除申请"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      <span>删除审批</span>
                      <span className="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                        {customerDeleteRequests.length}
                      </span>
                    </button>
                  )}
                {activeView === "customers" &&
                  tradeAccess?.can_create_customers && (
                    <button
                      type="button"
                      onClick={() => openCustomerModal("whatsapp")}
                      className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 text-sm font-medium text-emerald-700 transition hover:bg-emerald-50"
                    >
                      <MessageCircle className="h-4 w-4" />
                      <span className="hidden sm:inline">从 WhatsApp 录入</span>
                    </button>
                  )}
                {activeView === "suppliers" &&
                  tradeAccess?.can_manage_suppliers && (
                    <button
                      type="button"
                      onClick={() => openNewSupplierModal(paymentOptions[0])}
                      className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg bg-[#2F567E] px-3 text-sm font-semibold text-white transition hover:bg-[#254668]"
                      title="新增供应商"
                    >
                      <Plus className="h-4 w-4" />
                      新增供应商
                    </button>
                  )}
              </div>
            </div>

            {/* Tier 2: Dedicated Single-Line Search & Highlighted Filter Controls */}
            {activeView !== "boss" &&
              activeView !== "products" &&
              activeView !== "quotes" &&
              activeView !== "procurement" && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-slate-50/50 px-2 py-1.5 md:gap-2 md:px-3 md:py-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 md:gap-2">
                    <label
                      className={`flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border px-2.5 text-sm transition md:h-9 md:gap-2 md:px-3 ${
                        search.trim()
                          ? "border-2 border-[#2F567E] bg-[#EEF5FC] text-slate-900 ring-2 ring-[#2F567E]/15"
                          : "border-slate-200 bg-white text-slate-500 focus-within:border-[#2F567E] focus-within:ring-2 focus-within:ring-[#2F567E]/12"
                      }`}
                    >
                      <Search
                        className={`h-3.5 w-3.5 shrink-0 md:h-4 md:w-4 ${search.trim() ? "text-[#2F567E]" : "text-slate-400"}`}
                      />
                      <input
                        value={search}
                        onChange={(event) => handleSearchChange(event.target.value)}
                        placeholder={
                          isPhone
                            ? activeView === "orders"
                              ? "搜索单号/客户/型号..."
                              : activeView === "customers"
                                ? "搜索客户/编号/电话..."
                                : "搜索供应商/联系人..."
                            : activeView === "orders"
                              ? tradeAccess?.is_procurement_only
                                ? "搜索单号、型号 SKU、供应商、国内快递单号..."
                                : "搜索单号、客户、型号、国内/国际单号（保留当前账期）..."
                              : activeView === "customers"
                                ? "搜索客户名称、编号、电话..."
                                : "搜索供应商、联系人、电话..."
                        }
                        className="min-w-0 flex-1 bg-transparent text-base text-slate-800 outline-none placeholder:text-xs placeholder:text-slate-400 md:text-sm md:placeholder:text-sm"
                      />
                      {search.trim() && (
                        <span
                          className="h-2 w-2 shrink-0 rounded-full bg-[#2F567E]"
                          aria-hidden="true"
                        />
                      )}
                      {search && (
                        <button
                          type="button"
                          onClick={() => setSearch("")}
                          className="-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
                          title="清空搜索内容"
                          aria-label="清空搜索内容"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </label>

                    {/* Mobile Filter & Tools Sheet Trigger */}
                    <button
                      type="button"
                      onClick={() => setMobileFilterOpen(true)}
                      className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition md:hidden ${
                        activeFilterChips.length > 0
                          ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                          : "border-slate-200 bg-white text-slate-700 active:bg-slate-50"
                      }`}
                      aria-label="展开筛选与工具"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span>筛选</span>
                      {activeFilterChips.length > 0 && (
                        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-[#2F567E]">
                          {activeFilterChips.length}
                        </span>
                      )}
                    </button>

                    {/* Mobile Collapsible Month Stats Toggle (Collapsed by default so 2.5–3 order cards show above the fold!) */}
                    {activeView === "orders" &&
                      orderMonth !== "all" &&
                      tradeAccess?.can_view_customer_pricing !== false && (() => {
                        const hasStatsAlert =
                          completedProfitStats.incomplete > 0 ||
                          (canManageTradeAll && monthSummary.missingRate > 0);
                        return (
                          <button
                            type="button"
                            onClick={() => setMobileStatsExpanded((v) => !v)}
                            aria-expanded={mobileStatsExpanded}
                            className={`relative inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-semibold transition md:hidden ${
                              mobileStatsExpanded
                                ? "border-[#2F567E] bg-[#EEF5FC] text-[#2F567E]"
                                : hasStatsAlert
                                  ? "border-amber-300 bg-amber-50/90 text-amber-900"
                                  : "border-slate-200 bg-white text-slate-700 active:bg-slate-50"
                            }`}
                            title="展开/收起本月货款汇总、结汇汇率与待补全提醒"
                          >
                            <span>统计</span>
                            {hasStatsAlert && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
                                aria-hidden="true"
                              />
                            )}
                            <ChevronDown
                              className={`h-3 w-3 shrink-0 transition-transform ${mobileStatsExpanded ? "rotate-180" : ""}`}
                            />
                          </button>
                        );
                      })()}
                  </div>

                  {activeView === "orders" &&
                    tradeAccess?.can_view_all_orders && (
                      <div className="hidden shrink-0 md:block">
                        <SelectDropdown
                          value={ownerFilter === "all" ? "all" : String(ownerFilter)}
                          onChange={(next) => {
                            setOwnerFilter(next === "all" ? "all" : Number(next));
                            setShowOnlyMine(false);
                          }}
                          ariaLabel="按业务员筛选"
                          title="按业务员查看"
                          icon={<UserRound className="h-3.5 w-3.5" />}
                          activeHighlight={ownerFilter !== "all"}
                          searchPlaceholder="搜索业务员..."
                          className="w-40 lg:w-44"
                          options={[
                            { value: "all", label: "全部业务员" },
                            ...orderOwners.map((owner) => ({
                              value: String(owner.id),
                              label: formatUserDisplayName(owner.name) || `用户 #${owner.id}`,
                            })),
                          ]}
                        />
                      </div>
                    )}
                  {activeView === "orders" && tradeAccess?.can_view_customers && (
                    <div className="hidden shrink-0 md:block">
                      <SelectDropdown
                        value={customerFilter === "all" ? "all" : String(customerFilter)}
                        onChange={(next) =>
                          setCustomerFilter(next === "all" ? "all" : Number(next))
                        }
                        ariaLabel="按客户筛选"
                        title="按客户查看往来订单"
                        icon={<Users className="h-3.5 w-3.5" />}
                        activeHighlight={customerFilter !== "all"}
                        searchable
                        align="right"
                        searchPlaceholder="搜索客户名称或编号..."
                        className="w-44 lg:w-52"
                        options={[
                          {
                            value: "all",
                            label: "全部客户",
                            badge: customers.length > 0 ? `${customers.length}` : undefined,
                          },
                          ...(() => {
                            const dupKeys = collectDuplicateCustomerNameKeys(customers);
                            return customers.map((customer) => {
                              const displayName = cleanDisplayText(customer.name) || customer.customer_code;
                              const hasDuplicateName = dupKeys.has(normalizeDisplayKey(displayName));
                              return {
                                value: String(customer.id),
                                label: displayName,
                                description: formatCustomerSubtitle(customer, { hasDuplicateName }),
                                keywords: `${customer.customer_code} ${customer.company_name} ${customer.owner_name} ${customer.country} ${customer.phone}`,
                                badge:
                                  customer.order_count > 0
                                    ? `${customer.order_count} 单`
                                    : undefined,
                              };
                            });
                          })(),
                        ]}
                      />
                    </div>
                  )}
                  {!tradeAccess?.is_procurement_only && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowOnlyMine((current) => !current);
                        setOwnerFilter("all");
                      }}
                      className={`hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-sm font-medium transition md:inline-flex ${
                        showOnlyMine
                          ? "border-2 border-[#2F567E] bg-[#2F567E] font-semibold text-white ring-2 ring-[#2F567E]/20 shadow-xs"
                          : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                      }`}
                      title="只显示由我负责的数据"
                    >
                      <Check
                        className={`h-4 w-4 ${showOnlyMine ? "text-white" : "opacity-35"}`}
                      />
                      <span>仅看我的</span>
                      {showOnlyMine && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-amber-300"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )}
                </div>
              )}

            {/* High-Contrast Active Filters Banner */}
            {activeView !== "boss" &&
              activeView !== "products" &&
              activeView !== "quotes" &&
              activeView !== "procurement" && (
                <TradeActiveFiltersBar
                  chips={activeFilterChips}
                  matchCount={
                    activeView === "orders"
                      ? filteredOrders.length
                      : activeView === "customers"
                        ? filteredCustomers.length
                        : filteredSuppliers.length
                  }
                  entityUnit={
                    activeView === "orders"
                      ? "单"
                      : activeView === "customers"
                        ? "位客户"
                        : "家供应商"
                  }
                  isNonDefaultMonth={
                    activeView === "orders" && orderMonth !== currentMonth
                  }
                  showSearchAllMonthsHint={Boolean(
                    activeView === "orders" &&
                      search.trim() &&
                      orderMonth !== "all",
                  )}
                  onSearchAllMonths={() => setMonthChoice("all")}
                  onRemoveChip={removeActiveFilterChip}
                  onClearAll={clearAllActiveFilters}
                />
              )}

            {activeView === "orders" && (
              <>
                {/* Unified Scannable Stage Pipeline Strip (Zero Duplication, 100% Scoped Counts) */}
                <div
                  data-tour="trade-kpi"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-2 py-1.5 md:px-3 md:py-2.5"
                >
                  <div className="min-w-0 flex-1 overflow-x-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                    <div className="flex min-w-max items-center gap-1 md:gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setStageFilter("all");
                          setReceivingSubFilter("all");
                          setCompletedSubFilter("all");
                        }}
                        className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold leading-none transition md:h-8 md:gap-1.5 md:px-3 md:text-xs ${
                          stageFilter === "all"
                            ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                            : "border-slate-200/90 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <span>全部</span>
                        <span
                          className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums leading-none ${
                            stageFilter === "all"
                              ? "bg-white/20 text-white"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {baseScopedOrders.length}
                        </span>
                      </button>
                      {visibleStages.map((stage) => {
                        const Icon = stage.icon;
                        const count = orderStageCounts[stage.key] || 0;
                        const isSelected = stageFilter === stage.key;
                        const subWarn =
                          stage.key === "receiving" && receivingStageStats.incomplete > 0
                            ? `未齐 ${receivingStageStats.incomplete}`
                            : stage.key === "completed" && completedProfitStats.incomplete > 0
                              ? `缺配 ${completedProfitStats.incomplete}`
                              : "";
                        return (
                          <button
                            key={stage.key}
                            type="button"
                            onClick={() => {
                              setStageFilter(stage.key);
                              if (stage.key !== "receiving") setReceivingSubFilter("all");
                              if (stage.key !== "completed") setCompletedSubFilter("all");
                            }}
                            className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold leading-none transition md:h-8 md:gap-1.5 md:px-2.5 md:text-xs ${
                              isSelected
                                ? `${stage.background} ${stage.color} border-current ring-2 ring-current/15 shadow-2xs`
                                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                            }`}
                          >
                            <Icon className={`h-3 w-3 md:h-3.5 md:w-3.5 ${isSelected ? "" : stage.color}`} />
                            <span>{stage.shortLabel}</span>
                            <span
                              className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums leading-none ${
                                isSelected ? "bg-white/80" : "bg-black/5"
                              }`}
                            >
                              {count}
                            </span>
                            {subWarn && (
                              <span className="inline-flex h-4 items-center rounded-full bg-amber-100 px-1.5 text-[10px] font-bold leading-none text-amber-800">
                                {subWarn}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {((orderStageCounts.cancelled || 0) > 0 || stageFilter === "cancelled") && (
                        <button
                          type="button"
                          onClick={() => {
                            setStageFilter("cancelled");
                            setReceivingSubFilter("all");
                            setCompletedSubFilter("all");
                          }}
                          className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold leading-none transition md:h-8 md:gap-1.5 md:px-2.5 md:text-xs ${
                            stageFilter === "cancelled"
                              ? "border-rose-500 bg-rose-50 text-rose-700 ring-2 ring-rose-400/20 shadow-2xs"
                              : "border-rose-200/80 bg-white text-rose-700 hover:bg-rose-50/70"
                          }`}
                        >
                          <Ban className="h-3 w-3 text-rose-600 md:h-3.5 md:w-3.5" />
                          <span>已取消</span>
                          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-100/80 px-1 text-[10px] font-bold tabular-nums leading-none text-rose-700">
                            {orderStageCounts.cancelled || 0}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                  {/* Ultra-compact inline period progress summary (0 extra vertical rows) */}
                  <div className="hidden shrink-0 items-center gap-2 border-l border-slate-200 pl-3 text-[11px] font-medium text-slate-500 xl:flex">
                    <span className="tabular-nums">
                      进行中 <strong className="font-bold text-slate-900">{inProgressOrdersCount}</strong>
                    </span>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => setStageFilter("completed")}
                      className="tabular-nums transition hover:text-emerald-700"
                    >
                      {orderMonth === currentMonth ? "本月完成" : "已完成"}{" "}
                      <strong className="font-bold text-emerald-700">
                        {orderStageCounts.completed || 0}
                      </strong>
                    </button>
                  </div>
                </div>
                <TradeOrderQuickFilters
                  value={orderQuickFilter}
                  onChange={setOrderQuickFilter}
                  counts={quickFilterCounts}
                  hasActiveFilters={activeFilterChips.length > 0}
                  hideResetButton={activeFilterChips.length > 0}
                  onResetAllFilters={clearAllActiveFilters}
                  density={tableDensity}
                  onDensityChange={updateTableDensity}
                  viewMode={ordersViewMode}
                  onViewModeChange={updateOrdersViewMode}
                  filteredCount={filteredOrders.length}
                  onExportCsv={() => exportOrdersCsv(filteredOrders, `trade-orders-${orderMonth}`)}
                  syncingSheet={syncingOrdersSheet}
                  onSyncToSheet={async () => {
                    if (syncingOrdersSheet) return;
                    setSyncingOrdersSheet(true);
                    try {
                      const res = await api.post<{ workbook_id: number; sheet_id: number }>(
                        "/trade/export-to-sheet",
                        {
                          kind: "orders",
                          settlement_month: orderMonth === "all" ? "" : orderMonth,
                          stage: stageFilter === "all" ? "" : stageFilter,
                          search: search.trim(),
                        },
                      );
                      if (res.code !== 0 || !res.data?.sheet_id) {
                        throw new Error(res.message || "同步到在线表格失败");
                      }
                      router.push(`/sheets/${res.data.workbook_id}/${res.data.sheet_id}`);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "同步到在线表格失败");
                    } finally {
                      setSyncingOrdersSheet(false);
                    }
                  }}
                  onAskAI={() => {
                    const monthDesc = orderMonth === "all" ? "全部账期" : formatSettlementMonth(orderMonth);
                    const prompt = `请读取外贸 ERP ${monthDesc} 的订单与待处理汇总，帮我排查卡单、缺汇率或未关联 Ordoro 面单的订单；如果需要我可以把结果同步生成到在线表格。`;
                    window.dispatchEvent(new CustomEvent("yaerp:ai-compose", { detail: { prompt, autoSend: false } }));
                  }}
                  allModelsExpanded={
                    filteredOrders.length > 0 &&
                    filteredOrders.every((o) => expandedOrderIdSet.has(o.id))
                  }
                  showForwarderFilters={modules.forwarder !== false}
                  onToggleAllModels={() => {
                    const allExpanded =
                      filteredOrders.length > 0 &&
                      filteredOrders.every((o) =>
                        expandedOrderIdSet.has(o.id),
                      );
                    startTransition(() => {
                      setExpandedOrderIds(
                        allExpanded ? [] : filteredOrders.map((o) => o.id),
                      );
                    });
                  }}
                />
                {orderMonth !== "all" && tradeAccess?.can_view_customer_pricing !== false && (
                  <div
                    className={`${mobileStatsExpanded ? "flex" : "hidden md:flex"} flex-wrap items-center gap-x-4 gap-y-1.5 border-b px-3 py-2 text-xs ${
                      orderMonth !== currentMonth
                        ? "border-amber-200/90 bg-amber-50/55 text-amber-950"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      {orderMonth !== currentMonth && (
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                          历史账期
                        </span>
                      )}
                      <span>
                        {formatSettlementMonth(orderMonth)}账期
                        {settlementRangeLabel(orderMonth, settlementStartDay) && (
                          <span className="ml-1 font-normal text-slate-400">
                            （{settlementRangeLabel(orderMonth, settlementStartDay)}）
                          </span>
                        )}
                      </span>
                    </span>
                    <span>成交 {monthSummary.deals} 单</span>
                    {Array.from(monthSummary.goods).map(([currency, value]) =>
                      value > 0 ? (
                        <span key={currency}>
                          货款 {formatFinancialMoney(currency, value)}
                          <span className="text-slate-400">
                            {" "}
                            · 客户实付 {formatFinancialMoney(currency, monthSummary.totals.get(currency) || 0)}
                          </span>
                        </span>
                      ) : null,
                    )}
                    {monthSummary.cny > 0 && (
                      <span>折合 {formatFinancialMoney("¥", monthSummary.cny)}</span>
                    )}
                    {canManageTradeAll && monthSummary.missingRate > 0 && (
                      <span className="font-medium text-amber-700">
                        {monthSummary.missingRate} 单还没有结汇汇率
                      </span>
                    )}
                    {canManageTradeAll && !readOnlyImpersonation && monthSummary.deals > 0 && (
                      <button
                        type="button"
                        onClick={() => setMonthRateOpen(true)}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <CircleDollarSign className="h-3.5 w-3.5" />
                        设置本月结汇汇率
                      </button>
                    )}
                    {stageFilter !== "completed" && completedProfitStats.incomplete > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setStageFilter("completed");
                          setCompletedSubFilter("incomplete");
                        }}
                        className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 font-semibold text-amber-800 transition hover:bg-amber-100"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        已完成待补全价格/运费 {completedProfitStats.incomplete} 单
                      </button>
                    )}
                  </div>
                )}
                {/* Receiving Stage Completeness Sub-Filter Strip */}
                {stageFilter === "receiving" && receivingStageStats.total > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-200/70 bg-sky-50/60 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-slate-700">
                      <span className="font-semibold text-slate-900">仓库到货齐套进度：</span>
                      <span className="rounded-md bg-rose-50 px-2 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200/80">
                        未到齐 {receivingStageStats.incomplete} 单
                      </span>
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                        已到齐 {receivingStageStats.complete} 单
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["all", `全部 (${receivingStageStats.total})`],
                          ["incomplete", `只看未到齐 (${receivingStageStats.incomplete})`],
                          ["complete", `只看已到齐 (${receivingStageStats.complete})`],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setReceivingSubFilter(key)}
                          className={`inline-flex h-7 items-center rounded-lg border px-2.5 text-xs font-semibold transition ${
                            receivingSubFilter === key
                              ? "border-[#2F567E] bg-[#2F567E] text-white"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {/* Completed Stage Missing-Profit Sub-Filter Strip */}
                {stageFilter === "completed" && completedProfitStats.total > 0 && (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs ${
                      completedProfitStats.incomplete > 0
                        ? "border-amber-200/80 bg-amber-50/70"
                        : "border-emerald-200/70 bg-emerald-50/50"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
                      {completedProfitStats.incomplete > 0 ? (
                        <>
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span className="font-semibold text-amber-950">
                            已完成订单有 <strong>{completedProfitStats.incomplete}</strong> 单尚未填完利润/运费配置：
                          </span>
                          {completedProfitStats.missingFreight > 0 && (
                            <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                              缺运费 {completedProfitStats.missingFreight}
                            </span>
                          )}
                          {completedProfitStats.missingPurchase > 0 && (
                            <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                              缺采购价 {completedProfitStats.missingPurchase}
                            </span>
                          )}
                          {completedProfitStats.missingRate > 0 && (
                            <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                              缺结汇汇率 {completedProfitStats.missingRate}
                            </span>
                          )}
                          {completedProfitStats.missingSales > 0 && (
                            <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                              缺售价/运费 {completedProfitStats.missingSales}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="font-semibold text-emerald-800">
                          ✓ 当前全部 {completedProfitStats.total} 笔已完成订单利润与运费配置均已齐全
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["all", `全部 (${completedProfitStats.total})`],
                          ["incomplete", `待补全 (${completedProfitStats.incomplete})`],
                          ["complete", `已齐全 (${completedProfitStats.complete})`],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setCompletedSubFilter(key)}
                          className={`inline-flex h-7 items-center rounded-lg border px-2.5 text-xs font-semibold transition ${
                            completedSubFilter === key
                              ? key === "incomplete"
                                ? "border-amber-600 bg-amber-600 text-white"
                                : "border-[#2F567E] bg-[#2F567E] text-white"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {/* Mobile / App Ultra-Compact Order Micro-Bar */}
                {filteredOrders.length > 0 && (
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-50/80 px-2.5 py-1 md:hidden">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="shrink-0 text-[11px] font-medium tabular-nums text-slate-500">
                        共 <strong className="text-slate-900">{filteredOrders.length}</strong> 单
                      </span>
                      {stageFilter !== "completed" && completedProfitStats.incomplete > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setStageFilter("completed");
                            setCompletedSubFilter("incomplete");
                          }}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-1.5 text-[10px] font-semibold text-amber-800"
                        >
                          <AlertTriangle className="h-2.5 w-2.5 text-amber-600" />
                          待补全 {completedProfitStats.incomplete}
                        </button>
                      )}
                    </div>
                    {(() => {
                      const allExpanded =
                        filteredOrders.length > 0 &&
                        filteredOrders.every((o) =>
                          expandedOrderIdSet.has(o.id),
                        );
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            startTransition(() => {
                              setExpandedOrderIds(
                                allExpanded
                                  ? []
                                  : filteredOrders.map((o) => o.id),
                              );
                            });
                          }}
                          className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition active:scale-[0.98] ${
                            allExpanded
                              ? "border-[#2F567E] bg-[#2F567E] text-white"
                              : "border-[#2F567E]/35 bg-white text-[#2F567E]"
                          }`}
                        >
                          <Boxes className="h-3 w-3" />
                          <span>
                            {allExpanded ? "收起型号" : "展开全部型号"}
                          </span>
                        </button>
                      );
                    })()}
                  </div>
                )}

                {isPhone && (
                <div className="divide-y divide-slate-100 pb-24 md:hidden">
                  {loading ? (
                    <div className="flex h-48 items-center justify-center text-sm text-slate-400">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      加载业务单...
                    </div>
                  ) : filteredOrders.length === 0 ? (
                    orders.length === 0 && orderMonth !== "all" ? (
                      <TradeEmptyOrdersNotice
                        currentMonthLabel={formatSettlementMonth(orderMonth)}
                        latestActiveMonth={latestActiveSettlementMonth}
                        totalAcrossAllMonths={totalOrdersAcrossMonths}
                        onSelectMonth={(m) => chooseMonth(m)}
                        onSelectAllMonths={() => setMonthChoice("all")}
                      />
                    ) : (
                      <div className="flex h-40 items-center justify-center text-sm text-slate-400">
                        没有匹配的业务单
                      </div>
                    )
                  ) : (
                    filteredOrders.map((order) => {
                      const isCancelledOrder = isOrderEffectivelyCancelled(order);
                      const stage = isCancelledOrder
                        ? CANCELLED_STAGE_DEF
                        : stageDefinition(order.stage, order);
                      const StageIcon = stage?.icon || BriefcaseBusiness;
                      const items = order.items || [];
                      const totalQty = items.reduce(
                        (sum, item) => sum + (Number(item.quantity) || 0),
                        0,
                      );
                      const isExpanded = expandedOrderIdSet.has(order.id);
                      const kw = search.trim().toLowerCase();
                      return (
                        <div key={order.id} className={`px-3 py-3 ${isCancelledOrder ? "bg-rose-50/35" : ""}`}>
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => void openOrderDetail(order)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                void openOrderDetail(order);
                              }
                            }}
                            className="cursor-pointer text-left active:opacity-80"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                                  <span className={`font-mono font-semibold ${isCancelledOrder ? "text-rose-700 line-through" : "text-slate-700"}`}>
                                    {order.order_no}
                                  </span>
                                  {!isCancelledOrder && (
                                    <span
                                      className={`rounded px-1 py-px text-[10px] font-semibold ${priorityClass(order.priority)}`}
                                    >
                                      {PRIORITY_LABELS[order.priority]}
                                    </span>
                                  )}
                                  {order.can_operate_stage && !isCancelledOrder && (
                                    <span className="rounded-full bg-emerald-50 px-1.5 py-px text-[10px] font-semibold text-emerald-700">
                                      待处理
                                    </span>
                                  )}
                                </div>
                                <div className={`mt-0.5 truncate text-sm font-semibold ${isCancelledOrder ? "text-rose-900/80 line-through" : "text-slate-900"}`}>
                                  {order.title}
                                </div>
                                <div className="truncate text-xs text-slate-500">
                                  {cleanDisplayText(order.customer_name)}
                                  {order.owner_name ? ` · ${formatUserDisplayName(order.owner_name)}` : ""}
                                </div>
                                {(order.deal_date || order.total_amount > 0) && (
                                  <div className="mt-0.5 truncate text-xs tabular-nums text-slate-500">
                                    {formatDealDay(order.deal_date)}
                                    {order.deal_date && order.total_amount > 0 ? " · " : ""}
                                    {order.total_amount > 0 ? (
                                      <span className="font-semibold text-[#2F567E]">
                                        {formatFinancialMoney(order.currency, order.total_amount)}
                                      </span>
                                    ) : (
                                      ""
                                    )}
                                  </div>
                                )}
                                {!isCancelledOrder && order.stage === "receiving" && order.access?.can_view_receiving !== false && (() => {
                                  const prog = getOrderReceivingProgress(order);
                                  if (prog.state === "empty") return null;
                                  return (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                                          prog.state === "complete"
                                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                            : prog.state === "partial"
                                              ? "border-amber-200 bg-amber-50 text-amber-800"
                                              : "border-rose-200 bg-rose-50 text-rose-700"
                                        }`}
                                      >
                                        {prog.state === "complete"
                                          ? `✓ 已到齐 · ${prog.receivedQty}/${prog.totalQty} 件`
                                          : prog.state === "partial"
                                            ? `部分到货 · 已到 ${prog.receivedQty}/${prog.totalQty} · 缺 ${prog.missingItemCount} 型号`
                                            : `未到货 · 缺 ${prog.missingItemCount} 型号 (${prog.totalQty} 件)`}
                                      </span>
                                    </div>
                                  );
                                })()}
                                {!isCancelledOrder && order.stage === "completed" && (() => {
                                  const missing = getOrderProfitMissingFields(order);
                                  if (missing.length === 0) return null;
                                  return (
                                    <div className="mt-1 flex flex-wrap items-center gap-1">
                                      {missing.map((m) => (
                                        <span
                                          key={m.code}
                                          className="inline-flex items-center rounded border border-amber-300/80 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-800"
                                        >
                                          {m.label}
                                        </span>
                                      ))}
                                    </div>
                                  );
                                })()}
                                {!isCancelledOrder && (() => {
                                  const fwBadge = getForwarderBadgeInfo(order);
                                  if (!fwBadge) return null;
                                  return (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <span
                                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${fwBadge.className}`}
                                        title={fwBadge.title}
                                      >
                                        <Truck className="h-2.5 w-2.5 shrink-0" />
                                        {fwBadge.text}
                                      </span>
                                      {order.domestic_tracking_no && (
                                        <span className="truncate font-mono text-[10px] text-slate-400">
                                          {order.domestic_carrier ? `${order.domestic_carrier} ` : ""}
                                          {order.domestic_tracking_no}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                              <span
                                className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-bold ${
                                  isCancelledOrder
                                    ? "border border-rose-300 bg-rose-50 text-rose-700"
                                    : `${stage?.background || "bg-slate-100"} ${stage?.color || "text-slate-600"}`
                                }`}
                              >
                                <StageIcon className="h-3 w-3" />
                                {isCancelledOrder ? "取消订单" : stage?.shortLabel || order.stage}
                              </span>
                            </div>
                          </div>

                          {/* Always-visible compact SKU summary chips on mobile/App cards so models are never hidden */}
                          {!isExpanded && items.length > 0 && (
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              {items.map((item, idx) => {
                                const skuLabel = item.sku || item.product_name || "未填型号";
                                const qtyVal = Number(item.quantity) || 0;
                                const recGap =
                                  !isCancelledOrder &&
                                  order.stage === "receiving" &&
                                  order.access?.can_view_receiving !== false
                                    ? getItemReceivingGap(item)
                                    : null;
                                return (
                                  <button
                                    key={item.id || idx}
                                    type="button"
                                    onClick={() => {
                                      if (item.sku) void copyOrderModel(item.sku);
                                      else toggleOrderExpanded(order.id);
                                    }}
                                    className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] active:bg-slate-100 ${
                                      recGap
                                        ? recGap.isArrived
                                          ? "border-emerald-200 bg-emerald-50/80 text-emerald-900"
                                          : recGap.isPartial
                                            ? "border-amber-300 bg-amber-50/90 text-amber-900"
                                            : "border-rose-200 bg-rose-50/80 text-rose-800"
                                        : "border-slate-200/90 bg-slate-50 text-slate-800"
                                    }`}
                                    title={item.sku ? `点按复制型号 ${item.sku}` : "展开型号详情"}
                                  >
                                    <span className="truncate font-mono font-semibold">
                                      {skuLabel}
                                    </span>
                                    {recGap ? (
                                      <span
                                        className={`shrink-0 font-mono text-[10px] font-bold ${
                                          recGap.isArrived
                                            ? "text-emerald-700"
                                            : recGap.isPartial
                                              ? "text-amber-700"
                                              : "text-rose-700"
                                        }`}
                                      >
                                        {recGap.isArrived
                                          ? `✓${recGap.received}/${recGap.expected}`
                                          : recGap.isPartial
                                            ? `${recGap.received}/${recGap.expected} 缺${recGap.missingQty}`
                                            : `缺${recGap.missingQty}`}
                                      </span>
                                    ) : (
                                      qtyVal > 0 && (
                                        <span className="shrink-0 font-mono text-[10px] font-bold text-[#2F567E]">
                                          ×{qtyVal}
                                        </span>
                                      )
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => toggleOrderExpanded(order.id)}
                              className={`inline-flex h-[38px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition active:scale-[0.98] ${
                                isExpanded
                                  ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                                  : "border-slate-200 bg-slate-50 text-slate-700 hover:border-[#2F567E]/40"
                              }`}
                            >
                              <Boxes className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                              <span className="whitespace-nowrap">
                                {items.length || order.item_count} 型号
                                {totalQty > 0 ? ` · ${totalQty}件` : ""}
                              </span>
                              <ChevronDown
                                className={`h-3.5 w-3.5 shrink-0 transition ${isExpanded ? "rotate-180" : ""}`}
                              />
                            </button>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {!isCancelledOrder &&
                                order.stage === "completed" &&
                                getOrderProfitMissingFields(order).length > 0 &&
                                order.profit_check?.can_supplement && (
                                  <button
                                    type="button"
                                    onClick={() => void openOrderSupplement(order)}
                                    className="inline-flex h-[38px] items-center gap-1 whitespace-nowrap rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 active:bg-amber-100"
                                  >
                                    <Calculator className="h-3.5 w-3.5 shrink-0" />
                                    补全价格
                                  </button>
                                )}
                              {!readOnlyImpersonation &&
                                canEditOrderPhotos(order, tradeAccess?.is_admin, profile?.id) && (
                                  <button
                                    type="button"
                                    disabled={cardUploadingOrderId === order.id}
                                    onClick={() => triggerOrderCardPhotoUpload(order)}
                                    className="inline-flex h-[38px] items-center gap-1 whitespace-nowrap rounded-lg border border-teal-200 bg-teal-50/80 px-2.5 text-xs font-semibold text-teal-800 active:bg-teal-100 disabled:opacity-50"
                                    title="拍照或从相册上传本单实拍 / 装箱图"
                                  >
                                    {cardUploadingOrderId === order.id ? (
                                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                                    ) : (
                                      <Camera className="h-3.5 w-3.5 shrink-0" />
                                    )}
                                    传图
                                  </button>
                                )}
                              {canPrintOrderPackingList(order) && (
                                <button
                                  type="button"
                                  onClick={() => setProductLabelOrder(order)}
                                  className="inline-flex h-[38px] items-center gap-1 whitespace-nowrap rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-xs font-medium text-[#2F567E] active:bg-[#2F567E]/15"
                                  title="自由编辑并打印本单产品标签贴纸"
                                >
                                  <Tag className="h-3.5 w-3.5 shrink-0" />
                                  产品标签
                                </button>
                              )}
                              {canPrintOrderPackingList(order) && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    isOrdoroOrder(order)
                                      ? setOrdoroLabelOrder(order)
                                      : setCompanyPackingOrder(order)
                                  }
                                  className="inline-flex h-[38px] items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 active:bg-slate-50"
                                  title={isOrdoroOrder(order) ? "Ordoro 装箱单" : "公司装箱单"}
                                >
                                  <Printer className="h-3.5 w-3.5 shrink-0" />
                                  装箱单
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void openOrderDetail(order)}
                                className="inline-flex h-[38px] items-center gap-0.5 whitespace-nowrap rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs active:bg-[#254566]"
                              >
                                详情
                                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="mt-2.5 space-y-1.5 rounded-xl border border-[#2F567E]/20 bg-slate-50/90 p-2.5">
                              {items.length === 0 ? (
                                <div className="py-2 text-center text-xs text-slate-400">
                                  {order.sku_preview || "暂无型号明细"}
                                </div>
                              ) : (
                                items.map((item, idx) => {
                                  const matched =
                                    Boolean(kw) &&
                                    [
                                      item.sku,
                                      item.product_name,
                                      item.specification,
                                      item.description,
                                    ].some((v) => v?.toLowerCase().includes(kw));
                                  const unitPrice =
                                    item.quoted_price > 0
                                      ? item.quoted_price
                                      : item.target_price;
                                  const itemImages = item.images || [];
                                  const canUploadSkuPhoto =
                                    !readOnlyImpersonation &&
                                    canEditOrderPhotos(order, tradeAccess?.is_admin, profile?.id);
                                  return (
                                    <div
                                      key={item.id || idx}
                                      className={`rounded-lg border bg-white px-2.5 py-2 text-xs ${
                                        matched
                                          ? "border-amber-300 bg-amber-50/40"
                                          : "border-slate-200/80"
                                      }`}
                                    >
                                      <div className="flex items-start gap-2">
                                        {itemImages.length > 0 ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setInlineImageViewer({
                                                order,
                                                target: {
                                                  kind: "item",
                                                  itemID: item.id,
                                                  key: `${itemImages[0].source}-${itemImages[0].id}`,
                                                },
                                              })
                                            }
                                            className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                                            title="点击放大查看产品实拍图"
                                          >
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                              src={itemImages[0].thumbnail_url || itemImages[0].url}
                                              alt={item.sku || "产品图"}
                                              loading="lazy"
                                              className="h-full w-full object-cover"
                                            />
                                            {itemImages.length > 1 && (
                                              <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/75 px-1 text-[9px] font-bold text-white">
                                                {itemImages.length}
                                              </span>
                                            )}
                                          </button>
                                        ) : canUploadSkuPhoto ? (
                                          <button
                                            type="button"
                                            disabled={cardUploadingOrderId === order.id}
                                            onClick={() => triggerOrderCardPhotoUpload(order, item)}
                                            className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-slate-400 active:bg-slate-100"
                                            title={`给 ${item.sku || "此型号"} 上传产品图`}
                                          >
                                            <Camera className="h-4 w-4 text-[#2F567E]" />
                                            <span className="mt-0.5 text-[9px] font-medium text-slate-500">传图</span>
                                          </button>
                                        ) : null}
                                        <div className="min-w-0 flex-1">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono text-[10px] text-slate-400">
                                              #{item.line_no || idx + 1}
                                            </span>
                                            <span className="break-all font-mono font-semibold text-slate-900">
                                              {item.sku || "未填型号"}
                                            </span>
                                            {item.sku && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  void copyOrderModel(item.sku)
                                                }
                                                className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                                                title={`复制型号 ${item.sku}`}
                                              >
                                                <Copy className="h-3 w-3" />
                                              </button>
                                            )}
                                            {itemImages.length > 0 && canUploadSkuPhoto && (
                                              <button
                                                type="button"
                                                disabled={cardUploadingOrderId === order.id}
                                                onClick={() => triggerOrderCardPhotoUpload(order, item)}
                                                className="inline-flex h-5 items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-1.5 text-[10px] font-medium text-[#2F567E] active:bg-slate-100"
                                                title={`继续为 ${item.sku || "此型号"} 上传图片`}
                                              >
                                                <ImagePlus className="h-2.5 w-2.5" />
                                                传图
                                              </button>
                                            )}
                                          </div>
                                          {item.product_name && (
                                            <div className="mt-0.5 text-slate-600">
                                              {item.product_name}
                                              {item.specification
                                                ? ` · ${item.specification}`
                                                : ""}
                                            </div>
                                          )}
                                        </div>
                                        <div className="shrink-0 text-right tabular-nums">
                                          <div className="font-semibold text-slate-900">
                                            × {item.quantity}{" "}
                                            <span className="font-normal text-slate-400">
                                              {item.unit || "PCS"}
                                            </span>
                                          </div>
                                          {order.access?.can_view_customer_pricing !==
                                            false &&
                                            unitPrice > 0 && (
                                              <div className="mt-0.5 text-[11px] font-medium text-[#2F567E]">
                                                {formatFinancialMoney(
                                                  order.currency,
                                                  unitPrice,
                                                )}
                                              </div>
                                            )}
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                              <OrderPhotoSections
                                order={order}
                                compact
                                canManage={canEditOrderPhotos(order, tradeAccess?.is_admin, profile?.id)}
                                onPreview={(photoKey) =>
                                  setInlineImageViewer({
                                    order,
                                    target: { kind: "order_all", key: photoKey },
                                  })
                                }
                                onOrderUpdated={(updated) => {
                                  patchOrderInList(updated);
                                  if (detailOrder?.id === updated.id) {
                                    setDetailOrder(updated);
                                    detailCacheRef.current.set(updated.id, updated);
                                  }
                                  setNotice("已同步更新订单图片。");
                                }}
                                onOpenDetail={() => void openOrderDetail(order)}
                              />
                              <div className="flex justify-end gap-2 pt-1">
                                {canPrintOrderPackingList(order) && (
                                  <button
                                    type="button"
                                    onClick={() => setProductLabelOrder(order)}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-[11px] font-medium text-[#2F567E]"
                                  >
                                    <Tag className="h-3 w-3" />
                                    产品标签
                                  </button>
                                )}
                                {canPrintOrderPackingList(order) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      isOrdoroOrder(order)
                                        ? setOrdoroLabelOrder(order)
                                        : setCompanyPackingOrder(order)
                                    }
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600"
                                  >
                                    <Printer className="h-3 w-3" />
                                    {isOrdoroOrder(order) ? "Ordoro 装箱单" : "公司装箱单"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void openOrderDetail(order)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-medium text-white"
                                >
                                  打开订单详情
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
                )}
                {(() => {
                  const selectedOrders = filteredOrders.filter((o) =>
                    selectedOrderIdSet.has(o.id),
                  );
                  const canPrintAnySelected = selectedOrders.some((o) =>
                    canPrintOrderPackingList(o),
                  );
                  const linkedOrdoroPrintableCount = selectedOrders.filter(
                    (o) => canPrintOrderPackingList(o) && isOrdoroOrder(o),
                  ).length;
                  return (
                    <TradeBulkActionBar
                      selectedCount={selectedOrderIds.length}
                      linkedOrdoroCount={linkedOrdoroPrintableCount}
                      printing={batchPrintingLabels}
                      onBatchForwarder={
                        !readOnlyImpersonation &&
                        modules.forwarder !== false &&
                        (canManageTradeAll ||
                          tradeAccess?.position_codes?.includes("forwarder") ||
                          tradeAccess?.position_codes?.includes("logistics") ||
                          tradeAccess?.position_codes?.includes("packing"))
                          ? () => setBatchForwarderOpen(true)
                          : undefined
                      }
                      onPrintCompanyPackingList={
                        canPrintAnySelected
                          ? () => void printBatchCompanyPackingLists()
                          : undefined
                      }
                      onPrintOrdoroPackingList={
                        linkedOrdoroPrintableCount > 0
                          ? () => void printBatchOrdoroLabels("ordoro_packing_list")
                          : undefined
                      }
                      onPrintSinglePage={() => void printBatchOrdoroLabels("single_page")}
                      onPrintMultiPage={() => void printBatchOrdoroLabels("multi_page")}
                      onExportSelectedCsv={() =>
                        exportOrdersCsv(selectedOrders, "trade-orders-selected")
                      }
                      onClear={() => setSelectedOrderIds([])}
                    />
                  );
                })()}
                {!isPhone && (!loading && filteredOrders.length === 0 && orders.length === 0 && orderMonth !== "all" ? (
                  <div className="hidden md:block">
                    <TradeEmptyOrdersNotice
                      currentMonthLabel={formatSettlementMonth(orderMonth)}
                      latestActiveMonth={latestActiveSettlementMonth}
                      totalAcrossAllMonths={totalOrdersAcrossMonths}
                      onSelectMonth={(m) => chooseMonth(m)}
                      onSelectAllMonths={() => setMonthChoice("all")}
                    />
                  </div>
                ) : ordersViewMode === "kanban" ? (
                  <div className="hidden md:block">
                    {loading ? (
                      <div className="flex h-56 items-center justify-center text-sm text-slate-400">
                        <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-600" />
                        加载外贸履约看板...
                      </div>
                    ) : (
                      <TradeKanbanBoard
                        stages={visibleStages}
                        orders={filteredOrders}
                        formatMoney={formatFinancialMoney}
                        priorityLabels={PRIORITY_LABELS}
                        priorityClass={priorityClass}
                        onOpenOrder={handleKanbanOpenOrder}
                        onOpenOrdoroLabel={handleKanbanOpenOrdoroLabel}
                      />
                    )}
                  </div>
                ) : (
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50/90 text-left text-xs font-semibold text-slate-600">
                      <tr>
                        <th className="w-12 px-2 py-2.5">
                          <input
                            type="checkbox"
                            aria-label="全选当前列表订单"
                            checked={
                              filteredOrders.length > 0 &&
                              filteredOrders.every((o) => selectedOrderIdSet.has(o.id))
                            }
                            onChange={(event) => {
                              setSelectedOrderIds(
                                event.target.checked ? filteredOrders.map((o) => o.id) : [],
                              );
                            }}
                            className="h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                          />
                        </th>
                        <th className="whitespace-nowrap px-2 py-2.5">业务单</th>
                        <th className="whitespace-nowrap px-2 py-2.5">客户</th>
                        <th className="whitespace-nowrap px-2 py-2.5">当前环节</th>
                        <th className="hidden whitespace-nowrap px-2 py-2.5 2xl:table-cell">负责职位</th>
                        <th className="whitespace-nowrap px-2 py-2.5">产品型号（点击展开）</th>
                        <th className="hidden whitespace-nowrap px-2 py-2.5 2xl:table-cell">目的地</th>
                        <th className="whitespace-nowrap px-2 py-2.5">
                          {tradeAccess?.is_procurement_only ? "成交 / 采购成本" : "成交 / 金额"}
                        </th>
                        <th className="whitespace-nowrap px-2 py-2.5">业务员</th>
                        <th className="sticky right-0 z-10 whitespace-nowrap bg-slate-50/95 px-2.5 py-2.5 text-right shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.16)]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loading ? (
                        <tr>
                          <td
                            colSpan={10}
                            className="h-56 text-center text-slate-400"
                          >
                            <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                            加载业务单...
                          </td>
                        </tr>
                      ) : filteredOrders.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="h-48 text-center text-sm text-slate-400">
                            <div>没有匹配的业务单</div>
                            {search.trim() && orderMonth !== "all" && (
                              <button
                                type="button"
                                onClick={() => setMonthChoice("all")}
                                className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E] hover:text-white"
                              >
                                当前仅搜 {formatSettlementMonth(orderMonth)}，点击改搜全部月份
                              </button>
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredOrders.map((order) => {
                          const isCancelledOrder = isOrderEffectivelyCancelled(order);
                          const stage = isCancelledOrder
                            ? CANCELLED_STAGE_DEF
                            : stageDefinition(order.stage, order);
                          const StageIcon = stage?.icon || BriefcaseBusiness;
                          const hasOrdoro = isOrdoroOrder(order);
                          const isChecked = selectedOrderIdSet.has(order.id);
                          const isExpanded = expandedOrderIdSet.has(order.id);
                          const items = order.items || [];
                          const totalQty = items.reduce(
                            (sum, item) => sum + (Number(item.quantity) || 0),
                            0,
                          );
                          const kw = search.trim().toLowerCase();
                          const matchedItems = kw
                            ? items.filter((item) =>
                                [
                                  item.sku,
                                  item.product_name,
                                  item.specification,
                                  item.description,
                                ].some((v) => v?.toLowerCase().includes(kw)),
                              )
                            : [];
                          const previewItems = (() => {
                            if (matchedItems.length > 0) return matchedItems.slice(0, 2);
                            if (
                              !isCancelledOrder &&
                              order.stage === "receiving" &&
                              order.access?.can_view_receiving !== false
                            ) {
                              const sorted = [...items].sort((a, b) => {
                                const ga = getItemReceivingGap(a);
                                const gb = getItemReceivingGap(b);
                                const sa = ga ? (ga.isArrived ? 2 : ga.isPartial ? 1 : 0) : 3;
                                const sb = gb ? (gb.isArrived ? 2 : gb.isPartial ? 1 : 0) : 3;
                                return sa - sb;
                              });
                              return sorted.slice(0, 3);
                            }
                            return items.slice(0, 2);
                          })();
                          const showCustomerPricing =
                            order.access?.can_view_customer_pricing !== false;
                          const showSupplierInfo = Boolean(
                            order.access?.can_view_supplier ||
                              order.access?.can_view_supplier_pricing,
                          );
                          return (
                            <Fragment key={order.id}>
                              <tr
                                className={`border-t border-slate-100 transition ${isCancelledOrder ? "bg-rose-50/40 hover:bg-rose-50/70" : "hover:bg-slate-50/70"} ${isChecked ? "bg-slate-50/90" : ""} ${isExpanded ? "bg-[#2F567E]/[0.03]" : ""} ${tableDensity === "compact" ? "[&>td]:py-1.5" : ""}`}
                              >
                                <td className="px-2 py-2.5">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="checkbox"
                                      aria-label={`选择订单 ${order.order_no}`}
                                      checked={isChecked}
                                      onChange={(event) =>
                                        setSelectedOrderIds((curr) =>
                                          event.target.checked
                                            ? [...curr, order.id]
                                            : curr.filter((id) => id !== order.id),
                                        )
                                      }
                                      className="h-4 w-4 rounded border-slate-300 accent-[#2F567E]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => toggleOrderExpanded(order.id)}
                                      className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
                                        isExpanded
                                          ? "bg-[#2F567E] text-white"
                                          : "text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                                      }`}
                                      title={isExpanded ? "收起订单型号明细" : "展开查看订单型号明细"}
                                      aria-label={isExpanded ? "收起订单型号明细" : "展开查看订单型号明细"}
                                    >
                                      <ChevronRight
                                        className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-90" : ""}`}
                                      />
                                    </button>
                                  </div>
                                </td>
                                <td className="px-2 py-2.5">
                                  <div className="flex items-end gap-0.5">
                                    <button
                                      type="button"
                                      onPointerDown={() => prefetchOrderDetail(order.id)}
                                      onClick={() => void openOrderDetail(order)}
                                      className="min-w-0 text-left"
                                    >
                                      <div className="flex flex-wrap items-center gap-1">
                                        <span className="font-mono text-xs font-semibold text-slate-900">
                                          {order.order_no}
                                        </span>
                                        {order.source === "ai_import" && (
                                          <span
                                            className="inline-flex items-center gap-0.5 rounded border border-sky-200/90 bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#2F567E]"
                                            title={order.notes || "由 AI 智能体自动识别并防重导入"}
                                          >
                                            <Sparkles className="h-2.5 w-2.5 shrink-0" />
                                            AI 自动导入
                                          </span>
                                        )}
                                        <span
                                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${priorityClass(order.priority)}`}
                                        >
                                          {PRIORITY_LABELS[order.priority]}
                                        </span>
                                      </div>
                                      <div
                                        className="mt-1 max-w-[140px] truncate text-xs font-medium text-slate-600 xl:max-w-[170px]"
                                        title={order.title}
                                      >
                                        {order.title}
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void copyOrderModel(order.title)}
                                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                                      title="复制标题/型号"
                                      aria-label={`复制标题 ${order.title}`}
                                    >
                                      <Copy className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                                <td className="px-2 py-2.5">
                                  {(() => {
                                    const primaryName = cleanDisplayText(order.customer_name);
                                    const distinctCompany = getDistinctCompanyName(primaryName, order.customer_company);
                                    return (
                                      <>
                                        <div className="max-w-[96px] truncate text-xs font-semibold text-slate-800 xl:max-w-[115px]" title={primaryName}>
                                          {primaryName}
                                        </div>
                                        {distinctCompany && (
                                          <div className="mt-0.5 max-w-[96px] truncate text-[11px] text-slate-400 xl:max-w-[115px]" title={distinctCompany}>
                                            {distinctCompany}
                                          </div>
                                        )}
                                      </>
                                    );
                                  })()}
                                </td>
                                <td className="px-2 py-2.5">
                                  {isCancelledOrder ? (
                                    <div className="space-y-1">
                                      <span className="inline-flex items-center gap-1 rounded-md border border-rose-300 bg-rose-50 px-2 py-1 text-xs font-bold leading-none text-rose-700">
                                        <Ban className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                                        <span>取消订单</span>
                                      </span>
                                      <div className="text-[10px] font-semibold text-rose-600/90">
                                        {orderCancelReasonLabel(order)}
                                      </div>
                                    </div>
                                  ) : (() => {
                                    const idx = visibleStages.findIndex((s) => s.key === order.stage);
                                    const stagePct = order.stage === "completed" ? 100 : idx >= 0 ? Math.round(((idx + 1) / Math.max(visibleStages.length, 1)) * 100) : 12;
                                    const recProgress =
                                      order.stage === "receiving" && order.access?.can_view_receiving !== false
                                        ? getOrderReceivingProgress(order)
                                        : null;
                                    const profitMissing =
                                      order.stage === "completed" ? getOrderProfitMissingFields(order) : [];
                                    const pct =
                                      recProgress && recProgress.state !== "empty"
                                        ? recProgress.pct
                                        : stagePct;
                                    return (
                                      <div className="space-y-1">
                                        <span
                                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold leading-none ${stage?.background || "bg-slate-100"} ${stage?.color || "text-slate-600"}`}
                                        >
                                          <StageIcon className="h-3.5 w-3.5 shrink-0" />
                                          <span>{stage?.label || order.stage}</span>
                                        </span>
                                        {recProgress && recProgress.state !== "empty" && (
                                          <div className="flex flex-wrap items-center gap-1">
                                            <span
                                              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                                                recProgress.state === "complete"
                                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                                  : recProgress.state === "partial"
                                                    ? "border-amber-200 bg-amber-50 text-amber-800"
                                                    : "border-rose-200 bg-rose-50 text-rose-700"
                                              }`}
                                              title={
                                                recProgress.missingItems.length > 0
                                                  ? `未到齐型号：${recProgress.missingItems
                                                      .map((m) => `${m.sku}(已到${m.received}/${m.expected})`)
                                                      .join("、")}`
                                                  : `全部 ${recProgress.totalItems} 个型号已到齐`
                                              }
                                            >
                                              {recProgress.state === "complete"
                                                ? `✓ 已到齐 · ${recProgress.receivedQty}/${recProgress.totalQty} 件`
                                                : recProgress.state === "partial"
                                                  ? `部分到货 · 缺 ${recProgress.missingItemCount} 型号 (缺${recProgress.missingQty}件)`
                                                  : `未到货 · 缺 ${recProgress.missingItemCount} 型号 (${recProgress.totalQty}件)`}
                                            </span>
                                          </div>
                                        )}
                                        {order.stage === "completed" && order.profit_check && (
                                          <div className="flex flex-wrap items-center gap-1">
                                            {profitMissing.length === 0 ? (
                                              <span className="inline-flex items-center rounded border border-emerald-200/80 bg-emerald-50/80 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-emerald-700">
                                                ✓ 价格配置齐全
                                              </span>
                                            ) : (
                                              profitMissing.map((m) => (
                                                <button
                                                  key={m.code}
                                                  type="button"
                                                  onClick={() => {
                                                    if (order.profit_check?.can_supplement) {
                                                      void openOrderSupplement(order);
                                                    } else {
                                                      void openOrderDetail(order);
                                                    }
                                                  }}
                                                  className="inline-flex items-center rounded border border-amber-300/90 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-800 transition hover:bg-amber-100"
                                                  title={`点击立即补全：${m.label}`}
                                                >
                                                  {m.label}
                                                </button>
                                              ))
                                            )}
                                          </div>
                                        )}
                                        {(() => {
                                          const fwBadge = getForwarderBadgeInfo(order);
                                          if (!fwBadge) return null;
                                          return (
                                            <div className="flex flex-wrap items-center gap-1">
                                              <span
                                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${fwBadge.className}`}
                                                title={fwBadge.title}
                                              >
                                                <Truck className="h-2.5 w-2.5 shrink-0" />
                                                {fwBadge.text}
                                              </span>
                                            </div>
                                          );
                                        })()}
                                        <div className="flex items-center gap-1.5">
                                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                                            <div
                                              className={`h-full rounded-full ${
                                                recProgress && recProgress.state !== "empty"
                                                  ? recProgress.state === "complete"
                                                    ? "bg-emerald-500"
                                                    : recProgress.state === "partial"
                                                      ? "bg-amber-500"
                                                      : "bg-rose-400"
                                                  : order.stage === "completed"
                                                    ? profitMissing.length > 0
                                                      ? "bg-amber-400"
                                                      : "bg-emerald-400"
                                                    : order.rework_required
                                                      ? "bg-rose-400"
                                                      : "bg-[#5B80A8]"
                                              }`}
                                              style={{ width: `${pct}%` }}
                                            />
                                          </div>
                                          <span className="text-[10px] font-semibold tabular-nums text-slate-400">
                                            {recProgress && recProgress.state !== "empty"
                                              ? `${recProgress.receivedQty}/${recProgress.totalQty}`
                                              : `${pct}%`}
                                          </span>
                                          {order.can_operate_stage && (
                                            <span className="text-[10px] font-bold text-emerald-600 2xl:hidden">可处理</span>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })()}
                                </td>
                                <td className="hidden px-2.5 py-2.5 2xl:table-cell">
                                  {isCancelledOrder ? (
                                    <div className="text-xs font-semibold text-rose-600">
                                      已取消
                                    </div>
                                  ) : (
                                    <>
                                      <div className="text-xs font-medium">
                                        {order.required_position_name || "业务负责人"}
                                      </div>
                                      {order.can_operate_stage && (
                                        <div className="mt-0.5 text-[11px] font-semibold text-emerald-600">
                                          可处理
                                        </div>
                                      )}
                                    </>
                                  )}
                                </td>
                                <td className="min-w-[150px] max-w-[198px] px-2 py-2.5">
                                  <button
                                    type="button"
                                    onClick={() => toggleOrderExpanded(order.id)}
                                    className={`group w-full rounded-lg border px-2 py-1 text-left transition ${
                                      isExpanded
                                        ? "border-[#2F567E]/40 bg-[#2F567E]/[0.06]"
                                        : "border-transparent hover:border-slate-200 hover:bg-white"
                                    }`}
                                    title="点击展开查看订单中所有产品型号与数量"
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <span className="inline-flex items-center gap-1 tabular-nums text-xs font-semibold text-slate-800">
                                        <span>{items.length || order.item_count} 个型号</span>
                                        {totalQty > 0 && (
                                          <span className="text-[11px] font-normal text-slate-400">
                                            · {totalQty} 件
                                          </span>
                                        )}
                                      </span>
                                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#2F567E]">
                                        {isExpanded ? "收起" : "展开"}
                                        <ChevronDown
                                          className={`h-3 w-3 transition-transform ${isExpanded ? "rotate-180" : ""}`}
                                        />
                                      </span>
                                    </div>
                                    {previewItems.length > 0 ? (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {previewItems.map((item, idx) => {
                                          const recGap =
                                            !isCancelledOrder &&
                                            order.stage === "receiving" &&
                                            order.access?.can_view_receiving !== false
                                              ? getItemReceivingGap(item)
                                              : null;
                                          return (
                                            <span
                                              key={item.id || idx}
                                              className={`inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                                matchedItems.length > 0
                                                  ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200"
                                                  : recGap
                                                    ? recGap.isArrived
                                                      ? "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/80"
                                                      : recGap.isPartial
                                                        ? "bg-amber-50 text-amber-900 ring-1 ring-amber-300"
                                                        : "bg-rose-50 text-rose-800 ring-1 ring-rose-200"
                                                    : "bg-slate-100 text-slate-700"
                                              }`}
                                              title={
                                                recGap
                                                  ? `${item.sku || item.product_name}：已到 ${recGap.received}/${recGap.expected}${recGap.missingQty > 0 ? `（缺 ${recGap.missingQty}）` : "（已到齐）"}`
                                                  : `${item.sku || item.product_name} × ${item.quantity}`
                                              }
                                            >
                                              <span className="max-w-[96px] truncate">
                                                {item.sku || item.product_name || "未填型号"}
                                              </span>
                                              {recGap ? (
                                                <span
                                                  className={`shrink-0 font-bold ${
                                                    recGap.isArrived
                                                      ? "text-emerald-700"
                                                      : recGap.isPartial
                                                        ? "text-amber-700"
                                                        : "text-rose-700"
                                                  }`}
                                                >
                                                  {recGap.isArrived
                                                    ? `✓${recGap.received}/${recGap.expected}`
                                                    : recGap.isPartial
                                                      ? `${recGap.received}/${recGap.expected}`
                                                      : `缺${recGap.missingQty}`}
                                                </span>
                                              ) : (
                                                <span className="shrink-0 text-slate-400">
                                                  ×{item.quantity}
                                                </span>
                                              )}
                                            </span>
                                          );
                                        })}
                                        {items.length > previewItems.length && (
                                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                                            +{items.length - previewItems.length}
                                          </span>
                                        )}
                                      </div>
                                    ) : order.sku_preview ? (
                                      <div
                                        className="mt-0.5 truncate font-mono text-[11px] text-slate-500"
                                        title={order.sku_preview}
                                      >
                                        {order.sku_preview}
                                      </div>
                                    ) : null}
                                  </button>
                                </td>
                                <td className="hidden px-2 py-2.5 text-xs text-slate-600 2xl:table-cell">
                                  {formatTradeDestination(
                                    order.destination_country,
                                    order.destination_port,
                                  ) || "未设置"}
                                </td>
                                <td className="whitespace-nowrap px-2 py-2.5 text-xs">
                                  {order.deal_date ? (
                                    <div className="tabular-nums font-medium text-slate-800">{formatDealDay(order.deal_date)}</div>
                                  ) : (
                                    <div className="text-[11px] text-slate-400">
                                      截止 {formatDate(order.quote_deadline)}
                                    </div>
                                  )}
                                  {order.total_amount > 0 ? (
                                    <div className="mt-0.5 font-semibold tabular-nums text-[#2F567E]">
                                      {formatFinancialMoney(order.currency, order.total_amount)}
                                    </div>
                                  ) : !order.access?.can_view_customer_pricing &&
                                    order.access?.can_view_supplier_pricing ? (
                                    (() => {
                                      const costTotal = items.reduce(
                                        (sum, it) =>
                                          tradeItemExcluded(it)
                                            ? sum
                                            : sum +
                                              (Number(it.purchase_price) || 0) *
                                                getItemEffectiveQty(it),
                                        0,
                                      );
                                      const costCur =
                                        items.find((it) => !tradeItemExcluded(it) && it.purchase_price > 0)
                                          ?.purchase_currency || "CNY";
                                      return costTotal > 0 ? (
                                        <div className="mt-0.5 font-semibold tabular-nums text-[#2F567E]">
                                          采 {formatFinancialMoney(costCur, costTotal)}
                                        </div>
                                      ) : (
                                        <div className="mt-0.5 text-[11px] text-slate-400">
                                          待录采购价
                                        </div>
                                      );
                                    })()
                                  ) : null}
                                  {orderMonth === "all" && order.settlement_month && (
                                    <div className="mt-0.5 text-[10px] text-slate-400">
                                      {formatSettlementMonth(order.settlement_month)}账期
                                    </div>
                                  )}
                                </td>
                                <td className="max-w-[72px] truncate px-2 py-2.5 text-xs font-medium text-slate-700">
                                  {formatUserDisplayName(order.owner_name)}
                                </td>
                                <td className="sticky right-0 z-10 whitespace-nowrap bg-white px-2.5 py-2.5 shadow-[-6px_0_10px_-8px_rgba(15,23,42,0.16)] group-hover:bg-slate-50">
                                  <div className="flex justify-end gap-1">
                                    {!isCancelledOrder &&
                                      order.stage === "completed" &&
                                      getOrderProfitMissingFields(order).length > 0 &&
                                      order.profit_check?.can_supplement && (
                                        <button
                                          type="button"
                                          onClick={() => void openOrderSupplement(order)}
                                          className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 text-xs font-semibold leading-none text-amber-800 transition hover:bg-amber-100"
                                          title="补全本单缺失的运费、采购价或汇率配置"
                                        >
                                          <Calculator className="h-3.5 w-3.5 shrink-0" />
                                          <span>补全价格</span>
                                        </button>
                                      )}
                                    {canPrintOrderPackingList(order) && (
                                      <button
                                        type="button"
                                        onClick={() => setProductLabelOrder(order)}
                                        className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2 text-xs font-medium leading-none text-[#2F567E] transition hover:border-[#2F567E]/50 hover:bg-[#2F567E]/[0.12]"
                                        title="编辑并打印本单产品标签贴纸"
                                      >
                                        <Tag className="h-3.5 w-3.5 shrink-0" />
                                        <span>产品标签</span>
                                      </button>
                                    )}
                                    {canPrintOrderPackingList(order) && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          hasOrdoro
                                            ? setOrdoroLabelOrder(order)
                                            : setCompanyPackingOrder(order)
                                        }
                                        className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg border px-2 text-xs font-medium leading-none transition ${
                                          hasOrdoro
                                            ? "border-[#2F567E] bg-[#2F567E] text-white hover:bg-[#254668]"
                                            : "border-slate-200 bg-white text-slate-700 hover:border-[#2F567E]/40 hover:bg-slate-50 hover:text-[#2F567E]"
                                        }`}
                                        title={
                                          hasOrdoro
                                            ? "打印 Ordoro 装箱单"
                                            : "打印公司装箱单"
                                        }
                                      >
                                        <Printer className="h-3.5 w-3.5 shrink-0" />
                                        <span>{hasOrdoro ? "装箱单" : "公司装箱单"}</span>
                                      </button>
                                    )}
                                    {order.channel_id && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openChannel(order.channel_id)
                                        }
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-sky-700 hover:bg-sky-50"
                                        title="打开客户频道"
                                      >
                                        <MessageSquare className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                    {tradeAccess?.is_admin && (
                                      <button
                                        type="button"
                                        onClick={() => setDeleteTarget(order)}
                                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50"
                                        title="删除业务订单"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onPointerDown={() => prefetchOrderDetail(order.id)}
                                      onClick={() => void openOrderDetail(order)}
                                      className="inline-flex h-7 items-center gap-0.5 rounded-lg px-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                                    >
                                      详情
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>

                              {/* Inline Expandable Order Product Models Sub-Table */}
                              {isExpanded && (
                                <tr className="bg-slate-50/85">
                                  <td colSpan={10} className="border-t border-slate-200/70 px-4 py-3">
                                    <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-2xs">
                                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-3.5 py-2">
                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                                            <Boxes className="h-3.5 w-3.5 text-[#2F567E]" />
                                            订单型号明细
                                          </span>
                                          <span className="rounded-md bg-[#2F567E]/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#2F567E]">
                                            {order.order_no}
                                          </span>
                                          <span className="text-slate-500">
                                            共 <strong className="text-slate-800">{items.length}</strong> 个型号 · 合计{" "}
                                            <strong className="text-slate-800">{totalQty}</strong> 件
                                          </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          {items.some((i) => i.sku) && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                void copyOrderModel(
                                                  items
                                                    .map((i) =>
                                                      `${i.sku || i.product_name} x${i.quantity}`.trim(),
                                                    )
                                                    .join("\n"),
                                                )
                                              }
                                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-[#2F567E]"
                                            >
                                              <Copy className="h-3 w-3" />
                                              复制全部型号
                                            </button>
                                          )}
                                          {canPrintOrderPackingList(order) && (
                                            <button
                                              type="button"
                                              onClick={() => setProductLabelOrder(order)}
                                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-[11px] font-medium text-[#2F567E] transition hover:bg-[#2F567E]/[0.12]"
                                            >
                                              <Tag className="h-3 w-3" />
                                              产品标签
                                            </button>
                                          )}
                                          {canPrintOrderPackingList(order) && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                hasOrdoro
                                                  ? setOrdoroLabelOrder(order)
                                                  : setCompanyPackingOrder(order)
                                              }
                                              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-[#2F567E]"
                                            >
                                              <Printer className="h-3 w-3" />
                                              {hasOrdoro ? "Ordoro 装箱单" : "公司装箱单"}
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => void openOrderDetail(order)}
                                            className="inline-flex h-7 items-center gap-1 rounded-md bg-[#2F567E] px-2.5 text-[11px] font-medium text-white transition hover:bg-[#254668]"
                                          >
                                            打开完整订单
                                            <ChevronRight className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>

                                      {items.length === 0 ? (
                                        <div className="px-4 py-5 text-center text-xs text-slate-400">
                                          该订单暂无录入型号明细
                                        </div>
                                      ) : (
                                        <div className="overflow-x-auto">
                                          <table className="w-full text-xs">
                                            <thead className="border-b border-slate-100 bg-slate-50/40 text-left text-[11px] font-semibold text-slate-500">
                                              <tr>
                                                <th className="w-10 px-3 py-2">#</th>
                                                <th className="min-w-[180px] px-3 py-2">型号 / SKU</th>
                                                <th className="min-w-[180px] px-3 py-2">产品名称与规格</th>
                                                <th className="whitespace-nowrap px-3 py-2 text-right">数量</th>
                                                {showCustomerPricing && (
                                                  <th className="whitespace-nowrap px-3 py-2 text-right">销售单价 / 小计</th>
                                                )}
                                                {showSupplierInfo && (
                                                  <th className="whitespace-nowrap px-3 py-2">采购价 / 供应商</th>
                                                )}
                                                <th className="whitespace-nowrap px-3 py-2">履约进度</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100">
                                              {items.map((item, idx) => {
                                                const matched =
                                                  Boolean(kw) &&
                                                  [
                                                    item.sku,
                                                    item.product_name,
                                                    item.specification,
                                                    item.description,
                                                    item.supplier_name,
                                                  ].some((v) =>
                                                    v?.toLowerCase().includes(kw),
                                                  );
                                                const unitPrice =
                                                  item.quoted_price > 0
                                                    ? item.quoted_price
                                                    : item.target_price;
                                                const lineTotal =
                                                  unitPrice * (Number(item.quantity) || 0);
                                                return (
                                                  <tr
                                                    key={item.id || idx}
                                                    className={
                                                      matched
                                                        ? "bg-amber-50/60"
                                                        : "hover:bg-slate-50/60"
                                                    }
                                                  >
                                                    <td className="px-3 py-2 font-mono text-slate-400">
                                                      {item.line_no || idx + 1}
                                                    </td>
                                                    <td className="px-3 py-2">
                                                      <div className="flex items-center gap-2">
                                                        {item.images && item.images.length > 0 && (
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              setInlineImageViewer({
                                                                order,
                                                                target: {
                                                                  kind: "order_all",
                                                                  key: `att-${item.images![0].attachment_id}`,
                                                                },
                                                              })
                                                            }
                                                            className="group relative h-9 w-9 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 transition hover:border-[#2F567E] hover:ring-2 hover:ring-[#2F567E]/25"
                                                            title={`点击放大查看 ${item.sku || item.product_name || "物品"} 图片（共 ${item.images.length} 张）`}
                                                          >
                                                            <img
                                                              src={item.images[0].thumbnail_url || item.images[0].url}
                                                              alt={item.sku || item.product_name || "物品图"}
                                                              loading="lazy"
                                                              className="h-full w-full object-cover transition group-hover:scale-105"
                                                            />
                                                            {item.images.length > 1 && (
                                                              <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/75 px-1 text-[9px] font-semibold leading-tight text-white">
                                                                {item.images.length}
                                                              </span>
                                                            )}
                                                          </button>
                                                        )}
                                                        <div className="flex min-w-0 items-center gap-1.5">
                                                          <span className="font-mono font-semibold text-slate-900">
                                                            {item.sku || "未填型号"}
                                                          </span>
                                                          {matched && (
                                                            <span className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-800">
                                                              匹配
                                                            </span>
                                                          )}
                                                          {item.sku && (
                                                            <button
                                                              type="button"
                                                              onClick={() =>
                                                                void copyOrderModel(item.sku)
                                                              }
                                                              className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-[#2F567E]"
                                                              title={`复制型号 ${item.sku}`}
                                                            >
                                                              <Copy className="h-3 w-3" />
                                                            </button>
                                                          )}
                                                        </div>
                                                      </div>
                                                    </td>
                                                    <td className="px-3 py-2 text-slate-700">
                                                      <div className="font-medium text-slate-800">
                                                        {item.product_name || "—"}
                                                      </div>
                                                      {(item.specification || item.description) && (
                                                        <div className="mt-0.5 text-[11px] text-slate-400">
                                                          {[item.specification, item.description]
                                                            .filter(Boolean)
                                                            .join(" · ")}
                                                        </div>
                                                      )}
                                                    </td>
                                                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                                      <span className="font-semibold text-slate-900">
                                                        {item.quantity}
                                                      </span>{" "}
                                                      <span className="text-slate-400">
                                                        {item.unit || "PCS"}
                                                      </span>
                                                    </td>
                                                    {showCustomerPricing && (
                                                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                                                        {unitPrice > 0 ? (
                                                          <div>
                                                            <div className="font-medium text-slate-800">
                                                              {formatFinancialMoney(
                                                                order.currency,
                                                                unitPrice,
                                                              )}
                                                            </div>
                                                            <div className="text-[11px] text-slate-400">
                                                              小计{" "}
                                                              {formatFinancialMoney(
                                                                order.currency,
                                                                lineTotal,
                                                              )}
                                                            </div>
                                                          </div>
                                                        ) : (
                                                          <span className="text-slate-300">—</span>
                                                        )}
                                                      </td>
                                                    )}
                                                    {showSupplierInfo && (
                                                      <td className="px-3 py-2">
                                                        {order.access?.can_view_supplier_pricing && (
                                                          <div className="text-slate-700">
                                                            {item.purchase_price > 0
                                                              ? formatFinancialMoney(
                                                                  item.purchase_currency || "CNY",
                                                                  item.purchase_price,
                                                                )
                                                              : "—"}
                                                          </div>
                                                        )}
                                                        {order.access?.can_view_supplier && (item.supplier_name || item.supplier_link) && (
                                                          <div className="text-[11px] text-slate-400">
                                                            {safeExternalHttpUrl(item.supplier_link) ? (
                                                              <a
                                                                href={safeExternalHttpUrl(item.supplier_link)}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                className="inline-flex items-center gap-1 font-medium text-[#2F567E] hover:underline"
                                                                title={`打开供应商/商品链接：${item.supplier_link}`}
                                                              >
                                                                <span>{item.supplier_name || "打开商品链接"}</span>
                                                                <ExternalLink className="h-3 w-3 shrink-0" />
                                                              </a>
                                                            ) : (
                                                              item.supplier_name
                                                            )}
                                                          </div>
                                                        )}
                                                      </td>
                                                    )}
                                                    <td className="whitespace-nowrap px-3 py-2">
                                                      <div className="flex flex-wrap gap-1 text-[10px]">
                                                        {isCancelledOrder || isOrderItemCancelled(item) ? (
                                                          <span className="rounded bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-700">
                                                            已取消
                                                          </span>
                                                        ) : order.stage === "receiving" && order.access?.can_view_receiving !== false ? (
                                                          (() => {
                                                            const gap = getItemReceivingGap(item);
                                                            if (!gap) return null;
                                                            if (gap.isArrived) {
                                                              return (
                                                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700 ring-1 ring-emerald-200/80">
                                                                  ✓ 已到齐 ({gap.received}/{gap.expected})
                                                                </span>
                                                              );
                                                            }
                                                            if (gap.isPartial) {
                                                              return (
                                                                <span className="rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-800 ring-1 ring-amber-300/80">
                                                                  部分到货 {gap.received}/{gap.expected} · 缺 {gap.missingQty}
                                                                </span>
                                                              );
                                                            }
                                                            return (
                                                              <span className="rounded bg-rose-50 px-1.5 py-0.5 font-semibold text-rose-700 ring-1 ring-rose-200/80">
                                                                未到货 0/{gap.expected} · 缺 {gap.missingQty}
                                                              </span>
                                                            );
                                                          })()
                                                        ) : (
                                                          <>
                                                            {item.received_quantity > 0 && (
                                                              <span className="rounded bg-sky-50 px-1.5 py-0.5 font-medium text-sky-700">
                                                                已收 {item.received_quantity}
                                                              </span>
                                                            )}
                                                            {item.accepted_quantity > 0 && (
                                                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                                                                合格 {item.accepted_quantity}
                                                              </span>
                                                            )}
                                                            {item.packed_quantity > 0 && (
                                                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                                                                装箱 {item.packed_quantity}
                                                              </span>
                                                            )}
                                                            {order.stage === "completed" ? (
                                                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-700">
                                                                已完成
                                                              </span>
                                                            ) : (
                                                              item.received_quantity === 0 &&
                                                              item.accepted_quantity === 0 &&
                                                              item.packed_quantity === 0 && (
                                                                <span className="text-slate-400">待履约</span>
                                                              )
                                                            )}
                                                          </>
                                                        )}
                                                      </div>
                                                    </td>
                                                  </tr>
                                                );
                                              })}
                                            </tbody>
                                          </table>
                                        </div>
                                      )}
                                      <OrderPhotoSections
                                        order={order}
                                        canManage={canEditOrderPhotos(order, tradeAccess?.is_admin, profile?.id)}
                                        onPreview={(photoKey) =>
                                          setInlineImageViewer({
                                            order,
                                            target: { kind: "order_all", key: photoKey },
                                          })
                                        }
                                        onOrderUpdated={(updated) => {
                                          patchOrderInList(updated);
                                          if (detailOrder?.id === updated.id) {
                                            setDetailOrder(updated);
                                            detailCacheRef.current.set(updated.id, updated);
                                          }
                                          setNotice("已同步更新订单图片。");
                                        }}
                                        onOpenDetail={() => void openOrderDetail(order)}
                                      />
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                ))}
              </>
            )}

            {activeView === "procurement" && canViewProcurementWorkbench && (
              <TradePurchaseWorkbench
                suppliers={suppliers}
                readOnly={readOnlyImpersonation}
                refreshSignal={procurementRefreshSignal}
                onOpenOrderDetail={(targetOrder, focusStage) => {
                  void (async () => {
                    const loaded = await openOrderDetail(targetOrder);
                    if (loaded && focusStage && focusStage !== "cancelled") {
                      setDetailViewStage(focusStage);
                    }
                  })();
                }}
                onOpenSupplierQuoteModal={(quoteOrder) => {
                  void (async () => {
                    const loaded = await openOrderDetail(quoteOrder);
                    if (!loaded || detailOrderIDRef.current !== quoteOrder.id) return;
                    setDetailViewStage("supplier_quote");
                    setQuoteDrafts(
                      (loaded.items || []).map((item) =>
                        supplierQuoteDraftForItem(
                          item.id,
                          settings.pricing_config,
                          loaded.currency || "USD",
                        ),
                      ),
                    );
                    setEditingSupplierQuoteID(null);
                    setQuoteModalOpen(true);
                  })();
                }}
                onOpenQuoteSheetLookup={(sku) => {
                  setQuoteSheetLookupInitialQuery(sku || "");
                  setQuoteSheetLookupOpen(true);
                }}
                onRefreshGlobalData={() => void refreshOrdersAndDashboard()}
                onRefreshSuppliers={() => void loadData(true)}
                onNotice={setNotice}
                onError={setError}
              />
            )}

            {activeView === "quotes" && (
              <div className="space-y-3 p-3">
                {!modules.quotation && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs text-amber-900">
                    <span>
                      提示：当前全局「询价与报价」环节处于关闭状态（新建成交订单默认跳过报价），你仍可在此查看、录价并转单已有客户报价。
                    </span>
                    {adminMode && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsTab("modules");
                          setSettingsOpen(true);
                        }}
                        className="shrink-0 rounded-md border border-amber-300 bg-white px-2.5 py-1 font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        开启报价模块
                      </button>
                    )}
                  </div>
                )}
                <TradeQuotesWorkspace
                  quotes={quotes}
                  loading={loading}
                  search={search}
                  onSearchChange={setSearch}
                  tradeAccess={tradeAccess}
                  salespersons={salespersons}
                  currentUserID={profile?.id}
                  readOnly={readOnlyImpersonation}
                  onCreateQuote={() => openOrderModal()}
                  onCreateProcurementQuote={
                    canManageProcurementQuotes && !readOnlyImpersonation
                      ? () => setStandaloneProcQuoteOpen(true)
                      : undefined
                  }
                  onAssignOwner={(quoteOrder, nextOwnerID) =>
                    assignQuoteOrderOwner(quoteOrder, nextOwnerID)
                  }
                  onOpenDetail={(quoteOrder) => void openOrderDetail(quoteOrder)}
                  onOpenSupplierQuote={(quoteOrder) => {
                    void (async () => {
                      const loaded = await openOrderDetail(quoteOrder);
                      if (!loaded || detailOrderIDRef.current !== quoteOrder.id) return;
                      setDetailViewStage("supplier_quote");
                      setQuoteDrafts(
                        (loaded.items || []).map((item) =>
                          supplierQuoteDraftForItem(
                            item.id,
                            settings.pricing_config,
                            loaded.currency || "USD",
                          ),
                        ),
                      );
                      setEditingSupplierQuoteID(null);
                      setQuoteModalOpen(true);
                    })();
                  }}
                  onOpenFollowup={(quoteOrder) => setFollowupModalOrder(quoteOrder)}
                  onOpenConvert={(quoteOrder) => setConvertModalOrder(quoteOrder)}
                />
              </div>
            )}

            {activeView === "products" && (
              <QuoteHistoryView
                customers={tradeAccess?.can_view_customers ? allCustomers : []}
                suppliers={tradeAccess?.can_view_suppliers ? suppliers : []}
                salespersons={salespersons}
                currentUserId={profile?.id}
                canViewSupplierPricing={Boolean(tradeAccess?.can_view_supplier_pricing)}
                canViewProfit={Boolean(tradeAccess?.can_view_profit)}
                canCreateOrders={Boolean(tradeAccess?.can_create_orders)}
                isProcurementOnly={Boolean(tradeAccess?.is_procurement_only)}
                pricingConfig={settings.pricing_config || DEFAULT_TRADE_PRICING_CONFIG}
                readOnly={readOnlyImpersonation}
                refreshSignal={procQuoteRefreshSignal}
                onOpenOrder={(orderID) => void openOrderByID(orderID)}
                onUseCallableForQuote={
                  tradeAccess?.can_create_orders && !readOnlyImpersonation
                    ? (callableQuote) => openOrderModal(0, callableQuote)
                    : undefined
                }
                onUseCallableForOrder={
                  tradeAccess?.can_create_orders && !readOnlyImpersonation
                    ? (callableQuote) => openConfirmedOrderWithCallable(callableQuote)
                    : undefined
                }
              />
            )}

            {activeView === "boss" && canViewBossPanel && (
              <TradeBossPanel
                settlementStartDay={settlementStartDay}
                onOpenOrder={(orderID) => void openOrderByID(orderID)}
                onOpenStage={(stage) => {
                  switchTradeView("orders");
                  setStageFilter(stage);
                }}
              />
            )}

            {activeView === "customers" && tradeAccess?.can_view_customers && (
              <>
              {/* 2-Pool Switcher: Cooperating Customer Pool vs Unconverted Leads */}
              <div className="flex flex-col gap-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4">
                <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                  <button
                    type="button"
                    onClick={() => setCustomerPoolTab("cooperating")}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition sm:justify-start ${
                      customerPoolTab === "cooperating"
                        ? "border-emerald-500 bg-emerald-50/90 text-emerald-900 ring-1 ring-emerald-300/80"
                        : "border-slate-200 bg-slate-50/60 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <span className="truncate">合作中客户（客户池）</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                        customerPoolTab === "cooperating"
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {customers.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomerPoolTab("unconverted")}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition sm:justify-start ${
                      customerPoolTab === "unconverted"
                        ? "border-amber-500 bg-amber-50/90 text-amber-950 ring-1 ring-amber-300/80"
                        : "border-slate-200 bg-slate-50/60 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    <span className="truncate">未成交客户</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                        customerPoolTab === "unconverted"
                          ? "bg-amber-600 text-white"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {unconvertedCustomers.length}
                    </span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  {customerPoolTab === "cooperating"
                    ? "仅包含已正式下单成交的合作客户，不被仅询价未成交的潜在客户混入。"
                    : "仅询价/报价、尚未下单的客户单独归档在此；一旦下单成交，自动转入「合作中客户」。"}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-3 py-2 text-xs sm:px-4">
                <div className="flex flex-wrap items-center gap-2">
                  {salespersons.length > 0 && (
                    <SelectDropdown
                      value={String(customerOwnerFilter)}
                      onChange={(next) => setCustomerOwnerFilter(Number(next))}
                      ariaLabel="按归属业务员筛选客户"
                      searchable
                      activeHighlight={customerOwnerFilter !== 0}
                      searchPlaceholder="搜索业务员..."
                      className="w-40"
                      options={[
                        { value: "0", label: "全部业务员", badge: `${salespersons.length}` },
                        ...salespersons.map((sp) => ({
                          value: String(sp.id),
                          label: formatSalespersonOptionLabel(sp, profile?.id),
                        })),
                      ]}
                    />
                  )}
                  {customerPoolTab === "cooperating" && (
                    <button
                      type="button"
                      onClick={() => setCustomerOnlyCredit((prev) => !prev)}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                        customerOnlyCredit
                          ? "border-amber-300 bg-amber-50 text-amber-800 shadow-2xs"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      仅看有挂账余额 ({customers.filter((c) => c.credit_balances?.some((b) => b.balance > 0)).length})
                    </button>
                  )}
                </div>
                <span className="text-slate-500">
                  显示 <strong className="text-slate-800">{filteredCustomers.length}</strong> /{" "}
                  {activeCustomerPoolList.length} 位
                  {customerPoolTab === "cooperating" ? "合作中客户" : "未成交客户"}
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {loading ? (
                  <div className="flex h-56 items-center justify-center text-sm text-slate-400">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    加载客户...
                  </div>
                ) : filteredCustomers.length === 0 ? (
                  <div className="flex h-52 flex-col items-center justify-center gap-2 px-4 text-center text-sm text-slate-400">
                    <span>
                      {customerPoolTab === "cooperating"
                        ? "当前没有匹配的合作中客户"
                        : "当前没有未成交客户"}
                    </span>
                    {(search.trim() || customerOwnerFilter > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch("");
                          setCustomerOwnerFilter(0);
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        清空筛选条件
                      </button>
                    )}
                  </div>
                ) : (
                  filteredCustomers.map((customer) => {
                    const displayName = cleanDisplayText(customer.name) || customer.customer_code;
                    const poolStage = resolveCustomerCooperationStage(customer);
                    const isUnconverted = poolStage === "unconverted";
                    const contactBits = dedupeDisplayParts(
                      [
                        customer.company_name,
                        customer.contact_name,
                        customer.phone,
                        customer.email,
                      ],
                      [displayName],
                    );
                    return (
                      <div
                        key={customer.id}
                        className="flex flex-col gap-3 px-4 py-3.5 transition hover:bg-slate-50/70 xl:flex-row xl:items-center"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          {customer.avatar_url && (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                              <WhatsAppAvatarImage
                                src={customer.avatar_url}
                                fallback=""
                              />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-semibold text-slate-900">
                                {displayName}
                              </span>
                              <span
                                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                  isUnconverted
                                    ? "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80"
                                    : "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80"
                                }`}
                              >
                                {isUnconverted ? "未成交" : "合作中"}
                              </span>
                              <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500">
                                {customer.customer_code}
                              </span>
                              {customer.country && (
                                <span className="shrink-0 rounded-md border border-slate-200/80 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  {customer.country}
                                </span>
                              )}
                              {customer.customer_level && (
                                <span className="shrink-0 rounded-md bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2F567E]">
                                  {customer.customer_level}
                                </span>
                              )}
                              {(customer.quote_count || 0) > 0 && isUnconverted && (
                                <span className="shrink-0 rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">
                                  询价 {customer.quote_count} 次
                                </span>
                              )}
                              {(customer.credit_balances || []).map((cb) => (
                                <button
                                  key={cb.currency}
                                  type="button"
                                  onClick={() =>
                                    setCreditModalCustomer({ id: customer.id, name: customer.name })
                                  }
                                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 transition hover:bg-amber-100"
                                  title="点击查看客户挂账余额账本与抵扣流水"
                                >
                                  <Wallet className="h-3 w-3" />
                                  挂账 {cb.currency} {cb.balance.toFixed(2)}
                                </button>
                              ))}
                            </div>
                            <div className="mt-1 truncate text-xs text-slate-500">
                              {contactBits.length > 0 ? (
                                contactBits.join(" · ")
                              ) : (
                                <span className="text-slate-400">暂无公司或联系人信息</span>
                              )}
                            </div>
                            {customer.notes && (
                              <div
                                className="mt-1 max-w-2xl truncate text-xs text-slate-500"
                                title={customer.notes}
                              >
                                备注：{customer.notes}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="grid shrink-0 grid-cols-3 gap-4 rounded-lg bg-slate-50/70 px-3 py-2 text-xs text-slate-500 xl:w-80 xl:bg-transparent xl:px-0 xl:py-0">
                          <div>
                            <div className="text-[11px] text-slate-400">归属业务员</div>
                            {canManageTradeAll &&
                            !readOnlyImpersonation &&
                            (users.length > 0 || profile?.id) ? (
                              <div className="mt-0.5 flex items-center gap-1">
                                <select
                                  aria-label={`修改客户 ${customer.name} 负责人`}
                                  value={customer.owner_id || 0}
                                  disabled={updatingCustomerOwnerID === customer.id}
                                  onChange={(event) =>
                                    void updateCustomerOwner(
                                      customer,
                                      Number(event.target.value),
                                    )
                                  }
                                  className="h-7 max-w-[110px] rounded-md border border-slate-200 bg-white px-1.5 text-xs font-medium text-slate-700 outline-none transition hover:border-[#2F567E]/50 focus:border-[#2F567E] disabled:opacity-50"
                                  title="点击修改该客户的负责人 / 录入人"
                                >
                                  {customer.owner_id > 0 &&
                                    !users.some(
                                      (u) => u.id === customer.owner_id && u.status !== 0,
                                    ) && (
                                      <option value={customer.owner_id}>
                                        {formatUserDisplayName(customer.owner_name) ||
                                          `用户 #${customer.owner_id}`}
                                      </option>
                                    )}
                                  {users
                                    .filter((u) => u.status !== 0)
                                    .map((u) => (
                                      <option key={u.id} value={u.id}>
                                        {formatUserDisplayName(u.username)}
                                      </option>
                                    ))}
                                </select>
                                {updatingCustomerOwnerID === customer.id && (
                                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#2F567E]" />
                                )}
                              </div>
                            ) : (
                              <div className="mt-0.5 truncate font-medium text-slate-700">
                                {formatUserDisplayName(customer.owner_name) || "-"}
                              </div>
                            )}
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-400">
                              {isUnconverted ? "报价 / 询价" : "往来成交单"}
                            </div>
                            {isUnconverted ? (
                              <div className="mt-0.5 font-mono font-semibold text-amber-700">
                                {customer.quote_count || 0} 份报价
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => viewCustomerOrders(customer)}
                                className="mt-0.5 font-mono font-semibold text-[#2F567E] hover:underline"
                                title="点击查看该客户的全部往来订单"
                              >
                                {customer.open_order_count}/{customer.confirmed_order_count ?? customer.order_count}
                              </button>
                            )}
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-400">来源</div>
                            <div className="mt-0.5 font-medium text-slate-700">
                              {SOURCE_LABELS[customer.source] || customer.source}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {isUnconverted && !readOnlyImpersonation && tradeAccess?.can_create_orders && (
                            <>
                              <button
                                type="button"
                                onClick={() => openOrderModal(customer.id)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-[#2F567E] transition hover:bg-sky-100"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                新建报价
                              </button>
                              <button
                                type="button"
                                onClick={() => openConfirmedOrderWithCustomer(customer.id)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-xs font-semibold text-white transition hover:bg-emerald-700"
                                title="为该客户录入正式成交订单，保存后自动转入「合作中客户」"
                              >
                                <ArrowRightCircle className="h-3.5 w-3.5" />
                                直接转成交订单
                              </button>
                            </>
                          )}
                          {pendingCustomerDeleteByCustomer.has(customer.id) && (
                            <button
                              type="button"
                              disabled={!tradeAccess?.is_admin}
                              onClick={() => {
                                if (tradeAccess?.is_admin)
                                  setCustomerDeleteApprovalsOpen(true);
                              }}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-semibold text-amber-800 disabled:cursor-default"
                              title={
                                tradeAccess?.is_admin
                                  ? "打开客户删除审批"
                                  : "等待管理员审批删除"
                              }
                            >
                              <Clock3 className="h-3.5 w-3.5" />
                              待审批
                            </button>
                          )}
                          {!isUnconverted && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setCreditModalCustomer({ id: customer.id, name: customer.name })
                                }
                                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                                  (customer.credit_balances || []).length > 0
                                    ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                    : "border-slate-200 bg-white text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                                }`}
                                title="查看客户挂账余额与历史抵扣流水"
                              >
                                <Wallet className="h-3.5 w-3.5" />
                                挂账余额
                              </button>
                              <button
                                type="button"
                                onClick={() => viewCustomerOrders(customer)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                                title="查看该客户的全部往来订单"
                              >
                                <History className="h-3.5 w-3.5" />
                                往来订单
                              </button>
                            </>
                          )}
                          {customer.email && (
                            <Link
                              href={`/mail?action=compose&to=${encodeURIComponent(customer.email)}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-blue-600 transition hover:bg-blue-50"
                              title={`给 ${customer.name} 发邮件 (${customer.email})`}
                            >
                              <Mail className="h-4 w-4" />
                            </Link>
                          )}
                          {customer.channel_id && (
                            <button
                              type="button"
                              onClick={() => openChannel(customer.channel_id)}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-sky-700 transition hover:bg-sky-50"
                              title="打开客户频道"
                            >
                              <MessageSquare className="h-4 w-4" />
                            </button>
                          )}
                          {!readOnlyImpersonation &&
                            (tradeAccess?.is_admin || tradeAccess?.can_create_customers) && (
                              <button
                                type="button"
                                onClick={() => openEditCustomer(customer)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100"
                                title="编辑客户资料"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            )}
                          {!readOnlyImpersonation &&
                            (tradeAccess?.is_admin || tradeAccess?.can_create_customers) &&
                            !pendingCustomerDeleteByCustomer.has(customer.id) && (
                              <button
                                type="button"
                                onClick={() => openCustomerDelete(customer)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-600 transition hover:bg-rose-50"
                                title={
                                  tradeAccess?.is_admin
                                    ? "删除客户"
                                    : "申请删除客户"
                                }
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          {!isUnconverted && !readOnlyImpersonation && tradeAccess?.can_create_orders && (
                            <button
                              type="button"
                              onClick={() => openOrderModal(customer.id)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              创建询价
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
              </>
            )}

            {activeView === "suppliers" && tradeAccess?.can_view_suppliers && (
              <div className="divide-y divide-slate-100 md:hidden">
                {filteredSuppliers.length === 0 ? (
                  <div className="flex h-40 items-center justify-center text-sm text-slate-400">
                    暂无供应商，先录入供应商后再进行比价。
                  </div>
                ) : (
                  filteredSuppliers.map((supplier) => (
                    <div key={supplier.id} className="flex items-start justify-between gap-3 px-3 py-3">
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{supplier.name}</div>
                        <div className="truncate text-xs text-slate-400">
                          {[supplier.contact_name, supplier.phone || supplier.whatsapp, supplier.country]
                            .filter(Boolean)
                            .join(" · ") || supplier.supplier_code}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {supplier.default_currency}
                          {supplier.payment_method ? ` · ${supplier.payment_method}` : ""}
                        </div>
                      </div>
                      {tradeAccess?.can_manage_suppliers && !readOnlyImpersonation && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditSupplierModal(supplier)}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600"
                            aria-label="编辑供应商"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          {canManageTradeAll && (
                            <button
                              type="button"
                              onClick={() => void deleteSupplier(supplier)}
                              disabled={deletingSupplierID === supplier.id}
                              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-200 text-rose-600 disabled:opacity-40"
                              aria-label="删除供应商"
                            >
                              {deletingSupplierID === supplier.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Trash2 className="h-4 w-4" />
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            {activeView === "suppliers" && tradeAccess?.can_view_suppliers && (
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[900px] text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-4 py-3">供应商</th>
                      <th className="px-4 py-3">联系人</th>
                      <th className="px-4 py-3">电话 / WhatsApp</th>
                      <th className="px-4 py-3">国家</th>
                      <th className="px-4 py-3">默认币种</th>
                      <th className="px-4 py-3">付款方式</th>
                      <th className="px-4 py-3">录入人</th>
                      <th className="px-4 py-3">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSuppliers.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="h-48 text-center text-slate-400"
                        >
                          暂无供应商，先录入供应商后再进行比价。
                        </td>
                      </tr>
                    ) : (
                      filteredSuppliers.map((supplier) => (
                        <tr
                          key={supplier.id}
                          className="border-t border-slate-100 hover:bg-slate-50/70"
                        >
                          <td className="px-4 py-3">
                            <div className="font-semibold">{cleanDisplayText(supplier.name) || supplier.supplier_code}</div>
                            <div className="mt-0.5 text-xs text-slate-400">
                              {formatSupplierSubtitle(supplier) || supplier.supplier_code}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {supplier.contact_name || "-"}
                          </td>
                          <td className="px-4 py-3">
                            <div>{supplier.phone || "-"}</div>
                            <div className="text-xs text-slate-400">
                              {supplier.whatsapp}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {supplier.country || "-"}
                          </td>
                          <td className="px-4 py-3 font-medium">
                            {supplier.default_currency}
                          </td>
                          <td className="px-4 py-3">
                            {supplier.payment_method || "-"}
                          </td>
                          <td className="px-4 py-3">{formatUserDisplayName(supplier.owner_name)}</td>
                          <td className="px-4 py-3">
                            {tradeAccess?.can_manage_suppliers && !readOnlyImpersonation ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openEditSupplierModal(supplier)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-600 hover:bg-slate-100"
                                  title="编辑供应商信息"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  编辑
                                </button>
                                {canManageTradeAll && (
                                <button
                                  type="button"
                                  onClick={() => void deleteSupplier(supplier)}
                                  disabled={deletingSupplierID === supplier.id}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                                  title="删除供应商"
                                >
                                  {deletingSupplierID === supplier.id ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-3.5 w-3.5" />
                                  )}
                                  删除
                                </button>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </main>

        {customerModalOpen && (
          <CustomerFormModal
            key={`${editingCustomer?.id ?? "new"}-${customerModalDefaultOwnerId}`}
            editingCustomer={editingCustomer}
            initialMode={customerMode}
            saving={savingCustomer}
            error={error}
            users={users}
            canAssignOwner={canManageTradeAll && !readOnlyImpersonation}
            defaultOwnerId={customerModalDefaultOwnerId || profile?.id}
            currentUserId={profile?.id}
            currentUserName={profile?.username}
            showUnconvertedHint={orderModalOpen}
            sourceLabels={SOURCE_LABELS}
            statusLabels={CUSTOMER_STATUS_LABELS}
            whatsAppAccount={whatsAppAccount}
            whatsAppChats={whatsAppChats}
            whatsAppLoading={whatsAppLoading}
            onLoadWhatsApp={loadWhatsApp}
            onClose={() => {
              setCustomerModalOpen(false);
              setEditingCustomer(null);
              setCustomerModalDefaultOwnerId(0);
            }}
            onSubmit={(draft) => void saveCustomer(draft)}
          />
        )}

        {customerDeleteApprovalsOpen && tradeAccess?.is_admin && (
          <div
            data-movable-dialog className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget)
                setCustomerDeleteApprovalsOpen(false);
            }}
          >
            <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-lg bg-white shadow-2xl sm:rounded-lg">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">客户删除审批</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    只有管理员同意后客户档案才会删除，历史订单和客户频道继续保留。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomerDeleteApprovalsOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {customerDeleteRequests.length === 0 ? (
                  <div className="flex h-40 flex-col items-center justify-center text-sm text-slate-400">
                    <ShieldCheck className="mb-2 h-7 w-7 text-emerald-500" />
                    暂无待审批的客户删除申请
                  </div>
                ) : (
                  <div className="space-y-3">
                    {customerDeleteRequests.map((request) => (
                      <div
                        key={request.id}
                        className="rounded-lg border border-slate-200 p-4"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                {request.customer_name}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                                {request.customer_code}
                              </span>
                            </div>
                            <div className="mt-1 text-xs text-slate-500">
                              申请人：{formatUserDisplayName(request.requester_name) || "账号已删除"} ·{" "}
                              {formatDate(request.requested_at)}
                            </div>
                            <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">
                              {request.reason || "未填写删除原因"}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void rejectCustomerDelete(request)}
                              disabled={decidingCustomerDeleteID === request.id}
                              className="h-9 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                            >
                              拒绝
                            </button>
                            <button
                              type="button"
                              onClick={() => approveCustomerDelete(request)}
                              disabled={decidingCustomerDeleteID === request.id}
                              className="inline-flex h-9 items-center gap-2 rounded-lg bg-rose-600 px-3 text-sm font-semibold text-white disabled:opacity-40"
                            >
                              <Trash2 className="h-4 w-4" />
                              同意删除
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setCustomerDeleteApprovalsOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600"
                >
                  完成
                </button>
              </div>
            </div>
          </div>
        )}

        {customerDeleteTarget && (() => {
          const directDelete = canDirectDeleteCustomer(customerDeleteTarget);
          const isSelfNewDelete = directDelete && !tradeAccess?.is_admin;
          return (
          <div
            data-movable-dialog className="fixed inset-0 z-[108] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deletingCustomer)
                setCustomerDeleteTarget(null);
            }}
          >
            <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">
                    {isSelfNewDelete
                      ? "确认删除新建客户"
                      : directDelete
                        ? "确认删除客户"
                        : "申请删除客户"}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {customerDeleteTarget.customer_code} ·{" "}
                    {customerDeleteTarget.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomerDeleteTarget(null)}
                  disabled={deletingCustomer}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-4 p-4">
                {error && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 text-sm leading-6 text-amber-900">
                  {isSelfNewDelete
                    ? "该客户为你 24 小时内新建且尚无任何报价或订单记录，可直接删除。删除后不会再出现在客户列表中。"
                    : directDelete
                      ? `删除后客户不会再出现在客户列表，也不能用于新建询价；已有 ${customerDeleteTarget.order_count} 个历史订单及客户频道会继续保留。`
                      : "提交后不会立即删除，需要管理员查看原因并同意。审批前客户资料仍可正常使用。"}
                </div>
                {tradeAccess?.is_admin &&
                  pendingCustomerDeleteByCustomer.get(
                    customerDeleteTarget.id,
                  ) && (
                    <div className="rounded-lg border border-slate-200 px-3 py-3 text-sm text-slate-600">
                      <div className="text-xs font-semibold text-slate-400">
                        员工申请原因
                      </div>
                      <div className="mt-1 leading-6">
                        {
                          pendingCustomerDeleteByCustomer.get(
                            customerDeleteTarget.id,
                          )?.reason
                        }
                      </div>
                    </div>
                  )}
                {!directDelete && (
                  <label className="block text-sm font-medium text-slate-700">
                    删除原因<span className="text-rose-500"> *</span>
                    <textarea
                      value={customerDeleteReason}
                      onChange={(event) =>
                        setCustomerDeleteReason(event.target.value)
                      }
                      className="mt-1.5 min-h-28 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-slate-400"
                      placeholder="说明客户重复、录入错误或不再使用等原因"
                    />
                  </label>
                )}
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setCustomerDeleteTarget(null)}
                  disabled={deletingCustomer}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void submitCustomerDelete()}
                  disabled={
                    deletingCustomer ||
                    (!directDelete && !customerDeleteReason.trim())
                  }
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {deletingCustomer ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  {directDelete ? "确认删除" : "提交申请"}
                </button>
              </div>
            </div>
          </div>
          );
        })()}

        {aiImportOpen && (
          <div
            data-movable-dialog
            className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !parsingAIImport && !applyingAIImport)
                setAIImportOpen(false);
            }}
          >
            <div className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[95vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-start justify-between border-b border-slate-200 px-4 py-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700">
                    <Bot className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-semibold">合同导入</h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {paidContract
                        ? "核对买家、型号、数量和含费总额，再确认收款。"
                        : "仅用于补录已采购的历史订单，导入后请核验到货资料。"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAIImportOpen(false)}
                  disabled={parsingAIImport || applyingAIImport}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_240px]">
                  <label className="text-sm font-medium text-slate-700">
                    <span className="block">选择合同图片或 Excel</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.xlsm,.png,.jpg,.jpeg,.webp"
                      disabled={readingContract || parsingAIImport}
                      className="my-2 block w-full text-xs file:mr-3 file:rounded-md file:bg-sky-50 file:p-2 file:text-sky-800"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void readContract(file);
                        e.target.value = "";
                      }}
                    />
                    {contractSheets.length > 0 && (
                      <select
                        aria-label="选择合同工作表"
                        className="mb-3 h-10 w-full rounded-lg border px-2"
                        value={sheetName}
                        disabled={readingContract || parsingAIImport}
                        onChange={(e) => {
                          setAIImportRawText("");
                          setError("");
                          void chooseContractSheet(e.target.value).catch((err) => setError(err.message));
                        }}
                      >
                        {contractSheets.map((name) => (
                          <option key={name}>{name}</option>
                        ))}
                      </select>
                    )}
                    {contractImage && (
                      <span className="block text-xs text-sky-700">
                        {contractImage.name} · 点击识别后发送给所选识图助手{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setContractImage(null);
                            setAIImportDraft(null);
                          }}
                        >
                          移除
                        </button>
                      </span>
                    )}
                    <span className="block text-xs text-slate-500">
                      {contractSheets.length
                        ? "所选工作表内容"
                        : contractImage
                          ? "补充说明（可选）"
                          : "或粘贴订单资料"}
                    </span>
                    <textarea
                      value={aiImportRawText}
                      disabled={parsingAIImport || readingContract}
                      onChange={(event) => {
                        setAIImportRawText(event.target.value);
                        setAIImportDraft(null);
                      }}
                      className="mt-1.5 min-h-40 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm leading-6 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                      placeholder={
                        "A860-0309-T302 $104 卖3个\n104*3=$312\nShipping cost:$78\nTotal:$390\nPay MXN:6942.00\n墨西哥Cristain\n供应商汤米 A860-0309-T302 原装3500 单价"
                      }
                    />
                  </label>
                  <div className="space-y-3">
                    <label className="block text-sm font-medium text-slate-700">
                      识别模型
                      <select
                        value={aiImportAssistantID}
                        onChange={(event) =>
                          setAIImportAssistantID(event.target.value ? Number(event.target.value) : "")
                        }
                        className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none"
                      >
                        <option value="">系统默认 / 本地规则</option>
                        {aiImportAssistants.map((assistant) => (
                          <option key={assistant.id} value={assistant.id}>
                            {assistant.name} · {assistant.model}
                            {assistant.supports_vision ? " · 可识图" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2.5">
                      <div className="text-xs font-medium text-cyan-800">目标环节</div>
                      <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-cyan-950">
                        <Warehouse className="h-4 w-4" />
                        {stageDefinition(contractStage)?.label}
                      </div>
                      {tradeAccess?.can_view_supplier_pricing && (
                        <div className="mt-1 text-xs leading-5 text-cyan-700">
                          <input
                            type="checkbox"
                            checked={paidContract}
                            disabled={parsingAIImport || applyingAIImport}
                            onChange={(e) => {
                              setPaidContract(e.target.checked);
                              setAIImportDraft(null);
                              setError("");
                            }}
                          />{" "}
                          已收款合同（取消勾选仅用于历史到货资料）
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void parseAIImport()}
                      disabled={parsingAIImport || readingContract || (!aiImportRawText.trim() && !contractImage)}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-40"
                    >
                      {parsingAIImport ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {aiImportDraft ? "重新识别" : "识别订单资料"}
                    </button>
                  </div>
                </div>

                {aiImportDraft && (
                  <div className="mt-5 space-y-5 border-t border-slate-200 pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">识别结果</h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {aiImportDraft.model ? `模型 ${aiImportDraft.model}` : "本地规则识别"}
                          {` · 置信度 ${Math.round(aiImportDraft.confidence * 100)}%`}
                        </p>
                      </div>
                      <span
                        className={`rounded-md px-2 py-1 text-xs font-semibold ${aiImportDraft.missing_fields.length ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}
                      >
                        {aiImportDraft.missing_fields.length
                          ? `${aiImportDraft.missing_fields.length} 项待补`
                          : "关键字段齐全"}
                      </span>
                    </div>

                    {(aiImportDraft.warnings.length > 0 || aiImportDraft.missing_fields.length > 0) && (
                      <div className="grid gap-3 lg:grid-cols-2">
                        {aiImportDraft.missing_fields.length > 0 && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800">
                            <span className="font-semibold">待人工补充：</span>
                            {aiImportDraft.missing_fields.join("、")}
                          </div>
                        )}
                        {aiImportDraft.warnings.length > 0 && (
                          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-700">
                            <span className="font-semibold">核对提示：</span>
                            {aiImportDraft.warnings.join("；")}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                        客户<span className="text-rose-500"> *</span>
                        <div className="mt-1.5">
                          <CustomerCombobox
                            customers={allCustomers}
                            value={aiImportDraft.customer_id || 0}
                            onChange={(customerID, customer) =>
                              setAIImportDraft((current) =>
                                current
                                  ? {
                                      ...current,
                                      customer_id: customerID,
                                      customer_name: cleanDisplayText(customer.name),
                                      customer_query: cleanDisplayText(customer.name),
                                      country: current.country || customer.country,
                                      destination_country: current.destination_country || customer.country,
                                    }
                                  : current,
                              )
                            }
                          />
                          {!aiImportDraft.customer_id && (
                            <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50/60 p-2">
                              <input
                                value={aiImportDraft.customer_name}
                                onChange={(event) =>
                                  setAIImportDraft((current) =>
                                    current
                                      ? {
                                          ...current,
                                          customer_name: event.target.value,
                                          customer_query: event.target.value,
                                        }
                                      : current,
                                  )
                                }
                                placeholder="未匹配时填写客户名称，确认后自动建立待核验档案"
                                className="h-9 w-full rounded-md border border-amber-200 bg-white px-2.5 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
                              />
                              <p className="mt-1 text-[11px] leading-5 text-amber-700">
                                找不到已有客户时，系统会以当前名称建立私有客户档案，不自动创建内部共享。
                              </p>
                            </div>
                          )}
                        </div>
                      </label>
                      <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                        订单主题<span className="text-rose-500"> *</span>
                        <input
                          value={aiImportDraft.title}
                          onChange={(event) =>
                            setAIImportDraft((current) =>
                              current ? { ...current, title: event.target.value } : current,
                            )
                          }
                          className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none"
                        />
                      </label>
                      <label className="text-sm font-medium text-slate-700">
                        报价币种
                        <input
                          value={aiImportDraft.currency}
                          onChange={(event) =>
                            setAIImportDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    currency: event.target.value.toUpperCase(),
                                  }
                                : current,
                            )
                          }
                          className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 uppercase outline-none"
                        />
                      </label>
                      <label className="text-sm font-medium text-slate-700">
                        目的地
                        <input
                          value={aiImportDraft.destination_country}
                          onChange={(event) =>
                            setAIImportDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    destination_country: event.target.value,
                                  }
                                : current,
                            )
                          }
                          className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                        />
                      </label>
                      <label className="text-sm font-medium text-slate-700">
                        付款方式
                        <input
                          value={aiImportDraft.payment_method}
                          onChange={(event) =>
                            setAIImportDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    payment_method: event.target.value,
                                  }
                                : current,
                            )
                          }
                          list="trade-payment-options"
                          className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                        />
                      </label>
                      <label className="text-sm font-medium text-slate-700">
                        优先级
                        <select
                          value={aiImportDraft.priority}
                          onChange={(event) =>
                            setAIImportDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    priority: event.target.value as AITradeOrderImportDraft["priority"],
                                  }
                                : current,
                            )
                          }
                          className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 outline-none"
                        >
                          {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <label className="block text-sm">
                      收货地址
                      <textarea
                        value={aiImportDraft.shipping_address || ""}
                        onChange={(e) => setAIImportDraft({ ...aiImportDraft, shipping_address: e.target.value })}
                        className="mt-1 block w-full rounded-lg border p-2"
                      />
                    </label>
                    <div className="text-sm font-semibold text-sky-800">
                      明细货款 {contractSum.toFixed(2)} + 运费 {aiImportDraft.shipping_cost} + 手续费{" "}
                      {aiImportDraft.payment_fee_amount || 0} ={" "}
                      {(
                        contractSum +
                        aiImportDraft.shipping_cost +
                        (aiImportDraft.payment_fee_amount || 0)
                      ).toFixed(2)}{" "}
                      {aiImportDraft.currency}
                    </div>
                    <div className="grid gap-3 border-y border-slate-200 py-4 sm:grid-cols-2 lg:grid-cols-5">
                      {[
                        ["goods_amount", "商品金额", aiImportDraft.currency],
                        ["shipping_cost", "客户支付运费", aiImportDraft.currency],
                        ["payment_fee_amount", "客户付手续费", aiImportDraft.currency],
                        ["exchange_rate_cny", "结算汇率（可后补）", "CNY"],
                        ["total_amount", "订单总额", aiImportDraft.currency],
                        ["settlement_amount", "付款指令金额", aiImportDraft.settlement_currency || "币种待补"],
                      ]
                        .filter(([key]) => !paidContract || key !== "settlement_amount")
                        .map(([key, label, unit]) => (
                          <label key={key} className="text-sm font-medium text-slate-700">
                            {label}
                            <div className="mt-1.5 flex h-10 overflow-hidden rounded-lg border border-slate-200">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={String(aiImportDraft[key as keyof AITradeOrderImportDraft] || "")}
                                onChange={(event) =>
                                  setAIImportDraft((current) =>
                                    current
                                      ? {
                                          ...current,
                                          [key]: Number(event.target.value || 0),
                                        }
                                      : current,
                                  )
                                }
                                className="min-w-0 flex-1 px-3 text-sm outline-none"
                              />
                              <span className="flex items-center border-l border-slate-200 bg-slate-50 px-2 text-xs text-slate-500">
                                {unit}
                              </span>
                            </div>
                          </label>
                        ))}
                      {!paidContract && (
                        <label className="text-sm font-medium text-slate-700">
                          付款指令币种
                          <input
                            value={aiImportDraft.settlement_currency}
                            onChange={(event) =>
                              setAIImportDraft((current) =>
                                current
                                  ? {
                                      ...current,
                                      settlement_currency: event.target.value.toUpperCase(),
                                    }
                                  : current,
                              )
                            }
                            className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 uppercase outline-none"
                          />
                        </label>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            {paidContract ? "合同商品" : "产品与采购数据"}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {paidContract
                              ? "核对型号、数量和销售单价。采购成本在采购环节填写。"
                              : "未识别的采购币种保持空白。"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAIImportDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    items: [...current.items, newAIImportItem()],
                                  }
                                : current,
                            )
                          }
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          添加产品
                        </button>
                      </div>
                      <div className="mt-3 space-y-3">
                        {aiImportDraft.items.map((item, index) => (
                          <div
                            key={index}
                            className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-12"
                          >
                            <label className="min-w-0 text-xs text-slate-600 lg:col-span-5">
                              型号 / SKU *
                              <input
                                required
                                value={item.sku}
                                onChange={(event) => updateAIImportItem(index, "sku", event.target.value)}
                                placeholder="SKU *"
                                className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm font-medium outline-none"
                              />
                            </label>
                            <label className="min-w-0 text-xs text-slate-600 lg:col-span-3">
                              规格
                              <input
                                value={item.specification}
                                onChange={(event) => updateAIImportItem(index, "specification", event.target.value)}
                                placeholder="规格/材质/颜色"
                                className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none"
                              />
                            </label>
                            <label className="min-w-0 text-xs text-slate-600 lg:col-span-1">
                              数量 *
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={item.quantity}
                                onChange={(event) =>
                                  updateAIImportItem(index, "quantity", Number(event.target.value || 0))
                                }
                                placeholder="数量"
                                className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none"
                              />
                            </label>
                            <label className="min-w-0 text-xs text-slate-600 lg:col-span-1">
                              单位
                              <input
                                value={item.unit}
                                onChange={(event) => updateAIImportItem(index, "unit", event.target.value)}
                                placeholder="单位"
                                className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none"
                              />
                            </label>
                            <label className="min-w-0 text-xs text-slate-600 lg:col-span-1">
                              销售单价{paidContract && " *"}
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={item.sales_unit_price || ""}
                                onChange={(event) =>
                                  updateAIImportItem(index, "sales_unit_price", Number(event.target.value || 0))
                                }
                                placeholder="对客单价"
                                className="mt-1 w-full h-9 rounded-lg border border-sky-200 bg-sky-50/50 px-3 text-sm outline-none"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setAIImportDraft((current) =>
                                  current
                                    ? {
                                        ...current,
                                        items:
                                          current.items.length === 1
                                            ? [newAIImportItem()]
                                            : current.items.filter((_, itemIndex) => itemIndex !== index),
                                      }
                                    : current,
                                )
                              }
                              className="inline-flex self-end h-9 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 lg:col-span-1"
                              title="删除产品"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                            {!paidContract && (
                              <>
                                <label className="min-w-0 text-xs text-slate-600 lg:col-span-3">
                                  供应商
                                  <input
                                    value={item.supplier_name}
                                    onChange={(event) =>
                                      updateAIImportItem(index, "supplier_name", event.target.value)
                                    }
                                    placeholder="供应商"
                                    className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none"
                                  />
                                </label>
                                <label className="min-w-0 text-xs text-slate-600 lg:col-span-3">
                                  采购币种
                                  <input
                                    value={item.purchase_currency}
                                    onChange={(event) =>
                                      updateAIImportItem(
                                        index,
                                        "purchase_currency",
                                        event.target.value.toUpperCase(),
                                      )
                                    }
                                    placeholder="采购币种（待确认可留空）"
                                    className="mt-1 w-full h-9 rounded-lg border border-amber-200 bg-amber-50/50 px-3 text-sm uppercase outline-none"
                                  />
                                </label>
                                <label className="min-w-0 text-xs text-slate-600 lg:col-span-2">
                                  采购单价
                                  <input
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={item.purchase_unit_price || ""}
                                    onChange={(event) =>
                                      updateAIImportItem(
                                        index,
                                        "purchase_unit_price",
                                        Number(event.target.value || 0),
                                      )
                                    }
                                    placeholder="采购单价"
                                    className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none"
                                  />
                                </label>
                                <label className="min-w-0 text-xs text-slate-600 lg:col-span-4">
                                  补充说明
                                  <input
                                    value={item.description}
                                    onChange={(event) =>
                                      updateAIImportItem(index, "description", event.target.value)
                                    }
                                    placeholder="补充说明"
                                    className="mt-1 w-full h-9 rounded-lg border border-slate-200 px-3 text-sm outline-none"
                                  />
                                </label>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {error && (
                <div role="alert" className="bg-rose-50 px-4 py-2 text-sm text-rose-700">
                  {error}
                </div>
              )}
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
                <p className="hidden text-xs text-slate-400 sm:block">
                  创建后会保留原文、识别模型和待补字段，便于后续核验。
                </p>
                <div className="ml-auto flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAIImportOpen(false)}
                    disabled={applyingAIImport}
                    className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void applyAIImport()}
                    disabled={!aiImportDraft || applyingAIImport || parsingAIImport}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    {applyingAIImport ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Warehouse className="h-4 w-4" />
                    )}
                    {paidContract ? "确认已收款，创建订单" : "创建历史到货单"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {orderModalOpen && tradeAccess?.can_create_orders && !readOnlyImpersonation && (
          <div
            data-movable-dialog className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !savingOrder)
                setOrderModalOpen(false);
            }}
          >
            <div ref={orderModalRef} className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                <div className="min-w-0">
                  <h2 className="font-semibold">新建客户报价单</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    与「成交订单」完全分开：录入客户询价型号并上传/Ctrl+V 粘贴客户产品图，可直接推给采购录价；成交付款后再一键转为正式订单。
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {canManageProcurementQuotes && !readOnlyImpersonation && (
                    <button
                      type="button"
                      onClick={() => setStandaloneProcQuoteOpen(true)}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
                    >
                      去录采购核价（成本/网站/淘宝链接）→
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOrderModalOpen(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {error && !customerModalOpen && !customerDeleteTarget && (
                  <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="text-sm font-medium text-slate-700 sm:col-span-2">
                    {(() => {
                      const selectedQuoteCustomer = allCustomers.find(
                        (item) => item.id === orderDraft.customer_id,
                      );
                      const canDeleteSelected = canDirectDeleteCustomer(
                        selectedQuoteCustomer,
                      );
                      const selectedIsNew = isNewlyCreatedCustomer(
                        selectedQuoteCustomer,
                      );
                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              客户<span className="text-rose-500"> *</span>
                            </span>
                            <div className="flex items-center gap-2">
                              {tradeAccess?.can_create_customers && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openCustomerModal(
                                      "manual",
                                      orderDraft.owner_id || profile?.id || 0,
                                    )
                                  }
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/10"
                                >
                                  <UserPlus className="h-3.5 w-3.5" />
                                  新建客户
                                </button>
                              )}
                              {selectedQuoteCustomer && canDeleteSelected && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openCustomerDelete(selectedQuoteCustomer)
                                  }
                                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
                                  title="删除当前选中的客户"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  {selectedIsNew ? "删除新建客户" : "删除客户"}
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="mt-1.5">
                            <CustomerCombobox
                              customers={allCustomers}
                              value={orderDraft.customer_id}
                              missing={!orderDraft.customer_id}
                              invalid={orderModalSubmitted && !orderDraft.customer_id}
                              errorMessage="请选择客户"
                              onChange={(customerID) => {
                                setOrderDraft((current) => ({
                                  ...current,
                                  customer_id: customerID,
                                }));
                                if (error) setError("");
                              }}
                              isRecentlyCreated={isNewlyCreatedCustomer}
                              canDeleteCustomer={canDirectDeleteCustomer}
                              onDeleteCustomer={openCustomerDelete}
                            />
                            <p className="mt-1 text-[11px] font-normal text-amber-800">
                              新客户询价将保存在「未成交客户」，成交下单后自动转入「合作中」。
                            </p>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                    报价主题 <span className="text-xs font-normal text-slate-400">（留空自动生成）</span>
                    <input
                      value={orderDraft.title}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          title: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                      placeholder="留空自动按「客户名 + 日期 + 客户报价」生成"
                    />
                  </label>
                  {(canManageTradeAll || canManageProcurementQuotes) &&
                    (salespersons.length > 0 || users.length > 0 || profile?.id) && (
                    <label className="text-sm font-medium text-slate-700">
                      负责业务员
                      <select
                        aria-label="负责业务员"
                        value={orderDraft.owner_id || profile?.id || 0}
                        onChange={(event) =>
                          setOrderDraft((current) => ({
                            ...current,
                            owner_id: Number(event.target.value),
                          }))
                        }
                        className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 outline-none"
                      >
                        {salespersons.length > 0 ? (
                          salespersons.map((sp) => (
                            <option key={sp.id} value={sp.id}>
                              {formatSalespersonOptionLabel(sp, profile?.id)}
                            </option>
                          ))
                        ) : (
                          <>
                            {profile?.id && !users.some((u) => u.id === profile.id && u.status !== 0) && (
                              <option value={profile.id}>
                                {formatUserDisplayName(profile.username)}（我）
                              </option>
                            )}
                            {users
                              .filter((u) => u.status !== 0)
                              .map((u) => (
                                <option key={u.id} value={u.id}>
                                  {formatUserDisplayName(u.username)}
                                  {u.id === profile?.id ? "（我）" : ""}
                                </option>
                              ))}
                          </>
                        )}
                      </select>
                    </label>
                  )}
                  <label className="text-sm font-medium text-slate-700">
                    优先级
                    <select
                      value={orderDraft.priority}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          priority: event.target
                            .value as TradeOrder["priority"],
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 outline-none"
                    >
                      {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    报价截止
                    <input
                      type="date"
                      value={orderDraft.quote_deadline}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          quote_deadline: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    币种
                    <input
                      list="trade-currency-options"
                      value={orderDraft.currency}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          currency: event.target.value.toUpperCase(),
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 uppercase outline-none"
                      placeholder="输入代码或搜索币种"
                    />
                  </label>
                  <label className="text-sm font-medium text-slate-700">
                    付款方式
                    <input
                      list="trade-payment-options"
                      value={orderDraft.payment_method}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          payment_method: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <div className="sm:col-span-2">
                    <span className="block text-sm font-medium text-slate-700">发货方式</span>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setOrderDraft((current) => ({
                            ...current,
                            delivery_scope: "international",
                          }))
                        }
                        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
                          orderDraft.delivery_scope !== "domestic"
                            ? "border-[#2F567E] bg-[#2F567E] text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        <Globe2 className="h-3.5 w-3.5" />
                        国际物流发货（货代 + DHL 等）
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setOrderDraft((current) => ({
                            ...current,
                            delivery_scope: "domestic",
                          }))
                        }
                        className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
                          orderDraft.delivery_scope === "domestic"
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-slate-200 bg-white text-slate-600 hover:bg-emerald-50 hover:text-emerald-800"
                        }`}
                      >
                        <Home className="h-3.5 w-3.5" />
                        发国内（免配置国外物流）
                      </button>
                    </div>
                  </div>
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                    {orderDraft.delivery_scope === "domestic" ? "国内收货地址 / 城市" : "目的地 / 目的港"}
                    <input
                      value={orderDraft.destination_country}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          destination_country: event.target.value,
                          destination_port: "",
                        }))
                      }
                      placeholder={
                        orderDraft.delivery_scope === "domestic"
                          ? "例如 江苏苏州昆山 / 广东深圳客户仓库"
                          : "例如 巴西 · Santos，或客户完整收货地址"
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                    业务备注
                    <input
                      value={orderDraft.notes}
                      onChange={(event) =>
                        setOrderDraft((current) => ({
                          ...current,
                          notes: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                      placeholder="内部可见，例如客户背景、交期要求"
                    />
                  </label>
                </div>
                <div className="mt-5">
                  <OrderItemsEditor
                    items={orderItems}
                    onChange={setOrderItems}
                    onError={setError}
                    onPickCallableQuote={() => setOrderCallablePickerOpen(true)}
                    showRequiredErrors={orderModalSubmitted}
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3">
                {(() => {
                  const missingOrderFields = collectMissingCount([
                    !orderDraft.customer_id,
                    orderItems.filter(isFilledOrderItem).length === 0,
                  ]);
                  return missingOrderFields > 0 ? (
                    <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                      红框为必填项 · 还差 {missingOrderFields} 项
                    </span>
                  ) : (
                    <span className="text-xs text-emerald-700">必填项已填写完整</span>
                  );
                })()}
                <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOrderModalOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void saveOrder(false)}
                  disabled={savingOrder}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  仅保存询价草稿
                </button>
                <button
                  type="button"
                  onClick={() => void saveOrder(true)}
                  disabled={savingOrder}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#2F567E] px-4 text-sm font-semibold text-white hover:bg-[#254566] disabled:opacity-40"
                >
                  {savingOrder && <Loader2 className="h-4 w-4 animate-spin" />}
                  保存并提交采购报价
                </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {supplierModalOpen && (
          <div
            data-movable-dialog className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !savingSupplier)
                closeSupplierModal();
            }}
          >
            <div ref={supplierModalRef} className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">
                    {editingSupplierID ? "编辑供应商" : "录入供应商"}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {editingSupplierID
                      ? "修改后的供应商信息会同步到后续询价和采购记录。"
                      : "供应商可在多个业务单的询价和采购环节复用。"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeSupplierModal}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-[75vh] overflow-y-auto p-4">
                {error && (
                  <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium">
                    供应商简称<span className="ml-0.5 text-rose-500">*</span>
                    <input
                      value={supplierDraft.name}
                      onChange={(event) => {
                        setSupplierDraft((current) => ({
                          ...current,
                          name: event.target.value,
                        }));
                        if (error) setError("");
                      }}
                      placeholder="必填，例如：华强电子"
                      {...requiredFieldDataAttrs(
                        supplierModalSubmitted && isBlank(supplierDraft.name),
                        isBlank(supplierDraft.name),
                      )}
                      className={`mt-1.5 h-10 w-full rounded-lg border px-3 outline-none transition ${requiredFieldClass({
                        missing: isBlank(supplierDraft.name),
                        error: supplierModalSubmitted && isBlank(supplierDraft.name),
                      })}`}
                    />
                    {supplierModalSubmitted && isBlank(supplierDraft.name) && (
                      <span className="mt-1 block text-xs font-medium text-rose-600">
                        请输入供应商简称
                      </span>
                    )}
                  </label>
                  <label className="text-sm font-medium">
                    公司全称
                    <input
                      value={supplierDraft.company_name}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          company_name: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <div className="text-sm font-medium sm:col-span-2">
                    <span>默认网站 / 平台名称</span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {SUPPLIER_WEBSITE_CHIPS.map((site) => {
                        const active = supplierDraft.website_name.trim() === site;
                        return (
                          <button
                            key={site}
                            type="button"
                            onClick={() =>
                              setSupplierDraft((current) => ({
                                ...current,
                                website_name: active ? "" : site,
                              }))
                            }
                            className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition ${
                              active
                                ? "border-amber-600 bg-amber-600 text-white"
                                : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-amber-50 hover:text-amber-800"
                            }`}
                          >
                            {site}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      value={supplierDraft.website_name}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          website_name: event.target.value,
                        }))
                      }
                      placeholder="例如：淘宝、1688、闲鱼、工控网、品牌官网"
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </div>
                  <label className="text-sm font-medium">
                    联系人
                    <input
                      value={supplierDraft.contact_name}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          contact_name: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium">
                    电话
                    <input
                      value={supplierDraft.phone}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          phone: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium">
                    WhatsApp
                    <input
                      value={supplierDraft.whatsapp}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          whatsapp: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium">
                    邮箱
                    <input
                      value={supplierDraft.email}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          email: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium">
                    国家/地区
                    <input
                      value={supplierDraft.country}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          country: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium">
                    默认币种
                    <input
                      list="trade-currency-options"
                      value={supplierDraft.default_currency}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          default_currency: event.target.value.toUpperCase(),
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 uppercase outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium sm:col-span-2">
                    付款方式
                    <input
                      list="trade-payment-options"
                      value={supplierDraft.payment_method}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          payment_method: event.target.value,
                        }))
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 outline-none"
                    />
                  </label>
                  <label className="text-sm font-medium sm:col-span-2">
                    备注
                    <textarea
                      value={supplierDraft.notes}
                      onChange={(event) =>
                        setSupplierDraft((current) => ({
                          ...current,
                          notes: event.target.value,
                        }))
                      }
                      className="mt-1.5 min-h-20 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none"
                    />
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={closeSupplierModal}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void saveSupplier()}
                  disabled={savingSupplier}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {savingSupplier && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  {editingSupplierID ? "保存修改" : "保存供应商"}
                </button>
              </div>
            </div>
          </div>
        )}

        {photoSheet && detailOrder && (
          <PhotoCaptureSheet
            title={
              photoSheet.kind === "inspection"
                ? photoSheet.photoCategory === "packing"
                  ? "上传装箱完成图（箱子 + 标签）"
                  : "上传到货 / 质检照片"
                : "上传客户产品图片"
            }
            category={
              photoSheet.kind === "inspection"
                ? photoSheet.photoCategory === "packing"
                  ? "packing"
                  : "inspection"
                : "product"
            }
            description={
              photoSheet.kind === "inspection"
                ? `${detailOrder.order_no} · 实拍图会作为产品报价库的主图`
                : `${detailOrder.order_no} · 客户发来的参考图，到货后请在质检环节上传实拍`
            }
            items={tradeActiveItems(detailOrder.items).map((item) => ({
              id: item.id,
              label: `${item.line_no}. ${itemSKU(item)}`,
            }))}
            initialItemID={photoSheet.itemID}
            allowWholeOrder={photoSheet.kind === "inspection"}
            allowNote={photoSheet.kind === "inspection"}
            onUpload={
              photoSheet.kind === "inspection"
                ? uploadInspectionFiles
                : uploadInquiryFiles
            }
            onPickFromGallery={
              photoSheet.kind === "inspection"
                ? (itemID, note) => {
                    setPhotoSheet(null);
                    void openInspectionGalleryPicker(itemID, note);
                  }
                : undefined
            }
            onClose={() => setPhotoSheet(null)}
          />
        )}

        {followupModalOrder && !readOnlyImpersonation && (
          <TradeQuoteFollowupQuickModal
            order={followupModalOrder}
            currentUserID={profile?.id}
            isAdminOrManager={canManageTradeAll}
            onUpdated={(updated) => {
              patchOrderInList(updated);
              if (detailOrder?.id === updated.id) setDetailOrder(updated);
              setNotice("客户跟进记录已保存。");
            }}
            onClose={() => setFollowupModalOrder(null)}
            onError={setError}
          />
        )}

        {convertModalOrder && !readOnlyImpersonation && (
          <ConvertQuoteToOrderModal
            order={convertModalOrder}
            paymentMethods={paymentOptions}
            onConverted={(converted) => {
              setConvertModalOrder(null);
              switchTradeView("orders");
              setDetailOrder(converted);
              detailOrderIDRef.current = converted.id;
              setNotice(`客户报价 ${converted.order_no} 已转为正式成交订单，进入「成交订单」履约流程！`);
              void loadData(true);
            }}
            onClose={() => setConvertModalOrder(null)}
            onError={setError}
          />
        )}

        {quoteModalOpen && detailOrder && !readOnlyImpersonation && (
          <SupplierQuoteBatchModal
            order={detailOrder}
            suppliers={suppliers}
            salespersons={salespersons}
            currentUserId={profile?.id}
            canViewProfit={Boolean(detailOrder.access?.can_view_profit)}
            drafts={quoteDrafts}
            onChange={setQuoteDrafts}
            editing={editingSupplierQuoteID !== null}
            saving={savingQuote}
            error={error}
            canAddItems={Boolean(detailOrder.access?.can_add_items)}
            canManageQuoteSheets={adminMode}
            pricingConfig={settings.pricing_config || DEFAULT_TRADE_PRICING_CONFIG}
            onOpenPricingSettings={
              adminMode || canManageTradeAll
                ? () => {
                    setSettingsTab("pricing");
                    setSettingsOpen(true);
                  }
                : undefined
            }
            defaultCurrency={defaultSupplierQuoteCurrency}
            onAddItems={openAddItems}
            onCreateSupplier={() => openNewSupplierModal(paymentOptions[0])}
            onClose={() => setQuoteModalOpen(false)}
            onSave={(availability, syncToSheet, salespersonId) =>
              void saveSupplierQuote(availability, syncToSheet, salespersonId)
            }
          />
        )}

        {requoteParentQuote && detailOrder && !readOnlyImpersonation && (
          <SupplierRequoteModal
            order={detailOrder}
            parentQuote={requoteParentQuote}
            pricingConfig={settings.pricing_config || DEFAULT_TRADE_PRICING_CONFIG}
            onSaved={(updatedOrder, msg) => {
              setDetailOrder(updatedOrder);
              setRequoteParentQuote(null);
              setNotice(msg);
              void loadData(true);
            }}
            onClose={() => setRequoteParentQuote(null)}
          />
        )}

        {customerQuoteModalOpen && detailOrder && (
          <CustomerQuoteRoundModal
            order={detailOrder}
            source={customerQuoteSource}
            editing={customerQuoteEditing}
            canUsePurchasePricing={Boolean(
              detailOrder.access?.can_view_supplier_pricing,
            )}
            pricingConfig={settings.pricing_config || DEFAULT_TRADE_PRICING_CONFIG}
            saving={savingCustomerQuote}
            onClose={() => setCustomerQuoteModalOpen(false)}
            onSave={(payload) => void saveCustomerQuoteRound(payload)}
            onError={setError}
          />
        )}

        {customerQuoteStatusDraft && detailOrder && (
          <div data-movable-dialog className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4">
            <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">更新客户反馈</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    第 {customerQuoteStatusDraft.quote.round_no} 轮报价 ·{" "}
                    {formatMoney(
                      customerQuoteStatusDraft.quote.currency,
                      customerQuoteStatusDraft.quote.total_amount,
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCustomerQuoteStatusDraft(null)}
                  disabled={savingCustomerQuoteStatus}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-4">
                <label className="block text-sm font-medium">
                  当前结果
                  <select
                    value={customerQuoteStatusDraft.status}
                    onChange={(event) =>
                      setCustomerQuoteStatusDraft((current) =>
                        current
                          ? {
                              ...current,
                              status: event.target
                                .value as CustomerQuoteStatusDraft["status"],
                            }
                          : current,
                      )
                    }
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3"
                  >
                    <option value="sent">已向客户报价</option>
                    <option value="negotiating">客户议价中</option>
                    <option value="accepted">客户已接受</option>
                    <option value="rejected">客户已拒绝</option>
                  </select>
                </label>
                {customerQuoteStatusDraft.status === "accepted" &&
                  (() => {
                    const quote = customerQuoteStatusDraft.quote;
                    const chosen = new Set(
                      customerQuoteStatusDraft.selected_item_ids,
                    );
                    const choosable = quote.items.filter(
                      (item) => item.unit_price > 0,
                    );
                    const allChosen =
                      choosable.length > 0 &&
                      chosen.size === choosable.length;
                    const hasLineFreight = quote.items.some(
                      (item) => (item.freight_amount || 0) > 0,
                    );
                    const goods = quote.items
                      .filter((item) => chosen.has(item.order_item_id))
                      .reduce((sum, item) => sum + item.amount, 0);
                    const freight =
                      quote.freight_mode !== "quoted"
                        ? 0
                        : hasLineFreight
                          ? quote.items
                              .filter((item) => chosen.has(item.order_item_id))
                              .reduce(
                                (sum, item) => sum + (item.freight_amount || 0),
                                0,
                              )
                          : quote.freight_amount;
                    const setChosen = (ids: number[]) =>
                      setCustomerQuoteStatusDraft((current) =>
                        current
                          ? { ...current, selected_item_ids: ids }
                          : current,
                      );
                    return (
                      <div
                        className="rounded-lg border border-sky-200 bg-sky-50/40"
                        data-accept-selection
                      >
                        <div className="flex items-center justify-between gap-2 border-b border-sky-100 px-3 py-2">
                          <span className="text-sm font-semibold text-slate-800">
                            勾选客户下单的产品
                            <span className="ml-1 text-xs font-normal text-slate-500">
                              已选 {chosen.size} / {quote.items.length}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setChosen(
                                allChosen
                                  ? []
                                  : choosable.map(
                                      (item) => item.order_item_id,
                                    ),
                              )
                            }
                            className="h-7 rounded-md border border-sky-200 bg-white px-2 text-xs font-semibold text-sky-700"
                          >
                            {allChosen ? "全不选" : "全选"}
                          </button>
                        </div>
                        <div className="max-h-56 divide-y divide-sky-100 overflow-y-auto">
                          {quote.items.map((item) => (
                            <label
                              key={item.order_item_id}
                              className={`flex items-center gap-2 px-3 py-1.5 text-sm ${item.unit_price > 0 ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}
                              title={
                                item.unit_price > 0
                                  ? undefined
                                  : "该产品还没有对客单价，请先修改本轮报价"
                              }
                            >
                              <input
                                type="checkbox"
                                disabled={!(item.unit_price > 0)}
                                checked={chosen.has(item.order_item_id)}
                                onChange={() =>
                                  setChosen(
                                    chosen.has(item.order_item_id)
                                      ? customerQuoteStatusDraft.selected_item_ids.filter(
                                          (id) => id !== item.order_item_id,
                                        )
                                      : [
                                          ...customerQuoteStatusDraft.selected_item_ids,
                                          item.order_item_id,
                                        ],
                                  )
                                }
                                className="h-4 w-4 accent-sky-700"
                              />
                              <span className="min-w-0 flex-1 truncate">
                                {itemSKU(item)}
                                <span className="ml-1 text-xs text-slate-400">
                                  {item.quantity} {item.unit}
                                </span>
                              </span>
                              <span className="shrink-0 text-right text-xs tabular-nums text-slate-600">
                                {item.unit_price > 0 ? (
                                  <>
                                    <span className="text-slate-400">
                                      {formatMoney(
                                        quote.currency,
                                        item.unit_price,
                                      )}{" "}
                                      ×{" "}
                                    </span>
                                    {formatMoney(quote.currency, item.amount)}
                                  </>
                                ) : (
                                  "未填单价"
                                )}
                              </span>
                            </label>
                          ))}
                        </div>
                        <div className="border-t border-sky-100 px-3 py-2 text-xs text-slate-600">
                          成交金额：
                          <span className="font-semibold text-sky-700">
                            {formatFinancialMoney(
                              quote.currency,
                              goods + freight,
                            )}
                          </span>
                          {freight > 0 &&
                            `（含运费 ${formatFinancialMoney(quote.currency, freight)}）`}
                          。客户没要的产品报价仍保留在报价库，但不进入采购和后续环节。
                        </div>
                      </div>
                    );
                  })()}
                <label className="block text-sm font-medium">
                  客户反馈
                  <textarea
                    value={customerQuoteStatusDraft.customer_feedback}
                    onChange={(event) =>
                      setCustomerQuoteStatusDraft((current) =>
                        current
                          ? {
                              ...current,
                              customer_feedback: event.target.value,
                            }
                          : current,
                      )
                    }
                    className="mt-1.5 min-h-24 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none"
                    placeholder="客户砍价时请填写目标价、降价幅度或具体要求"
                  />
                </label>
                <label className="block text-sm font-medium">
                  内部备注
                  <textarea
                    value={customerQuoteStatusDraft.notes}
                    onChange={(event) =>
                      setCustomerQuoteStatusDraft((current) =>
                        current
                          ? { ...current, notes: event.target.value }
                          : current,
                      )
                    }
                    className="mt-1.5 min-h-20 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setCustomerQuoteStatusDraft(null)}
                  disabled={savingCustomerQuoteStatus}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void saveCustomerQuoteStatus()}
                  disabled={savingCustomerQuoteStatus}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {savingCustomerQuoteStatus && (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  )}
                  保存状态
                </button>
              </div>
            </div>
          </div>
        )}

        {paymentQuoteID && detailOrder && (
          <div data-movable-dialog className="fixed inset-0 z-[105] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4">
            <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">登记客户付款</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    付款凭证为选填存档项，不阻塞订单流转；如需留档可在报价卡片中上传。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPaymentQuoteID(null)}
                  disabled={savingPayment}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-4">
                <label className="block text-sm font-medium">
                  付款状态
                  <select
                    value={paymentStatus}
                    onChange={(event) =>
                      setPaymentStatus(
                        event.target.value as "unpaid" | "partial" | "paid",
                      )
                    }
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3"
                  >
                    <option value="unpaid">未付款</option>
                    <option value="partial">部分付款</option>
                    <option value="paid">已付款</option>
                  </select>
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm font-medium">
                    到账币种
                    <input
                      value={paymentCurrency}
                      onChange={(event) =>
                        setPaymentCurrency(event.target.value.toUpperCase())
                      }
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 uppercase"
                    />
                  </label>
                  <label className="block text-sm font-medium">
                    到账金额
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={paidAmount}
                      onChange={(event) => setPaidAmount(event.target.value)}
                      className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3"
                    />
                  </label>
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setPaymentQuoteID(null)}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void saveCustomerPayment()}
                  disabled={savingPayment}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {savingPayment && <Loader2 className="h-4 w-4 animate-spin" />}
                  保存付款
                </button>
              </div>
            </div>
          </div>
        )}

        {itemModalOpen && detailOrder && (
          <div data-movable-dialog className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4">
            <div ref={itemModalRef} className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[92vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">向业务单添加产品</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {detailOrder.order_no} ·
                    新产品会进入当前业务单的后续环节，并可立即录入供应商报价。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setItemModalOpen(false)}
                  disabled={savingItems}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {error && (
                  <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {error}
                  </div>
                )}
                <OrderItemsEditor
                  items={additionalItems}
                  onChange={setAdditionalItems}
                  onError={setError}
                  showRequiredErrors={itemModalSubmitted}
                  maxHeightClass="max-h-[60vh]"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setItemModalOpen(false)}
                  disabled={savingItems}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void saveAdditionalItems()}
                  disabled={savingItems}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                >
                  {savingItems && <Loader2 className="h-4 w-4 animate-spin" />}
                  保存产品
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmedOrderOpen && tradeAccess?.can_create_orders && !readOnlyImpersonation && (
          <ConfirmedOrderModal
            key={`confirmed-${confirmedOrderInitialCustomerID}-${confirmedOrderInitialCallableQuote?.id ?? 0}`}
            customers={allCustomers}
            suppliers={suppliers}
            users={users}
            canAssignOwner={canManageTradeAll}
            currentUserId={profile?.id}
            currentUserName={profile?.username}
            showCost={canManageTradeAll}
            canManageQuoteSheets={adminMode}
            selectedCustomerID={confirmedOrderInitialCustomerID || lastCreatedCustomerID}
            initialCallableQuote={confirmedOrderInitialCallableQuote}
            isRecentlyCreatedCustomer={isNewlyCreatedCustomer}
            canDeleteCustomer={canDirectDeleteCustomer}
            onDeleteCustomer={(customer) => openCustomerDelete(customer)}
            onClose={() => {
              setConfirmedOrderOpen(false);
              setConfirmedOrderInitialCallableQuote(null);
              setConfirmedOrderInitialCustomerID(0);
            }}
            onCreated={handleConfirmedOrderCreated}
            onCreateCustomer={
              tradeAccess?.can_create_customers
                ? () => openCustomerModal("manual", profile?.id || 0)
                : undefined
            }
          />
        )}

        {standaloneProcQuoteOpen && canManageProcurementQuotes && !readOnlyImpersonation && (
          <ProcurementQuoteModal
            defaultSalespersonId={orderModalOpen ? orderDraft.owner_id || profile?.id || 0 : 0}
            currentUserId={profile?.id}
            salespersons={salespersons}
            suppliers={suppliers}
            pricingConfig={settings.pricing_config || DEFAULT_TRADE_PRICING_CONFIG}
            canViewProfit={Boolean(tradeAccess?.can_view_profit)}
            onSaved={(saved) => {
              setStandaloneProcQuoteOpen(false);
              setProcQuoteRefreshSignal((v) => v + 1);
              setNotice(
                `采购核价「${saved.sku}」已保存并归属业务员 ${formatUserDisplayName(saved.salesperson_name) || `#${saved.salesperson_id}`}（对外价 ${saved.callable_currency} ${saved.callable_unit_price}，成本已严格隔离）。`,
              );
            }}
            onClose={() => setStandaloneProcQuoteOpen(false)}
          />
        )}

        {orderCallablePickerOpen && orderModalOpen && (
          <CallableQuotePickerModal
            title="从采购核价调用到客户报价"
            subtitle="选择归属你的采购核价记录，一键回填 SKU、对外报价、重量与产品图片"
            onSelect={applyCallableQuoteToOrderModal}
            onClose={() => setOrderCallablePickerOpen(false)}
          />
        )}

        {freightPasteOpen && canSyncFreightPaste && (
          <FreightPasteSyncModal
            onClose={() => setFreightPasteOpen(false)}
            onSynced={async () => {
              await loadData(true);
            }}
          />
        )}

        {sheetImportOpen && tradeAccess?.can_create_orders && !readOnlyImpersonation && (
          <OrderSheetImportModal
            customers={allCustomers}
            users={users}
            canAssignOwner={canManageTradeAll}
            currentUserId={profile?.id}
            onClose={() => setSheetImportOpen(false)}
            onImported={async (month) => {
              chooseMonth(month);
              setStageFilter("all");
              await loadData(true);
            }}
          />
        )}

        {ordoroImportOpen && tradeAccess?.can_create_orders && !readOnlyImpersonation && (
          <OrdoroImportModal
            users={users}
            canAssignOwner={canManageTradeAll}
            currentUserId={profile?.id}
            onClose={() => setOrdoroImportOpen(false)}
            onOpenAutoSync={() => {
              setOrdoroImportOpen(false);
              setOrdoroAutoSyncOpen(true);
            }}
            onImported={async () => {
              chooseMonth("all");
              setStageFilter("all");
              await loadData(true);
            }}
          />
        )}

        {ordoroAutoSyncOpen && (ordoroConfigured || adminMode) && (
          <OrdoroAutoSyncModal
            readOnly={readOnlyImpersonation}
            onClose={() => setOrdoroAutoSyncOpen(false)}
            onSynced={async () => {
              await loadData(true);
            }}
            onOpenAccountSettings={
              adminMode
                ? () => {
                    setSettingsTab("ordoro");
                    setSettingsOpen(true);
                  }
                : undefined
            }
            onOpenManualImport={
              ordoroConfigured && tradeAccess?.can_create_orders && !readOnlyImpersonation
                ? () => setOrdoroImportOpen(true)
                : undefined
            }
          />
        )}

        {ordoroLabelOrder && (
          <OrdoroLabelModal
            order={ordoroLabelOrder}
            onClose={() => setOrdoroLabelOrder(null)}
            onOrderUpdated={(updated) => {
              setOrders((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
              if (detailOrder?.id === updated.id) setDetailOrder(updated);
              setOrdoroLabelOrder(updated);
            }}
          />
        )}

        {companyPackingOrder && (
          <CompanyPackingListModal
            order={companyPackingOrder}
            onClose={() => setCompanyPackingOrder(null)}
          />
        )}

        {productLabelOrder && (
          <ProductLabelEditorModal
            order={productLabelOrder}
            onClose={() => setProductLabelOrder(null)}
            onOrderUpdated={(updated) => {
              setOrders((curr) => curr.map((item) => (item.id === updated.id ? updated : item)));
              if (detailOrder?.id === updated.id) setDetailOrder(updated);
            }}
            onTestScanToken={(token) => setScanModalState({ open: true, initialCode: token })}
          />
        )}

        {scanModalState.open && (
          <TradeScanModal
            initialCode={scanModalState.initialCode}
            onClose={() => setScanModalState({ open: false, initialCode: "" })}
            onOpenOrder={(orderId) => {
              setProductLabelOrder(null);
              void openOrderByID(orderId);
            }}
            onSearchCode={(query) => {
              setProductLabelOrder(null);
              handleSearchChange(query, true);
              setActiveView("orders");
            }}
          />
        )}

        {monthRateOpen && orderMonth !== "all" && (
          <MonthExchangeRateModal
            month={orderMonth}
            currencies={Array.from(monthSummary.goods.keys()).filter(
              (currency) => currency !== "CNY",
            )}
            missingCount={monthSummary.missingRate}
            onClose={() => setMonthRateOpen(false)}
            onSaved={async (updated) => {
              setMonthRateOpen(false);
              setNotice(`已更新 ${updated} 单的结汇汇率。`);
              await loadData(true);
            }}
          />
        )}

        {pricingOrder && !readOnlyImpersonation && (
          <OrderPricingModal
            order={pricingOrder.order}
            suppliers={suppliers}
            convert={pricingOrder.convert}
            showCost={Boolean(pricingOrder.order.access?.can_view_profit)}
            canManageQuoteSheets={adminMode}
            initialModeOverride={pricingOrder.modeOverride}
            onClose={() => setPricingOrder(null)}
            onSaved={handlePricingSaved}
          />
        )}

        {supplementModalOrder && (
          <TradeProfitSupplementModal
            order={supplementModalOrder}
            currentUserId={profile?.id}
            onClose={() => setSupplementModalOrder(null)}
            onSaved={async (updated) => {
              patchOrderInList(updated);
              if (detailOrder?.id === updated.id) {
                setDetailOrder(updated);
              }
              setNotice(`已补全 ${updated.order_no} 的运费与配置。`);
            }}
            onOpenFullPricing={
              supplementModalOrder.access?.can_view_profit ||
              (profile?.id &&
                supplementModalOrder.owner_id === profile.id &&
                supplementModalOrder.access?.can_view_customer_pricing)
                ? (targetOrder) => void openOrderSupplement(targetOrder, true)
                : undefined
            }
          />
        )}

        {(quoteSheetLookupOpen || quotePickerTargetItem) && (
          <QuoteSheetPickerModal
            initialQuery={
              quotePickerTargetItem
                ? itemSKU(quotePickerTargetItem)
                : quoteSheetLookupInitialQuery
            }
            targetLabel={
              quotePickerTargetItem
                ? `第 ${quotePickerTargetItem.line_no} 行 ${itemSKU(quotePickerTargetItem)}（同步供应商与采购单价）`
                : undefined
            }
            canManageBindings={adminMode}
            onSelect={
              quotePickerTargetItem
                ? (match) => {
                    const target = quotePickerTargetItem;
                    setQuotePickerTargetItem(null);
                    setQuoteSheetLookupOpen(false);
                    setQuoteSheetLookupInitialQuery("");
                    void applyQuoteMatchToOrderItem(target, match);
                  }
                : undefined
            }
            onOpenBindings={
              adminMode
                ? () => {
                    setQuoteSheetLookupOpen(false);
                    setQuotePickerTargetItem(null);
                    setQuoteSheetLookupInitialQuery("");
                    setQuoteSheetBindingsOpen(true);
                  }
                : undefined
            }
            onClose={() => {
              setQuoteSheetLookupOpen(false);
              setQuotePickerTargetItem(null);
              setQuoteSheetLookupInitialQuery("");
            }}
          />
        )}

        {quoteSheetBindingsOpen && adminMode && (
          <QuoteSheetBindingsModal
            onClose={() => {
              setQuoteSheetBindingsOpen(false);
              setQuoteBindingsVersion((v) => v + 1);
            }}
          />
        )}

        {trackingSettingsOpen && (
          <TradeTrackingSettingsModal
            onClose={() => setTrackingSettingsOpen(false)}
          />
        )}

        {shortageItem && detailOrder && (
          <TradeShortageModal
            order={detailOrder}
            item={shortageItem}
            onClose={() => setShortageItem(null)}
            onUpdated={async (updated) => {
              setDetailOrder(updated);
              patchOrderInList(updated);
              setNotice(`已更新 ${updated.order_no} 的缺货处理与实时利润核算。`);
              await refreshOrdersAndDashboard();
            }}
          />
        )}

        {creditModalCustomer && (
          <TradeCustomerCreditModal
            customerId={creditModalCustomer.id}
            customerName={creditModalCustomer.name}
            canManage={
              !readOnlyImpersonation &&
              Boolean(
                canManageTradeAll ||
                  tradeAccess?.payment_record_access === "all",
              )
            }
            onClose={() => setCreditModalCustomer(null)}
            onChanged={async () => {
              await loadData(true);
              if (detailOrder) {
                void loadOrderDetail(detailOrder.id, false);
              }
            }}
            onOpenOrder={(orderId) => {
              void openOrderByID(orderId);
            }}
          />
        )}

        <TradeInteractiveGuide
          open={guideOpen}
          initialRole={guideInitialRole}
          tradeAccess={tradeAccess}
          hasOrderDetailOpen={Boolean(detailOrder)}
          onSwitchView={(view) => switchTradeView(view)}
          onOpenSampleOrder={
            filteredOrders.length > 0
              ? () => {
                  void openOrderDetail(filteredOrders[0]);
                }
              : undefined
          }
          onClose={() => setGuideOpen(false)}
        />

        {settingsOpen && (
          <div data-movable-dialog className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4">
            <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[92vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">外贸流程设置</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    职位支持一人多岗，订单进入下一阶段时会通知对应职位员工。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="flex overflow-x-auto border-b border-slate-200 px-4">
                <button
                  type="button"
                  onClick={() => setSettingsTab("modules")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "modules" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  功能模块
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("pricing")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "pricing" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  本月汇率与报价
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("positions")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "positions" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  职位与交接
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("payment_permissions")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "payment_permissions" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  付款记录权限
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("payments")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "payments" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  付款方式
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("pi")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "pi" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  PI 抬头与收款
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("company_packing")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "company_packing" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  公司装箱单
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab("ordoro")}
                  className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium ${settingsTab === "ordoro" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-400"}`}
                >
                  Ordoro 账号
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {settingsTab === "modules" ? (
                  <div className="space-y-2">
                    <p className="text-xs text-slate-500">
                      关闭的模块会从界面和流程中隐藏，订单推进时自动跳过对应环节；已录入的数据不会删除，重新打开即可看到。
                    </p>
                    {MODULE_OPTIONS.map((option) => {
                      const enabled = modules[option.key];
                      return (
                        <label
                          key={option.key}
                          className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-800">
                              {option.label}
                            </span>
                            <span className="mt-0.5 block text-xs text-slate-500">
                              {option.description}
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            role="switch"
                            aria-label={option.label}
                            checked={enabled}
                            disabled={savingModules}
                            onChange={() =>
                              void saveModules({
                                ...modules,
                                [option.key]: !enabled,
                              })
                            }
                            className="mt-1 h-5 w-5 shrink-0 accent-slate-900"
                          />
                        </label>
                      );
                    })}
                    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-dashed border-slate-300 px-4 py-3 hover:bg-slate-50">
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">
                          筛选栏显示已关闭环节的旧单
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          关闭后，「供应商」「报价议价」等已关闭环节不再出现在订单筛选栏，旧单仍可在「全部」里找到和打开。
                        </span>
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label="筛选栏显示已关闭环节的旧单"
                        checked={Boolean(modules.show_legacy_stages)}
                        disabled={savingModules}
                        onChange={() =>
                          void saveModules({
                            ...modules,
                            show_legacy_stages: !modules.show_legacy_stages,
                          })
                        }
                        className="mt-1 h-5 w-5 shrink-0 accent-slate-900"
                      />
                    </label>
                    <label className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 px-4 py-3">
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-800">
                          月度账期从每月几号开始
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          订单按成交日期计入账期月份。选 1 号即自然月；选 26 号则 10/26–11/25 的成交算 11 月。只影响之后录入的订单，已有订单可在订单详情里单独调整账期。
                        </span>
                      </span>
                      <select
                        value={settlementStartDay}
                        disabled={savingModules}
                        onChange={(event) =>
                          void saveModules({
                            ...modules,
                            settlement_start_day: Number(event.target.value),
                          })
                        }
                        className="h-9 shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none"
                        aria-label="月度账期起始日"
                      >
                        {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                          <option key={day} value={day}>
                            {day === 1 ? "1 号（自然月）" : `${day} 号`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="pt-4">
                      <h3 className="text-sm font-semibold text-slate-800">
                        业务员（订单负责人）可以查看
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        业务员没有仓库、质检、装箱岗位时，也能在自己的订单里看到这些资料（只读，修改仍由对应岗位负责）。
                      </p>
                    </div>
                    {OWNER_VISIBILITY_OPTIONS.map((option) => {
                      const enabled = ownerVisibility[option.key];
                      return (
                        <label
                          key={option.key}
                          className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-800">
                              {option.label}
                            </span>
                            <span className="mt-0.5 block text-xs text-slate-500">
                              {option.description}
                            </span>
                          </span>
                          <input
                            type="checkbox"
                            role="switch"
                            aria-label={`业务员可查看${option.label}`}
                            checked={enabled}
                            disabled={savingModules}
                            onChange={() =>
                              void saveOwnerVisibility({
                                ...ownerVisibility,
                                [option.key]: !enabled,
                              })
                            }
                            className="mt-1 h-5 w-5 shrink-0 accent-slate-900"
                          />
                        </label>
                      );
                    })}
                  </div>
                ) : settingsTab === "positions" ? (
                  <>
                    <div className="mb-3 rounded-lg border border-[#2F567E]/20 bg-[#2F567E]/[0.03] px-3 py-2.5 text-xs text-slate-600">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          招采购防看利润建议：仅勾选「供应商询价 + 采购员」
                        </span>
                        <a
                          href="/admin/permissions"
                          className="font-semibold text-[#2F567E] hover:underline"
                        >
                          前往权限中心一键套用模板 →
                        </a>
                      </div>
                      <p className="mt-1 leading-relaxed text-slate-500">
                        采购线岗位仅看供应商与采购底价，系统会自动在订单列表、采购价格库、AI 助手与导出表中彻底隐藏客户卖价、利润、水单与老板面板。
                      </p>
                    </div>
                    <label className="mb-3 flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-500">
                      <Search className="h-4 w-4" />
                      <input
                        value={positionUserSearch}
                        onChange={(event) =>
                          setPositionUserSearch(event.target.value)
                        }
                        placeholder="搜索员工后分配职位"
                        className="min-w-0 flex-1 outline-none"
                      />
                    </label>
                    <div className="space-y-2">
                      {positions.map((position) => {
                        const selectedIDs = positionsDraft[position.code] || [];
                        return (
                          <div
                            key={position.id}
                            className="grid gap-3 rounded-lg border border-slate-200 p-3 md:grid-cols-[180px_1fr]"
                          >
                            <div>
                              <div className="text-sm font-semibold">
                                {position.name}
                              </div>
                              <div className="mt-1 text-xs leading-5 text-slate-400">
                                {stageDefinition(position.stage)?.label} ·{" "}
                                {position.description}
                              </div>
                            </div>
                            <div>
                              <div className="flex flex-wrap gap-1.5">
                                {selectedIDs.length === 0 ? (
                                  <span className="text-xs text-amber-600">
                                    未分配时由业务单负责人兜底处理
                                  </span>
                                ) : (
                                  selectedIDs.map((userID) => {
                                    const user =
                                      users.find(
                                        (item) => item.id === userID,
                                      ) ||
                                      position.members.find(
                                        (member) => member.user_id === userID,
                                      );
                                    return (
                                      <button
                                        key={userID}
                                        type="button"
                                        onClick={() =>
                                          setPositionsDraft((current) => ({
                                            ...current,
                                            [position.code]: selectedIDs.filter(
                                              (id) => id !== userID,
                                            ),
                                          }))
                                        }
                                        className="inline-flex h-7 items-center gap-1 rounded-md bg-slate-100 px-2 text-xs font-medium text-slate-700"
                                        title="移除此职位"
                                      >
                                        {formatUserDisplayName(user?.username) || `员工 #${userID}`}
                                        <X className="h-3 w-3" />
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                              <select
                                value=""
                                onChange={(event) => {
                                  const userID = Number(event.target.value);
                                  if (!userID || selectedIDs.includes(userID))
                                    return;
                                  setPositionsDraft((current) => ({
                                    ...current,
                                    [position.code]: [...selectedIDs, userID],
                                  }));
                                }}
                                className="mt-2 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                              >
                                <option value="">添加员工到此职位...</option>
                                {filteredPositionUsers
                                  .filter(
                                    (user) => !selectedIDs.includes(user.id),
                                  )
                                  .map((user) => (
                                    <option key={user.id} value={user.id}>
                                      {formatUserDisplayName(user.username)} · {user.email}
                                    </option>
                                  ))}
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : settingsTab === "payment_permissions" ? (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs leading-5 text-sky-800">
                      <strong>权限规则：</strong>订单负责人在自己的订单中始终可以上传凭证，并且默认只看到本人上传的内容。“当前任务仅本人凭证”只在员工负责当前流程时生效；“全部订单凭证”才允许跨订单查看全部员工凭证并核对金额。
                    </div>
                    <label className="flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-500">
                      <Search className="h-4 w-4" />
                      <input
                        value={paymentPermissionSearch}
                        onChange={(event) =>
                          setPaymentPermissionSearch(event.target.value)
                        }
                        placeholder="搜索员工姓名或邮箱"
                        className="min-w-0 flex-1 outline-none"
                      />
                    </label>
                    <div className="overflow-hidden rounded-lg border border-slate-200">
                      <div className="hidden grid-cols-[minmax(0,1fr)_260px] gap-3 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-500 sm:grid">
                        <span>员工</span>
                        <span>付款记录权限</span>
                      </div>
                      {filteredPaymentPermissionUsers.length === 0 ? (
                        <div className="px-4 py-10 text-center text-sm text-slate-400">
                          没有匹配的员工
                        </div>
                      ) : (
                        filteredPaymentPermissionUsers.map((user) => {
                          const roleNames = positions
                            .filter((position) =>
                              position.members.some(
                                (member) => member.user_id === user.id,
                              ),
                            )
                            .map((position) => position.name);
                          const access =
                            paymentRecordPermissionsDraft[user.id] ||
                            defaultPaymentRecordAccess(user.id, positions);
                          return (
                            <div
                              key={user.id}
                              className="grid gap-2 border-t border-slate-100 px-3 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_260px] sm:items-center sm:gap-3"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-slate-800">
                                  {formatUserDisplayName(user.username)}
                                </div>
                                <div className="mt-0.5 truncate text-xs text-slate-400">
                                  {[user.email, roleNames.join("、")]
                                    .filter(Boolean)
                                    .join(" · ") || `员工 #${user.id}`}
                                </div>
                              </div>
                              <select
                                value={access}
                                onChange={(event) =>
                                  setPaymentRecordPermissionsDraft(
                                    (current) => ({
                                      ...current,
                                      [user.id]: event.target
                                        .value as TradePaymentRecordAccess,
                                    }),
                                  )
                                }
                                className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                                aria-label={`${formatUserDisplayName(user.username)} 的付款记录权限`}
                              >
                                <option value="none">不额外授权</option>
                                <option value="own">当前任务仅本人凭证（可上传）</option>
                                <option value="all">全部订单凭证（可核对金额）</option>
                              </select>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : settingsTab === "pricing" ? (
                  <TradePricingConfigPanel
                    pricingConfig={settings.pricing_config || DEFAULT_TRADE_PRICING_CONFIG}
                    onSaved={(nextSettings) => {
                      setSettings(nextSettings);
                      setNotice("全局本月汇率与报价策略已保存。");
                    }}
                  />
                ) : settingsTab === "company_packing" ? (
                  <CompanyPackingListConfigPanel />
                ) : settingsTab === "ordoro" ? (
                  <OrdoroAccountsPanel
                    users={users}
                    readOnly={readOnlyImpersonation}
                    onSynced={() => void loadData(true)}
                  />
                ) : settingsTab === "payments" ? (
                  <div>
                    <label className="block text-sm font-medium">
                      常用付款方式
                      <textarea
                        value={paymentMethodsText}
                        onChange={(event) =>
                          setPaymentMethodsText(event.target.value)
                        }
                        className="mt-2 min-h-64 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm leading-7 outline-none"
                        placeholder="每行一种付款方式"
                      />
                    </label>
                    <p className="mt-2 text-xs text-slate-400">
                      每行一种，保存后会出现在客户询价和供应商资料的可搜索选项中。
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        卖方资料
                      </h3>
                      <p className="mt-1 text-xs text-slate-400">
                        这些资料会显示在发送给客户的 Proforma Invoice 中。
                      </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {[
                        [
                          "company_name",
                          "公司英文名称",
                          "YAERP Trading Co., Ltd.",
                        ],
                        ["contact_name", "联系人", "Sales Department"],
                        ["phone", "电话", "+86 ..."],
                        ["email", "邮箱", "sales@example.com"],
                        ["tax_id", "税号 / 注册号", "Registration No."],
                        ["account_name", "收款账户名称", "Beneficiary name"],
                      ].map(([key, label, placeholder]) => (
                        <label key={key} className="block">
                          <span className="mb-1.5 block text-xs font-medium text-slate-600">
                            {label}
                          </span>
                          <input
                            value={piProfileDraft[key as keyof TradePIProfile]}
                            onChange={(event) =>
                              setPIProfileDraft((current) => ({
                                ...current,
                                [key]: event.target.value,
                              }))
                            }
                            placeholder={placeholder}
                            className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                          />
                        </label>
                      ))}
                    </div>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-600">
                        公司地址
                      </span>
                      <input
                        value={piProfileDraft.address}
                        onChange={(event) =>
                          setPIProfileDraft((current) => ({
                            ...current,
                            address: event.target.value,
                          }))
                        }
                        placeholder="Seller address"
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                      />
                    </label>
                    <div className="border-t border-slate-200 pt-5">
                      <h3 className="text-sm font-semibold text-slate-900">
                        收款银行
                      </h3>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {[
                          ["bank_name", "银行名称", "Bank name"],
                          ["swift_code", "SWIFT / BIC", "SWIFT code"],
                          ["account_number", "账号 / IBAN", "Account number"],
                          ["bank_address", "银行地址", "Bank address"],
                          [
                            "beneficiary_address",
                            "收款人地址",
                            "Beneficiary address",
                          ],
                        ].map(([key, label, placeholder]) => (
                          <label
                            key={key}
                            className={
                              key === "beneficiary_address"
                                ? "block sm:col-span-2"
                                : "block"
                            }
                          >
                            <span className="mb-1.5 block text-xs font-medium text-slate-600">
                              {label}
                            </span>
                            <input
                              value={
                                piProfileDraft[key as keyof TradePIProfile]
                              }
                              onChange={(event) =>
                                setPIProfileDraft((current) => ({
                                  ...current,
                                  [key]: event.target.value,
                                }))
                              }
                              placeholder={placeholder}
                              className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                            />
                          </label>
                        ))}
                      </div>
                      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="text-sm font-semibold text-slate-800">
                              银行账户信息图片
                            </div>
                            <p className="mt-1 text-xs leading-5 text-slate-400">
                              可上传带二维码、账户说明或多币种收款信息的完整图片，生成 PI 时会原样放入 Bank Account 区域。
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void pickPhotosOrFallback(
                                  {
                                    title: "上传 PI 默认收款银行信息图",
                                    subtitle: "生成 PI 时将原样展示在 Bank Account 区域",
                                    category: "gallery",
                                    multiple: false,
                                    maxCount: 1,
                                  },
                                  (files) => {
                                    if (files[0]) void uploadPIBankDetailsImage(files[0]);
                                  },
                                  () => piBankImageInputRef.current?.click(),
                                )
                              }
                              disabled={uploadingPIBankImage}
                              className="inline-flex h-9 items-center gap-2 rounded-lg border border-sky-200 bg-white px-3 text-xs font-semibold text-sky-700 hover:bg-sky-50 disabled:opacity-50"
                            >
                              {uploadingPIBankImage ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <ImagePlus className="h-4 w-4" />
                              )}
                              {piProfileDraft.bank_details_image_attachment_id
                                ? "更换图片"
                                : "上传图片"}
                            </button>
                            {piProfileDraft.bank_details_image_attachment_id && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPIProfileDraft((current) => ({
                                    ...current,
                                    bank_details_image_attachment_id: undefined,
                                    bank_details_image_url: "",
                                  }))
                                }
                                disabled={uploadingPIBankImage}
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                                title="移除银行账户图片"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                            <input
                              ref={piBankImageInputRef}
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(event) =>
                                void uploadPIBankDetailsImage(event.target.files?.[0])
                              }
                            />
                          </div>
                        </div>
                        {piProfileDraft.bank_details_image_url ? (
                          <div className="mt-3 overflow-hidden rounded-lg border border-slate-200 bg-white p-2">
                            <img
                              src={piProfileDraft.bank_details_image_url}
                              alt="PI 银行账户信息"
                              className="max-h-64 w-full object-contain object-left"
                            />
                          </div>
                        ) : (
                          <div className="mt-3 flex h-28 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-xs text-slate-400">
                            未上传时，PI 会使用上方结构化银行字段。
                          </div>
                        )}
                      </div>
                    </div>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-600">
                        PI 默认备注
                      </span>
                      <textarea
                        value={piProfileDraft.default_notes}
                        onChange={(event) =>
                          setPIProfileDraft((current) => ({
                            ...current,
                            default_notes: event.target.value,
                          }))
                        }
                        className="min-h-24 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm leading-6 outline-none focus:border-sky-300 focus:ring-2 focus:ring-sky-100"
                        placeholder="Bank charges, validity, warranty or other standard notes"
                      />
                    </label>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm"
                >
                  关闭
                </button>
                {settingsTab !== "modules" && settingsTab !== "pricing" && settingsTab !== "ordoro" && settingsTab !== "company_packing" && <button
                  type="button"
                  onClick={() =>
                    void (settingsTab === "positions"
                      ? savePositionAssignments()
                      : saveTradeSettings())
                  }
                  disabled={savingSettings || uploadingPIBankImage}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {savingSettings ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  保存设置
                </button>}
              </div>
            </div>
          </div>
        )}

        {(detailOrder || pendingDetailOrderId) && (
          <div
            className="fixed inset-0 z-[61] bg-slate-950/35"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !flowing)
                closeOrderDetail();
            }}
          >
            <aside className="absolute inset-y-0 right-0 flex w-full max-w-5xl flex-col bg-white shadow-2xl xl:max-w-6xl 2xl:max-w-7xl">
              {/* Mobile razor-slim 1-row sticky bar (44px) — title/actions scroll naturally inside body so red required-field banner never clips */}
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-white px-2.5 md:hidden">
                {detailOrder ? (
                  <>
                    <button
                      type="button"
                      onClick={closeOrderDetail}
                      aria-label="返回订单列表"
                      className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2 text-xs font-semibold text-slate-700 active:bg-slate-100"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>返回</span>
                    </button>
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                      <span className="truncate font-mono text-xs font-bold text-slate-900">
                        {detailOrder.order_no}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                          isOrderEffectivelyCancelled(detailOrder)
                            ? "border border-rose-300 bg-rose-50 text-rose-700"
                            : `${stageDefinition(detailOrder.stage, detailOrder)?.background || "bg-slate-100"} ${stageDefinition(detailOrder.stage, detailOrder)?.color || "text-slate-600"}`
                        }`}
                      >
                        {isOrderEffectivelyCancelled(detailOrder) ? (
                          <>
                            <Ban className="h-2.5 w-2.5 shrink-0" />
                            取消
                          </>
                        ) : (
                          stageDefinition(detailOrder.stage, detailOrder)?.shortLabel || detailOrder.stage
                        )}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={closeOrderDetail}
                      aria-label="关闭订单详情"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 active:bg-slate-100"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </>
                ) : (
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#2F567E]" />
                      <span className="truncate text-sm font-semibold text-slate-800">
                        正在打开业务单 #{pendingDetailOrderId}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={closeOrderDetail}
                      aria-label="关闭订单详情"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Desktop full fixed drawer header (100% preserved on md+) */}
              <div className="hidden shrink-0 flex-row items-start justify-between gap-3 border-b border-slate-200 bg-slate-50/40 px-4 py-3.5 md:flex">
                {detailOrder ? (
                <>
                <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="shrink-0 whitespace-nowrap font-mono text-xs font-bold text-slate-800">
                        {detailOrder.order_no}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                          isOrderEffectivelyCancelled(detailOrder)
                            ? "border border-rose-300 bg-rose-50 text-rose-700"
                            : `${stageDefinition(detailOrder.stage, detailOrder)?.background || "bg-slate-100"} ${stageDefinition(detailOrder.stage, detailOrder)?.color || "text-slate-600"}`
                        }`}
                      >
                        {isOrderEffectivelyCancelled(detailOrder) ? (
                          <>
                            <Ban className="h-2.5 w-2.5 shrink-0" />
                            取消订单
                          </>
                        ) : (
                          stageDefinition(detailOrder.stage, detailOrder)?.label || detailOrder.stage
                        )}
                      </span>
                      {!isOrderEffectivelyCancelled(detailOrder) &&
                        (canSwitchDeliveryScope ? (
                          <button
                            type="button"
                            disabled={switchingDeliveryScope}
                            onClick={() =>
                              void switchOrderDeliveryScope(
                                detailOrder,
                                isDomesticOrder(detailOrder) ? "international" : "domestic",
                              )
                            }
                            title={
                              isDomesticOrder(detailOrder)
                                ? "当前为发国内（免国外物流），点击可改回国际物流发货"
                                : "点击切换为发国内（免配置国外物流，跳过国际发货环节）"
                            }
                            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-[10px] font-bold transition disabled:opacity-50 ${
                              isDomesticOrder(detailOrder)
                                ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                : "border-slate-200 bg-white text-slate-600 hover:border-emerald-300 hover:bg-emerald-50/70 hover:text-emerald-700"
                            }`}
                          >
                            {switchingDeliveryScope ? (
                              <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />
                            ) : isDomesticOrder(detailOrder) ? (
                              <Home className="h-2.5 w-2.5 shrink-0" />
                            ) : (
                              <Globe2 className="h-2.5 w-2.5 shrink-0" />
                            )}
                            {isDomesticOrder(detailOrder)
                              ? "发国内 · 免国外物流"
                              : "国际物流 · 切发国内"}
                          </button>
                        ) : isDomesticOrder(detailOrder) ? (
                          <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                            <Home className="h-2.5 w-2.5 shrink-0" />
                            发国内 · 免国外物流
                          </span>
                        ) : null)}
                      {showFinancial && detailOrder.access?.can_view_customer_pricing !== false && (
                        <span className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${detailOrder.pricing_mode === "ordoro_bundled" ? "bg-indigo-50 text-indigo-700" : "bg-slate-100 text-slate-600"}`}>
                          {detailOrder.pricing_mode === "ordoro_bundled" ? "Ordoro 整单打包模板" : "逐项明细模板"}
                        </span>
                      )}
                      {showFinancial && detailOrder.source === "ai_import" && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#2F567E]">
                          <Sparkles className="h-2.5 w-2.5 shrink-0" />
                          AI 导入
                        </span>
                      )}
                    </div>
                    <h2 className="mt-1 truncate text-sm font-bold text-slate-900 sm:text-lg">
                      {detailOrder.title}
                    </h2>
                    <div className="mt-0.5 truncate text-xs text-slate-500">
                      {detailOrder.access?.can_view_customer
                        ? formatCustomerLabel(detailOrder)
                        : detailOrder.access?.scope_label || "受限任务视图"}
                      {detailOrder.owner_name && (
                        <span className="ml-1.5 text-slate-400">
                          · 业务员 {formatUserDisplayName(detailOrder.owner_name)}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeOrderDetail}
                    aria-label="关闭订单详情"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 md:hidden"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 md:shrink-0 md:overflow-visible md:pb-0 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                  {detailOrder.stage !== "cancelled" &&
                    canPrintOrderPackingList(detailOrder) && (
                      <button
                        type="button"
                        onClick={() => setProductLabelOrder(detailOrder)}
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-xs font-semibold text-[#2F567E] transition hover:bg-[#2F567E]/[0.12]"
                        title="自由编辑并打印本单产品标签贴纸"
                      >
                        <Tag className="h-3.5 w-3.5 shrink-0" />
                        产品标签
                      </button>
                    )}
                  {showPacking && canPrintOrderPackingList(detailOrder) && (
                    <button
                      type="button"
                      onClick={() =>
                        isOrdoroOrder(detailOrder)
                          ? setOrdoroLabelOrder(detailOrder)
                          : setCompanyPackingOrder(detailOrder)
                      }
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668]"
                      title={
                        isOrdoroOrder(detailOrder)
                          ? "打印 Ordoro 装箱单"
                          : "打印公司装箱单"
                      }
                    >
                      <Printer className="h-3.5 w-3.5 shrink-0" />
                      {isOrdoroOrder(detailOrder) ? "Ordoro 装箱单" : "公司装箱单"}
                    </button>
                  )}
                  {detailOrder.access?.can_view_customer_contact && (() => {
                    const custEmail = customers.find(
                      (c) => c.id === detailOrder.customer_id,
                    )?.email;
                    if (!custEmail) return null;
                    return (
                      <Link
                        href={`/mail?action=compose&to=${encodeURIComponent(custEmail)}&subject=${encodeURIComponent(`${detailOrder.order_no} - ${detailOrder.title}`)}`}
                        className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-blue-700 transition hover:bg-blue-50"
                        title={`给客户发邮件 (${custEmail})`}
                      >
                        <Mail className="h-3.5 w-3.5 shrink-0" />
                        发邮件
                      </Link>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={closeOrderDetail}
                    aria-label="关闭订单详情"
                    className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 md:inline-flex"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                </>
                ) : (
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#2F567E]" />
                      <span className="truncate text-sm font-semibold text-slate-800">
                        正在打开业务单 #{pendingDetailOrderId}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={closeOrderDetail}
                      aria-label="关闭订单详情"
                      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
              <div
                ref={detailDrawerScrollRef}
                className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain"
              >
                {!detailHydrated || !detailOrder ? (
                  <TradeOrderDetailSkeleton
                    order={detailOrder}
                    stageLabel={
                      detailOrder
                        ? isOrderEffectivelyCancelled(detailOrder)
                          ? "取消订单"
                          : stageDefinition(detailOrder.stage, detailOrder)?.label || detailOrder.stage
                        : undefined
                    }
                    nextStageLabel={
                      detailOrder && nextStage(detailOrder)
                        ? stageDefinition(nextStage(detailOrder)!, detailOrder)?.shortLabel
                        : undefined
                    }
                    formatMoney={formatFinancialMoney}
                  />
                ) : (
                  <>
                    {/* Mobile natural-scrolling compact Order Title, Scope Toggle & Quick Print/Mail strip */}
                    <div className="border-b border-slate-200/80 bg-slate-50/50 px-3 py-2 md:hidden">
                      <h2 className="text-sm font-bold leading-snug text-slate-900">
                        {detailOrder.title}
                      </h2>
                      <div className="mt-0.5 truncate text-xs text-slate-500">
                        {detailOrder.access?.can_view_customer
                          ? formatCustomerLabel(detailOrder)
                          : detailOrder.access?.scope_label || "受限任务视图"}
                        {detailOrder.owner_name && (
                          <span className="ml-1.5 text-slate-400">
                            · 业务员 {formatUserDisplayName(detailOrder.owner_name)}
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                        {!isOrderEffectivelyCancelled(detailOrder) &&
                          (canSwitchDeliveryScope ? (
                            <button
                              type="button"
                              disabled={switchingDeliveryScope}
                              onClick={() =>
                                void switchOrderDeliveryScope(
                                  detailOrder,
                                  isDomesticOrder(detailOrder) ? "international" : "domestic",
                                )
                              }
                              className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11px] font-semibold transition disabled:opacity-50 ${
                                isDomesticOrder(detailOrder)
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                  : "border-slate-200 bg-white text-slate-600"
                              }`}
                            >
                              {switchingDeliveryScope ? (
                                <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                              ) : isDomesticOrder(detailOrder) ? (
                                <Home className="h-3 w-3 shrink-0" />
                              ) : (
                                <Globe2 className="h-3 w-3 shrink-0" />
                              )}
                              {isDomesticOrder(detailOrder) ? "发国内" : "切发国内"}
                            </button>
                          ) : isDomesticOrder(detailOrder) ? (
                            <span className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-semibold text-emerald-700">
                              <Home className="h-3 w-3 shrink-0" />
                              发国内
                            </span>
                          ) : null)}
                        {detailOrder.stage !== "cancelled" &&
                          canPrintOrderPackingList(detailOrder) && (
                            <button
                              type="button"
                              onClick={() => setProductLabelOrder(detailOrder)}
                              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-2.5 text-[11px] font-semibold text-[#2F567E]"
                            >
                              <Tag className="h-3 w-3 shrink-0" />
                              产品标签
                            </button>
                          )}
                        {showPacking && canPrintOrderPackingList(detailOrder) && (
                          <button
                            type="button"
                            onClick={() =>
                              isOrdoroOrder(detailOrder)
                                ? setOrdoroLabelOrder(detailOrder)
                                : setCompanyPackingOrder(detailOrder)
                            }
                            className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white"
                          >
                            <Printer className="h-3 w-3 shrink-0" />
                            {isOrdoroOrder(detailOrder) ? "Ordoro 装箱单" : "公司装箱单"}
                          </button>
                        )}
                        {detailOrder.access?.can_view_customer_contact && (() => {
                          const custEmail = customers.find(
                            (c) => c.id === detailOrder.customer_id,
                          )?.email;
                          if (!custEmail) return null;
                          return (
                            <Link
                              href={`/mail?action=compose&to=${encodeURIComponent(custEmail)}&subject=${encodeURIComponent(`${detailOrder.order_no} - ${detailOrder.title}`)}`}
                              className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-blue-700"
                            >
                              <Mail className="h-3 w-3 shrink-0" />
                              发邮件
                            </Link>
                          );
                        })()}
                      </div>
                    </div>

                    <div className={`border-b px-3 py-1.5 md:sticky md:top-0 md:z-20 md:px-4 md:py-2.5 ${isOrderEffectivelyCancelled(detailOrder) ? "border-rose-200 bg-rose-50/90" : "border-slate-200 bg-white"}`} aria-live="polite">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <strong className={`min-w-0 truncate text-sm ${isOrderEffectivelyCancelled(detailOrder) ? "text-rose-700" : "text-[#21486f]"}`}>
                          当前 · {isOrderEffectivelyCancelled(detailOrder) ? "取消订单" : stageDefinition(detailOrder.stage, detailOrder)?.label || "已取消"}
                        </strong>
                        <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap ${isOrderEffectivelyCancelled(detailOrder) ? "font-medium text-rose-600" : "text-slate-500"}`}>
                          {detailSyncing && (
                            <Loader2 className="h-3 w-3 animate-spin text-[#2F567E]" aria-label="同步最新数据中" />
                          )}
                          {isOrderEffectivelyCancelled(detailOrder)
                            ? `${orderCancelReasonLabel(detailOrder)} · 无需采购发货`
                            : savingStage
                              ? "正在保存…"
                              : nextStage(detailOrder)
                                ? "下一步 · " + stageDefinition(nextStage(detailOrder)!, detailOrder)?.shortLabel
                                : "流程结束"}
                        </span>
                      </div>
                      {detailOrder.stage !== "cancelled" && detailViewStage!==detailOrder.stage && <button type="button" className="mt-1 text-sm text-blue-700" onClick={()=>setDetailViewStage(safeDetailViewStage(detailOrder.stage))}>正在查看{stageDefinition(detailViewStage, detailOrder)?.shortLabel} · 回到当前环节</button>}
                      {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
                    </div>
                    <TradeErpConnectionsStrip
                      order={detailOrder}
                      tradeAccess={tradeAccess}
                      readOnly={readOnlyImpersonation}
                      onNotice={setNotice}
                      onError={setError}
                    />
                    {isOrderEffectivelyCancelled(detailOrder) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
                        <div className="flex items-center gap-2 font-semibold">
                          <Ban className="h-4 w-4 shrink-0 text-rose-600" />
                          <span>
                            {detailOrder.stage === "cancelled"
                              ? "该订单已取消，列表与看板均已标红提示，不再要求采购或发货。"
                              : "该订单所有商品均已缺货/没买到取消，列表已自动标红为「取消订单」。"}
                          </span>
                        </div>
                        {!readOnlyImpersonation &&
                          (canManageTradeAll || detailOrder.owner_id === profile?.id) && (
                          <div className="flex items-center gap-2">
                            {detailOrder.stage !== "cancelled" ? (
                              <button
                                type="button"
                                disabled={flowing}
                                onClick={() => void flowOrder("cancelled", orderCancelReasonLabel(detailOrder))}
                                className="inline-flex h-7 items-center gap-1 rounded-md bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                正式归档为取消订单
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={flowing}
                                onClick={() => {
                                  const restoreTarget = detailOrder.deal_date
                                    ? (["purchase", "receiving", "inspection", "packing", "forwarder", "shipment", "completed"] as const).find(
                                        (st) => tradeStageEnabled(st, modules),
                                      ) || "purchase"
                                    : (["inquiry", "supplier_quote", "quotation", "purchase"] as const).find(
                                        (st) => tradeStageEnabled(st, modules),
                                      ) || "inquiry";
                                  void flowOrder(restoreTarget, "恢复已取消订单");
                                }}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                恢复订单
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {detailOrder.can_operate_stage && detailViewStage===detailOrder.stage && nextStage(detailOrder) && blockers.length>0 &&
                      <section className="border-b border-rose-200 bg-rose-50/80 px-4 py-2 text-sm text-rose-900">
                        <div className="flex items-center justify-between gap-2">
                          <strong>推进前还需完成 {blockers.length} 项（红框为待填项）</strong>
                        </div>
                        {blockers.map(msg=><button type="button" key={msg} className="flex min-h-9 w-full items-center justify-between gap-2 rounded px-1 text-left text-xs text-rose-800 transition hover:bg-rose-100/70" onClick={()=>goToTask(msg)}><span>· {msg}</span><span className="inline-flex shrink-0 items-center gap-0.5 font-semibold text-rose-600">去补充<ChevronRight className="h-3.5 w-3.5"/></span></button>)}
                      </section>}
                    {/* Mobile Horizontal Scrollable 7-Step Visual Stage Stepper */}
                    <div className="border-b border-slate-200 bg-slate-50/75 px-2.5 py-2 md:hidden">
                      <div className="flex items-start overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                        {detailStages.map((stage, index) => {
                          const currentIndex = STAGES.findIndex(
                            (item) => item.key === detailOrder.stage,
                          );
                          const stageIndex = STAGES.findIndex(
                            (item) => item.key === stage.key,
                          );
                          const done =
                            detailOrder.stage === "completed" ||
                            (currentIndex >= 0 && stageIndex < currentIndex);
                          const viewing = detailViewStage === stage.key;
                          const isCurrent = stage.key === detailOrder.stage;
                          const Icon = stage.icon;
                          return (
                            <button
                              key={stage.key}
                              type="button"
                              onClick={() => setDetailViewStage(stage.key)}
                              className={`relative flex min-w-[58px] shrink-0 flex-col items-center rounded-lg px-1 py-1 transition active:scale-[0.97] ${
                                viewing ? "bg-[#2F567E]/10 ring-1 ring-[#2F567E]/30" : ""
                              }`}
                            >
                              {index > 0 && (
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute left-0 right-1/2 top-[15px] h-0.5 ${
                                    done || isCurrent ? "bg-emerald-400" : "bg-slate-200"
                                  }`}
                                />
                              )}
                              {index < detailStages.length - 1 && (
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute left-1/2 right-0 top-[15px] h-0.5 ${
                                    done ? "bg-emerald-400" : "bg-slate-200"
                                  }`}
                                />
                              )}
                              <span
                                className={`relative z-10 flex h-6 w-6 items-center justify-center rounded-full border-2 transition ${
                                  done
                                    ? "border-emerald-500 bg-emerald-500 text-white"
                                    : viewing
                                      ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                                      : isCurrent
                                        ? "border-[#2F567E] bg-white text-[#2F567E]"
                                        : "border-slate-200 bg-white text-slate-400"
                                }`}
                              >
                                {done ? (
                                  <Check className="h-3 w-3 stroke-[2.75]" />
                                ) : (
                                  <Icon className="h-3 w-3" />
                                )}
                              </span>
                              <span
                                className={`mt-1 whitespace-nowrap text-[10px] font-semibold leading-none ${
                                  viewing
                                    ? "text-[#2F567E]"
                                    : isCurrent
                                      ? "text-slate-900"
                                      : done
                                        ? "text-emerald-700"
                                        : "text-slate-400"
                                }`}
                              >
                                {stageDefinition(stage.key, detailOrder)?.shortLabel || stage.shortLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {/* Desktop Full Visual Stepper */}
                    <div className="hidden overflow-x-auto border-b border-slate-200 px-4 py-4 md:block">
                      <div className="flex min-w-[640px] items-start">
                        {detailStages.map((stage, index) => {
                          const currentIndex = STAGES.findIndex(
                            (item) => item.key === detailOrder.stage,
                          );
                          const stageIndex = STAGES.findIndex(
                            (item) => item.key === stage.key,
                          );
                          const done =
                            detailOrder.stage === "completed" ||
                            (currentIndex >= 0 && stageIndex < currentIndex);
                          const active = stage.key === detailOrder.stage;
                          const Icon = stage.icon;
                          return (
                            <div
                              key={stage.key}
                              className={`relative flex flex-1 cursor-pointer flex-col items-center rounded-lg px-1 py-1 transition ${detailViewStage === stage.key ? "bg-sky-50/80" : "hover:bg-slate-50"}`}
                              role="button"
                              tabIndex={0}
                              title={`查看${stageDefinition(stage.key, detailOrder)?.label || stage.label}阶段`}
                              onClick={() => setDetailViewStage(stage.key)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  setDetailViewStage(stage.key);
                                }
                              }}
                            >
                              <div
                                className={`absolute left-0 right-0 top-4 h-0.5 ${index === 0 ? "left-1/2" : ""} ${index === detailStages.length - 1 ? "right-1/2" : ""} ${done || active ? "bg-emerald-400" : "bg-slate-200"}`}
                              />
                              <div
                                className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 ${done ? "border-emerald-500 bg-emerald-500 text-white" : active ? "border-slate-900 bg-white text-slate-900" : "border-slate-200 bg-white text-slate-300"}`}
                              >
                                {done ? (
                                  <Check className="h-4 w-4" />
                                ) : (
                                  <Icon className="h-3.5 w-3.5" />
                                )}
                              </div>
                              <div
                                className={`mt-2 text-xs font-medium ${detailViewStage === stage.key ? "text-sky-700" : active ? "text-slate-900" : done ? "text-emerald-700" : "text-slate-400"}`}
                              >
                                {stageDefinition(stage.key, detailOrder)?.shortLabel || stage.shortLabel}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    {detailOrder.rework_required && (
                      <div className="border-b border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
                        <strong>采购异常待重购：</strong>
                        {detailOrder.rework_reason || "请重新核对采购资料后继续。"}
                      </div>
                    )}
                    {detailOrder.source === "ai_import" &&
                      detailOrder.data_status !== "ready" && (
                        <div id="trade-drawer-import" className="scroll-mt-16 flex flex-col gap-3 border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <div className="font-semibold">
                              {detailOrder.data_status === "importing"
                                ? "AI 导入正在完成"
                                : "AI 导入资料待人工核验"}
                            </div>
                            <div className="mt-1 leading-5 text-amber-800">
                              {detailOrder.data_status === "importing"
                                ? "系统已保留本次导入编号。若导入中断，可使用同一份预览资料重新提交并继续完成。"
                                : `待补：${(detailOrder.ai_missing_fields || []).join("、") || "请核对订单字段"}。补齐订单或工作簿后，点击确认即可解除流程推进拦截。`}
                            </div>
                          </div>
                          {detailOrder.data_status === "incomplete" &&
                            (tradeAccess?.is_admin ||
                              tradeAccess?.is_manager ||
                              detailOrder.owner_id === profile?.id) && (
                            <button
                              type="button"
                              onClick={() => void completeAIImport()}
                              disabled={completingAIImport}
                              className="inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-md border border-amber-300 bg-white px-3 font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                            >
                              {completingAIImport && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              )}
                              确认已补齐
                            </button>
                          )}
                        </div>
                      )}
                    <details key={detailViewStage} open={showFinancial || detailViewStage==="forwarder" || detailViewStage==="shipment"}>
                      <summary className="cursor-pointer px-4 py-2 text-xs font-medium text-slate-600">订单信息与收货地址</summary>
                    <div id="trade-drawer-overview" className="grid scroll-mt-12 grid-cols-2 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-4">
                      <div className="bg-white px-4 py-3">
                        <div className="text-xs text-slate-400">币种</div>
                        <div className="mt-1 text-sm font-semibold">
                          {detailOrder.access?.can_view_customer_pricing ||
                          detailOrder.access?.can_view_supplier_pricing
                            ? detailOrder.currency
                            : "按岗位隐藏"}
                        </div>
                      </div>
                      <div className="bg-white px-4 py-3">
                        <div className="text-xs text-slate-400">付款方式</div>
                        <div className="mt-1 text-sm font-semibold">
                          {detailOrder.access?.can_view_customer_pricing
                            ? detailOrder.payment_method ||
                              detailOrder.payment_terms ||
                              "未设置"
                            : "按岗位隐藏"}
                        </div>
                      </div>
                      <div className="bg-white px-4 py-3">
                        <div className="text-xs text-slate-400">目的地</div>
                        <div className="mt-1 text-sm font-semibold">
                          {detailOrder.access?.can_view_customer ||
                          detailOrder.access?.can_view_shipment
                            ? formatTradeDestination(
                                detailOrder.destination_country,
                                detailOrder.destination_port,
                              ) || "未设置"
                            : "按岗位隐藏"}
                        </div>
                      </div>
                      <div className="bg-white px-4 py-3">
                        <div className="text-xs text-slate-400">当前职位</div>
                        <div className="mt-1 text-sm font-semibold">
                          {detailOrder.required_position_name || "业务负责人"}
                        </div>
                      </div>
                    </div>
                    <OrderDealInfo
                      order={detailOrder}
                      canEdit={Boolean(
                        !readOnlyImpersonation &&
                          detailOrder.stage !== "cancelled" &&
                          (canManageTradeAll ||
                            detailOrder.owner_id === profile?.id),
                      )}
                      canSeeAddress={Boolean(
                        detailOrder.access?.can_view_customer ||
                          detailOrder.access?.can_view_shipment,
                      )}
                      canAssignOwner={Boolean(
                        !readOnlyImpersonation &&
                          canManageTradeAll &&
                          detailOrder.stage !== "cancelled",
                      )}
                      users={users}
                      startDay={settlementStartDay}
                      onSaved={(saved) => {
                        setDetailOrder(saved);
                        patchOrderInList(saved);
                        setNotice(`${saved.order_no} 的订单归属与成交信息已保存。`);
                        void refreshOrdersAndDashboard();
                      }}
                    />
                    </details>
                    <div className="p-4">
                      {/* Decluttered Layered Order Action Bar: Unified Primary CTAs + Secondary More Menu */}
                      {(() => {
                        const showPricingBtn = Boolean(
                          !readOnlyImpersonation &&
                            canHandleMoney &&
                            (canEditDetailPricing || detailOrder.access?.can_view_profit),
                        );
                        const showSupplementBtn = Boolean(
                          !readOnlyImpersonation &&
                            !detailOrder.access?.can_view_profit &&
                            detailOrder.stage !== "cancelled" &&
                            (detailOrder.access?.can_edit_freight_cost ||
                              detailOrder.access?.can_supplement_profit) &&
                            (detailOrder.stage === "completed" ||
                              detailOrder.stage === "shipment" ||
                              detailOrder.stage === "forwarder"),
                        );
                        const showLabelBtn = Boolean(
                          showPacking && detailOrder.access?.can_view_packing && modules.packing,
                        );
                        const showCancelBtn = Boolean(
                          !readOnlyImpersonation &&
                            detailOrder.stage !== "cancelled" &&
                            detailOrder.stage !== "completed" &&
                            (canManageTradeAll || detailOrder.owner_id === profile?.id),
                        );
                        const hasPrimaryActions =
                          showPricingBtn || showSupplementBtn || showLabelBtn || showPhotos || showCancelBtn;
                        const hasMoreActions = Boolean(
                          (detailOrder.customer_id > 0 && detailOrder.access?.can_view_customer_pricing) ||
                            (canEditDetailPricing && !modules.quotation && QUOTE_STAGES.includes(detailOrder.stage)) ||
                            (detailOrder.access?.can_generate_pi && modules.quotation) ||
                            Boolean(detailOrder.channel_id) ||
                            showCancelBtn ||
                            (!readOnlyImpersonation && tradeAccess?.is_admin),
                        );
                        if (!hasPrimaryActions && !hasMoreActions) return null;
                        return (
                      <div
                        data-tour="trade-detail-actions"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {showPricingBtn && (
                            <button
                              type="button"
                              onClick={() => {
                                if (canEditDetailPricing) {
                                  setPricingOrder({
                                    order: detailOrder,
                                    convert: false,
                                  });
                                } else {
                                  openProfitSettings();
                                }
                              }}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668]"
                              title={
                                isDomesticOrder(detailOrder)
                                  ? "统一编辑产品售价、采购单价、国内快递物流费、汇率与客户挂账抵扣"
                                  : "统一编辑产品售价、客户付运费、采购单价、国内货代实际运费、汇率与客户挂账抵扣"
                              }
                            >
                              <Calculator className="h-3.5 w-3.5" />
                              价格与成本核算
                            </button>
                          )}
                          {showSupplementBtn && (
                              <button
                                type="button"
                                onClick={() => setSupplementModalOrder(detailOrder)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 shadow-2xs transition hover:bg-amber-100"
                                title="补全本单运费成本、结汇汇率或对客运费"
                              >
                                <Calculator className="h-3.5 w-3.5 text-amber-700" />
                                补全运费 / 汇率
                              </button>
                            )}
                          {showLabelBtn && (
                            <button
                              type="button"
                              onClick={() =>
                                rememberAndNavigate(
                                  `/trade/labels/${detailOrder.id}`,
                                )
                              }
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                            >
                              <Tag className="h-3.5 w-3.5" />
                              外箱标签
                            </button>
                          )}
                          {showPhotos && (
                            <button type="button" onClick={()=>document.getElementById("trade-drawer-photos")?.scrollIntoView({block:"start"})}
                              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-2.5 text-xs font-semibold text-[#2F567E]">
                              <Camera className="h-3.5 w-3.5" />
                              {detailViewStage==="receiving"?"到货拍照":detailViewStage==="inspection"?"质检照片":detailViewStage==="forwarder"?"面单/交接拍照":"装箱照片"}
                              {(detailOrder.inspection_photos || []).length > 0 && (
                                <span className="rounded-full bg-white px-1.5 text-[10px] font-bold">
                                  {(detailOrder.inspection_photos || []).length}
                                </span>
                              )}
                            </button>
                          )}
                          {showCancelBtn && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCancelOrderReason("客户主动取消订单");
                                  setCancelOrderOpen(true);
                                }}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/70 px-2.5 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-100"
                                title="客户取消该订单（列表中将以红色取消订单展示）"
                              >
                                <Ban className="h-3.5 w-3.5" />
                                客户取消订单
                              </button>
                            )}
                        </div>

                        {/* Secondary & Destructive Actions neatly grouped in More Menu */}
                        {hasMoreActions && (
                        <div ref={detailMoreActionsRef} className="relative">
                          <button
                            type="button"
                            onClick={() => setDetailMoreActionsOpen((prev) => !prev)}
                            className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                              detailMoreActionsOpen
                                ? "border-[#2F567E] bg-white text-[#2F567E] ring-2 ring-[#2F567E]/10"
                                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                            }`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                            <span>更多操作</span>
                            <ChevronDown
                              className={`h-3.5 w-3.5 transition-transform ${detailMoreActionsOpen ? "rotate-180" : ""}`}
                            />
                          </button>
                          {detailMoreActionsOpen && (
                            <div className="absolute right-0 top-full z-40 mt-1.5 w-56 overflow-hidden rounded-xl border border-slate-200/90 bg-white p-1.5 shadow-xl shadow-slate-900/12 ring-1 ring-slate-900/[0.04]">
                              {detailOrder.customer_id > 0 &&
                                detailOrder.access?.can_view_customer_pricing && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDetailMoreActionsOpen(false);
                                      setCreditModalCustomer({
                                        id: detailOrder.customer_id,
                                        name: detailOrder.customer_name || "客户",
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-amber-800 transition hover:bg-amber-50"
                                  >
                                    <Wallet className="h-3.5 w-3.5 text-amber-700" />
                                    查看客户挂账余额账本
                                  </button>
                                )}
                              {canEditDetailPricing &&
                                !modules.quotation &&
                                QUOTE_STAGES.includes(detailOrder.stage) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDetailMoreActionsOpen(false);
                                      setPricingOrder({
                                        order: detailOrder,
                                        convert: true,
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    转为成交订单
                                  </button>
                                )}
                              {detailOrder.access?.can_generate_pi && modules.quotation && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailMoreActionsOpen(false);
                                    openPIModal();
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100/80"
                                >
                                  <FileText className="h-3.5 w-3.5 text-indigo-600" />
                                  生成形式发票 (PI)
                                </button>
                              )}
                              {detailOrder.channel_id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDetailMoreActionsOpen(false);
                                    openChannel(detailOrder.channel_id);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100/80"
                                >
                                  <MessageSquare className="h-3.5 w-3.5 text-sky-600" />
                                  打开客户协作频道
                                </button>
                              )}
                              {showCancelBtn && (
                                  <>
                                    <div className="my-1 border-t border-slate-100" />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDetailMoreActionsOpen(false);
                                        setCancelOrderReason("客户主动取消订单");
                                        setCancelOrderOpen(true);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
                                    >
                                      <Ban className="h-3.5 w-3.5" />
                                      客户取消订单
                                    </button>
                                  </>
                                )}
                              {!readOnlyImpersonation && tradeAccess?.is_admin && (
                                <>
                                  <div className="my-1 border-t border-slate-100" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDetailMoreActionsOpen(false);
                                      setDeleteTarget(detailOrder);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    删除业务订单
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        )}
                      </div>
                        );
                      })()}
                      {detailOrder.stage === "completed" &&
                        (() => {
                          const missing = getOrderProfitMissingFields(detailOrder);
                          if (missing.length === 0) return null;
                          return (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/90 bg-amber-50/80 px-3.5 py-2.5 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                                <span className="font-semibold text-amber-950">
                                  本已完成订单尚有待补全的利润/费用项：
                                </span>
                                {missing.map((m) => (
                                  <span
                                    key={m.code}
                                    className="rounded border border-amber-300/80 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-amber-800"
                                  >
                                    {m.label}
                                  </span>
                                ))}
                              </div>
                              {detailOrder.profit_check?.can_supplement && (
                                <button
                                  type="button"
                                  onClick={() => void openOrderSupplement(detailOrder)}
                                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-amber-600 px-2.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                                >
                                  <Calculator className="h-3.5 w-3.5" />
                                  立即补全
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      {showFinancial && detailOrder.access?.can_view_profit &&
                        detailOrder.profit_summary && (() => {
                          const summary = detailOrder.profit_summary!;
                          const currency = summary.currency || detailOrder.currency;
                          const rate = summary.exchange_rate_cny;
                          const isOrdoroBundled =
                            (summary.pricing_mode || detailOrder.pricing_mode) === "ordoro_bundled" &&
                            (summary.ordoro_gross_amount || detailOrder.ordoro_gross_amount || 0) > 0;
                          const ordoroGross = summary.ordoro_gross_amount || detailOrder.ordoro_gross_amount || 0;
                          const fee = summary.fee_revenue || 0;
                          const grossPayment = summary.gross_payment ?? summary.revenue;
                          const creditApplied = summary.credit_applied || 0;
                          const cashDue = summary.cash_due ?? Math.max(0, grossPayment - creditApplied);
                          const productCostCNY =
                            summary.product_cost_cny !== undefined
                              ? summary.product_cost_cny
                              : rate > 0
                                ? summary.product_cost * rate
                                : 0;
                          const addCostCNY =
                            summary.additional_cost_cny !== undefined
                              ? summary.additional_cost_cny
                              : rate > 0
                                ? summary.additional_cost * rate
                                : 0;
                          const fmtNum = (v: number) =>
                            v.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

                          const isOrdoroSource =
                            detailOrder.source === "ordoro" ||
                            Boolean(detailOrder.ordoro_order_number) ||
                            Boolean(detailOrder.import_key?.startsWith("ordoro:"));
                          const legacyGoods = summary.goods_revenue || 0;
                          const legacyLooks105 =
                            !isOrdoroBundled &&
                            isOrdoroSource &&
                            canEditDetailPricing &&
                            (legacyGoods > 0 || detailOrder.total_amount > 0);

                          return (
                            <section
                              id="trade-drawer-profit"
                              data-tour="trade-detail-profit"
                              className="mt-5 scroll-mt-14 overflow-hidden rounded-xl border border-slate-200 bg-white"
                            >
                              {/* Top Header */}
                              <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="text-sm font-semibold text-slate-900">
                                      订单收支拆分与利润明细
                                    </h3>
                                    <span
                                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                        isOrdoroBundled
                                          ? "bg-[#2F567E]/10 text-[#2F567E]"
                                          : "bg-slate-100 text-slate-700"
                                      }`}
                                    >
                                      {isOrdoroBundled ? "Ordoro 整单模板" : "逐项明细报价模板"}
                                    </span>
                                    <span
                                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${summary.finalized ? "bg-emerald-50 text-emerald-700" : summary.cost_complete ? "bg-sky-50 text-[#2F567E]" : "bg-amber-50 text-amber-700"}`}
                                    >
                                      {summary.finalized
                                        ? "最终利润"
                                        : summary.cost_complete
                                          ? "实时暂估"
                                          : "成本待补"}
                                    </span>
                                    {(summary.total_quantity || 0) > 0 && (
                                      <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200 tabular-nums">
                                        有效 {summary.effective_quantity ?? summary.total_quantity} 件
                                        {(summary.cancelled_quantity || 0) > 0
                                          ? ` / 缺货 ${summary.cancelled_quantity} 件`
                                          : ""}
                                      </span>
                                    )}
                                    {(detailOrder.customer?.credit_balances || []).map((cb) => (
                                      <button
                                        key={cb.currency}
                                        type="button"
                                        onClick={() =>
                                          setCreditModalCustomer({
                                            id: detailOrder.customer_id,
                                            name: detailOrder.customer_name || "客户",
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                        title="点击打开客户挂账余额账本"
                                      >
                                        <Wallet className="h-3 w-3" />
                                        客户可用挂账 {cb.currency} {cb.balance.toFixed(2)}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-2 self-start sm:self-auto">
                                  {detailOrder.customer_id > 0 &&
                                    !(detailOrder.customer?.credit_balances || []).length && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCreditModalCustomer({
                                            id: detailOrder.customer_id,
                                            name: detailOrder.customer_name || "客户",
                                          })
                                        }
                                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                                      >
                                        <Wallet className="h-3.5 w-3.5" />
                                        挂账账本
                                      </button>
                                    )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (canEditDetailPricing) {
                                        setPricingOrder({
                                          order: detailOrder,
                                          convert: false,
                                        });
                                      } else {
                                        openProfitSettings();
                                      }
                                    }}
                                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/[0.06]"
                                  >
                                    <Calculator className="h-3.5 w-3.5" />
                                    编辑核算 / 汇率与成本
                                  </button>
                                </div>
                              </div>

                              {/* Section 1: Customer Payment Split Breakdown */}
                              <div className="border-b border-slate-200 p-4" data-order-profit>
                                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700">
                                  <span>① 客户付款拆分明细（逐项列明，不混成一笔总付款）</span>
                                  <span className="font-normal text-slate-500 tabular-nums">
                                    结算汇率：{currency === "CNY" ? "人民币订单 (1:1)" : rate > 0 ? `1 ${currency} = ${rate} CNY` : "未设置"}
                                  </span>
                                </div>
                                {isOrdoroBundled ? (
                                  <>
                                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                                      <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                                        <div className="text-[11px] text-slate-500">Ordoro 导入金额</div>
                                        <div className="mt-1 text-sm font-semibold tabular-nums text-slate-900">
                                          {formatFinancialMoney(currency, ordoroGross)}
                                        </div>
                                        <div className="mt-0.5 text-[10px] text-slate-400">客户实付 PayPal 原始金额</div>
                                      </div>
                                      <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                                        <div className="text-[11px] text-slate-500">其中客户付 PayPal 费</div>
                                        <div className="mt-1 text-sm font-semibold tabular-nums text-slate-700">
                                          {formatFinancialMoney(currency, fee)}
                                        </div>
                                        <div className="mt-0.5 text-[10px] text-slate-400">已包含在收入中</div>
                                      </div>
                                      <div className="rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.05] px-3 py-2.5">
                                        <div className="text-[11px] font-medium text-[#2F567E]">订单收入</div>
                                        <div className="mt-1 text-sm font-bold tabular-nums text-[#2F567E]">
                                          {formatFinancialMoney(currency, summary.revenue)}
                                        </div>
                                        <div className="mt-0.5 text-[10px] text-slate-500">进入利润核算的真实收入</div>
                                      </div>
                                      <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                                        <div className="text-[11px] text-slate-500">
                                          按指定汇率折算人民币{rate > 0 ? ` (×${rate})` : ""}
                                        </div>
                                        <div className="mt-1 text-sm font-bold tabular-nums text-slate-900">
                                          {summary.cny_complete ? formatFinancialMoney("CNY", summary.revenue_cny) : "汇率待补"}
                                        </div>
                                        <div className="mt-0.5 text-[10px] text-slate-400">
                                          {rate > 0 ? `${fmtNum(summary.revenue)} × ${rate}` : "填写汇率后自动折算"}
                                        </div>
                                      </div>
                                    </div>
                                    <div className="mt-2 text-[11px] text-slate-500 tabular-nums">
                                      {summary.goods_revenue > 0 || summary.freight_revenue > 0 ? (
                                        <>
                                          PI 拆分参考：对客产品报价{" "}
                                          <strong className="text-slate-700">{formatFinancialMoney(currency, summary.goods_revenue)}</strong>
                                          {" + "}对客报价运费{" "}
                                          <strong className="text-slate-700">{formatFinancialMoney(currency, summary.freight_revenue)}</strong>
                                          {" + "}PayPal 手续费{" "}
                                          <strong className="text-slate-700">{formatFinancialMoney(currency, fee)}</strong>
                                          {" = "}
                                          <strong className="text-slate-800">{formatFinancialMoney(currency, ordoroGross)}</strong>
                                        </>
                                      ) : (
                                        <>仅有总额时按整单核算，填写货款或运费后可核对拆分。</>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                                    <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                                      <div className="text-[11px] text-slate-500">产品报价合计</div>
                                      <div className="mt-1 text-sm font-semibold tabular-nums text-slate-900">
                                        {formatFinancialMoney(currency, summary.goods_revenue)}
                                      </div>
                                      <div className="mt-0.5 text-[10px] text-slate-400">
                                        有效 {summary.effective_quantity ?? summary.total_quantity ?? 0} 件（单价×数量）
                                      </div>
                                    </div>
                                    <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                                      <div className="text-[11px] text-slate-500">+ 对客报价运费</div>
                                      <div className="mt-1 text-sm font-semibold tabular-nums text-slate-900">
                                        {formatFinancialMoney(currency, summary.freight_revenue)}
                                      </div>
                                      <div className="mt-0.5 text-[10px] text-slate-400">向客户收取的运费收入</div>
                                    </div>
                                    <div className="rounded-lg border border-[#2F567E]/25 bg-[#2F567E]/[0.05] px-3 py-2.5">
                                      <div className="text-[11px] font-medium text-[#2F567E]">订单收入（含手续费）</div>
                                      <div className="mt-1 text-sm font-bold tabular-nums text-[#2F567E]">
                                        {formatFinancialMoney(currency, summary.revenue)}
                                      </div>
                                      <div className="mt-0.5 text-[10px] text-slate-600 tabular-nums">
                                        {currency === "CNY"
                                          ? "人民币直收"
                                          : rate > 0
                                            ? `× ${rate} = ${formatFinancialMoney("CNY", summary.revenue_cny)}`
                                            : "填写汇率后折算 CNY"}
                                      </div>
                                    </div>
                                    <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2.5">
                                      <div className="text-[11px] text-slate-500">客户支付手续费（已计入）</div>
                                      <div className="mt-1 text-sm font-semibold tabular-nums text-slate-700">
                                        {formatFinancialMoney(currency, fee)}
                                      </div>
                                      <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                                        {fee > 0
                                          ? `已计入收入 · 水单打款 ${formatFinancialMoney(currency, grossPayment)}`
                                          : "无平台代付手续费"}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {creditApplied > 0 && (
                                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                                    <span>
                                      历史客户挂账抵扣：<strong>- {formatFinancialMoney(currency, creditApplied)}</strong>
                                      （仅抵扣客户本次实付，本单真实利润仍按全额订单收入核算）
                                    </span>
                                    <span className="font-bold tabular-nums">
                                      本次客户实需打款：{formatFinancialMoney(currency, cashDue)}
                                    </span>
                                  </div>
                                )}
                              </div>

                              {/* Section 2: Our Cost Breakdown (CNY) */}
                              <div className="border-b border-slate-200 bg-slate-50/35 px-4 py-3">
                                <div className="mb-2 text-xs font-semibold text-slate-700">
                                  ② 我方成本拆分明细（人民币 CNY）
                                </div>
                                <div className={`grid grid-cols-2 gap-2.5 ${addCostCNY > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
                                  <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2">
                                    <div className="text-[11px] text-slate-500">采购成本（采购单价 × 有效数量）</div>
                                    <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                                      {formatFinancialMoney("CNY", productCostCNY)}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2">
                                    <div className="flex items-center justify-between gap-1.5">
                                      <div className="text-[11px] text-slate-500">
                                        {isDomesticOrder(detailOrder)
                                          ? "国内快递 / 物流费（CNY）"
                                          : "货代报给我的运费价格（CNY）"}
                                      </div>
                                      {isDomesticOrder(detailOrder) && canEditCost && !domesticFreightEditing && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDomesticFreightDraft(
                                              summary.freight_cost_cny > 0
                                                ? String(summary.freight_cost_cny)
                                                : detailOrder.actual_freight_confirmed
                                                  ? "0"
                                                  : "",
                                            );
                                            setDomesticFreightNoteDraft(
                                              detailOrder.actual_freight_notes ||
                                                detailOrder.domestic_carrier ||
                                                detailOrder.shipment?.domestic_carrier ||
                                                "",
                                            );
                                            setDomesticFreightEditing(true);
                                          }}
                                          className="text-[10.5px] font-semibold text-[#2F567E] hover:underline"
                                        >
                                          {summary.freight_cost_cny > 0 ? "修改" : "填物流费"}
                                        </button>
                                      )}
                                    </div>
                                    {isDomesticOrder(detailOrder) && domesticFreightEditing ? (
                                      <div className="mt-1.5 space-y-1.5">
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={domesticFreightDraft}
                                            onChange={(e) => setDomesticFreightDraft(e.target.value)}
                                            placeholder="0=到付/免运"
                                            className="h-7 w-full rounded border border-slate-300 px-2 font-mono text-xs outline-none focus:border-[#2F567E]"
                                            autoFocus
                                            onKeyDown={(e) => {
                                              if (e.key === "Enter") void saveQuickDomesticFreight();
                                              if (e.key === "Escape") setDomesticFreightEditing(false);
                                            }}
                                          />
                                          <button
                                            type="button"
                                            disabled={savingDomesticFreight}
                                            onClick={() => void saveQuickDomesticFreight()}
                                            className="inline-flex h-7 shrink-0 items-center rounded bg-[#2F567E] px-2 text-[11px] font-semibold text-white hover:bg-[#254566] disabled:opacity-50"
                                          >
                                            {savingDomesticFreight ? "..." : "保存"}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setDomesticFreightEditing(false)}
                                            className="inline-flex h-7 shrink-0 items-center rounded border border-slate-200 px-1.5 text-[11px] text-slate-500 hover:bg-slate-50"
                                          >
                                            取消
                                          </button>
                                        </div>
                                        <input
                                          type="text"
                                          value={domesticFreightNoteDraft}
                                          onChange={(e) => setDomesticFreightNoteDraft(e.target.value)}
                                          placeholder="备注，如：顺丰现付 / 顺丰到付"
                                          className="h-7 w-full rounded border border-slate-200 px-2 text-[11px] outline-none focus:border-[#2F567E]"
                                        />
                                      </div>
                                    ) : (
                                      <>
                                        {(() => {
                                          const freightZeroConfirmed = Boolean(
                                            detailOrder.actual_freight_confirmed ||
                                              detailOrder.shipment?.actual_freight_confirmed ||
                                              /到付|自提|免运|无运费|无我方运费|客户自有货代/.test(
                                                detailOrder.actual_freight_notes || "",
                                              ),
                                          );
                                          return (
                                        <div
                                          className={`mt-0.5 text-sm font-semibold tabular-nums ${
                                            summary.freight_cost_cny > 0
                                              ? "text-slate-900"
                                              : freightZeroConfirmed
                                                ? "text-slate-600"
                                                : "text-amber-600"
                                          }`}
                                        >
                                          {summary.freight_cost_cny > 0
                                            ? formatFinancialMoney("CNY", summary.freight_cost_cny)
                                            : freightZeroConfirmed
                                              ? isDomesticOrder(detailOrder)
                                                ? "CNY 0.00（到付/免运费）"
                                                : "CNY 0.00（无运费/免运费）"
                                              : isDomesticOrder(detailOrder)
                                                ? "待填快递费（无运费填 0）"
                                                : "待录入（无运费填 0）"}
                                        </div>
                                          );
                                        })()}
                                        {detailOrder.actual_freight_notes ? (
                                          <div className="mt-0.5 truncate text-[10px] text-slate-400">
                                            {detailOrder.actual_freight_notes}
                                          </div>
                                        ) : isDomesticOrder(detailOrder) ? (
                                          <div className="mt-0.5 truncate text-[10px] text-slate-400">
                                            {detailOrder.domestic_carrier || detailOrder.shipment?.domestic_carrier
                                              ? `${detailOrder.domestic_carrier || detailOrder.shipment?.domestic_carrier} 直发 · 无需国外货代报价`
                                              : "国内快递直发 · 无需国外货代报价"}
                                          </div>
                                        ) : null}
                                      </>
                                    )}
                                  </div>
                                  {addCostCNY > 0 && (
                                    <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2">
                                      <div className="text-[11px] text-slate-500">附加成本</div>
                                      <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-900">
                                        {formatFinancialMoney("CNY", addCostCNY)}
                                      </div>
                                    </div>
                                  )}
                                  <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2">
                                    <div className="text-[11px] text-slate-500">= 我方总成本（人民币）</div>
                                    <div className="mt-0.5 text-sm font-bold tabular-nums text-slate-900">
                                      {formatFinancialMoney("CNY", summary.total_cost_cny)}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Section 3: Actual Profit & Explicit Transparent Calculation */}
                              <div className="flex flex-col gap-2 bg-emerald-50/45 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                                <div>
                                  <div className="text-xs font-semibold text-slate-700">③ {summary.cost_complete?"利润":"暂估利润 · 成本待补"}（按所填汇率核算）</div>
                                  <div className="mt-1 text-xs text-slate-600 tabular-nums">
                                    {summary.cny_complete ? (
                                      <>
                                        验算：
                                        {`${fmtNum(summary.revenue)} × ${rate}`}
                                        {` − 采 ${fmtNum(productCostCNY)} − ${isDomesticOrder(detailOrder) ? "快递" : "货代"} ${fmtNum(summary.freight_cost_cny)}`}
                                        {addCostCNY > 0 ? ` − 附加 ${fmtNum(addCostCNY)}` : ""}
                                        {" = "}
                                        <strong className={summary.profit_amount_cny < 0 ? "text-rose-700" : "text-emerald-700"}>
                                          {formatFinancialMoney("CNY", summary.profit_amount_cny)}
                                        </strong>
                                      </>
                                    ) : (
                                      "请先点击右上角「编辑核算 / 汇率与成本」明确填写结算汇率，系统即刻精确算出实际利润。"
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-baseline gap-4 shrink-0">
                                  <div className="text-right">
                                    <div className="text-[11px] text-slate-500">{summary.cost_complete?"利润":"暂估利润"}</div>
                                    <div
                                      className={`text-lg font-bold tabular-nums ${
                                        !summary.cny_complete
                                          ? "text-amber-600"
                                          : summary.profit_amount_cny < 0
                                            ? "text-rose-700"
                                            : "text-emerald-700"
                                      }`}
                                    >
                                      {summary.cny_complete ? formatFinancialMoney("CNY", summary.profit_amount_cny) : "汇率待补"}
                                    </div>
                                  </div>
                                  <div className="text-right">
                                    <div className="text-[11px] text-slate-500">{summary.cost_complete?"利润率":"暂估利润率"}</div>
                                    <div className="text-base font-semibold tabular-nums text-slate-800">
                                      {summary.cny_complete ? formatPercent(summary.profit_margin) : "-"}
                                    </div>
                                  </div>
                                </div>
                              </div>

                              {/* Legacy Ordoro Order Migration Prompt */}
                              {legacyLooks105 && (
                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 bg-amber-50/85 px-4 py-2.5 text-xs text-amber-900">
                                  <span>
                                    <strong>旧版 Ordoro 订单提示：</strong>
                                    该单之前按旧的单价拆分方式导入（易导致单价与利润算错）；建议一键切换为 <strong>「Ordoro 整单总金额模板」</strong>，或在顶部「导入订单 → 从 Ordoro 同步导入」中点击「重新导入」按总金额公式重算（保留已填采购价与货代运费）。
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPricingOrder({
                                        order: detailOrder,
                                        convert: false,
                                        modeOverride: "ordoro_bundled",
                                      })
                                    }
                                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-amber-700 px-2.5 text-[11px] font-semibold text-white hover:bg-amber-800"
                                  >
                                    <Calculator className="h-3 w-3" />
                                    一键切换为 Ordoro 整单模板
                                  </button>
                                </div>
                              )}

                              {((summary.shortage_credited || 0) > 0 ||
                                (summary.shortage_refunded || 0) > 0) && (
                                <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-amber-50/50 px-4 py-2.5 text-xs text-amber-900">
                                  {(summary.shortage_credited || 0) > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-white px-2 py-0.5 font-medium">
                                      <Wallet className="h-3.5 w-3.5 text-amber-700" />
                                      本单缺货转客户挂账：{formatFinancialMoney(currency, summary.shortage_credited || 0)}
                                    </span>
                                  )}
                                  {(summary.shortage_refunded || 0) > 0 && (
                                    <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-0.5 font-medium text-rose-800">
                                      <RotateCcw className="h-3.5 w-3.5 text-rose-600" />
                                      本单缺货原路退款：{formatFinancialMoney(currency, summary.shortage_refunded || 0)}
                                    </span>
                                  )}
                                </div>
                              )}

                              {(summary.warnings.length > 0 || summary.additional_cost_notes) && (
                                <div className="space-y-1.5 border-t border-slate-200 px-4 py-3 text-xs">
                                  <ProfitWarnings warnings={summary.warnings} />
                                  {summary.additional_cost_notes && (
                                    <div className="text-slate-500">
                                      附加成本说明：{summary.additional_cost_notes}
                                    </div>
                                  )}
                                </div>
                              )}
                            </section>
                          );
                        })()}
                      <div id="trade-drawer-items" data-tour="trade-detail-items" className="mt-5 flex scroll-mt-14 flex-col items-start gap-2 sm:mt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-semibold">
                            {stageDefinition(detailViewStage)?.shortLabel} · 产品明细
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {detailViewStage === "forwarder" && isDomesticOrder(detailOrder)
                              ? "国内直发无需国外货代报价：直接填写顺丰/德邦等国内快递单号与物流费，支持系统内查实时物流进度。"
                              : ({purchase:"填写供应商与采购单价后，确认实际下单请点击「已采购」或「全部已采购」；支持从关联报价表一键同步历史报价。",receiving:"填写实到数量或选择全部到货，可直接拍照。",inspection:"确认合格数量，至少上传一张照片。",packing:"填写装箱数量和箱数，混装可编辑装箱组合。",forwarder:"选择发往上海/宁波等货代网点，填写国内快递单号并标记发出/签收。",shipment:"填写 DHL/FedEx/UPS 国际物流单号，标记已发货并保存。"} as Partial<Record<TradeStage,string>>)[detailViewStage] || "点击可编辑字段即可修改。"}
                          </p>
                        </div>
                        <div className="flex w-full flex-wrap justify-start gap-1.5 sm:w-auto sm:shrink-0 sm:justify-end sm:gap-2">
                          {detailViewStage === "packing" && detailOrder.access?.can_view_packing && (
                            <button
                              type="button"
                              onClick={() => setShowPackingCustomsFields((v) => !v)}
                              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                                showPackingCustomsFields
                                  ? "border-[#2F567E]/40 bg-[#2F567E]/10 text-[#2F567E]"
                                  : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                              }`}
                              title="快递/货代拼箱无需逐行填写箱规、净重、HS Code 或唛头；仅正式海运报关需要时展开"
                            >
                              {showPackingCustomsFields ? "隐藏报关扩展项" : "报关扩展项"}
                            </button>
                          )}
                          {showHeaderQuoteBulkSync && (
                            <>
                              <button
                                type="button"
                                disabled={syncingBulkQuotes}
                                onClick={() => void bulkSyncOrderQuotes("latest_empty")}
                                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/90 px-2.5 text-xs font-semibold text-teal-800 transition hover:bg-teal-100 disabled:opacity-50"
                                title="按关联报价表最新报价，一键填充尚未填写的采购单价与供应商"
                              >
                                {syncingBulkQuotes ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <FileSpreadsheet className="h-3.5 w-3.5" />
                                )}
                                同步报价表采购价 ({matchedQuoteItemCount})
                              </button>
                              <button
                                type="button"
                                disabled={syncingBulkQuotes}
                                onClick={() => void bulkSyncOrderQuotes("lowest_empty")}
                                className="hidden h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 sm:inline-flex"
                                title="按关联报价表历史最低价填充未填的采购单价"
                              >
                                按最低价同步
                              </button>
                            </>
                          )}
                          {canHandleMoney && detailOrder.access?.can_add_items && (
                            <button
                              type="button"
                              onClick={openAddItems}
                              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              添加产品
                            </button>
                          )}
                        </div>
                      </div>
                      {(detailViewStage === "purchase" ||
                        detailViewStage === "receiving" ||
                        detailOrder.access?.can_edit_procurement) && (
                        <TradePurchaseOrderPanel
                          order={detailOrder}
                          viewStage={detailViewStage}
                          suppliers={suppliers}
                          quoteMatches={orderQuoteMatches}
                          quoteBindingCount={orderQuoteBindingCount}
                          loadingQuoteMatches={loadingOrderQuoteMatches}
                          readOnly={readOnlyImpersonation}
                          onUpdated={async (updated) => {
                            setDetailOrder(updated);
                            patchOrderInList(updated);
                            if (
                              updated.stage !== detailOrder.stage &&
                              updated.stage !== "cancelled"
                            ) {
                              setDetailViewStage(safeDetailViewStage(updated.stage));
                            }
                            setProcurementRefreshSignal((n) => n + 1);
                            await refreshOrdersAndDashboard();
                          }}
                          onNotice={setNotice}
                          onError={setError}
                          onOpenQuotePicker={(item) => setQuotePickerTargetItem(item)}
                          onOpenShortageModal={
                            canHandleMoney && canEditDetailPricing && detailOrder.stage !== "cancelled"
                              ? (item) => setShortageItem(item)
                              : undefined
                          }
                          onOpenItemImage={(item) =>
                            setImageViewer({ kind: "item", itemID: item.id })
                          }
                          onUploadItemImage={(item) =>
                            setPhotoSheet({ kind: "inquiry", itemID: item.id })
                          }
                          onAdvanceOrder={(next) => flowOrder(next)}
                          onRefreshSuppliers={() => void loadData(true)}
                        />
                      )}
                      {!(detailViewStage === "purchase" && detailOrder.access?.can_view_supplier_pricing) && (
                      <>
                      <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 md:hidden">
                        {(detailOrder.items || []).map((item) => {
                          const cover = (item.images || [])[0];
                          const cancelledQty = item.cancelled_quantity || 0;
                          const effQty = Math.max(0, (item.quantity || 0) - cancelledQty);
                          const isFullyCancelled = cancelledQty > 0 && effQty <= 0;
                          const effFreight = Math.max(0, (item.freight_amount || 0) - (item.cancel_freight_refund || 0));
                          const extras: string[] = [];
                          if (detailViewStage === "quotation" && detailOrder.access?.can_view_customer_pricing)
                            extras.push(`报价 ${formatMoney(detailOrder.currency, item.quoted_price)}`);
                          if (detailViewStage === "supplier_quote" && detailOrder.access?.can_view_supplier && item.supplier_name)
                            extras.push(item.supplier_name);
                          const canInspect = showPhotos && detailViewStage===detailOrder.stage && detailOrder.can_operate_stage;
                          const canInquiryImage = !canInspect && detailOrder.access?.can_manage_item_images;
                          return (
                            <div key={item.id} className={`p-3 ${isFullyCancelled ? "bg-slate-50/75" : ""}`}>
                              <div className="flex items-start gap-3">
                              <button
                                type="button"
                                onClick={() => {
                                  if (cover) setImageViewer({ kind: "item", itemID: item.id });
                                  else if (canInspect) setPhotoSheet({ kind: "inspection", itemID: item.id, photoCategory: "product" });
                                  else if (canInquiryImage) setPhotoSheet({ kind: "inquiry", itemID: item.id });
                                }}
                                className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-300"
                                aria-label={cover ? "查看图片" : canInspect ? "拍摄质检照片" : "添加产品图片"}
                              >
                                {cover ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={cover.thumbnail_url || cover.url} alt="" className="h-full w-full object-cover" />
                                ) : canInspect ? (
                                  <Camera className="h-5 w-5 text-teal-600" />
                                ) : (
                                  <ImagePlus className="h-5 w-5" />
                                )}
                                {(item.images || []).length > 1 && (
                                  <span className="absolute bottom-0 right-0 rounded-tl bg-slate-900/70 px-1 text-[10px] text-white">
                                    {(item.images || []).length}
                                  </span>
                                )}
                              </button>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className={`truncate font-semibold ${isFullyCancelled ? "text-slate-400 line-through" : "text-slate-900"}`}>
                                    {item.line_no}. {itemSKU(item)}
                                    {tradeItemDeclined(item) && (
                                    <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 no-underline">
                                      客户未采购
                                    </span>
                                  )}
                                    {tradeItemUnavailable(item) && (
                                    <span
                                      className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 no-underline"
                                      title={tradeItemUnavailableReason(item) || "无法报价"}
                                    >
                                      {tradeItemUnavailableReason(item) === "没买到" ? "没买到" : "无法报价"}
                                    </span>
                                  )}
                                    {cancelledQty > 0 && (
                                      <span
                                        className={`ml-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold no-underline ${
                                          item.cancel_settlement === "credit"
                                            ? "bg-amber-100 text-amber-800"
                                            : "bg-rose-100 text-rose-700"
                                        }`}
                                      >
                                        {item.cancel_settlement === "credit"
                                          ? `缺货转挂账 ${cancelledQty} 件`
                                          : `已原路退 ${cancelledQty} 件`}
                                      </span>
                                    )}
                                  </span>
                                  <span className="shrink-0 text-xs tabular-nums text-slate-600">
                                    {cancelledQty > 0 ? (
                                      <>
                                        <strong className="text-slate-900">有效 {effQty}</strong> / {item.quantity} {item.unit}
                                      </>
                                    ) : (
                                      `${item.quantity} ${item.unit}`
                                    )}
                                  </span>
                                </div>
                                {(item.specification || itemExtraName(item)) && (
                                  <div className="truncate text-xs text-slate-400">
                                    {[itemExtraName(item), item.specification].filter(Boolean).join(" · ")}
                                  </div>
                                )}
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <span className="min-w-24">{renderStatusCell(item)}</span>
                                  {showFinancial && detailOrder.access?.can_view_customer_pricing && (
                                    <span className="min-w-24 text-xs">
                                      <EditableCell
                                        label={`第 ${item.line_no} 行售价`}
                                        type="number"
                                        value={item.quoted_price ? String(item.quoted_price) : ""}
                                        display={
                                          item.quoted_price > 0
                                            ? `单价 ${formatMoney(detailOrder.currency, item.quoted_price)}${
                                                effQty > 0 ? ` · 小计 ${formatMoney(detailOrder.currency, item.quoted_price * effQty)}` : ""
                                              }`
                                            : detailOrder.pricing_mode === "ordoro_bundled"
                                              ? <span className="text-slate-400">整单打包</span>
                                              : <span className="text-amber-600">售价未填</span>
                                        }
                                        disabled={!canEditDetailPricing}
                                        onSave={(value) =>
                                          savePricingCell(item, { sales_price: Number(value) })
                                        }
                                      />
                                    </span>
                                  )}
                                  {showFinancial && detailOrder.access?.can_view_customer_pricing && effFreight > 0 && (
                                    <span className="text-slate-500">
                                      运费 {formatMoney(detailOrder.currency, effFreight)}
                                    </span>
                                  )}
                                  {showPurchaseColumn && item.purchase_price > 0 && (
                                    <span className="text-slate-500">
                                      采购 {formatMoney(item.purchase_currency || "CNY", item.purchase_price)}
                                      {effQty > 1
                                        ? ` (×${effQty}=${formatMoney(item.purchase_currency || "CNY", item.purchase_price * effQty)})`
                                        : ""}
                                    </span>
                                  )}
                                  {extras.map((extra) => (
                                    <span key={extra} className="text-slate-500">
                                      {extra}
                                    </span>
                                  ))}
                                  {(canInspect || canInquiryImage) && !readOnlyImpersonation && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPhotoSheet(
                                          canInspect
                                            ? { kind: "inspection", itemID: item.id, photoCategory: "product" }
                                            : { kind: "inquiry", itemID: item.id },
                                        )
                                      }
                                      className="inline-flex h-8 items-center gap-1 rounded-md border border-teal-200 bg-teal-50/80 px-2 text-[11px] font-semibold text-teal-800 active:bg-teal-100"
                                    >
                                      <Camera className="h-3 w-3" />
                                      {canInspect ? (cover ? "补拍实拍" : "传实拍") : cover ? "补图" : "传图"}
                                    </button>
                                  )}
                                  {canHandleMoney && canEditDetailPricing && detailOrder.stage !== "cancelled" && (
                                    <button
                                      type="button"
                                      onClick={() => setShortageItem(item)}
                                      className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium ${
                                        cancelledQty > 0
                                          ? "border-amber-300 bg-amber-50 text-amber-800"
                                          : "border-slate-200 bg-white text-slate-600 hover:border-amber-300 hover:text-amber-800"
                                      }`}
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                      {cancelledQty > 0 ? "调整缺货" : "缺货/退款"}
                                    </button>
                                  )}
                                  {canEditDetailPricing && tradeItemUnavailableReason(item) === "没买到" && (
                                    <button
                                      type="button"
                                      onClick={() => void removeNotBoughtItem(item)}
                                      className="inline-flex h-7 items-center gap-1 rounded-md border border-rose-200 px-2 text-rose-600"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      删除
                                    </button>
                                  )}
                                </div>
                              </div>
                              </div>
                              {stageColumns.length > 0 && (
                                <dl className="mt-2 grid grid-cols-2 gap-x-2.5 gap-y-2 rounded-lg bg-slate-50 px-2.5 py-2 text-sm">
                                  {stageColumns.map((field) => (
                                    <div key={field.key} className="min-w-0">
                                      <dt className="mb-0.5 text-[11px] font-medium text-slate-600">{field.label}{editableStageFields.length>0 && stageFieldMissing(item,field.key) && <span className="ml-1 font-semibold text-rose-600">{field.key==="purchase_price"?"待补成本":"* 必填"}</span>}</dt>
                                      <dd className="min-w-0">
                                        <div className="min-w-0">{renderStageFieldCell(item, field, true)}</div>
                                        {field.key === "purchase_price" && canSyncInlineQuotes && (
                                          <InlineQuotePriceTrigger
                                            sku={itemSKU(item)}
                                            currentPrice={item.purchase_price || 0}
                                            currentSupplier={item.supplier_name || ""}
                                            summary={orderQuoteMatches[itemSKU(item).trim()]}
                                            bindingCount={orderQuoteBindingCount}
                                            loading={loadingOrderQuoteMatches}
                                            align="left"
                                            onApplyMatch={(match) => applyQuoteMatchToOrderItem(item, match)}
                                            onOpenFullPicker={() => setQuotePickerTargetItem(item)}
                                          />
                                        )}
                                      </dd>
                                    </div>
                                  ))}
                                </dl>
                              )}
                              {detailViewStage === "packing" && detailOrder.access?.can_view_packing && (() => {
                                const matchedGroups = (detailOrder.packing_groups || []).filter((g) =>
                                  (g.items || []).some((gi) => gi.order_item_id === item.id),
                                );
                                if (matchedGroups.length === 0) return null;
                                return (
                                  <div className="mt-2 flex flex-wrap gap-1.5">
                                    {matchedGroups.map((g) => (
                                      <span
                                        key={g.id}
                                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                                      >
                                        <span className="font-semibold text-[#2F567E]">箱组 {g.group_no}</span>
                                        <span className="text-slate-300">·</span>
                                        <span>实重 {g.weight_kg}kg</span>
                                        <span className="text-orange-600">抛重 {g.volumetric_weight_kg.toFixed(2)}kg</span>
                                      </span>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>
                      <div className="mt-2 hidden overflow-x-auto rounded-lg border border-slate-200 md:block">
                        <table className="w-max min-w-full text-sm [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap" data-detail-items>
                          <thead className="bg-slate-50 text-left text-xs text-slate-500">
                            <tr>
                              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 shadow-[1px_0_0_#e2e8f0]">SKU</th>
                              <th className="px-3 py-2">图片</th>
                              <th className="px-3 py-2">规格</th>
                              <th className="px-3 py-2 text-right">
                                {modules.quotation ? "询价数量" : "数量"}
                              </th>
                              <th className="px-3 py-2">环节状态</th>
                              {showFinancial && detailOrder.access?.can_view_customer_pricing && (
                                <>
                                  <th className="px-3 py-2 text-right">
                                    单件售价 / 小计（{detailOrder.currency}）
                                  </th>
                                  <th className="px-3 py-2 text-right">
                                    客户付运费（{detailOrder.currency}）
                                  </th>
                                </>
                              )}
                              {showSupplierColumns && (
                                <th className="px-3 py-2">供应商</th>
                              )}
                              {showPurchaseColumn && (
                                <th className="px-3 py-2 text-right">采购单价 / 小计</th>
                              )}
                              {stageColumns.map((field) => (
                                <th
                                  key={field.key}
                                  className={`whitespace-nowrap px-3 py-2 ${field.type === "number" ? "text-right" : ""}`}
                                >
                                  {field.label}
                                </th>
                              ))}
                              {detailViewStage === "packing" && detailOrder.access?.can_view_packing && (
                                <th className="whitespace-nowrap px-3 py-2">已配箱组（实重 / 抛重）</th>
                              )}
                              {((canHandleMoney && canEditDetailPricing) || canDeleteEarlyItems) && (
                                <th className="px-2 py-2 text-right">操作</th>
                              )}
                            </tr>
                          </thead>
                          <tbody>
                            {(detailOrder.items || []).map((item) => {
                              const cancelledQty = item.cancelled_quantity || 0;
                              const effQty = Math.max(0, (item.quantity || 0) - cancelledQty);
                              const isFullyCancelled = cancelledQty > 0 && effQty <= 0;
                              const effFreight = Math.max(0, (item.freight_amount || 0) - (item.cancel_freight_refund || 0));
                              const salesSubtotal = effQty * (item.quoted_price || 0);
                              const purchaseSubtotal = effQty * (item.purchase_price || 0);
                              return (
                              <tr
                                key={item.id}
                                className={`border-t border-slate-100 ${isFullyCancelled ? "bg-slate-50/70" : ""}`}
                              >
                                <td className={`sticky left-0 z-[1] px-3 py-2 shadow-[1px_0_0_#e2e8f0] ${isFullyCancelled ? "bg-slate-50" : "bg-white"}`}>
                                  <div className="flex items-center gap-2 font-medium">
                                    <span className="w-5 shrink-0 text-xs font-normal tabular-nums text-slate-400">{item.line_no}</span>
                                    <span className={isFullyCancelled ? "text-slate-400 line-through" : ""}>
                                      <EditableCell
                                        label={`第 ${item.line_no} 行 SKU`}
                                        value={itemSKU(item)}
                                        disabled={!canEditDetailPricing}
                                        onSave={(value) =>
                                          savePricingCell(item, { sku: value })
                                        }
                                      />
                                    </span>
                                    {tradeItemDeclined(item) && (
                                    <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                      客户未采购
                                    </span>
                                  )}
                                    {tradeItemUnavailable(item) && (
                                    <span
                                      className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                                      title={tradeItemUnavailableReason(item) || "无法报价"}
                                    >
                                      {tradeItemUnavailableReason(item) === "没买到" ? "没买到" : "无法报价"}
                                    </span>
                                  )}
                                    {cancelledQty > 0 && (
                                      <span
                                        className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                          item.cancel_settlement === "credit"
                                            ? "bg-amber-100 text-amber-800"
                                            : "bg-rose-100 text-rose-700"
                                        }`}
                                        title={item.cancel_reason || "已登记缺货处理"}
                                      >
                                        {item.cancel_settlement === "credit"
                                          ? `缺货转挂账 ${cancelledQty} 件`
                                          : `已原路退 ${cancelledQty} 件`}
                                      </span>
                                    )}
                                  </div>
                                  {itemExtraName(item) && (
                                    <div className="pl-7 text-xs text-slate-400">
                                      {itemExtraName(item)}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex items-center gap-1">
                                    {(item.images || []).slice(0, 3).map((image) => (
                                      <span
                                        key={`${image.source}-${image.id}`}
                                        className="group relative h-9 w-9 shrink-0 overflow-hidden rounded border border-slate-200 bg-slate-50"
                                      >
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setImageViewer({ kind: "item", itemID: item.id, key: `${image.source}-${image.id}` })
                                          }
                                          className="block h-full w-full"
                                          title={image.source === "inspection" ? "到货 / 质检实拍，点击查看" : "产品图片，点击查看"}
                                          aria-label={`查看第 ${item.line_no} 行图片`}
                                        >
                                          {/* eslint-disable-next-line @next/next/no-img-element */}
                                          <img
                                            src={image.thumbnail_url || image.url}
                                            alt=""
                                            className="h-full w-full object-cover"
                                          />
                                        </button>
                                        {((image.source === "inquiry" &&
                                          (detailOrder.access?.can_manage_item_images ||
                                            detailOrder.access?.can_manage_inspection_photos)) ||
                                          (image.source === "inspection" &&
                                            detailOrder.access?.can_manage_inspection_photos)) && (
                                            <button
                                              type="button"
                                              onClick={() => void deleteItemImage(item.id, image.id, image.source)}
                                              className="absolute right-0 top-0 hidden h-4 w-4 items-center justify-center rounded-bl bg-rose-600 text-white group-hover:flex"
                                              title="移除图片"
                                            >
                                              <X className="h-3 w-3" />
                                            </button>
                                          )}
                                      </span>
                                    ))}
                                    {(item.images || []).length > 3 && (
                                      <span className="text-[10px] text-slate-400">
                                        +{(item.images || []).length - 3}
                                      </span>
                                    )}
                                    {(detailOrder.stage === "inspection" ||
                                      detailOrder.stage === "packing") &&
                                    detailOrder.access?.can_manage_inspection_photos ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPhotoSheet({ kind: "inspection", itemID: item.id, photoCategory: "product" })
                                        }
                                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-dashed border-[#2F567E]/50 bg-[#2F567E]/[0.04] px-2 text-xs font-medium text-[#2F567E] transition hover:border-[#2F567E] hover:bg-[#2F567E]/10"
                                        title="拍摄或上传该 SKU 的装箱 / 质检实拍照片"
                                      >
                                        <Camera className="h-3.5 w-3.5" />
                                        {(item.images || []).length === 0 && <span>传实拍</span>}
                                      </button>
                                    ) : (
                                      detailOrder.access?.can_manage_item_images && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPhotoSheet({ kind: "inquiry", itemID: item.id })
                                          }
                                          className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-2 text-xs font-medium text-slate-500 transition hover:border-[#2F567E] hover:bg-[#2F567E]/[0.05] hover:text-[#2F567E]"
                                          title="添加产品图片"
                                          aria-label={`给第 ${item.line_no} 行添加图片`}
                                        >
                                          <ImagePlus className="h-3.5 w-3.5" />
                                          {(item.images || []).length === 0 && <span>传图</span>}
                                        </button>
                                      )
                                    )}
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-slate-500">
                                  <EditableCell
                                    label={`第 ${item.line_no} 行规格`}
                                    value={item.specification || ""}
                                    disabled={!canEditDetailPricing}
                                    onSave={(value) =>
                                      savePricingCell(item, { specification: value })
                                    }
                                  />
                                </td>
                                <td className="px-3 py-2 text-right tabular-nums">
                                  <EditableCell
                                    label={`第 ${item.line_no} 行数量`}
                                    type="number"
                                    align="right"
                                    value={String(item.quantity)}
                                    display={`${item.quantity} ${item.unit}`}
                                    disabled={!canEditDetailPricing}
                                    onSave={(value) =>
                                      savePricingCell(item, { quantity: Number(value) })
                                    }
                                  />
                                  {cancelledQty > 0 && (
                                    <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                                      有效 {effQty} {item.unit}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  {renderStatusCell(item)}
                                </td>
                                {showFinancial && detailOrder.access?.can_view_customer_pricing && (
                                  <>
                                    <td className="px-3 py-2 text-right tabular-nums">
                                      <EditableCell
                                        label={`第 ${item.line_no} 行售价`}
                                        type="number"
                                        align="right"
                                        value={item.quoted_price ? String(item.quoted_price) : ""}
                                        display={
                                          item.quoted_price > 0 ? (
                                            formatMoney(detailOrder.currency, item.quoted_price)
                                          ) : detailOrder.pricing_mode === "ordoro_bundled" ? (
                                            <span className="text-slate-400">整单打包</span>
                                          ) : (
                                            <span className="text-amber-600">未填</span>
                                          )
                                        }
                                        disabled={!canEditDetailPricing}
                                        onSave={(value) =>
                                          savePricingCell(item, { sales_price: Number(value) })
                                        }
                                      />
                                      {item.quoted_price > 0 && (
                                        <div className="mt-0.5 text-[11px] text-slate-400">
                                          {isFullyCancelled
                                            ? "已扣减 · 小计 0.00"
                                            : `× ${effQty} = ${formatMoney(detailOrder.currency, salesSubtotal)}`}
                                        </div>
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-right tabular-nums">
                                      <EditableCell
                                        label={`第 ${item.line_no} 行运费`}
                                        type="number"
                                        align="right"
                                        value={item.freight_amount ? String(item.freight_amount) : ""}
                                        display={
                                          item.freight_amount
                                            ? formatMoney(detailOrder.currency, effFreight)
                                            : "-"
                                        }
                                        disabled={!canEditDetailPricing}
                                        onSave={(value) =>
                                          savePricingCell(item, { freight_amount: Number(value) })
                                        }
                                      />
                                      {(item.cancel_freight_refund || 0) > 0 && (
                                        <div className="mt-0.5 text-[11px] text-amber-700">
                                          原 {formatMoney(detailOrder.currency, item.freight_amount || 0)} · 退 {formatMoney(detailOrder.currency, item.cancel_freight_refund || 0)}
                                        </div>
                                      )}
                                    </td>
                                  </>
                                )}
                                {showSupplierColumns && (
                                  <td className="px-3 py-2">
                                    <EditableCell
                                      label={`第 ${item.line_no} 行供应商`}
                                      value={item.supplier_name || ""}
                                      disabled={!canEditCost && !canEditPurchaseStage}
                                      onSave={(value) =>
                                        canEditCost
                                          ? savePricingCell(item, { supplier_name: value })
                                          : saveStageCell(item, "supplier_name", value)
                                      }
                                    />
                                    {safeExternalHttpUrl(item.supplier_link) && (
                                      <a
                                        href={safeExternalHttpUrl(item.supplier_link)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="mt-1 inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-100 hover:underline"
                                        title={`打开供应商/商品链接：${item.supplier_link}`}
                                      >
                                        <span>商品链接</span>
                                        <ExternalLink className="h-3 w-3 shrink-0" />
                                      </a>
                                    )}
                                    {(item.weight_kg || 0) > 0 && (
                                      <div className="mt-0.5 text-[11px] text-slate-400">
                                        单重 {item.weight_kg} kg
                                      </div>
                                    )}
                                  </td>
                                )}
                                {showPurchaseColumn && (
                                  <td className="px-3 py-2 text-right tabular-nums">
                                    <EditableCell
                                      label={`第 ${item.line_no} 行采购单价`}
                                      type="number"
                                      align="right"
                                      value={item.purchase_price ? String(item.purchase_price) : ""}
                                      display={
                                        item.purchase_price > 0
                                          ? formatMoney(item.purchase_currency || "CNY", item.purchase_price)
                                          : "-"
                                      }
                                      disabled={!canEditCost && !canEditPurchaseStage}
                                      onSave={(value) =>
                                        canEditCost
                                          ? savePricingCell(item, { purchase_price: Number(value) })
                                          : saveStageCell(item, "purchase_price", value)
                                      }
                                    />
                                    {item.purchase_price > 0 && (
                                      <div className="mt-0.5 text-[11px] text-slate-400">
                                        {isFullyCancelled
                                          ? "已取消 · 成本 0"
                                          : `× ${effQty} = ${formatMoney(item.purchase_currency || "CNY", purchaseSubtotal)}`}
                                      </div>
                                    )}
                                    {canSyncInlineQuotes && !isFullyCancelled && (
                                      <InlineQuotePriceTrigger
                                        sku={itemSKU(item)}
                                        currentPrice={item.purchase_price || 0}
                                        currentSupplier={item.supplier_name || ""}
                                        summary={orderQuoteMatches[itemSKU(item).trim()]}
                                        bindingCount={orderQuoteBindingCount}
                                        loading={loadingOrderQuoteMatches}
                                        align="right"
                                        onApplyMatch={(match) => applyQuoteMatchToOrderItem(item, match)}
                                        onOpenFullPicker={() => setQuotePickerTargetItem(item)}
                                      />
                                    )}
                                  </td>
                                )}
                                {stageColumns.map((field) => (
                                  <td
                                    key={field.key}
                                    className={`px-3 py-2 ${field.type === "number" ? "text-right tabular-nums" : ""}`}
                                  >
                                    {renderStageFieldCell(item, field)}
                                    {field.key === "purchase_price" && canSyncInlineQuotes && !isFullyCancelled && (
                                      <InlineQuotePriceTrigger
                                        sku={itemSKU(item)}
                                        currentPrice={item.purchase_price || 0}
                                        currentSupplier={item.supplier_name || ""}
                                        summary={orderQuoteMatches[itemSKU(item).trim()]}
                                        bindingCount={orderQuoteBindingCount}
                                        loading={loadingOrderQuoteMatches}
                                        align="right"
                                        onApplyMatch={(match) => applyQuoteMatchToOrderItem(item, match)}
                                        onOpenFullPicker={() => setQuotePickerTargetItem(item)}
                                      />
                                    )}
                                  </td>
                                ))}
                                {detailViewStage === "packing" && detailOrder.access?.can_view_packing && (
                                  <td className="px-3 py-2 text-xs">
                                    {(() => {
                                      const matchedGroups = (detailOrder.packing_groups || []).filter((g) =>
                                        (g.items || []).some((gi) => gi.order_item_id === item.id),
                                      );
                                      if (matchedGroups.length === 0) {
                                        return <span className="text-slate-400">未配箱组</span>;
                                      }
                                      return (
                                        <div className="flex flex-wrap gap-1">
                                          {matchedGroups.map((g) => {
                                            const chargeable = Math.max(g.weight_kg || 0, g.volumetric_weight_kg || 0);
                                            return (
                                              <span
                                                key={g.id}
                                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700"
                                                title={`尺寸 ${g.length_cm}×${g.width_cm}×${g.height_cm} cm · 计费重 ${chargeable.toFixed(2)} kg`}
                                              >
                                                <span className="font-semibold text-[#2F567E]">箱组 {g.group_no}</span>
                                                <span className="text-slate-400">·</span>
                                                <span>实重 {g.weight_kg}kg</span>
                                                <span className="text-orange-600">抛重 {g.volumetric_weight_kg.toFixed(2)}kg</span>
                                              </span>
                                            );
                                          })}
                                        </div>
                                      );
                                    })()}
                                  </td>
                                )}
                                {((canHandleMoney && canEditDetailPricing) || canDeleteEarlyItems) && (
                                  <td className="px-2 py-2 text-right">
                                    <div className="inline-flex items-center justify-end gap-1">
                                      {canHandleMoney && canEditDetailPricing && detailOrder.stage !== "cancelled" && (
                                        <button
                                          type="button"
                                          onClick={() => setShortageItem(item)}
                                          className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                                            cancelledQty > 0
                                              ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                              : "border-slate-200 bg-white text-slate-600 hover:border-amber-300 hover:bg-amber-50/50 hover:text-amber-800"
                                          }`}
                                          title="登记缺货退款或转为客户挂账余额（支持部分数量）"
                                        >
                                          <RotateCcw className="h-3 w-3" />
                                          {cancelledQty > 0 ? "调整缺货" : "缺货/退款"}
                                        </button>
                                      )}
                                      {canEditDetailPricing && tradeItemUnavailableReason(item) === "没买到" ? (
                                        <button
                                          type="button"
                                          onClick={() => void removeNotBoughtItem(item)}
                                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50"
                                          title="没买到，删除这个产品"
                                          aria-label={`删除第 ${item.line_no} 行`}
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      ) : canDeleteEarlyItems && (detailOrder.items || []).length > 1 && cancelledQty === 0 ? (
                                        <button
                                          type="button"
                                          onClick={() => setOrderItemDeleteTarget(item)}
                                          className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                          title="从订单中删除这个产品"
                                          aria-label={`删除第 ${item.line_no} 行`}
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      ) : null}
                                    </div>
                                  </td>
                                )}
                              </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      </>
                      )}
                      {hasOrderTrackingNumbers &&
                        (detailOrder.access?.can_view_forwarder !== false ||
                          detailOrder.access?.can_view_shipment) && (
                          <TradeOrderTrackingSection
                            orderId={detailOrder.id}
                            hasTrackingNumbers={hasOrderTrackingNumbers}
                            trackingKey={orderTrackingKey}
                            isAdmin={Boolean(tradeAccess?.is_admin)}
                            onOpenSettings={() => setTrackingSettingsOpen(true)}
                          />
                        )}
                      {detailViewStage === "forwarder" &&
                        (detailOrder.access?.can_view_forwarder !== false ||
                          detailOrder.access?.can_view_shipment) && (
                          <div id="trade-drawer-forwarder" className="scroll-mt-16">
                            <TradeForwarderPanel
                              key={detailOrder.id}
                              order={detailOrder}
                              editable={forwarderEditable}
                              canAdvanceToShipment={Boolean(
                                !readOnlyImpersonation &&
                                  detailOrder.stage === "forwarder" &&
                                  detailOrder.can_operate_stage &&
                                  nextStage(detailOrder),
                              )}
                              canEditFreight={Boolean(
                                !readOnlyImpersonation &&
                                  (detailOrder.access?.can_view_profit ||
                                    tradeAccess?.position_codes?.includes("forwarder") ||
                                    tradeAccess?.position_codes?.includes("logistics")),
                              )}
                              onDirtyChange={setForwarderDirty}
                              onSaved={applyEditedOrder}
                              onAdvanceToShipment={async (note, savedOrder) => {
                                const target = nextStage(savedOrder || detailOrder);
                                if (target) {
                                  await flowOrder(target, note, { skipDirtyCheck: true });
                                }
                              }}
                            />
                          </div>
                        )}
                      {detailViewStage === "shipment" &&
                        detailOrder.access?.can_view_shipment && (
                          <div id="trade-drawer-shipment" className="scroll-mt-16"><TradeParcelsPanel
                            key={detailOrder.id}
                            onDirtyChange={setParcelDirty}
                            order={detailOrder}
                            editable={
                              !readOnlyImpersonation &&
                              (shipmentEditable ||
                                Boolean(
                                  detailOrder.access?.can_view_profit &&
                                    detailOrder.stage !== "cancelled" &&
                                    stageAtOrAfter(detailOrder.stage, "packing"),
                                ))
                            }
                            onEditForwarder={
                              modules.forwarder !== false || forwarderEditable
                                ? () => setDetailViewStage("forwarder")
                                : undefined
                            }
                            onSwitchToDomestic={
                              canSwitchDeliveryScope && !isDomesticOrder(detailOrder)
                                ? () => switchOrderDeliveryScope(detailOrder, "domestic")
                                : undefined
                            }
                            onSaved={applyEditedOrder}
                          /></div>
                        )}
                      {detailViewStage === "quotation" &&
                        detailOrder.access?.can_view_customer_pricing && (
                        <section id="trade-drawer-quotation" className="mt-6 scroll-mt-16">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold">
                                对客报价与议价
                              </h3>
                              <p className="mt-0.5 text-xs text-slate-400">
                                每次报价保留独立版本；客户砍价后记录反馈，再创建下一轮报价。
                              </p>
                            </div>
                            {detailOrder.can_operate_stage &&
                              detailOrder.stage === "quotation" && (
                                <button
                                  type="button"
                                  onClick={() => openCustomerQuoteModal()}
                                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-sky-700 px-3 text-xs font-semibold text-white hover:bg-sky-800"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  新建报价轮次
                                </button>
                              )}
                          </div>
                          {(detailOrder.customer_quotes || []).length === 0 ? (
                            <div className="mt-2 rounded-lg border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">
                              尚未创建对客报价。进入本环节后，请先生成第一轮报价。
                            </div>
                          ) : (
                            <div className="mt-2 space-y-2">
                              {(detailOrder.customer_quotes || []).map(
                                (quote) => (
                                  <article
                                    key={quote.id}
                                    className={`rounded-lg border p-3 ${quote.status === "accepted" ? "border-emerald-200 bg-emerald-50/40" : "border-slate-200 bg-white"}`}
                                  >
                                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                                      <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                          <span className="text-sm font-semibold text-slate-900">
                                            第 {quote.round_no} 轮报价
                                          </span>
                                          <span
                                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${customerQuoteStatusStyles[quote.status]}`}
                                          >
                                            {
                                              customerQuoteStatusLabels[
                                                quote.status
                                              ]
                                            }
                                          </span>
                                          <span className="text-xs font-semibold text-sky-700">
                                            {formatFinancialMoney(
                                              quote.currency,
                                              quote.total_amount,
                                            )}
                                          </span>
                                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                            {quote.freight_mode === "quoted"
                                              ? "含我方运费"
                                              : "客户自有货代"}
                                          </span>
                                          {detailOrder.access
                                            ?.can_view_supplier_pricing &&
                                            (quote.profit_margin_percent > 0 || quote.items.some((item) => (item.margin_percent || 0) > 0)) && (
                                              <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                                                成本加价{" "}
                                                {quoteMarginLabel(quote)}
                                              </span>
                                            )}
                                        </div>
                                        <div className="mt-1 text-xs text-slate-400">
                                          {formatUserDisplayName(quote.created_by_name) || "系统"} ·{" "}
                                          {new Date(
                                            quote.sent_at || quote.created_at,
                                          ).toLocaleString("zh-CN")}
                                        </div>
                                      </div>
                                      {detailOrder.can_operate_stage &&
                                        detailOrder.stage === "quotation" && (
                                          <div className="flex flex-wrap gap-1.5">
                                            {(quote.status === "draft" ||
                                              quote.status === "sent") && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  openCustomerQuoteModal(
                                                    undefined,
                                                    quote,
                                                  )
                                                }
                                                className={
                                                  quote.status === "draft"
                                                    ? "h-7 rounded-md bg-sky-700 px-2.5 text-xs font-semibold text-white hover:bg-sky-800"
                                                    : "h-7 rounded-md border border-slate-200 px-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                                                }
                                              >
                                                {quote.status === "draft"
                                                  ? "继续编辑"
                                                  : "修改报价"}
                                              </button>
                                            )}
                                            {quote.status === "sent" && (
                                              <>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    openCustomerQuoteStatus(
                                                      quote,
                                                      "negotiating",
                                                    )
                                                  }
                                                  className="h-7 rounded-md border border-amber-200 px-2 text-xs font-semibold text-amber-700 hover:bg-amber-50"
                                                >
                                                  客户砍价
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    openCustomerQuoteStatus(
                                                      quote,
                                                      "accepted",
                                                    )
                                                  }
                                                  className="h-7 rounded-md border border-emerald-200 px-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                                                >
                                                  客户接受
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    openCustomerQuoteStatus(
                                                      quote,
                                                      "rejected",
                                                    )
                                                  }
                                                  className="h-7 rounded-md border border-rose-200 px-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                                                >
                                                  客户拒绝
                                                </button>
                                              </>
                                            )}
                                            {(quote.status === "negotiating" ||
                                              quote.status === "rejected") && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  openCustomerQuoteModal(quote)
                                                }
                                                className="h-7 rounded-md bg-sky-700 px-2.5 text-xs font-semibold text-white hover:bg-sky-800"
                                              >
                                                基于本轮重新报价
                                              </button>
                                            )}
                                          </div>
                                        )}
                                    </div>
                                    <div className="mt-3 grid overflow-hidden rounded-lg border border-slate-100 bg-slate-100 sm:grid-cols-4">
                                      <div className="bg-white px-3 py-2">
                                        <div className="text-[10px] text-slate-400">
                                          商品金额
                                        </div>
                                        <div className="mt-0.5 text-xs font-semibold text-slate-700">
                                          {formatFinancialMoney(
                                            quote.currency,
                                            quote.goods_amount,
                                          )}
                                        </div>
                                      </div>
                                      <div className="bg-white px-3 py-2">
                                        <div className="text-[10px] text-slate-400">
                                          报价运费
                                        </div>
                                        <div className="mt-0.5 text-xs font-semibold text-slate-700">
                                          {quote.freight_mode === "quoted"
                                            ? formatFinancialMoney(
                                                quote.currency,
                                                quote.freight_amount,
                                              )
                                            : "不报价"}
                                        </div>
                                      </div>
                                      <div className="bg-white px-3 py-2">
                                        <div className="text-[10px] text-slate-400">
                                          报价合计
                                        </div>
                                        <div className="mt-0.5 text-xs font-semibold text-sky-700">
                                          {formatFinancialMoney(
                                            quote.currency,
                                            quote.total_amount,
                                          )}
                                        </div>
                                      </div>
                                      <div className="bg-white px-3 py-2">
                                        <div className="text-[10px] text-slate-400">
                                          折合人民币
                                        </div>
                                        <div className="mt-0.5 text-xs font-semibold text-rose-700">
                                          {quote.total_amount_cny > 0
                                            ? formatFinancialMoney(
                                                "CNY",
                                                quote.total_amount_cny,
                                              )
                                            : "汇率待补"}
                                        </div>
                                        <div className="mt-0.5 text-[10px] text-slate-400">
                                          1 {quote.currency} ={" "}
                                          {quote.exchange_rate_cny || "-"} CNY
                                        </div>
                                      </div>
                                    </div>
                                    {/* Mobile stacked cards for customer quote items */}
                                    <div className="mt-3 space-y-1.5 md:hidden">
                                      {quote.items.map((item) => (
                                        <div
                                          key={item.order_item_id}
                                          className={`rounded-lg border px-2.5 py-2 text-xs ${
                                            item.declined
                                              ? "border-slate-200 bg-slate-50 text-slate-400"
                                              : "border-slate-200/80 bg-white"
                                          }`}
                                        >
                                          <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0 flex-1">
                                              <span className="break-all font-mono font-semibold text-slate-800">
                                                {itemSKU(item)}
                                              </span>
                                              {item.declined && (
                                                <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                                  客户未采购
                                                </span>
                                              )}
                                              {itemExtraName(item) && (
                                                <div className="mt-0.5 truncate text-[11px] text-slate-400">
                                                  {itemExtraName(item)}
                                                </div>
                                              )}
                                            </div>
                                            <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                                              {formatMoney(quote.currency, item.amount)}
                                            </span>
                                          </div>
                                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 tabular-nums">
                                            <span>
                                              数量 {item.quantity} {item.unit}
                                            </span>
                                            <span>
                                              单价{" "}
                                              {item.unit_price > 0 ? (
                                                <strong className="text-slate-700">
                                                  {formatMoney(quote.currency, item.unit_price)}
                                                </strong>
                                              ) : (
                                                <span className="text-amber-600">未填</span>
                                              )}
                                            </span>
                                            {(item.freight_amount || 0) > 0 && (
                                              <span>
                                                运费 {formatMoney(quote.currency, item.freight_amount || 0)}
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="mt-3 hidden overflow-x-auto rounded-lg border border-slate-100 md:block">
                                      <table className="w-full min-w-[620px] text-xs">
                                        <thead className="bg-slate-50 text-left text-slate-400">
                                          <tr>
                                            <th className="px-3 py-2">产品</th>
                                            <th className="px-3 py-2 text-right">
                                              数量
                                            </th>
                                            <th className="px-3 py-2 text-right">
                                              对客单价
                                            </th>
                                            {quote.items.some(
                                              (item) =>
                                                (item.freight_amount || 0) > 0,
                                            ) && (
                                              <th className="px-3 py-2 text-right">
                                                运费
                                              </th>
                                            )}
                                            <th className="px-3 py-2 text-right">
                                              金额
                                            </th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {quote.items.map((item) => (
                                            <tr
                                              key={item.order_item_id}
                                              className={`border-t border-slate-100 ${item.declined ? "bg-slate-50 text-slate-400" : ""}`}
                                            >
                                              <td className="px-3 py-2">
                                                <span className="font-medium text-slate-700">
                                                  {itemSKU(item)}
                                                </span>
                                                {item.declined && (
                                                  <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                                    客户未采购
                                                  </span>
                                                )}
                                                {itemExtraName(item) && (
                                                  <span className="ml-1 text-slate-400">
                                                    {itemExtraName(item)}
                                                  </span>
                                                )}
                                              </td>
                                              <td className="px-3 py-2 text-right">
                                                {item.quantity} {item.unit}
                                              </td>
                                              <td className="px-3 py-2 text-right">
                                                {item.unit_price > 0 ? (
                                                  formatMoney(
                                                    quote.currency,
                                                    item.unit_price,
                                                  )
                                                ) : (
                                                  <span className="text-amber-600">
                                                    未填
                                                  </span>
                                                )}
                                              </td>
                                              {quote.items.some(
                                                (candidate) =>
                                                  (candidate.freight_amount ||
                                                    0) > 0,
                                              ) && (
                                                <td className="px-3 py-2 text-right">
                                                  {formatMoney(
                                                    quote.currency,
                                                    item.freight_amount || 0,
                                                  )}
                                                </td>
                                              )}
                                              <td className="px-3 py-2 text-right font-medium">
                                                {formatMoney(
                                                  quote.currency,
                                                  item.amount,
                                                )}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                    {(quote.customer_feedback ||
                                      quote.notes) && (
                                      <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                                        {quote.customer_feedback && (
                                          <div className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                                            <span className="font-semibold">
                                              客户反馈：
                                            </span>
                                            {quote.customer_feedback}
                                          </div>
                                        )}
                                        {quote.notes && (
                                          <div className="rounded-md bg-slate-50 px-3 py-2 text-slate-600">
                                            <span className="font-semibold">
                                              内部备注：
                                            </span>
                                            {quote.notes}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {quote.status === "accepted" &&
                                      detailOrder.access
                                        ?.can_view_payment_records && (
                                      <div className="mt-3 rounded-lg border border-emerald-100 bg-white p-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div>
                                            <div className="text-xs font-semibold text-slate-700">
                                              客户付款记录（选填）
                                            </div>
                                            {detailOrder.access
                                              ?.can_view_all_payment_records ? (
                                              <div className="mt-1 text-xs text-slate-500">
                                                状态：
                                                <span className="ml-1 font-semibold text-emerald-700">
                                                  {quote.payment_status ===
                                                  "paid"
                                                    ? "已付款"
                                                    : quote.payment_status ===
                                                        "partial"
                                                      ? "部分付款"
                                                      : "未付款"}
                                                </span>
                                                {quote.paid_amount > 0 &&
                                                  ` · ${quote.payment_currency || quote.currency} ${quote.paid_amount}`}
                                              </div>
                                            ) : (
                                              <div className="mt-1 text-xs text-slate-500">
                                                仅显示本人上传记录
                                              </div>
                                            )}
                                          </div>
                                          {detailOrder.access
                                            ?.can_manage_payment_status && (
                                            <button
                                              type="button"
                                              onClick={() => openPaymentEditor(quote)}
                                              className="h-7 rounded-md border border-emerald-200 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                                            >
                                              登记付款
                                            </button>
                                          )}
                                        </div>
                                        {!detailOrder.access
                                          ?.can_view_all_payment_records && (
                                          <p className="mt-2 text-[11px] text-slate-400">
                                            当前仅显示由你上传的付款凭证。
                                          </p>
                                        )}
                                        <PaymentProofPanel
                                          proofs={quote.payment_proofs || []}
                                          canUpload={Boolean(
                                            detailOrder.access
                                              ?.can_upload_payment_proofs,
                                          )}
                                          uploading={uploadingPaymentProof}
                                          canDelete={Boolean(tradeAccess?.is_admin)}
                                          deletingID={deletingPaymentProofID}
                                          onDelete={deleteCustomerPaymentProof}
                                          onUpload={(files) =>
                                            uploadCustomerPaymentProofs(
                                              quote.id,
                                              files,
                                            )
                                          }
                                        />
                                      </div>
                                    )}
                                  </article>
                                ),
                              )}
                            </div>
                          )}
                        </section>
                      )}
                      {detailViewStage === "purchase" &&
                        detailOrder.access?.can_view_payment_records &&
                        (() => {
                          const acceptedQuote = (
                            detailOrder.customer_quotes || []
                          ).find((quote) => quote.status === "accepted");
                          if (!acceptedQuote) return null;
                          const existingProofs = acceptedQuote.payment_proofs || [];
                          const hasRecordedPayment =
                            existingProofs.length > 0 || (acceptedQuote.paid_amount || 0) > 0;
                          return (
                            <details
                              open={hasRecordedPayment}
                              className="mt-6 rounded-lg border border-slate-200 bg-slate-50/60 p-3"
                            >
                              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-xs font-semibold text-slate-800">
                                    客户付款记录（选填 · 不阻塞采购及后续流转）
                                  </h3>
                                  <span className="text-[11px] text-slate-400">
                                    第 {acceptedQuote.round_no} 轮报价
                                    {detailOrder.access?.can_view_customer_pricing && (
                                      <>
                                        {" · 应收 "}
                                        {formatFinancialMoney(
                                          acceptedQuote.currency,
                                          acceptedQuote.total_amount,
                                        )}
                                      </>
                                    )}
                                  </span>
                                </div>
                                {detailOrder.access?.can_view_all_payment_records ? (
                                  <span
                                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${acceptedQuote.payment_status === "paid" ? "bg-emerald-100 text-emerald-700" : acceptedQuote.payment_status === "partial" ? "bg-amber-100 text-amber-700" : "bg-slate-200/70 text-slate-600"}`}
                                  >
                                    {acceptedQuote.payment_status === "paid"
                                      ? "已付款"
                                      : acceptedQuote.payment_status === "partial"
                                        ? "部分付款"
                                        : "未登记"}
                                    {acceptedQuote.paid_amount > 0 &&
                                      ` · ${acceptedQuote.payment_currency || acceptedQuote.currency} ${acceptedQuote.paid_amount}`}
                                  </span>
                                ) : existingProofs.length > 0 ? (
                                  <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                                    已上传 {existingProofs.length} 份
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-slate-400">展开查看</span>
                                )}
                              </summary>
                              <div className="mt-3 border-t border-slate-200/70 pt-3">
                                {detailOrder.access?.can_manage_payment_status && (
                                  <button
                                    type="button"
                                    onClick={() => openPaymentEditor(acceptedQuote)}
                                    className="h-8 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                                  >
                                    登记付款金额
                                  </button>
                                )}
                                {!detailOrder.access?.can_view_all_payment_records && (
                                  <p className="mt-2 text-[11px] text-slate-500">
                                    当前仅显示你本人上传的存档记录。
                                  </p>
                                )}
                                <PaymentProofPanel
                                  proofs={existingProofs}
                                  canUpload={Boolean(
                                    detailOrder.access?.can_upload_payment_proofs,
                                  )}
                                  uploading={uploadingPaymentProof}
                                  canDelete={Boolean(tradeAccess?.is_admin)}
                                  deletingID={deletingPaymentProofID}
                                  onDelete={deleteCustomerPaymentProof}
                                  onUpload={(files) =>
                                    uploadCustomerPaymentProofs(
                                      acceptedQuote.id,
                                      files,
                                    )
                                  }
                                />
                              </div>
                            </details>
                          );
                        })()}
                      {QUOTE_STAGES.includes(detailViewStage) &&
                        detailOrder.access?.can_view_supplier && (
                        <>
                          <div id="trade-drawer-quotes" className="mt-6 flex scroll-mt-14 items-center justify-between gap-3">
                            <div>
                              <h3 className="text-sm font-semibold">
                                采购报价 / 供应商比价
                              </h3>
                              <p className="mt-0.5 text-xs text-slate-400">
                                报价全阶段支持采购录入、修改或切换供应商采购价，弹窗内可直接查询全部历史采购报价。
                              </p>
                            </div>
                            {detailOrder.access?.can_edit_supplier_quotes &&
                              QUOTE_STAGES.includes(detailOrder.stage) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setQuoteDrafts(
                                      (detailOrder.items || []).map((item) =>
                                        supplierQuoteDraftForItem(
                                          item.id,
                                          settings.pricing_config,
                                          detailOrder.currency || "USD",
                                        ),
                                      ),
                                    );
                                    setEditingSupplierQuoteID(null);
                                    setQuoteModalOpen(true);
                                  }}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3 text-xs font-semibold text-white hover:bg-[#254566]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  录入采购报价
                                </button>
                              )}
                          </div>
                          {(detailOrder.items || []).some(tradeItemUnavailable) && (
                            <div
                              className="mt-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800"
                              data-unavailable-items
                            >
                              <span className="font-semibold">
                                无法报价（不参与对客报价、利润和后续流程）：
                              </span>
                              {(detailOrder.items || [])
                                .filter(tradeItemUnavailable)
                                .map((item) => {
                                  const reason = tradeItemUnavailableReason(item);
                                  return `${item.sku || item.product_name}${reason ? `（${reason}）` : ""}`;
                                })
                                .join("、")}
                            </div>
                          )}
                          {/* Mobile stacked supplier quote cards */}
                          <div className="mt-2 space-y-2 md:hidden">
                            {(detailOrder.supplier_quotes || []).length === 0 ? (
                              <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400">
                                尚未录入供应商报价
                              </div>
                            ) : (
                              (detailOrder.supplier_quotes || []).map((quote) => {
                                const safeLink = safeExternalHttpUrl(quote.supplier_link);
                                const qRound = quote.round_no || 1;
                                const qQuoteCur = (quote.quote_currency || "USD").toUpperCase();
                                const hasMarkupPricing = (quote.quoted_unit_price || 0) > 0;
                                return (
                                  <div
                                    key={quote.id}
                                    className={`rounded-xl border p-3 text-xs ${
                                      quote.is_selected
                                        ? "border-emerald-300 bg-emerald-50/50"
                                        : "border-slate-200 bg-white"
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="break-all font-mono font-semibold text-slate-900">
                                            {itemSKU(quote)}
                                          </span>
                                          <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#2F567E]">
                                            第 {qRound} 轮
                                          </span>
                                          {quote.is_selected && (
                                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                              <Check className="h-2.5 w-2.5" />
                                              已采用
                                            </span>
                                          )}
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-slate-600">
                                          {quote.supplier_website_name && (
                                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                                              {quote.supplier_website_name}
                                            </span>
                                          )}
                                          {safeLink ? (
                                            <a
                                              href={safeLink}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="inline-flex items-center gap-1 font-semibold text-[#2F567E] underline"
                                            >
                                              <span>{quote.supplier_name || "打开商品链接"}</span>
                                              <ExternalLink className="h-3 w-3 shrink-0" />
                                            </a>
                                          ) : (
                                            <span className="font-medium text-slate-800">
                                              {quote.supplier_name || "未填供应商"}
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                      <div className="shrink-0 text-right font-mono">
                                        <div className="font-bold text-slate-900">
                                          {formatMoney(quote.currency, quote.unit_price)}
                                        </div>
                                        {detailOrder.access?.can_view_profit && hasMarkupPricing && (
                                          <div className="mt-0.5 text-[11px] font-bold text-[#2F567E]">
                                            → {formatMoney(qQuoteCur, quote.quoted_unit_price || 0)}
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                      {quote.lead_time_days ? <span>交期 {quote.lead_time_days} 天</span> : null}
                                      {(quote.weight_kg || 0) > 0 ? <span>重量 {quote.weight_kg} kg</span> : null}
                                      {detailOrder.access?.can_view_profit && hasMarkupPricing && (
                                        <span
                                          className={`font-mono font-semibold ${
                                            (quote.profit_total_cny || 0) >= 0
                                              ? "text-emerald-700"
                                              : "text-rose-600"
                                          }`}
                                        >
                                          利润 {(quote.profit_total_cny || 0) >= 0 ? "+" : ""}¥
                                          {(quote.profit_total_cny || 0).toFixed(2)}
                                        </span>
                                      )}
                                    </div>
                                    {quote.notes && (
                                      <div className="mt-1.5 rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                                        {quote.notes}
                                      </div>
                                    )}
                                    {detailOrder.access?.can_edit_supplier_quotes &&
                                      QUOTE_STAGES.includes(detailOrder.stage) && (
                                        <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-100 pt-2">
                                          {!quote.is_selected && (
                                            <button
                                              type="button"
                                              onClick={() => void selectSupplierQuote(quote.id)}
                                              className="h-8 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700"
                                            >
                                              采用
                                            </button>
                                          )}
                                          {detailOrder.access?.can_view_profit && (
                                            <button
                                              type="button"
                                              onClick={() => setRequoteParentQuote(quote)}
                                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-[#2F567E]"
                                            >
                                              <Calculator className="h-3 w-3" />
                                              新一轮/砍价
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            onClick={() => void deleteSupplierQuote(quote.id)}
                                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-500"
                                            aria-label="删除供应商报价"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </div>
                                      )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                          <div className="mt-2 hidden overflow-x-auto rounded-lg border border-slate-200 md:block">
                            <table className="w-full min-w-[1040px] text-sm">
                              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                                <tr>
                                  <th className="px-3 py-2">产品 / 轮次</th>
                                  <th className="px-3 py-2">供应商 & 商品链接</th>
                                  <th className="px-3 py-2 text-right">供应商底价</th>
                                  {detailOrder.access?.can_view_profit && (
                                    <>
                                      <th className="px-3 py-2 text-right">加价 → 对客报价</th>
                                      <th className="px-3 py-2 text-right">实时利润 (CNY)</th>
                                    </>
                                  )}
                                  <th className="px-3 py-2 text-right">交期 / 重量</th>
                                  <th className="px-3 py-2">备注 / 表联动</th>
                                  <th className="px-3 py-2 text-right">操作</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(detailOrder.supplier_quotes || []).length ===
                                0 ? (
                                  <tr>
                                    <td
                                      colSpan={detailOrder.access?.can_view_profit ? 8 : 6}
                                      className="h-24 text-center text-slate-400"
                                    >
                                      尚未录入供应商报价
                                    </td>
                                  </tr>
                                ) : (
                                  (detailOrder.supplier_quotes || []).map(
                                    (quote) => {
                                      const safeLink = safeExternalHttpUrl(quote.supplier_link);
                                      const qRound = quote.round_no || 1;
                                      const qQuoteCur = (quote.quote_currency || "USD").toUpperCase();
                                      const hasMarkupPricing = (quote.quoted_unit_price || 0) > 0;
                                      return (
                                      <tr
                                        key={quote.id}
                                        className={`border-t border-slate-100 ${quote.is_selected ? "bg-emerald-50/70" : ""}`}
                                      >
                                        <td className="px-3 py-2 align-top">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-medium text-slate-900">
                                              {itemSKU(quote)}
                                            </span>
                                            <span className="rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-bold text-[#2F567E]">
                                              第 {qRound} 轮
                                            </span>
                                          </div>
                                          {quote.adjust_mode && quote.adjust_mode !== "initial" && (
                                            <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                                              {tradeQuoteAdjustModeLabel(quote.adjust_mode)}
                                            </div>
                                          )}
                                          {itemExtraName(quote) && (
                                            <div className="text-xs text-slate-400">
                                              {itemExtraName(quote)}
                                            </div>
                                          )}
                                        </td>
                                        <td className="px-3 py-2 align-top">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {quote.supplier_website_name && (
                                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                                                {quote.supplier_website_name}
                                              </span>
                                            )}
                                            {safeLink ? (
                                              <a
                                                href={safeLink}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex max-w-[260px] items-center gap-1 font-semibold text-[#2F567E] hover:underline"
                                                title={`点击打开供应商/商品链接：${safeLink}`}
                                              >
                                                <span className="truncate">{quote.supplier_name || "打开商品链接"}</span>
                                                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                                              </a>
                                            ) : (
                                              <div className="font-medium text-slate-900">
                                                {quote.supplier_name}
                                              </div>
                                            )}
                                          </div>
                                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                                            <span>{quote.supplier_code}</span>
                                            {safeLink && (
                                              <span className="rounded bg-sky-50 px-1 py-0.2 text-[10px] font-medium text-[#2F567E]">
                                                可直达商品链接
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                        <td className="px-3 py-2 text-right align-top font-mono font-medium">
                                          <div>
                                            {formatMoney(
                                              quote.currency,
                                              quote.unit_price,
                                            )}
                                          </div>
                                          {(quote.moq || 0) > 0 && (
                                            <div className="text-[11px] text-slate-400">
                                              MOQ {quote.moq}
                                            </div>
                                          )}
                                        </td>
                                        {detailOrder.access?.can_view_profit && (
                                          <>
                                            <td className="px-3 py-2 text-right align-top font-mono">
                                              {hasMarkupPricing ? (
                                                <>
                                                  <div className="font-bold text-[#2F567E]">
                                                    {formatMoney(qQuoteCur, quote.quoted_unit_price || 0)}
                                                  </div>
                                                  <div className="mt-0.5 text-[11px] text-slate-500">
                                                    +{Number((quote.markup_percent || 0).toFixed(2))}%
                                                    {qQuoteCur !== "CNY" && (quote.exchange_rate || 0) > 0
                                                      ? ` · 汇率 ${quote.exchange_rate}`
                                                      : ""}
                                                  </div>
                                                </>
                                              ) : (
                                                <span className="text-xs text-slate-400">未加价</span>
                                              )}
                                            </td>
                                            <td className="px-3 py-2 text-right align-top font-mono">
                                              {hasMarkupPricing ? (
                                                <>
                                                  <div
                                                    className={`font-bold ${
                                                      (quote.profit_total_cny || 0) >= 0
                                                        ? "text-emerald-700"
                                                        : "text-rose-600"
                                                    }`}
                                                  >
                                                    {(quote.profit_total_cny || 0) >= 0 ? "+" : ""}
                                                    ¥{(quote.profit_total_cny || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                  </div>
                                                  <div className="mt-0.5 text-[11px] text-slate-500">
                                                    单件 ¥{(quote.profit_unit_cny || 0).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                  </div>
                                                </>
                                              ) : (
                                                <span className="text-xs text-slate-400">-</span>
                                              )}
                                            </td>
                                          </>
                                        )}
                                        <td className="px-3 py-2 text-right align-top">
                                          <div className="font-medium text-slate-800">
                                            {quote.lead_time_days
                                              ? `${quote.lead_time_days} 天`
                                              : "-"}
                                          </div>
                                          {(quote.weight_kg || 0) > 0 && (
                                            <div className="mt-0.5 text-[11px] text-slate-500">
                                              {quote.weight_kg} kg
                                            </div>
                                          )}
                                          {quote.valid_until && (
                                            <div className="mt-0.5 text-[10px] text-slate-400">
                                              至 {formatDate(quote.valid_until)}
                                            </div>
                                          )}
                                        </td>
                                        <td className="max-w-52 px-3 py-2 align-top text-xs text-slate-500">
                                          <div className="truncate" title={quote.notes || ""}>
                                            {quote.notes || "-"}
                                          </div>
                                          {(quote.sheet_synced_row || 0) > 0 && (
                                            <div className="mt-1 inline-flex items-center gap-1 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                                              <FileSpreadsheet className="h-2.5 w-2.5" />
                                              已自增写入报价表第 {quote.sheet_synced_row} 行
                                            </div>
                                          )}
                                        </td>
                                        <td className="px-3 py-2 text-right align-top">
                                          {detailOrder.access?.can_edit_supplier_quotes &&
                                          QUOTE_STAGES.includes(detailOrder.stage) ? (
                                            <div className="flex flex-wrap items-center justify-end gap-1">
                                              {quote.is_selected ? (
                                                <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                                  <Check className="h-3 w-3" />
                                                  已采用
                                                </span>
                                              ) : (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    void selectSupplierQuote(
                                                      quote.id,
                                                    )
                                                  }
                                                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-xs font-semibold hover:bg-slate-50"
                                                >
                                                  采用
                                                </button>
                                              )}
                                              {detailOrder.access?.can_view_profit && (
                                                <button
                                                  type="button"
                                                  onClick={() => setRequoteParentQuote(quote)}
                                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 text-[11px] font-semibold text-[#2F567E] hover:bg-sky-100"
                                                  title="按 4 种砍价/调利润方案发起新一轮报价，并自动自增写入报价表"
                                                >
                                                  <Calculator className="h-3 w-3" />
                                                  新一轮/砍价
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                title="编辑当前条供应商报价（不改历史报价表）"
                                                onClick={() => {
                                                  const qCur = (quote.quote_currency || detailOrder.currency || "USD").toUpperCase();
                                                  const qRate =
                                                    (quote.exchange_rate || 0) > 0
                                                      ? quote.exchange_rate!
                                                      : resolveMonthlyExchangeRate(settings.pricing_config, qCur);
                                                  setQuoteDrafts([
                                                    {
                                                      order_item_id:
                                                        quote.order_item_id,
                                                      supplier_id:
                                                        quote.supplier_id || 0,
                                                      supplier_name: "",
                                                      supplier_website_name: quote.supplier_website_name || "",
                                                      supplier_link: quote.supplier_link || "",
                                                      currency: quote.currency,
                                                      unit_price: String(
                                                        quote.unit_price,
                                                      ),
                                                      quote_currency: qCur,
                                                      exchange_rate: String(qRate),
                                                      markup_percent: String(
                                                        quote.markup_percent ?? (settings.pricing_config?.default_markup_percent ?? 15),
                                                      ),
                                                      quoted_unit_price: quote.quoted_unit_price
                                                        ? String(quote.quoted_unit_price)
                                                        : "",
                                                      weight_kg: quote.weight_kg
                                                        ? String(quote.weight_kg)
                                                        : "",
                                                      moq: quote.moq ? String(quote.moq) : "",
                                                      lead_time_days: String(
                                                        quote.lead_time_days || 3,
                                                      ),
                                                      valid_until:
                                                        quote.valid_until?.slice(
                                                          0,
                                                          10,
                                                        ) ||
                                                        new Date()
                                                          .toISOString()
                                                          .slice(0, 10),
                                                      notes: quote.notes,
                                                    },
                                                  ]);
                                                  setEditingSupplierQuoteID(
                                                    quote.id,
                                                  );
                                                  setQuoteModalOpen(true);
                                                }}
                                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                                              >
                                                <Pencil className="h-3.5 w-3.5" />
                                              </button>
                                              <button
                                                type="button"
                                                title="删除 ERP 报价记录（不删除关联报价表历史行）"
                                                onClick={() =>
                                                  void deleteSupplierQuote(
                                                    quote.id,
                                                  )
                                                }
                                                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-rose-500 hover:bg-rose-50"
                                              >
                                                <Trash2 className="h-3.5 w-3.5" />
                                              </button>
                                            </div>
                                          ) : quote.is_selected ? (
                                            <span className="text-xs font-semibold text-emerald-700">
                                              已采用
                                            </span>
                                          ) : (
                                            <span className="text-xs text-slate-400">
                                              待负责岗位处理
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                      );
                                    },
                                  )
                                )}
                              </tbody>
                            </table>
                          </div>
                        </>
                      )}
                      {detailViewStage === "packing" &&
                        detailOrder.access?.can_view_packing && (
                          <section id="trade-drawer-packing" className="mt-6 scroll-mt-14">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div>
                                <h3 className="text-sm font-semibold">
                                  装箱组合与抛重
                                </h3>
                                <p className="mt-0.5 text-xs text-slate-400">
                                  同一箱组内可混装多个 SKU；在此统一记录尺寸、实重、抛重与计费重，无需在上方逐行重复填写。
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                {(detailOrder.packing_groups || []).length > 0 && (() => {
                                  const groups = detailOrder.packing_groups || [];
                                  const totalBoxes = groups.reduce((s, g) => s + (g.copies || 1), 0);
                                  const totalActual = groups.reduce((s, g) => s + (g.weight_kg || 0) * (g.copies || 1), 0);
                                  const totalVol = groups.reduce((s, g) => s + (g.volumetric_weight_kg || 0) * (g.copies || 1), 0);
                                  const totalChargeable = groups.reduce(
                                    (s, g) => s + Math.max(g.weight_kg || 0, g.volumetric_weight_kg || 0) * (g.copies || 1),
                                    0,
                                  );
                                  return (
                                    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/90 px-2.5 py-1 text-[11px] tabular-nums">
                                      <span className="font-semibold text-slate-700">共 {totalBoxes} 箱</span>
                                      <span className="text-slate-300">|</span>
                                      <span className="text-slate-600">实重 {totalActual.toFixed(2)} kg</span>
                                      <span className="text-orange-600">抛重 {totalVol.toFixed(2)} kg</span>
                                      <span className="font-bold text-[#2F567E]">计费重 {totalChargeable.toFixed(2)} kg</span>
                                    </div>
                                  );
                                })()}
                                {detailOrder.can_operate_stage &&
                                  detailOrder.stage === "packing" && (
                                    <button
                                      type="button"
                                      onClick={() => setPackingGroupsOpen(true)}
                                      {...((detailOrder.packing_groups || []).length === 0
                                        ? requiredFieldDataAttrs(stageErrorHighlight, true)
                                        : {})}
                                      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold shadow-2xs transition ${
                                        (detailOrder.packing_groups || []).length === 0
                                          ? "border border-rose-500 bg-rose-600 text-white hover:bg-rose-700"
                                          : "bg-[#2F567E] text-white hover:bg-[#254668]"
                                      }`}
                                    >
                                      <Boxes className="h-3.5 w-3.5" />
                                      {(detailOrder.packing_groups || []).length === 0
                                        ? "必填：配置装箱组合"
                                        : "编辑装箱组合"}
                                    </button>
                                  )}
                              </div>
                            </div>
                            {(detailOrder.packing_groups || []).length === 0 ? (
                              <div
                                className={`mt-3 rounded-lg border border-dashed py-10 text-center text-sm ${
                                  detailOrder.can_operate_stage && detailOrder.stage === "packing"
                                    ? "border-rose-400 bg-rose-50/30 text-rose-700"
                                    : "border-slate-200 text-slate-400"
                                }`}
                              >
                                {detailOrder.can_operate_stage && detailOrder.stage === "packing"
                                  ? "尚未配置装箱组合（必填），请点击上方「配置装箱组合」录入箱规、实重与装入产品"
                                  : "尚未配置装箱组合"}
                              </div>
                            ) : (
                              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                                {(detailOrder.packing_groups || []).map(
                                  (group) => {
                                    const chargeableKg = Math.max(group.weight_kg || 0, group.volumetric_weight_kg || 0);
                                    return (
                                    <article
                                      key={group.id}
                                      className="rounded-lg border border-slate-200 bg-white p-3"
                                    >
                                      <div className="flex items-start justify-between gap-3">
                                        <div>
                                          <div className="text-sm font-semibold text-slate-800">
                                            箱组 {group.group_no} · {group.copies} 箱
                                          </div>
                                          <div className="mt-1 text-xs text-slate-400">
                                            {group.length_cm} × {group.width_cm} × {group.height_cm} cm
                                          </div>
                                        </div>
                                        <div className="text-right text-xs tabular-nums">
                                          <div className="font-semibold text-slate-700">
                                            实重 {group.weight_kg} kg
                                          </div>
                                          <div className="mt-0.5 text-orange-600">
                                            抛重 {group.volumetric_weight_kg.toFixed(2)} kg
                                          </div>
                                          <div className="mt-0.5 font-bold text-[#2F567E]">
                                            计费重 {chargeableKg.toFixed(2)} kg
                                          </div>
                                        </div>
                                      </div>
                                      <div className="mt-3 space-y-1 border-t border-slate-100 pt-2">
                                        {(group.items || []).map((item) => (
                                          <div
                                            key={item.order_item_id}
                                            className="flex items-center justify-between gap-3 text-xs"
                                          >
                                            <span className="min-w-0 truncate text-slate-600">
                                              {item.line_no}. {itemSKU(item)}
                                            </span>
                                            <span className="shrink-0 font-semibold tabular-nums text-slate-800">
                                              每箱 {item.quantity}
                                            </span>
                                          </div>
                                        ))}
                                      </div>
                                      {group.notes && (
                                        <div className="mt-2 rounded-md bg-slate-50 px-2 py-1.5 text-xs text-slate-500">
                                          {group.notes}
                                        </div>
                                      )}
                                    </article>
                                    );
                                  },
                                )}
                              </div>
                            )}
                          </section>
                        )}
                      {showPhotos && (detailViewStage==="receiving" || detailViewStage==="packing" || detailViewStage==="forwarder" || detailViewStage==="inspection" || detailViewStage==="shipment" || detailViewStage==="completed") && (
                          <PackingPhotoUploadCard
                            mode={detailViewStage === "completed" ? "packing" : detailViewStage}
                            orderNo={detailOrder.order_no}
                            photos={detailOrder.inspection_photos || []}
                            items={detailOrder.items || []}
                            canUpload={Boolean(
                              detailOrder.stage !== "cancelled" &&
                                (tradeAccess?.is_admin ||
                                  detailOrder.owner_id === profile?.id ||
                                  detailOrder.access?.can_manage_inspection_photos ||
                                  (detailOrder.can_operate_stage &&
                                    (detailOrder.stage === "inspection" ||
                                      detailOrder.stage === "packing" ||
                                      detailOrder.stage === "forwarder" ||
                                      detailOrder.stage === "receiving" ||
                                      detailOrder.stage === "shipment"))),
                            )}
                            uploading={uploadingInspection}
                            onDirectUpload={uploadInspectionFiles}
                            onOpenCameraSheet={(itemID, photoCategory) =>
                              setPhotoSheet({ kind: "inspection", itemID, photoCategory })
                            }
                            onOpenGalleryPicker={(itemID, noteText, photoCategory) =>
                              void openInspectionGalleryPicker(itemID, noteText, photoCategory)
                            }
                            onPreviewPhoto={(photo) =>
                              setImageViewer({
                                kind: "inspection",
                                key: `inspection-${photo.id}`,
                              })
                            }
                            onSavePackingPhotoIDs={saveDetailPackingPhotoIDs}
                          />
                        )}
                      {(QUOTE_STAGES.includes(detailOrder.stage) ||
                        (detailOrder.followup_count || 0) > 0) &&
                        detailOrder.access?.can_view_customer && (
                        <div className="mt-6">
                          <TradeQuoteFollowupPanel
                            key={detailOrder.id}
                            order={detailOrder}
                            currentUserID={profile?.id}
                            isAdminOrManager={canManageTradeAll}
                            readOnly={readOnlyImpersonation}
                            onUpdated={(updated) => {
                              setDetailOrder(updated);
                              patchOrderInList(updated);
                              setNotice("跟进记录已更新。");
                            }}
                            onOpenConvert={() => setConvertModalOrder(detailOrder)}
                            onError={setError}
                          />
                        </div>
                      )}
                      <div id="trade-drawer-flow" className="scroll-mt-14">
                      {!readOnlyImpersonation &&
                        detailViewStage === detailOrder.stage &&
                        detailOrder.can_operate_stage &&
                        (detailOrder.can_return ||
                          nextStage(detailOrder)) && (
                          <StageFlowActions
                            positionName={
                              detailOrder.required_position_name ||
                              "业务负责人"
                            }
                            currentStageLabel={
                              stageDefinition(detailOrder.stage, detailOrder)
                                ?.label
                            }
                            blockers={blockers}
                            onJumpToBlocker={goToTask}
                            note={advanceNote}
                            flowing={flowing || stagePending}
                            returnLabel={
                              previousStage(detailOrder)
                                ? stageDefinition(
                                    previousStage(detailOrder)!,
                                    detailOrder,
                                  )?.label
                                : undefined
                            }
                            returnTargetHint={(() => {
                              const prev = previousStage(detailOrder);
                              if (!prev) return undefined;
                              if (prev === "inquiry") {
                                return detailOrder.owner_name
                                  ? `${formatUserDisplayName(detailOrder.owner_name)}（业务员）`
                                  : "业务员（订单负责人）";
                              }
                              const matchedPositions =
                                prev === "supplier_quote"
                                  ? positions.filter(
                                      (p) =>
                                        p.enabled &&
                                        (p.stage === "supplier_quote" ||
                                          p.stage === "purchase"),
                                    )
                                  : positions.filter(
                                      (p) => p.enabled && p.stage === prev,
                                    );
                              const memberNames = Array.from(
                                new Set(
                                  matchedPositions.flatMap((p) =>
                                    (p.members || [])
                                      .map((m) => formatUserDisplayName(m.username))
                                      .filter(Boolean),
                                  ),
                                ),
                              );
                              const posLabel =
                                matchedPositions[0]?.name ||
                                stageDefinition(prev, detailOrder)?.label ||
                                "";
                              if (memberNames.length > 0) {
                                return posLabel
                                  ? `${memberNames.join("、")}（${posLabel}）`
                                  : memberNames.join("、");
                              }
                              return detailOrder.owner_name
                                ? `${formatUserDisplayName(detailOrder.owner_name)}${posLabel ? `（${posLabel}）` : ""}`
                                : posLabel || undefined;
                            })()}
                            advanceLabel={
                              nextStage(detailOrder)
                                ? stageDefinition(
                                    nextStage(detailOrder)!,
                                    detailOrder,
                                  )?.label
                                : undefined
                            }
                            showRework={
                              Boolean(modules.purchase) &&
                              [
                                "receiving",
                                "inspection",
                                "packing",
                                "forwarder",
                                "shipment",
                                "completed",
                              ].includes(detailOrder.stage) &&
                              (detailOrder.stage !== "completed" ||
                                Boolean(tradeAccess?.is_admin))
                            }
                            onNoteChange={setAdvanceNote}
                            onReturn={
                              detailOrder.can_return &&
                              previousStage(detailOrder)
                                ? (reason) =>
                                    void flowOrder(
                                      previousStage(detailOrder)!,
                                      reason,
                                    )
                                : undefined
                            }
                            onAdvance={
                              nextStage(detailOrder)
                                ? () =>
                                    void flowOrder(nextStage(detailOrder)!)
                                : undefined
                            }
                            onRework={() => {
                              setReturnToPurchaseReason("");
                              setReturnToPurchaseOpen(true);
                            }}
                          />
                        )}
                      </div>
                      <details><summary className="mt-4 cursor-pointer text-sm text-slate-500">查看历史记录</summary>
                      <div id="trade-drawer-timeline" className="mt-6 flex scroll-mt-14 items-center justify-between gap-3">
                        <div>
                          <h3 className="text-sm font-semibold">
                            {detailOrder.access?.can_view_timeline
                              ? "流程时间线"
                              : "当前任务记录"}
                          </h3>
                          <p className="mt-0.5 text-xs text-slate-400">
                            共 {detailOrder.events?.length || 0} 条流程记录
                          </p>
                        </div>
                        {(detailOrder.events?.length || 0) > 4 && (
                          <button
                            type="button"
                            onClick={() =>
                              setTimelineExpanded((current) => !current)
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            {timelineExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            {timelineExpanded ? "收起" : "展开全部"}
                          </button>
                        )}
                      </div>
                      <div className="mt-3 space-y-0">
                        {visibleTimelineEvents.map((event, index) => {
                          const stage = stageDefinition(event.to_stage);
                          const Icon = stage?.icon || Check;
                          const returned =
                            event.from_stage &&
                            STAGES.findIndex(
                              (item) => item.key === event.to_stage,
                            ) <
                              STAGES.findIndex(
                                (item) => item.key === event.from_stage,
                              );
                          return (
                            <div
                              key={event.id}
                              className="relative flex gap-3 pb-5"
                            >
                              <div
                                className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${stage?.background || "bg-slate-100"} ${stage?.color || "text-slate-600"}`}
                              >
                                {returned ? (
                                  <ChevronLeft className="h-4 w-4" />
                                ) : (
                                  <Icon className="h-4 w-4" />
                                )}
                              </div>
                              {index < visibleTimelineEvents.length - 1 && (
                                <div className="absolute bottom-0 left-[15px] top-8 w-px bg-slate-200" />
                              )}
                              <div className="min-w-0 flex-1 pt-0.5">
                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-sm font-semibold">
                                    {returned ? "退回" : "进入"}
                                    {stage?.label || event.to_stage}阶段
                                  </span>
                                  <span className="shrink-0 text-[11px] text-slate-400">
                                    {new Date(event.created_at).toLocaleString(
                                      "zh-CN",
                                    )}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs leading-5 text-slate-500">
                                  {event.note || "阶段状态已更新"}
                                  {event.note &&
                                    ` · ${formatUserDisplayName(event.actor_name) || "系统"}`}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      </details>
                    </div>
                  </>
                )}
              </div>
              {detailHydrated &&
                detailOrder &&
                !detailLoading &&
                !readOnlyImpersonation &&
                detailOrder.can_operate_stage &&
                nextStage(detailOrder) && (
                <div className="flex shrink-0 items-center gap-2 border-t border-slate-200 bg-white px-3 py-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] md:hidden">
                  <button type="button" className="h-11 shrink-0 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 active:bg-slate-50" onClick={()=>{setDetailViewStage(safeDetailViewStage(detailOrder.stage));detailDrawerScrollRef.current?.scrollTo({top:0})}}>当前 · {stageDefinition(detailOrder.stage, detailOrder)?.shortLabel}</button>
                  <button type="button" disabled={flowing||savingStage||uploadingInspection} className="h-11 min-w-0 flex-1 truncate rounded-lg bg-[#2F567E] px-3 text-sm font-semibold text-white active:bg-[#254668] disabled:opacity-50"
                    onClick={()=>{
                      if(detailViewStage!==detailOrder.stage){setDetailViewStage(safeDetailViewStage(detailOrder.stage));detailDrawerScrollRef.current?.scrollTo({top:0});return}
                      if(blockers.length){goToTask(blockers[0]);return}
                      void flowOrder(nextStage(detailOrder)!);
                    }}>
                    {detailViewStage!==detailOrder.stage ? "回到当前环节" : savingStage ? "保存中…" : parcelDirty ? "去保存包裹" : forwarderDirty ? (isDomesticOrder(detailOrder) ? "去保存国内发货" : "去保存货代资料") : blockers.length ? `去补充 · 还差 ${blockers.length} 项` : flowing?"交接中…":"推进到"+stageDefinition(nextStage(detailOrder)!, detailOrder)?.shortLabel}
                  </button>
                </div>
              )}
            </aside>
          </div>
        )}

        {/* Mobile Filter & Tools Bottom Sheet */}
        {mobileFilterOpen && (
          <div
            className="fixed inset-0 z-[105] flex items-end bg-slate-950/45 backdrop-blur-[1px] md:hidden"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setMobileFilterOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-label="筛选与快捷工具"
              className="flex max-h-[84dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-slate-200" />
              <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3">
                <h3 className="text-base font-semibold text-slate-900">
                  筛选与快捷工具
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={clearAllActiveFilters}
                    className="rounded-lg px-2.5 py-1 text-xs font-semibold text-[#2F567E]"
                  >
                    重置全部
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileFilterOpen(false)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400"
                    aria-label="关闭筛选"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
                {activeView === "orders" && (
                  <>
                    <div className="grid grid-cols-1 gap-3">
                      {tradeAccess?.can_view_all_orders && (
                        <div>
                          <div className="mb-1.5 text-xs font-semibold text-slate-500">
                            按业务员筛选
                          </div>
                          <SelectDropdown
                            value={ownerFilter === "all" ? "all" : String(ownerFilter)}
                            onChange={(next) => {
                              setOwnerFilter(next === "all" ? "all" : Number(next));
                              setShowOnlyMine(false);
                            }}
                            ariaLabel="按业务员筛选"
                            title="选择业务员"
                            icon={<UserRound className="h-4 w-4" />}
                            activeHighlight={ownerFilter !== "all"}
                            className="h-11 w-full"
                            options={[
                              { value: "all", label: "全部业务员" },
                              ...orderOwners.map((owner) => ({
                                value: String(owner.id),
                                label: formatUserDisplayName(owner.name) || `用户 #${owner.id}`,
                              })),
                            ]}
                          />
                        </div>
                      )}
                      <div>
                        <div className="mb-1.5 text-xs font-semibold text-slate-500">
                          按客户筛选
                        </div>
                        <SelectDropdown
                          value={customerFilter === "all" ? "all" : String(customerFilter)}
                          onChange={(next) =>
                            setCustomerFilter(next === "all" ? "all" : Number(next))
                          }
                          ariaLabel="按客户筛选"
                          title="选择客户"
                          icon={<Users className="h-4 w-4" />}
                          activeHighlight={customerFilter !== "all"}
                          searchable
                          searchPlaceholder="搜索客户名称或编号..."
                          className="h-11 w-full"
                          options={[
                            { value: "all", label: "全部客户", badge: `${customers.length}` },
                            ...(() => {
                              const dupKeys = collectDuplicateCustomerNameKeys(customers);
                              return customers.map((customer) => {
                                const displayName = cleanDisplayText(customer.name) || customer.customer_code;
                                const hasDuplicateName = dupKeys.has(normalizeDisplayKey(displayName));
                                return {
                                  value: String(customer.id),
                                  label: displayName,
                                  description: formatCustomerSubtitle(customer, { hasDuplicateName }),
                                  badge:
                                    customer.order_count > 0
                                      ? `${customer.order_count} 单`
                                      : undefined,
                                };
                              });
                            })(),
                          ]}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 text-xs font-semibold text-slate-500">
                        到货齐套进度
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            ["all", "全部"],
                            ["incomplete", `未到齐 (${receivingStageStats.incomplete})`],
                            ["complete", `已到齐 (${receivingStageStats.complete})`],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => {
                              if (key !== "all") setStageFilter("receiving");
                              setReceivingSubFilter(key);
                            }}
                            className={`flex h-9 items-center justify-center rounded-xl border px-2 text-xs font-semibold transition ${
                              receivingSubFilter === key && (key === "all" || stageFilter === "receiving")
                                ? "border-[#2F567E] bg-[#2F567E] text-white"
                                : "border-slate-200 bg-white text-slate-600"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {completedProfitStats.total > 0 && (
                      <div>
                        <div className="mb-2 text-xs font-semibold text-slate-500">
                          已完成订单利润补全
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {(
                            [
                              ["all", "全部"],
                              ["incomplete", `待补全 (${completedProfitStats.incomplete})`],
                              ["complete", `已齐全 (${completedProfitStats.complete})`],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              onClick={() => {
                                if (key !== "all") setStageFilter("completed");
                                setCompletedSubFilter(key);
                              }}
                              className={`flex h-9 items-center justify-center rounded-xl border px-2 text-xs font-semibold transition ${
                                completedSubFilter === key && (key === "all" || stageFilter === "completed")
                                  ? key === "incomplete"
                                    ? "border-amber-600 bg-amber-600 text-white"
                                    : "border-[#2F567E] bg-[#2F567E] text-white"
                                  : "border-slate-200 bg-white text-slate-600"
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="mb-2 text-xs font-semibold text-slate-500">
                        快捷状态视图
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            ["all", "全部状态", orders.length],
                            ["actionable", "待我处理", quickFilterCounts.actionable],
                            ["urgent", "加急 / 高优", quickFilterCounts.urgent],
                            ["ordoro_linked", "已联 Ordoro", quickFilterCounts.ordoroLinked],
                            ["ordoro_unlinked", "未联 Ordoro", quickFilterCounts.ordoroUnlinked],
                            ["missing_rate", "缺结汇汇率", quickFilterCounts.missingRate],
                          ] as Array<[OrderQuickFilter, string, number]>
                        ).map(([id, label, count]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setOrderQuickFilter(id)}
                            className={`flex h-10 items-center justify-between rounded-xl border px-3 text-xs font-semibold transition ${
                              orderQuickFilter === id
                                ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                                : "border-slate-200 text-slate-600"
                            }`}
                          >
                            <span>{label}</span>
                            <span className="font-mono text-[11px] opacity-80">
                              {count}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <div className="mb-2 text-xs font-semibold text-slate-500">
                    负责范围
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowOnlyMine((current) => !current);
                      setOwnerFilter("all");
                    }}
                    className={`flex h-11 w-full items-center justify-between rounded-xl border px-3.5 text-sm font-medium transition ${
                      showOnlyMine
                        ? "border-[#2F567E] bg-[#2F567E]/10 text-[#2F567E]"
                        : "border-slate-200 text-slate-700"
                    }`}
                  >
                    <span>仅显示由我负责的数据</span>
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full ${
                        showOnlyMine
                          ? "bg-[#2F567E] text-white"
                          : "border border-slate-300 bg-white"
                      }`}
                    >
                      {showOnlyMine && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                </div>

                {activeView === "orders" && (
                  <div>
                    <div className="mb-2 text-xs font-semibold text-slate-500">
                      快捷工具
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const allExpanded =
                            filteredOrders.length > 0 &&
                            filteredOrders.every((o) => expandedOrderIdSet.has(o.id));
                          startTransition(() => {
                            setExpandedOrderIds(
                              allExpanded ? [] : filteredOrders.map((o) => o.id),
                            );
                          });
                          setMobileFilterOpen(false);
                        }}
                        className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        <Boxes className="h-3.5 w-3.5 text-[#2F567E]" />
                        {filteredOrders.length > 0 &&
                        filteredOrders.every((o) => expandedOrderIdSet.has(o.id))
                          ? "收起全部型号"
                          : "展开全部型号"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileFilterOpen(false);
                          const monthDesc =
                            orderMonth === "all"
                              ? "全部账期"
                              : formatSettlementMonth(orderMonth);
                          window.dispatchEvent(
                            new CustomEvent("yaerp:ai-compose", {
                              detail: {
                                prompt: `请帮我分析外贸 ERP ${monthDesc} 的订单进度与待处理项。`,
                                autoSend: false,
                              },
                            }),
                          );
                        }}
                        className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 text-xs font-semibold text-[#2F567E]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        AI 订单分析
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileFilterOpen(false);
                          exportOrdersCsv(filteredOrders, `trade-orders-${orderMonth}`);
                        }}
                        className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                      >
                        <Download className="h-3.5 w-3.5 text-emerald-600" />
                        导出 CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileFilterOpen(false);
                          openCustomerModal("manual");
                        }}
                        className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                      >
                        <UserPlus className="h-3.5 w-3.5 text-[#2F567E]" />
                        录入客户
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="shrink-0 border-t border-slate-100 px-4 pt-3">
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen(false)}
                  className="h-11 w-full rounded-xl bg-[#2F567E] text-sm font-semibold text-white active:scale-[0.99]"
                >
                  查看{" "}
                  {activeView === "orders"
                    ? `${filteredOrders.length} 条业务单`
                    : activeView === "customers"
                      ? `${filteredCustomers.length} 位客户`
                      : `${filteredSuppliers.length} 家供应商`}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mobile / APK Compact Import & Tools Bottom Sheet */}
        {mobileToolsSheetOpen && (
          <div
            className="fixed inset-0 z-[106] flex items-end bg-slate-950/45 backdrop-blur-[1px] md:hidden"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setMobileToolsSheetOpen(null);
            }}
          >
            <div
              role="dialog"
              aria-label={mobileToolsSheetOpen === "import" ? "导入订单" : "外贸工具与设置"}
              className="flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-2xl"
            >
              <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-slate-200" />
              <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-4 py-3">
                <h3 className="text-sm font-bold text-slate-900">
                  {mobileToolsSheetOpen === "import" ? "选择订单导入方式" : "外贸工具与设置"}
                </h3>
                <button
                  type="button"
                  onClick={() => setMobileToolsSheetOpen(null)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400"
                  aria-label="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-3">
                {mobileToolsSheetOpen === "import" ? (
                  <>
                    {ordoroConfigured ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          setOrdoroImportOpen(true);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-left active:bg-slate-100"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2F567E]/10 text-[#2F567E]">
                          <CloudDownload className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-900">从 Ordoro 同步导入</span>
                          <span className="block text-xs text-slate-500">自动识别已导入订单与运单号</span>
                        </span>
                      </button>
                    ) : adminMode ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          setSettingsTab("ordoro");
                          setSettingsOpen(true);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-left active:bg-slate-100"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-200/70 text-slate-600">
                          <CloudDownload className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-800">配置 Ordoro API 密钥</span>
                          <span className="block text-xs text-slate-500">开通 Ordoro 一键导入与自动同步</span>
                        </span>
                      </button>
                    ) : null}
                    {(ordoroConfigured || adminMode) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          setOrdoroAutoSyncOpen(true);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-left active:bg-slate-100"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-[#2F567E]">
                          <RefreshCw className="h-4 w-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-900">Ordoro 自动定时同步</span>
                          <span className="block text-xs text-slate-500">自动导入已付款订单与回写运单</span>
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMobileToolsSheetOpen(null);
                        setFreightPasteOpen(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-left active:bg-slate-100"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                        <Truck className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900">粘贴匹配货代运费</span>
                        <span className="block text-xs text-slate-500">免上传表格 · 复制型号/整行自动同步</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileToolsSheetOpen(null);
                        setSheetImportOpen(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-left active:bg-slate-100"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                        <FileSpreadsheet className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900">导入月度 Excel 订单表</span>
                        <span className="block text-xs text-slate-500">批量解析订单金额、地址与打包图</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileToolsSheetOpen(null);
                        void openAIImport();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3 text-left active:bg-slate-100"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-[#2F567E]">
                        <Sparkles className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-slate-900">AI 合同导入</span>
                        <span className="block text-xs text-slate-500">图片、Excel 工作表或粘贴文本</span>
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    {(modules.quotation || activeView === "quotes") && tradeAccess?.can_create_orders && !readOnlyImpersonation && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          openOrderModal();
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                      >
                        <Plus className="h-4 w-4 shrink-0 text-[#2F567E]" />
                        <span>新建客户报价</span>
                      </button>
                    )}
                    {canSyncFreightPaste && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          setFreightPasteOpen(true);
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-teal-800 active:bg-teal-50"
                      >
                        <Truck className="h-4 w-4 shrink-0 text-teal-600" />
                        <span>粘贴同步货代运费</span>
                      </button>
                    )}
                    {tradeAccess?.can_create_customers && !readOnlyImpersonation && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          openCustomerModal("manual");
                        }}
                        className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                      >
                        <UserPlus className="h-4 w-4 shrink-0 text-[#2F567E]" />
                        <span>录入新客户</span>
                      </button>
                    )}
                    {(adminMode || canManageTradeAll) && (
                      <button
                        type="button"
                        onClick={() => {
                          setMobileToolsSheetOpen(null);
                          setSettingsTab("pricing");
                          setSettingsOpen(true);
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                      >
                        <span className="flex items-center gap-3">
                          <Calculator className="h-4 w-4 shrink-0 text-[#2F567E]" />
                          <span>本月汇率与报价策略</span>
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#2F567E]">
                          $1=¥{resolveMonthlyExchangeRate(settings.pricing_config, "USD", currentYearMonth())}
                        </span>
                      </button>
                    )}
                    {adminMode && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileToolsSheetOpen(null);
                            setSettingsOpen(true);
                          }}
                          className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                        >
                          <Settings className="h-4 w-4 shrink-0 text-[#2F567E]" />
                          <span>流程模块、职位与权限设置</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileToolsSheetOpen(null);
                            setQuoteSheetBindingsOpen(true);
                          }}
                          className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                        >
                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-[#2F567E]" />
                          <span>关联历史报价表</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileToolsSheetOpen(null);
                            setTrackingSettingsOpen(true);
                          }}
                          className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                        >
                          <Truck className="h-4 w-4 shrink-0 text-[#2F567E]" />
                          <span>物流跟踪 API 接口设置</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setMobileToolsSheetOpen(null);
                        setGuideInitialRole(undefined);
                        setGuideOpen(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                    >
                      <Compass className="h-4 w-4 shrink-0 text-[#2F567E]" />
                      <span>分岗位实景操作引导</span>
                    </button>
                    <Link
                      href="/trade/guide"
                      onClick={() => setMobileToolsSheetOpen(null)}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 text-left text-sm font-medium text-slate-800 active:bg-slate-100"
                    >
                      <BookOpen className="h-4 w-4 shrink-0 text-slate-500" />
                      <span>外贸 ERP 完整岗位手册</span>
                    </Link>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {piModalOpen && detailOrder && piDraft && selectedPIQuote && (
          <div
            data-movable-dialog className="fixed inset-0 z-[92] flex items-end justify-center bg-slate-950/55 p-0 lg:items-center lg:p-4"
            onMouseDown={(event) => {
              if (
                event.target === event.currentTarget &&
                !piAction &&
                !uploadingPIQuoteBankImage
              )
                closePIModal();
            }}
          >
            <div className="flex max-h-[92dvh] w-full max-w-7xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl lg:max-h-[96vh] lg:rounded-lg lg:pb-0">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Proforma Invoice
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    {detailOrder.order_no} · {detailOrder.customer_name} · 第{" "}
                    {selectedPIQuote.round_no} 轮报价
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closePIModal}
                  disabled={Boolean(piAction) || uploadingPIQuoteBankImage}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid min-h-0 flex-1 overflow-y-auto lg:grid-cols-[390px_minmax(0,1fr)] lg:overflow-hidden">
                <div className="space-y-4 border-b border-slate-200 p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r sm:p-5">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      报价轮次
                    </span>
                    <select
                      value={piDraft.quote_id}
                      disabled={uploadingPIQuoteBankImage}
                      onChange={(event) =>
                        updatePIDraft({ quote_id: Number(event.target.value) })
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100 disabled:opacity-50"
                    >
                      {(detailOrder.customer_quotes || [])
                        .filter(
                          (quote) =>
                            quote.status !== "draft" &&
                            quote.status !== "rejected",
                        )
                        .map((quote) => (
                          <option key={quote.id} value={quote.id}>
                            第 {quote.round_no} 轮 ·{" "}
                            {customerQuoteStatusLabels[quote.status]} ·{" "}
                            {formatFinancialMoney(
                              quote.currency,
                              quote.total_amount,
                            )}
                          </option>
                        ))}
                    </select>
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-600">
                        开具日期
                      </span>
                      <input
                        type="date"
                        value={piDraft.issue_date}
                        onChange={(event) =>
                          updatePIDraft({ issue_date: event.target.value })
                        }
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-medium text-slate-600">
                        有效期至
                      </span>
                      <input
                        type="date"
                        value={piDraft.valid_until}
                        onChange={(event) =>
                          updatePIDraft({ valid_until: event.target.value })
                        }
                        className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      付款方式
                    </span>
                    <input
                      list="trade-pi-payment-methods"
                      value={piDraft.payment_method}
                      onChange={(event) =>
                        updatePIDraft({ payment_method: event.target.value })
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                    />
                    <datalist id="trade-pi-payment-methods">
                      {settings.payment_methods.map((method) => (
                        <option key={method} value={method} />
                      ))}
                    </datalist>
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      交付条款
                    </span>
                    <input
                      value={piDraft.delivery_terms}
                      onChange={(event) =>
                        updatePIDraft({ delivery_terms: event.target.value })
                      }
                      placeholder="例如 FOB Shanghai / DDP Milan"
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      交货时间
                    </span>
                    <input
                      value={piDraft.delivery_time}
                      onChange={(event) =>
                        updatePIDraft({ delivery_time: event.target.value })
                      }
                      placeholder="例如 15 days after deposit"
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      本次 PI 备注
                    </span>
                    <textarea
                      value={piDraft.notes}
                      onChange={(event) =>
                        updatePIDraft({ notes: event.target.value })
                      }
                      placeholder="Warranty, packing, shipment or other terms"
                      className="min-h-24 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm leading-6 outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                    />
                  </label>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-700">
                          {selectedPISellerProfile.company_name}
                        </div>
                        <div className="mt-1 text-[11px] leading-5 text-slate-400">
                          第 {selectedPIQuote.round_no} 轮独立保存卖方资料和收款图片
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={openPISellerEditor}
                        className="shrink-0 text-xs font-semibold text-indigo-700"
                      >
                        编辑本次资料
                      </button>
                    </div>
                    {piSellerEditorOpen && (
                      <div className="mt-3 border-t border-slate-200 pt-3">
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                          {[
                            ["company_name", "公司名称", "Seller company"],
                            ["contact_name", "联系人", "Sales representative"],
                            ["phone", "电话", "+86 ..."],
                            ["email", "邮箱", "sales@example.com"],
                            ["tax_id", "税号 / 注册号", "Registration No."],
                          ].map(([key, label, placeholder]) => (
                            <label key={key} className="block">
                              <span className="mb-1 block text-[11px] font-medium text-slate-500">
                                {label}
                              </span>
                              <input
                                value={piSellerDraft[key as keyof TradePISellerProfile]}
                                onChange={(event) =>
                                  setPISellerDraft((current) => ({
                                    ...current,
                                    [key]: event.target.value,
                                  }))
                                }
                                placeholder={placeholder}
                                className="h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                              />
                            </label>
                          ))}
                          <label className="block sm:col-span-2 lg:col-span-1">
                            <span className="mb-1 block text-[11px] font-medium text-slate-500">
                              公司地址
                            </span>
                            <textarea
                              value={piSellerDraft.address}
                              onChange={(event) =>
                                setPISellerDraft((current) => ({
                                  ...current,
                                  address: event.target.value,
                                }))
                              }
                              placeholder="Seller address"
                              className="min-h-16 w-full resize-y rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs leading-5 outline-none focus:border-indigo-300 focus:ring-2 focus:ring-indigo-100"
                            />
                          </label>
                        </div>
                        <div className="mt-3 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPISellerEditorOpen(false)}
                            disabled={savingPISeller}
                            className="h-8 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void savePISellerProfile()}
                            disabled={savingPISeller}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-indigo-600 px-3 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            {savingPISeller ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                            保存本次资料
                          </button>
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        void pickPhotosOrFallback(
                          {
                            title: "上传本次 PI 收款图片",
                            subtitle: "用于当前报价轮次的 Bank Account 区域",
                            category: "payment",
                            multiple: false,
                            maxCount: 1,
                          },
                          (files) => {
                            if (files[0]) void uploadPIQuoteBankImage(files[0]);
                          },
                          () => piQuoteBankImageInputRef.current?.click(),
                        )
                      }
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        void uploadPIQuoteBankImage(
                          Array.from(event.dataTransfer.files).find((file) =>
                            file.type.toLowerCase().startsWith("image/"),
                          ),
                        );
                      }}
                      disabled={uploadingPIQuoteBankImage}
                      className="mt-3 flex min-h-32 w-full items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white p-2 text-left transition hover:border-indigo-300 hover:bg-indigo-50/30 disabled:opacity-60"
                    >
                      {selectedPIBankImageURL ? (
                        <img
                          src={selectedPIBankImageURL}
                          alt="本次 PI 收款信息"
                          className="max-h-40 max-w-full object-contain"
                        />
                      ) : (
                        <span className="flex flex-col items-center gap-2 px-4 py-5 text-center">
                          {uploadingPIQuoteBankImage ? (
                            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
                          ) : (
                            <ImagePlus className="h-5 w-5 text-indigo-600" />
                          )}
                          <span className="text-xs font-semibold text-slate-700">
                            点击或拖入本次 PI 收款图片
                          </span>
                          <span className="text-[11px] text-slate-400">
                            上传后立即保存，支持 JPG、PNG、WebP 等图片
                          </span>
                        </span>
                      )}
                    </button>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">
                        {selectedPIUsesQuoteBankImage
                          ? "当前使用本轮报价专属图片"
                          : selectedPIBankImageURL
                            ? "当前使用外贸设置中的默认图片"
                            : "当前使用结构化银行账户资料"}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void pickPhotosOrFallback(
                              {
                                title: "上传本次 PI 收款图片",
                                subtitle: "用于当前报价轮次的 Bank Account 区域",
                                category: "payment",
                                multiple: false,
                                maxCount: 1,
                              },
                              (files) => {
                                if (files[0]) void uploadPIQuoteBankImage(files[0]);
                              },
                              () => piQuoteBankImageInputRef.current?.click(),
                            )
                          }
                          disabled={uploadingPIQuoteBankImage}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-indigo-200 bg-white px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                        >
                          {uploadingPIQuoteBankImage ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ImagePlus className="h-3.5 w-3.5" />
                          )}
                          {selectedPIUsesQuoteBankImage ? "更换" : "上传"}
                        </button>
                        {selectedPIUsesQuoteBankImage && (
                          <button
                            type="button"
                            onClick={() => void removePIQuoteBankImage()}
                            disabled={uploadingPIQuoteBankImage}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            title="移除本轮收款图片"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      ref={piQuoteBankImageInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(event) =>
                        void uploadPIQuoteBankImage(event.target.files?.[0])
                      }
                    />
                  </div>
                </div>

                <div className="min-h-[520px] bg-slate-100 p-3 sm:p-5 lg:overflow-auto">
                  {piPreviewURL ? (
                    <iframe
                      src={piPreviewURL}
                      title="PI PDF 预览"
                      className="mx-auto h-[760px] w-full max-w-[760px] border border-slate-200 bg-white shadow-sm"
                    />
                  ) : (
                    <div className="mx-auto min-h-[760px] w-full max-w-[760px] bg-white p-5 text-[10px] text-black shadow-sm sm:p-7">
                      <div className="border-b-2 border-emerald-600 py-4 text-center text-2xl font-black">
                        PROFORMA INVOICE
                      </div>
                      <table className="w-full table-fixed border-collapse">
                        <tbody>
                          <tr className="bg-yellow-50 text-center font-bold">
                            <td className="border border-black px-2 py-1.5">
                              PI DATE 合同日
                            </td>
                            <td className="border border-black px-2 py-1.5">
                              PI NO. 合同号
                            </td>
                          </tr>
                          <tr className="text-center font-semibold">
                            <td className="border border-black px-2 py-1.5">
                              {piDraft.issue_date}
                            </td>
                            <td className="border border-black px-2 py-1.5">
                              PI-{detailOrder.order_no}-R
                              {selectedPIQuote.round_no}
                            </td>
                          </tr>
                          <tr className="bg-yellow-50 text-center font-bold">
                            <td className="border border-black px-2 py-1.5">
                              Seller 卖方
                            </td>
                            <td className="border border-black px-2 py-1.5">
                              Buyer 买方
                            </td>
                          </tr>
                          {[
                            [
                              "Company:",
                              selectedPISellerProfile.company_name,
                              "Company:",
                              cleanDisplayText(detailOrder.customer_company || detailOrder.customer_name),
                            ],
                            [
                              "Add:",
                              selectedPISellerProfile.address,
                              "Add:",
                              formatTradeDestination(
                                detailOrder.customer?.country,
                                detailOrder.customer?.region,
                                detailOrder.destination_country,
                                detailOrder.destination_port,
                              ),
                            ],
                            [
                              "Contact:",
                              selectedPISellerProfile.contact_name,
                              "Contact:",
                              detailOrder.customer?.contact_name || detailOrder.customer_name,
                            ],
                            [
                              "Tel:",
                              selectedPISellerProfile.phone,
                              "Tel:",
                              detailOrder.customer?.phone,
                            ],
                            [
                              "Email:",
                              selectedPISellerProfile.email,
                              "Email:",
                              detailOrder.customer?.email,
                            ],
                          ].map(([sellerLabel, sellerValue, buyerLabel, buyerValue]) => (
                            <tr key={`${sellerLabel}-${buyerLabel}`}>
                              <td className="border border-black px-2 py-1.5 align-top">
                                <span className="mr-1 font-bold">{sellerLabel}</span>
                                <span className="font-semibold">{sellerValue || "-"}</span>
                              </td>
                              <td className="border border-black px-2 py-1.5 align-top">
                                <span className="mr-1 font-bold">{buyerLabel}</span>
                                <span className="font-semibold">{buyerValue || "-"}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <table className="w-full table-fixed border-collapse">
                        <thead>
                          <tr className="bg-yellow-50 text-center font-bold">
                            <th className="w-[5%] border border-black px-1 py-1.5">No.</th>
                            <th className="w-[18%] border border-black px-1 py-1.5">Products<br />产品</th>
                            <th className="w-[23%] border border-black px-1 py-1.5">Model Number</th>
                            <th className="w-[14%] border border-black px-1 py-1.5">Order Quantity<br />订单数</th>
                            <th className="w-[15%] border border-black px-1 py-1.5">UNIT PRICE<br />({selectedPIQuote.currency}) 单价</th>
                            <th className="w-[15%] border border-black px-1 py-1.5">Total<br />({selectedPIQuote.currency}) 合计金额</th>
                            <th className="w-[10%] border border-black px-1 py-1.5">Remarks<br />备注</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Array.from({
                            length: Math.max(4, selectedPIQuote.items.length),
                          }).map((_, index) => {
                            const item = selectedPIQuote.items[index];
                            return (
                              <tr key={item?.order_item_id || `blank-${index}`} className="h-8">
                                <td className="border border-black px-1 text-center">{index + 1}</td>
                                <td className="border border-black px-1">{item?.product_name || ""}</td>
                                <td className="border border-black px-1 font-semibold">{item?.sku || ""}</td>
                                <td className="border border-black px-1 text-center">
                                  {item ? `${item.quantity} ${item.unit || ""}` : ""}
                                </td>
                                <td className="border border-black px-1 text-right">
                                  {item
                                    ? `${selectedPIQuote.currency} ${item.unit_price.toFixed(2)}`
                                    : ""}
                                </td>
                                <td className="border border-black px-1 text-right font-semibold">
                                  {item
                                    ? `${selectedPIQuote.currency} ${item.amount.toFixed(2)}`
                                    : ""}
                                </td>
                                <td className="border border-black px-1" />
                              </tr>
                            );
                          })}
                          {selectedPIQuote.freight_mode === "quoted" &&
                            selectedPIQuote.freight_amount > 0 && (
                              <tr className="h-8">
                                <td className="border border-black" />
                                <td className="border border-black px-1">Freight<br />运费</td>
                                <td className="border border-black" />
                                <td className="border border-black" />
                                <td className="border border-black" />
                                <td className="border border-black px-1 text-right font-semibold">
                                  {selectedPIQuote.currency} {selectedPIQuote.freight_amount.toFixed(2)}
                                </td>
                                <td className="border border-black" />
                              </tr>
                            )}
                          <tr className="h-8">
                            <td colSpan={4} className="border border-black" />
                            <td className="border border-black bg-yellow-50 px-2 text-center font-bold">Total:</td>
                            <td className="border border-black px-2 text-right font-bold">
                              {selectedPIQuote.currency} {selectedPIQuote.total_amount.toFixed(2)}
                            </td>
                            <td className="border border-black" />
                          </tr>
                        </tbody>
                      </table>
                      <table className="w-full table-fixed border-collapse">
                        <tbody>
                          {[
                            ["备货期 Prepare time:", piDraft.delivery_time || "As agreed"],
                            ["Payment Plan 付款计划:", piDraft.payment_method || "As agreed"],
                            [
                              "Ship to:",
                              formatTradeDestination(
                                detailOrder.destination_country,
                                detailOrder.destination_port,
                              ) || "As agreed",
                            ],
                          ].map(([label, value]) => (
                            <tr key={label}>
                              <td className="w-[23%] border border-black bg-yellow-50 px-2 py-2 text-center font-bold">{label}</td>
                              <td className="border border-black px-2 py-2 font-semibold">{value}</td>
                            </tr>
                          ))}
                          <tr>
                            <td className="w-[23%] border border-black bg-yellow-50 px-2 py-2 text-center font-bold">Bank Account:</td>
                            <td
                              className="relative h-40 border border-black p-3 align-middle"
                              onDragOver={(event) => event.preventDefault()}
                              onDrop={(event) => {
                                event.preventDefault();
                                void uploadPIQuoteBankImage(
                                  Array.from(event.dataTransfer.files).find(
                                    (file) =>
                                      file.type
                                        .toLowerCase()
                                        .startsWith("image/"),
                                  ),
                                );
                              }}
                            >
                              {selectedPIBankImageURL ? (
                                <img
                                  src={selectedPIBankImageURL}
                                  alt="Bank account details"
                                  className="max-h-36 max-w-[calc(100%_-_36px)] object-contain object-left"
                                />
                              ) : (
                                <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-1 pr-9 leading-5">
                                  <span className="text-slate-500">Account Name</span><strong>{settings.pi_profile.account_name || settings.pi_profile.company_name || "-"}</strong>
                                  <span className="text-slate-500">Bank Name</span><strong>{settings.pi_profile.bank_name || "-"}</strong>
                                  <span className="text-slate-500">Account No.</span><strong>{settings.pi_profile.account_number || "-"}</strong>
                                  <span className="text-slate-500">SWIFT / BIC</span><strong>{settings.pi_profile.swift_code || "-"}</strong>
                                  <span className="text-slate-500">Bank Address</span><strong>{settings.pi_profile.bank_address || "-"}</strong>
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  piQuoteBankImageInputRef.current?.click()
                                }
                                disabled={uploadingPIQuoteBankImage}
                                className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white/95 text-indigo-700 shadow-sm hover:bg-indigo-50 disabled:opacity-50"
                                title={
                                  selectedPIUsesQuoteBankImage
                                    ? "更换本轮 PI 收款图片"
                                    : "上传本轮 PI 收款图片"
                                }
                              >
                                {uploadingPIQuoteBankImage ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ImagePlus className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </td>
                          </tr>
                          <tr>
                            <td className="border border-black bg-yellow-50 px-2 py-2 text-center font-bold">其他 Others:</td>
                            <td className="whitespace-pre-line border border-black px-2 py-2">
                              {[
                                `Validity / 有效期: ${piDraft.valid_until}`,
                                `Delivery terms / 交付条款: ${piDraft.delivery_terms || "As agreed"}`,
                                piDraft.notes,
                                settings.pi_profile.default_notes,
                              ]
                                .filter(Boolean)
                                .join("\n")}
                            </td>
                          </tr>
                          <tr>
                            <td className="border border-black bg-yellow-50 px-2 py-2 text-center font-bold">Seller Rep. Signature<br />卖方代表签字</td>
                            <td className="h-14 border border-black px-2 text-center align-bottom font-semibold">
                              {selectedPISellerProfile.contact_name || selectedPISellerProfile.company_name}
                              <span className="ml-10">Buyer Rep. Signature / 买方代表签字: ____________________</span>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-3 sm:px-5">
                <div className="text-xs text-slate-400">
                  PDF 仅包含客户报价，不包含供应商、采购价或内部利润。
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void previewPI()}
                    disabled={Boolean(piAction) || uploadingPIQuoteBankImage}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    {piAction === "preview" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                    PDF 预览
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadPI()}
                    disabled={Boolean(piAction) || uploadingPIQuoteBankImage}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-indigo-200 px-3 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
                  >
                    {piAction === "download" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    下载 PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendPI()}
                    disabled={
                      Boolean(piAction) ||
                      uploadingPIQuoteBankImage ||
                      !detailOrder.channel_id
                    }
                    title={
                      detailOrder.channel_id
                        ? "发送到客户频道，并按频道联动设置发送到 WhatsApp"
                        : "该客户尚未关联频道"
                    }
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    {piAction === "send" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    发送客户
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {profitSettingsOpen && detailOrder && profitSettingsDraft && (
          <div
            data-movable-dialog className="fixed inset-0 z-[93] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !savingProfitSettings)
                setProfitSettingsOpen(false);
            }}
          >
            <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[92vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    成本与利润设置
                  </h3>
                  <p className="mt-1 text-xs leading-5 text-slate-400">
                    跨币种采购请填写“1
                    单位采购币种折合多少订单币种”，保存后自动重算利润。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProfitSettingsOpen(false)}
                  disabled={savingProfitSettings}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      附加成本（{detailOrder.currency}）
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={profitSettingsDraft.additional_cost_amount}
                      onChange={(event) =>
                        setProfitSettingsDraft((current) =>
                          current
                            ? {
                                ...current,
                                additional_cost_amount: event.target.value,
                              }
                            : current,
                        )
                      }
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-violet-300 focus:ring-2 focus:ring-violet-100"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium text-slate-600">
                      附加成本说明
                    </span>
                    <input
                      value={profitSettingsDraft.additional_cost_notes}
                      onChange={(event) =>
                        setProfitSettingsDraft((current) =>
                          current
                            ? {
                                ...current,
                                additional_cost_notes: event.target.value,
                              }
                            : current,
                        )
                      }
                      placeholder="运费、关税、包装、平台费等"
                      className="h-10 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-violet-300 focus:ring-2 focus:ring-violet-100"
                    />
                  </label>
                </div>
                <section className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                    <h4 className="text-sm font-semibold">产品成本换算率</h4>
                    <p className="mt-0.5 text-xs text-slate-400">
                      同币种固定为 1；缺少跨币种换算率时，利润会标记为暂估。
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {(detailOrder.items || []).map((item) => {
                      // Costs are paid in CNY unless another currency was chosen;
                      // CNY follows the order rate automatically.
                      const purchaseCurrency = (
                        profitSettingsDraft.item_currencies[item.id] ||
                        item.purchase_currency ||
                        "CNY"
                      ).toUpperCase();
                      const orderCurrency = detailOrder.currency.toUpperCase();
                      const currencyChoices = Array.from(
                        new Set([
                          "CNY",
                          orderCurrency,
                          (item.purchase_currency || "CNY").toUpperCase(),
                        ]),
                      );
                      const orderRate = detailOrder.quote_exchange_rate_cny;
                      // What this line's cost comes to in CNY with the choices on screen.
                      const lineCost = item.purchase_price * item.quantity;
                      const lineCostCNY =
                        purchaseCurrency === "CNY"
                          ? lineCost
                          : purchaseCurrency === orderCurrency
                            ? lineCost * orderRate
                            : lineCost *
                              Number(profitSettingsDraft.item_rates[item.id] || 0) *
                              orderRate;
                      const followsOrderRate =
                        purchaseCurrency === "CNY" &&
                        detailOrder.currency.toUpperCase() !== "CNY";
                      const sameCurrency =
                        purchaseCurrency ===
                          detailOrder.currency.toUpperCase() || followsOrderRate;
                      return (
                        <div
                          key={item.id}
                          className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_120px_180px] sm:items-center"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-slate-800">
                              {item.line_no}. {itemSKU(item)}
                              {itemExtraName(item) && ` · ${itemExtraName(item)}`}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-400">
                              采购价{" "}
                              {formatFinancialMoney(
                                purchaseCurrency,
                                item.purchase_price,
                              )}{" "}
                              × {item.quantity} {item.unit}
                              {purchaseCurrency !== "CNY" && lineCostCNY > 0 && (
                                <span className="ml-1 text-slate-500">
                                  ≈ {formatFinancialMoney("CNY", lineCostCNY)}
                                </span>
                              )}
                            </div>
                            {purchaseCurrency !== "CNY" &&
                              purchaseCurrency === orderCurrency && (
                                <div className="mt-1 text-xs text-amber-700">
                                  采购价按 {purchaseCurrency} 计算，会乘以汇率 {orderRate || "?"}；如果这个价格其实是人民币，请把币种改成 CNY。
                                </div>
                              )}
                          </div>
                          <label className="block">
                            <span className="mb-1 block text-[11px] text-slate-500">
                              采购币种
                            </span>
                            <select
                              value={purchaseCurrency}
                              aria-label={`第 ${item.line_no} 行采购币种`}
                              onChange={(event) =>
                                setProfitSettingsDraft((current) =>
                                  current
                                    ? {
                                        ...current,
                                        item_currencies: {
                                          ...current.item_currencies,
                                          [item.id]: event.target.value,
                                        },
                                      }
                                    : current,
                                )
                              }
                              className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm outline-none focus:border-violet-300"
                            >
                              {currencyChoices.map((choice) => (
                                <option key={choice} value={choice}>
                                  {choice === "CNY" ? "CNY 人民币" : choice}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="block">
                            <span className="mb-1 block text-[11px] text-slate-500">
                              {purchaseCurrency} → {detailOrder.currency}
                              {followsOrderRate && "（按订单汇率自动换算）"}
                            </span>
                            <input
                              type={followsOrderRate ? "text" : "number"}
                              min={0}
                              step="any"
                              disabled={sameCurrency}
                              value={
                                followsOrderRate
                                  ? orderRate > 0
                                    ? `1 ${detailOrder.currency} = ${orderRate} CNY`
                                    : "先填写订单汇率"
                                  : sameCurrency
                                    ? "1"
                                    : profitSettingsDraft.item_rates[item.id] ||
                                      ""
                              }
                              onChange={(event) =>
                                setProfitSettingsDraft((current) =>
                                  current
                                    ? {
                                        ...current,
                                        item_rates: {
                                          ...current.item_rates,
                                          [item.id]: event.target.value,
                                        },
                                      }
                                    : current,
                                )
                              }
                              placeholder="例如 0.14"
                              className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-violet-300 focus:ring-2 focus:ring-violet-100 disabled:bg-slate-100 disabled:text-slate-500"
                            />
                          </label>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => setProfitSettingsOpen(false)}
                  disabled={savingProfitSettings}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void saveProfitSettings()}
                  disabled={savingProfitSettings}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {savingProfitSettings ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  保存并重算
                </button>
              </div>
            </div>
          </div>
        )}

        {deleteTarget && (
          <div
            data-movable-dialog className="fixed inset-0 z-[94] flex items-end justify-center bg-slate-950/45 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deletingOrder)
                setDeleteTarget(null);
            }}
          >
            <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    删除业务订单
                  </h3>
                  <p className="mt-1 text-xs text-slate-400">
                    仅管理员可以执行此操作。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deletingOrder}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="px-4 py-4 text-sm leading-6 text-slate-600">
                <p>
                  将订单{" "}
                  <strong className="text-slate-900">
                    {deleteTarget.order_no} · {deleteTarget.title}
                  </strong>
                  移入回收站。
                </p>
                <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  产品、供应商报价、对客报价、流程记录和关联工作簿会一起保留 30
                  天。管理员可从回收站完整还原；客户档案、客户频道和图库资料不会删除。
                </p>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deletingOrder}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void deleteOrder()}
                  disabled={deletingOrder}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
                >
                  {deletingOrder ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  移入回收站
                </button>
              </div>
            </div>
          </div>
        )}

        {orderItemDeleteTarget && detailOrder && (
          <div
            data-movable-dialog className="fixed inset-0 z-[120] flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deletingOrderItem)
                setOrderItemDeleteTarget(null);
            }}
          >
            <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="font-semibold">删除订单产品</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {detailOrder.order_no} · 第 {orderItemDeleteTarget.line_no} 行
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOrderItemDeleteTarget(null)}
                  disabled={deletingOrderItem}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
                  <div className="font-semibold text-slate-900">
                    {itemSKU(orderItemDeleteTarget)}
                  </div>
                  <div className="mt-1 text-sm text-slate-500">
                    {[itemExtraName(orderItemDeleteTarget), orderItemDeleteTarget.specification]
                      .filter(Boolean)
                      .join(" · ")}{" "}
                    {orderItemDeleteTarget.quantity} {orderItemDeleteTarget.unit}
                  </div>
                </div>
                <p className="text-sm leading-6 text-slate-600">
                  删除后会同步移除该产品关联的供应商报价，重新排列剩余产品行号，并更新订单金额。此操作不能撤销。
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setOrderItemDeleteTarget(null)}
                  disabled={deletingOrderItem}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-600 disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void deleteOrderItem()}
                  disabled={deletingOrderItem}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {deletingOrderItem ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                  确认删除
                </button>
              </div>
            </div>
          </div>
        )}

        {packingGroupsOpen && detailOrder && (
          <PackingGroupsModal
            order={detailOrder}
            onClose={() => setPackingGroupsOpen(false)}
            onError={setError}
            onSaved={(updatedOrder) => {
              setDetailOrder(updatedOrder);
              setPackingGroupsOpen(false);
              setNotice("装箱组合和产品装箱数量已同步更新。");
              void loadData(true);
            }}
          />
        )}

        {galleryPickerOpen && detailOrder && (
          <div
            data-movable-dialog className="fixed inset-0 z-[98] flex items-end justify-center bg-slate-950/55 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !linkingGalleryImages)
                setGalleryPickerOpen(false);
            }}
          >
            <div className="flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[92vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    从图库选择质检图片
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    可多选；图片会关联到当前订单
                    {inspectionItemID
                      ? `的第 ${(detailOrder.items || []).find((item) => item.id === inspectionItemID)?.line_no || ""} 行产品`
                      : "整单"}
                    。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGalleryPickerOpen(false)}
                  disabled={linkingGalleryImages}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
                {galleryLoading ? (
                  <div className="flex h-60 items-center justify-center text-sm text-slate-400">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    加载图库...
                  </div>
                ) : galleryImages.length === 0 ? (
                  <div className="flex h-60 items-center justify-center text-sm text-slate-400">
                    图库中暂无可用图片
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {galleryImages.map((image) => {
                      const selected = gallerySelectedIDs.includes(image.id);
                      return (
                        <button
                          key={image.id}
                          type="button"
                          onClick={() =>
                            setGallerySelectedIDs((current) =>
                              selected
                                ? current.filter((id) => id !== image.id)
                                : [...current, image.id],
                            )
                          }
                          className={`relative overflow-hidden rounded-lg border bg-white text-left ${selected ? "border-teal-500 ring-2 ring-teal-100" : "border-slate-200 hover:border-teal-300"}`}
                        >
                          <span
                            className={`absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-md border shadow-sm ${selected ? "border-teal-600 bg-teal-600 text-white" : "border-white bg-white/95 text-slate-400"}`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" />}
                          </span>
                          <div className="aspect-square bg-slate-100">
                            <img
                              src={image.thumbnail_url || image.url}
                              alt={image.filename}
                              className="h-full w-full object-cover"
                              loading="lazy"
                            />
                          </div>
                          <div className="p-2">
                            <div className="truncate text-xs font-semibold text-slate-700">
                              {image.filename}
                            </div>
                            <div className="mt-0.5 truncate text-[10px] text-slate-400">
                              {image.uploader_name || `用户 #${image.uploader_id}`}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
                <span className="text-xs text-slate-500">
                  已选择 {gallerySelectedIDs.length} 张图片
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setGalleryPickerOpen(false)}
                    disabled={linkingGalleryImages}
                    className="h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 disabled:opacity-40"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => void linkInspectionGalleryImages()}
                    disabled={
                      linkingGalleryImages || gallerySelectedIDs.length === 0
                    }
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    {linkingGalleryImages ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ImagePlus className="h-4 w-4" />
                    )}
                    关联到质检
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {returnToPurchaseOpen && detailOrder && (
          <div
            data-movable-dialog className="fixed inset-0 z-[98] flex items-end justify-center bg-slate-950/55 p-0 sm:items-center sm:p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !returningToPurchase)
                setReturnToPurchaseOpen(false);
            }}
          >
            <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] shadow-2xl sm:max-h-[94vh] sm:rounded-lg sm:pb-0">
              <div className="flex items-start justify-between border-b border-slate-200 px-4 py-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    采购或发货异常
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    订单将退回采购环节，保留原流程记录，并通知采购岗位重新处理。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReturnToPurchaseOpen(false)}
                  disabled={returningToPurchase}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
                  title="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-4">
                <label className="block text-xs font-medium text-slate-600">
                  异常原因
                  <textarea
                    autoFocus
                    value={returnToPurchaseReason}
                    onChange={(event) =>
                      setReturnToPurchaseReason(event.target.value)
                    }
                    placeholder="例如：供应商发错型号，需要退货并重新采购正确产品"
                    className="mt-2 min-h-28 w-full resize-y rounded-lg border border-slate-200 px-3 py-2 text-sm leading-6 outline-none focus:border-rose-300 focus:ring-2 focus:ring-rose-100"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
                <button
                  type="button"
                  onClick={() => setReturnToPurchaseOpen(false)}
                  disabled={returningToPurchase}
                  className="h-9 rounded-lg border border-slate-200 px-4 text-sm text-slate-600 disabled:opacity-40"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => void returnOrderToPurchase()}
                  disabled={returningToPurchase || !returnToPurchaseReason.trim()}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-40"
                >
                  {returningToPurchase ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCcw className="h-4 w-4" />
                  )}
                  退回采购
                </button>
              </div>
            </div>
          </div>
        )}

        {imageViewer && detailOrder && (
          <TradeImageViewer
            order={detailOrder}
            target={imageViewer}
            userID={profile?.id}
            onTargetChange={setImageViewer}
            onClose={() => setImageViewer(null)}
            onOrderChange={(order) => {
              setDetailOrder(order);
              patchOrderInList(order);
              detailCacheRef.current.set(order.id, order);
              void loadData(true);
            }}
            onAddImage={(itemID) => {
              setImageViewer(null);
              setPhotoSheet(
                (detailOrder.stage === "inspection" || detailOrder.stage === "packing") &&
                  detailOrder.access?.can_manage_inspection_photos
                  ? { kind: "inspection", itemID, photoCategory: "product" }
                  : { kind: "inquiry", itemID },
              );
            }}
          />
        )}

        {inlineImageViewer && (
          <TradeImageViewer
            order={inlineImageViewer.order}
            target={inlineImageViewer.target}
            userID={profile?.id}
            onTargetChange={(nextTarget) =>
              setInlineImageViewer((prev) => (prev ? { ...prev, target: nextTarget } : null))
            }
            onClose={() => setInlineImageViewer(null)}
            onOrderChange={(updated) => {
              setInlineImageViewer((prev) => (prev ? { ...prev, order: updated } : null));
              patchOrderInList(updated);
              if (detailOrder?.id === updated.id) {
                setDetailOrder(updated);
                detailCacheRef.current.set(updated.id, updated);
              }
              void loadData(true);
            }}
          />
        )}

        {cancelOrderOpen && detailOrder && (
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
            role="dialog"
            aria-modal="true"
            aria-label="客户取消订单"
          >
            <div className="w-full max-w-md overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-2xl">
              <div className="flex items-center justify-between border-b border-rose-100 bg-rose-50/70 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-100 text-rose-600">
                    <Ban className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-rose-900">标记为取消订单</h3>
                    <p className="text-xs text-rose-700/80">
                      {detailOrder.order_no} · 取消后列表标红显示，不再要求采购或发货
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCancelOrderOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-rose-400 hover:bg-rose-100 hover:text-rose-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3 p-5">
                <div className="flex flex-wrap gap-1.5">
                  {["客户主动取消订单", "缺货无法采购取消", "价格/交期未达成取消", "重复下单取消"].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCancelOrderReason(preset)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                          cancelOrderReason === preset
                            ? "border-rose-400 bg-rose-50 text-rose-700"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:border-rose-200"
                        }`}
                      >
                        {preset}
                      </button>
                    ),
                  )}
                </div>
                <label className="block text-xs text-slate-500">
                  取消说明
                  <textarea
                    value={cancelOrderReason}
                    onChange={(e) => setCancelOrderReason(e.target.value)}
                    rows={3}
                    placeholder="填写客户取消原因（选填）"
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                  />
                </label>
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
                <button
                  type="button"
                  disabled={cancellingOrder}
                  onClick={() => setCancelOrderOpen(false)}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  再想想
                </button>
                <button
                  type="button"
                  disabled={cancellingOrder}
                  onClick={() => void confirmCancelOrder()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {cancellingOrder ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
                  确认取消订单
                </button>
              </div>
            </div>
          </div>
        )}

        {batchForwarderOpen && (
          <TradeBatchForwarderModal
            open={batchForwarderOpen}
            orderIds={selectedOrderIds}
            onClose={() => setBatchForwarderOpen(false)}
            onCompleted={async (summary) => {
              setSelectedOrderIds([]);
              setNotice(summary);
              await loadData(true);
            }}
          />
        )}

        {activeView === "customers" &&
          tradeAccess?.can_create_customers &&
          !readOnlyImpersonation &&
          !detailOrder &&
          !mobileFilterOpen && (
          <button
            type="button"
            onClick={() => openCustomerModal("manual")}
            className="fixed bottom-[calc(var(--mobile-tabbar-offset)+14px)] right-4 z-40 inline-flex h-11 items-center gap-1.5 rounded-full bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-lg shadow-[#2F567E]/30 transition active:scale-95 sm:hidden"
            title="录入客户"
          >
            <UserPlus className="h-4 w-4" />
            录入客户
          </button>
        )}
      </div>
  );
}
