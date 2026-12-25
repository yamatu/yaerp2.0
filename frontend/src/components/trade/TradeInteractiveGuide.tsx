"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Compass,
  ExternalLink,
  Sparkles,
  X,
} from "lucide-react";
import type { TradeAccessProfile } from "@/types";

export type TradeGuideRoleId =
  | "boss"
  | "sales"
  | "buyer"
  | "receiving"
  | "inspection"
  | "packing"
  | "shipment";

export type TradeGuideView = "orders" | "products" | "customers" | "suppliers" | "boss";

interface GuideStep {
  id: string;
  title: string;
  summary: string;
  bullets: string[];
  tip?: string;
  target?: string;
  preferredView?: TradeGuideView;
  needsOrderDetail?: boolean;
}

interface RoleTrack {
  id: TradeGuideRoleId;
  label: string;
  shortDesc: string;
  steps: GuideStep[];
}

export const TRADE_GUIDE_TRACKS: RoleTrack[] = [
  {
    id: "boss",
    label: "老板 / 管理员",
    shortDesc: "经营利润、权限隔离与全局管控",
    steps: [
      {
        id: "boss-kpi",
        title: "1. 统一环节进度条与醒目账期筛选",
        summary: "进入外贸中心即可一眼掌握当前账期各环节单量分布、未到齐/缺配提醒与筛选状态。",
        bullets: [
          "点击环节条上的任意阶段（采购 / 到货 / 质检 / 装箱 / 货代 / 国际发货 / 完成），下方订单列表会即时过滤且计数始终与当前账期和筛选条件保持一致。",
          "右上角「工具与设置」可随时调整各岗位成员、采购保密边界与 Ordoro API 密钥。",
        ],
        target: "trade-kpi",
        preferredView: "orders",
      },
      {
        id: "boss-settings",
        title: "2. 职位权限与保密隔离（采购不看利润）",
        summary: "为采购、仓管、质检、装箱、物流分别分配岗位；专职采购仅看 SKU、数量、供应商与采购价。",
        bullets: [
          "专职采购账号在后端接口层自动剥离客户联系、对客售价、客户挂账余额与利润数据。",
          "管理员可通过顶部栏「附着业务员」临时切换视角帮业务员录单或排查问题。",
        ],
        target: "trade-settings-btn",
        preferredView: "orders",
      },
      {
        id: "boss-panel",
        title: "3. 老板面板：5 页签企业 BI 与业务员月利润",
        summary: "重构后的「老板面板」拆分为「经营总览 / 业务员利润 / 构成与排行 / 订单与型号台账 / 全景模式」五大页签，层次清晰不卡顿。",
        bullets: [
          "默认「经营总览」直接呈现 KPI、异常预警、在途管道、每位业务员本月利润汇总表与日/月利润趋势。",
          "点击任意业务员、客户、SKU 或异常提示，会自动切到「订单与型号台账」精确展开该业务员每笔订单的型号与毛利详情，支持一键同步在线表格或导出 Excel。",
        ],
        target: "trade-tab-boss",
        preferredView: "boss",
      },
      {
        id: "boss-profit",
        title: "4. 双模板真实利润公式（Ordoro 打包 vs 逐项明细）",
        summary: "系统按订单来源与收款方式采用双模板核算，所有外币均按您明确填写的结汇汇率折算，客户付手续费计入收入。",
        bullets: [
          "模板 A（Ordoro 整单打包）：导入总额 = 产品报价×数量 + 报价运费 + 5% PayPal 费用；实际利润(CNY) = 导入总额 × 汇率 − 采购单价×有效数量 − 货代实际运费。",
          "模板 B（逐项明细报价）：适用于信用卡/T/T/AI 表格订单，按每行「单件卖价×有效数量 + 客户付运费」汇总并加上客户付手续费，再按汇率减去采购与货代成本。",
        ],
        target: "trade-detail-profit",
        needsOrderDetail: true,
      },
      {
        id: "boss-shortage",
        title: "5. 缺货退款 vs 客户挂账余额抵扣",
        summary: "完整解决「已付全款但部分型号无货」与「Ordoro 老客户不走 PayPal 退款、下次下单直接抵扣」两种外贸常见对账痛点。",
        bullets: [
          "在订单详情的「产品与流程数据」行末点「缺货/退款」：选「原路退款」直接扣减本单收入与成本；选「转为客户挂账余额」则自动记入客户挂账账本。",
          "下次客户下单时，在「价格与成本核算」里一键抵扣挂账余额：仅减少客户本次实付现金，绝不压低新订单的真实利润！",
        ],
        target: "trade-detail-items",
        needsOrderDetail: true,
      },
      {
        id: "boss-credits",
        title: "6. 客户 CRM 与「仅看有挂账余额」筛选",
        summary: "在「客户」页签顶部可一键勾选「仅看有挂账余额」，快速盘点所有老客户未抵扣余额与完整往来流水。",
        bullets: [
          "点击任意客户行的「挂账余额」按钮，即可核对缺货转入、新单抵扣、手工期初或退还结清明细。",
        ],
        target: "trade-tab-customers",
        preferredView: "customers",
      },
    ],
  },
  {
    id: "sales",
    label: "外贸业务员",
    shortDesc: "录单、核算、缺货挂账与客户跟进",
    steps: [
      {
        id: "sales-create",
        title: "1. 四种录单入口 + Ordoro 重新导入",
        summary: "无论 Ordoro 一件代发还是信用卡/T/T 直单，都能快速建单、自动防重，并支持对旧 Ordoro 订单一键重新导入纠正金额。",
        bullets: [
          "「导入订单 ▾」支持：同步 Ordoro（已导入订单支持点「重新导入」按整单总金额重算，同时完整保留已录的采购价、供应商、货代运费和实拍图）、导入 Excel 或让 AI 读表自动防重建单。",
          "「录入成交订单」适合信用卡/电汇直单：支持直接从 Excel 复制多行 SKU/数量/售价/采购价一键粘贴。",
        ],
        target: "trade-create-actions",
        preferredView: "orders",
      },
      {
        id: "sales-orders",
        title: "2. 订单列表展开型号 + 关闭详情记忆滚动位置",
        summary: "列表支持按环节、月度账期、快捷筛选排查订单，直接点击行首箭头即可展开全部型号与数量，无需反复进详情。",
        bullets: [
          "打开右侧订单详情抽屉后，关闭抽屉会自动停留在你刚才浏览的列表位置，不会跳回页面顶部。",
          "订单顶部显示当前环节。点击待补提示可定位到相应区域，资料齐全后即可推进。",
        ],
        target: "trade-view-tabs",
        preferredView: "orders",
      },
      {
        id: "sales-pricing",
        title: "3. 统一「价格与成本核算」窗口（实时双模板预览）",
        summary: "从「价格与成本核算」核对售价、采购单价、货代运费、汇率和挂账。",
        bullets: [
          "Ordoro 含费总额直接计入收入。客户支付的 PayPal 附加费包含在总额中，核对后填入采购单价、汇率和实际运费。",
          "手工/信用卡订单使用「逐项明细模板」，填单件卖价、客户付运费、采购单价与实际运费；缺货抵扣与后端保存结果逐分一致。",
        ],
        target: "trade-detail-actions",
        needsOrderDetail: true,
      },
      {
        id: "sales-shortage",
        title: "4. 遇到无货：一键「缺货/退款」或转挂账",
        summary: "产品行末尾点击「缺货/退款」，支持整行或部分数量取消（例如买了 2 个型号，1 个没货）。",
        bullets: [
          "Ordoro 老客户不走 PayPal 退款：选「转为客户挂账余额」，系统自动扣减本单利润并存进客户账本，下一单录单时点「一键抵扣」。",
          "信用卡/批单退回单个型号：选「原路退款」，该型号货款与对应运费自动从本单剔除，剩余有货产品继续正常采购发货。",
        ],
        target: "trade-detail-items",
        needsOrderDetail: true,
      },
      {
        id: "sales-customers",
        title: "5. 客户档案与挂账余额查询",
        summary: "在「客户」列表一眼可见每位老客户的往来订单数与当前挂账余额。",
        bullets: [
          "点击客户行上的「挂账余额」按钮即可核对历次缺货转入、新单抵扣和退还结清流水。",
        ],
        target: "trade-tab-customers",
        preferredView: "customers",
      },
    ],
  },
  {
    id: "buyer",
    label: "专职采购员",
    shortDesc: "只看采购任务、供应商与进价成本",
    steps: [
      {
        id: "buyer-scope",
        title: "1. 采购专属视角（隐私自动隔离）",
        summary: "系统已为您过滤出采购相关任务与数据，页面简洁无干扰。",
        bullets: [
          "界面仅展示产品 SKU、规格、有效采购数量、供应商与人民币采购价；对客售价、客户联系与利润字段自动隐藏。",
        ],
        target: "trade-kpi",
        preferredView: "orders",
      },
      {
        id: "buyer-suppliers",
        title: "2. 维护供应商库与历史进价",
        summary: "在「供应商」页签管理国内合作工厂、联系方式与默认币种，录采购价时可快速联想匹配。",
        bullets: [
          "录入过的 SKU 采购单价会自动沉淀，后续同型号询价/采购可直接参考。",
        ],
        target: "trade-tab-suppliers",
        preferredView: "suppliers",
      },
      {
        id: "buyer-execute",
        title: "3. 录入供应商、采购单价并标记状态",
        summary: "打开处于「采购」环节的订单，在产品明细中直接行内填写供应商与人民币采购单价。",
        bullets: [
          "买到货后将环节状态改为「已采购」；若确实找不到货，标记「没买到」并通知业务员在系统里登记「缺货退款 / 转客户挂账」。",
          "全部有效产品标记完成后，点击底部「推进到下一环节」交棒给仓管入库。",
        ],
        target: "trade-detail-items",
        needsOrderDetail: true,
      },
    ],
  },
  {
    id: "receiving",
    label: "仓管入库",
    shortDesc: "核对实到数量与异常反馈",
    steps: [
      {
        id: "recv-queue",
        title: "1. 查看「到货」待入库订单",
        summary: "点击环节进度条上的「到货」按钮，集中筛选所有待收货的订单（未到齐单量会高亮提示）。",
        bullets: [
          "重点核对供应商快递包裹上的 SKU 与系统订单的有效数量。",
        ],
        target: "trade-kpi",
        preferredView: "orders",
      },
      {
        id: "recv-check",
        title: "2. 登记实到数量（自动跳过已缺货取消项）",
        summary: "打开订单后，在产品明细表中填写「实到数量」或直接将状态设为「全部到货」。",
        bullets: [
          "若业务员已对某个 SKU 登记「缺货退款/转挂账」，系统只要求验收剩余有效数量，已取消行不会卡住入库。",
          "全部有效产品到齐后，点击底部「推进到下一环节」转交质检或装箱。",
        ],
        target: "trade-detail-items",
        needsOrderDetail: true,
      },
    ],
  },
  {
    id: "inspection",
    label: "质检验货",
    shortDesc: "验货合格数量与实拍留档",
    steps: [
      {
        id: "insp-queue",
        title: "1. 打开待质检订单并核对合格数",
        summary: "在产品明细表中填写每个 SKU 的「合格数量」或直接切换质检结果为「合格」。",
        bullets: [
          "发现破损、错发或数量不符时，可使用底部的「退回上一环节」写明返工原因退回采购或仓库。",
        ],
        target: "trade-detail-items",
        needsOrderDetail: true,
      },
      {
        id: "insp-photos",
        title: "2. 上传质检实拍照片（手机支持直接拍照）",
        summary: "点击订单顶部醒目的「上传装箱图 / 实拍」按钮或产品行内的「传实拍」入口。",
        bullets: [
          "照片会自动按订单与 SKU 归档到图库，支持直接发给海外客户确认发货前状态。",
        ],
        target: "trade-detail-actions",
        needsOrderDetail: true,
      },
    ],
  },
  {
    id: "packing",
    label: "装箱打单",
    shortDesc: "Ordoro 装箱单、外箱标签和装箱实拍图",
    steps: [
      {
        id: "pack-ordoro",
        title: "1. 打印 Ordoro 装箱单",
        summary: "点击「装箱单」，核对 Ordoro 单号，预览并打印。",
        bullets: [
          "使用 Letter 横向双栏排版，显示客户价格和总额，打印前请核对收货人和商品。",
        ],
        target: "trade-detail-actions",
        needsOrderDetail: true,
      },
      {
        id: "pack-sku",
        title: "2. 编辑外箱标签并保存模板",
        summary: "点击「外箱标签」，设置纸张宽高，在表格中编辑内容并核对型号和数量。",
        bullets: [
          "调整好样式后可保存为公司通用或客户专属模板，下次同客户直接套用打印。",
        ],
        target: "trade-detail-actions",
        needsOrderDetail: true,
      },
      {
        id: "pack-photos",
        title: "3. 登记箱规并上传装箱实拍图",
        summary: "填写每个纸箱的长宽高/毛重与装箱数量，并上传封箱前/封箱后照片，完成后推进至「发往货代」。",
        bullets: [
          "手机端支持多张连拍上传，上传区已加大显示，操作顺手防漏拍。",
        ],
        target: "trade-detail-items",
        needsOrderDetail: true,
      },
    ],
  },
  {
    id: "shipment",
    label: "货代与国际发货",
    shortDesc: "先发上海/宁波货代，再走 DHL/FedEx/UPS 国际单号与实付运费",
    steps: [
      {
        id: "ship-forwarder",
        title: "1. 发往上海/宁波等货代并登记国内快递单号",
        summary: "在「发往货代」环节选择发往上海货代、宁波货代或其他网点，填写顺丰/德邦等国内快递单号并标记已发出或货代已签收。",
        bullets: [
          "支持在订单列表用快捷筛选「待发货代」「上海货代」「宁波货代」一眼排查未发出的货。",
          "多单合并发往同一货代时，可勾选多单后点击「批量发往货代」一次登记完成！",
        ],
        target: "trade-kpi",
        preferredView: "orders",
      },
      {
        id: "ship-queue",
        title: "2. 进入「国际发货」回填 DHL / FedEx / UPS 运单",
        summary: "货代收货出国际单后，在「国际发货」包裹面板中填写国际快递公司与运单号，面板顶部会自动展示前序货代网点（上海/宁波）和国内单号。",
        bullets: [
          "支持一单拆分为多个包裹（不同货代网点、不同国际快递渠道与运单号）。",
        ],
        target: "trade-kpi",
        preferredView: "orders",
      },
      {
        id: "ship-cost",
        title: "3. 录入国内货代实际运费（CNY）并标记已发货",
        summary: "可在发货包裹面板录入各包裹运费，也可在「价格与成本核算」中一次性填写国内货代总运费（CNY）。",
        bullets: [
          "录入实际货代运费后，系统立即自动算出「运费毛利 = 客户付运费折 CNY − 国内货代实际运费」。",
          "全部包裹标记为「已发货」后，点击「完成订单」，系统自动锁定最终利润并计入老板面板月报！",
        ],
        target: "trade-detail-profit",
        needsOrderDetail: true,
      },
    ],
  },
];

export function detectDefaultGuideRole(access: TradeAccessProfile | null): TradeGuideRoleId {
  if (!access) return "sales";
  if (access.is_admin || access.is_manager || access.can_view_boss_panel) return "boss";
  if (access.is_procurement_only) return "buyer";
  const codes = (access.position_codes || []).map((c) => c.toLowerCase());
  if (codes.some((c) => c.includes("pack"))) return "packing";
  if (codes.some((c) => c.includes("ship") || c.includes("logistics") || c.includes("forwarder"))) return "shipment";
  if (codes.some((c) => c.includes("inspect") || c.includes("qc"))) return "inspection";
  if (codes.some((c) => c.includes("receiv") || c.includes("warehouse"))) return "receiving";
  if (codes.some((c) => c.includes("purchas") || c.includes("buyer"))) return "buyer";
  return "sales";
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function TradeInteractiveGuide({
  open,
  initialRole,
  tradeAccess,
  hasOrderDetailOpen,
  onSwitchView,
  onOpenSampleOrder,
  onClose,
}: {
  open: boolean;
  initialRole?: TradeGuideRoleId;
  tradeAccess: TradeAccessProfile | null;
  hasOrderDetailOpen: boolean;
  onSwitchView: (view: TradeGuideView) => void;
  onOpenSampleOrder?: () => void;
  onClose: () => void;
}) {
  const defaultRole = useMemo(
    () => initialRole || detectDefaultGuideRole(tradeAccess),
    [initialRole, tradeAccess],
  );
  const [roleId, setRoleId] = useState<TradeGuideRoleId>(defaultRole);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  useEffect(() => {
    if (open) {
      setRoleId(defaultRole);
      setStepIndex(0);
    }
  }, [open, defaultRole]);

  const track = useMemo(
    () => TRADE_GUIDE_TRACKS.find((t) => t.id === roleId) || TRADE_GUIDE_TRACKS[0],
    [roleId],
  );
  const step = track.steps[Math.min(stepIndex, track.steps.length - 1)] || track.steps[0];

  // Auto-switch main tab when step specifies a view and the user has permission
  useEffect(() => {
    if (!open || !step.preferredView || hasOrderDetailOpen) return;
    if (step.preferredView === "boss" && !tradeAccess?.can_view_all_orders) return;
    if (step.preferredView === "customers" && !tradeAccess?.can_view_customers) return;
    if (step.preferredView === "suppliers" && !tradeAccess?.can_view_suppliers) return;
    onSwitchView(step.preferredView);
  }, [open, step, hasOrderDetailOpen, tradeAccess, onSwitchView]);

  const measureTarget = useCallback(() => {
    if (typeof window === "undefined") return;
    setViewport({ width: window.innerWidth, height: window.innerHeight });
    if (!open || !step?.target) {
      setRect(null);
      return;
    }
    const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    if (!el) {
      setRect(null);
      return;
    }
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      setRect(null);
      return;
    }
    const pad = 6;
    setRect({
      top: Math.max(8, box.top - pad),
      left: Math.max(8, box.left - pad),
      width: Math.min(window.innerWidth - 16, box.width + pad * 2),
      height: Math.min(window.innerHeight - 16, box.height + pad * 2),
    });
  }, [open, step]);

  // Smooth-scroll target into view and watch DOM mutations when step changes
  useEffect(() => {
    if (!open || !step?.target) {
      setRect(null);
      return;
    }
    let scrolled = false;
    const locate = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
      if (el) {
        if (!scrolled) {
          scrolled = true;
          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
        }
        window.requestAnimationFrame(measureTarget);
      } else {
        setRect(null);
      }
    };
    const timer = window.setTimeout(locate, 60);
    const settleTimer = window.setTimeout(measureTarget, 260);
    const observer =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => locate())
        : null;
    observer?.observe(document.body, { childList: true, subtree: true });
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer);
      observer?.disconnect();
    };
  }, [open, step, hasOrderDetailOpen, measureTarget]);

  useLayoutEffect(() => {
    if (!open) return;
    measureTarget();
    const onResizeOrScroll = () => measureTarget();
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [open, measureTarget]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") setStepIndex((i) => Math.min(track.steps.length - 1, i + 1));
      else if (e.key === "ArrowLeft") setStepIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, track.steps.length]);

  if (!open) return null;

  const isMobile = viewport.width < 640;
  const cardWidth = isMobile ? viewport.width - 24 : 430;
  const cardMaxHeight = isMobile ? Math.min(460, viewport.height * 0.62) : 520;

  let cardStyle: React.CSSProperties;
  if (isMobile) {
    cardStyle = {
      left: 12,
      right: 12,
      bottom: 14,
      maxHeight: cardMaxHeight,
    };
  } else if (rect) {
    const spaceBelow = viewport.height - (rect.top + rect.height);
    const placeBelow = spaceBelow >= 300 || rect.top < 260;
    const top = placeBelow
      ? Math.min(viewport.height - 340, rect.top + rect.height + 14)
      : Math.max(16, rect.top - 340);
    const left = Math.min(
      Math.max(16, rect.left),
      Math.max(16, viewport.width - cardWidth - 16),
    );
    cardStyle = {
      top,
      left,
      width: cardWidth,
      maxHeight: cardMaxHeight,
    };
  } else {
    cardStyle = {
      top: Math.max(24, (viewport.height - 420) / 2),
      left: Math.max(16, (viewport.width - cardWidth) / 2),
      width: cardWidth,
      maxHeight: cardMaxHeight,
    };
  }

  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= track.steps.length - 1;
  const waitingForOrder = Boolean(step.needsOrderDetail && !hasOrderDetailOpen && !rect);

  return (
    <div className="fixed inset-0 z-[120] pointer-events-none" data-interactive-guide>
      {/* Dim backdrop with spotlight hole */}
      {rect ? (
        <div
          className="fixed inset-0 pointer-events-auto transition-all duration-200"
          onClick={onClose}
          style={{
            background: "transparent",
          }}
        >
          <div
            className="fixed rounded-xl ring-2 ring-[#2F567E] transition-all duration-200 pointer-events-none"
            style={{
              top: rect.top,
              left: rect.left,
              width: rect.width,
              height: rect.height,
              boxShadow: "0 0 0 9999px rgba(15, 23, 42, 0.50), 0 0 0 4px rgba(47, 86, 126, 0.35)",
            }}
          />
        </div>
      ) : (
        <div
          className="fixed inset-0 bg-slate-950/45 pointer-events-auto"
          onClick={onClose}
        />
      )}

      {/* Interactive Guide Popover Card */}
      <div
        role="dialog"
        aria-label="分岗位浏览器实景操作引导"
        style={cardStyle}
        className="fixed z-[125] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/25 pointer-events-auto"
      >
        {/* Header + Role Switcher */}
        <div className="border-b border-slate-100 bg-slate-50/90 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2F567E] text-white">
                <Compass className="h-4 w-4" />
              </span>
              <div>
                <div className="text-xs font-semibold text-slate-900">分岗位浏览器实景指引</div>
                <div className="text-[11px] text-slate-500">
                  第 {stepIndex + 1} / {track.steps.length} 步 · {track.label}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              title="关闭引导（Esc）"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Role pills */}
          <div className="mt-2.5 flex gap-1 overflow-x-auto pb-0.5 [&::-webkit-scrollbar]:hidden">
            {TRADE_GUIDE_TRACKS.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setRoleId(r.id);
                  setStepIndex(0);
                }}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  r.id === roleId
                    ? "bg-[#2F567E] text-white shadow-2xs"
                    : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {/* Step Content */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5 text-sm">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">{step.title}</h4>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{step.summary}</p>
          </div>

          <ul className="space-y-2 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 text-xs leading-relaxed text-slate-700">
            {step.bullets.map((bullet, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                <span>{bullet}</span>
              </li>
            ))}
          </ul>

          {waitingForOrder && onOpenSampleOrder && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#2F567E]/25 bg-[#2F567E]/[0.05] px-3 py-2.5 text-xs">
              <span className="text-slate-700">该步骤对应订单详情页内的操作区，可一键打开示例订单高亮定位。</span>
              <button
                type="button"
                onClick={onOpenSampleOrder}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#254668]"
              >
                <Sparkles className="h-3 w-3" />
                打开订单定位
              </button>
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5">
          <Link
            href={`/trade/guide?role=${roleId}`}
            onClick={onClose}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#2F567E] hover:underline"
          >
            <BookOpen className="h-3.5 w-3.5" />
            完整图文手册
            <ExternalLink className="h-3 w-3" />
          </Link>
          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                上一步
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254668]"
              >
                完成引导
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(track.steps.length - 1, i + 1))}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white hover:bg-[#254668]"
              >
                下一步
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
