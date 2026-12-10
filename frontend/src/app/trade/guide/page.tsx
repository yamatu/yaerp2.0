"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  BookOpen,
  Boxes,
  Calculator,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  CloudDownload,
  Compass,
  CreditCard,
  Lightbulb,
  PackageCheck,
  Printer,
  RotateCcw,
  Settings,
  ShieldCheck,
  Ship,
  ShoppingCart,
  Sparkles,
  Tag,
  UserCheck,
  Wallet,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { AuthGuard } from "@/components/auth/AuthGuard";
import type { TradeGuideRoleId } from "@/components/trade/TradeInteractiveGuide";

const B = ({ children }: { children: ReactNode }) => (
  <span className="mx-0.5 inline-flex items-center rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[12px] font-semibold text-slate-800 shadow-2xs">
    {children}
  </span>
);

interface RoleHandbook {
  id: TradeGuideRoleId;
  label: string;
  badge: string;
  icon: LucideIcon;
  summary: string;
  permissions: {
    canSee: string[];
    hidden: string[];
  };
  sopSteps: Array<{
    title: string;
    detail: ReactNode;
    tips?: string;
  }>;
  checklist: string[];
}

const ROLE_HANDBOOKS: RoleHandbook[] = [
  {
    id: "boss",
    label: "老板 / 管理员",
    badge: "全局经营与权限",
    icon: BarChart3,
    summary: "配置全公司职位与保密权限、配置 Ordoro API、核查老板面板每月业务员真实利润与客户挂账余额。",
    permissions: {
      canSee: [
        "全部业务员的订单、型号明细、对客售价、采购成本与真实利润",
        "老板面板（按月/按年、按业务员/客户/型号/供应商利润排行）",
        "全部客户挂账余额账本、权限与职位配置、附着业务员协作视角",
      ],
      hidden: ["无隐藏限制（拥有全局审计与配置权）"],
    },
    sopSteps: [
      {
        title: "配置职位岗位与保密隔离",
        detail: (
          <>
            点击外贸中心右上角 <B>流程与权限</B>：在「职位与交接」为采购员、仓管、质检、装箱、物流分配成员。
            <strong>专职采购员</strong>会自动隐藏客户资料、对客售价、客户挂账和利润，仅能看到 SKU、数量、供应商与人民币采购价。
          </>
        ),
        tips: "在「Ordoro 账号」页签填好 Client ID / Secret 后，业务员和打包员即可一键同步订单、导出原版面单与装箱单。",
      },
      {
        title: "在「老板面板」查看每位业务员本月真实利润",
        detail: (
          <>
            切换顶部页签至 <B>老板面板</B>，选择月份或年度，可直接查看每位业务员的成交单数、有效件数、总收入、采购成本、货代运费与真实净利；
            点击任意业务员行可展开每笔订单的型号与盈利详情。
          </>
        ),
      },
      {
        title: "使用「附着业务员」协助操作",
        detail: (
          <>
            如需替某位业务员修改订单、核对 Excel 或调整 Ordoro 订单，可在顶部导航栏点击 <B>附着业务员</B> 临时以该员工视角协同操作，操作完随时退出附着。
          </>
        ),
      },
      {
        title: "核对客户挂账余额与账期",
        detail: (
          <>
            在 <B>客户</B> 列表中可直接看到每位老客户当前的 <B>挂账余额</B> 徽标，点击即可打开往来流水账本，查看每笔缺货转入、新单抵扣或原路退还记录。
          </>
        ),
      },
    ],
    checklist: [
      "已为所有员工分配岗位（特别是专职采购员需确认未兼任业务/管理员）",
      "已核对当月结汇汇率，所有已发货订单均已填好国内货代实际运费（CNY）",
      "每月结算前抽查「缺货/退款」与「客户挂账余额」是否与 PayPal/银行流水一致",
    ],
  },
  {
    id: "sales",
    label: "外贸业务员",
    badge: "录单 / 核算 / 挂账",
    icon: Calculator,
    summary: "负责 Ordoro 同步或线下信用卡/AI 建单、统一核算售价与货代运费、处理缺货退款与老客户挂账抵扣。",
    permissions: {
      canSee: [
        "自己负责的客户档案、订单全流程、对客售价、采购成本与实时利润",
        "客户挂账余额账本与历史抵扣流水",
        "AI 读表自动建单、Excel 导入与 Ordoro 同步",
      ],
      hidden: ["其他业务员的客户资料、订单与利润数据（管理员除外）"],
    },
    sopSteps: [
      {
        title: "第一步：快速录单（4 种入口按场景选）",
        detail: (
          <>
            <strong>Ordoro 一件代发：</strong>点右上角 <B>导入订单 ▾</B> → <B>从 Ordoro 同步导入</B>，系统自动识别已导入过的订单绝不重复。
            <br />
            <strong>信用卡 / 线下直单：</strong>点 <B>录入成交订单</B> 手工录入（支持直接从 Excel 复制多行 SKU/数量/售价/采购价粘贴）；
            或者用右侧 <B>AI 助手</B> 读取你的成交表自动批量导入 ERP（系统按客户名 + 日期 + 型号智能去重并自动打上「AI 自动导入」标记）。
          </>
        ),
      },
      {
        title: "第二步：统一「价格与成本核算」",
        detail: (
          <>
            打开订单后点击 <B>价格与成本核算</B>（或利润卡右上角 <B>核算 / 录货代运费</B>），在同一窗口完成：
            单件售价、客户付运费（多件填该行总运费）、PayPal 5% 手续费、结汇汇率、采购单价（CNY）、国内货代实际运费（CNY）及附加成本。
          </>
        ),
        tips: "售价与采购价一律填「单件价格」，系统自动乘以有效数量展示小计，绝不再混淆 2 件总价和单价。",
      },
      {
        title: "第三步：遇到无货，点产品行末「缺货/退款」",
        detail: (
          <>
            <strong>场景 A（Ordoro 老客户不退 PayPal，下次抵扣）：</strong>选择 <B>转为客户挂账余额</B>，填缺货数量与退还运费，本单收入与利润立即归零/扣减，金额自动存入客户余额账本。
            <br />
            <strong>场景 B（信用卡/批单 2 个型号 1 个无货）：</strong>选择 <B>原路退款给客户</B>，该型号直接从本单收入、成本与采购/入库卡点中剔除，另一个有货型号继续正常发货！
          </>
        ),
      },
      {
        title: "第四步：老客户下一次下单时一键抵扣挂账",
        detail: (
          <>
            录入新订单或在旧单点 <B>价格与成本核算</B> 时，顶部会自动提示「该客户有可用挂账余额 XXX」，点击 <B>一键抵扣</B> 即可：
            <strong>客户本次实付金额减少，但本单真实收入与利润依然按全额核算</strong>，账目完全对得上！
          </>
        ),
      },
    ],
    checklist: [
      "Ordoro PayPal 单记得点一下「PayPal 5%」按钮（客户代付手续费，不计入利润）",
      "国内货代报完价后，第一时间填进「国内货代实际运费（CNY）」看真实运费毛利",
      "找不到货时务必用「缺货/退款」登记，不要直接硬改售价以免丢掉历史对账记录",
    ],
  },
  {
    id: "buyer",
    label: "专职采购员",
    badge: "只看采购与进价",
    icon: ShoppingCart,
    summary: "专注找货比价、联系国内供应商、录入人民币采购单价并推进到货；界面自动屏蔽对客售价、客户联系与利润。",
    permissions: {
      canSee: [
        "分配到采购环节及后续跟进的订单 SKU、规格、图片与有效采购数量",
        "供应商库、历史采购单价、订单采购状态与到货进度",
      ],
      hidden: [
        "客户姓名/公司/联系方式/收货地址（后端自动脱敏）",
        "对客售价、客户付运费、PayPal 手续费、客户挂账余额、订单利润与老板面板",
      ],
    },
    sopSteps: [
      {
        title: "筛选「采购中」待办订单",
        detail: (
          <>
            进入外贸中心，点击顶部 <B>采购中</B> 卡片即可聚焦全部待找货/待下单的订单；点开任意订单直接看到 SKU、有效数量和参考图片。
          </>
        ),
      },
      {
        title: "录入供应商与人民币采购单价",
        detail: (
          <>
            在「产品与流程数据」表格中，直接点击对应行的 <B>供应商</B> 和 <B>采购单价</B> 格子行内编辑（单位为人民币 CNY），系统自动显示「单价 × 数量 = 采购小计」。
          </>
        ),
      },
      {
        title: "标记「已采购」或「没买到」并推进",
        detail: (
          <>
            下单完成后把环节状态改为 <B>已采购</B>；若国内停产或实在找不到货，改为 <B>没买到</B> 并提醒业务员点击「缺货/退款」做退款或客户挂账处理。
            所有有效行买齐后点击底部 <B>推进到下一环节</B> 交给仓管收货。
          </>
        ),
      },
    ],
    checklist: [
      "采购单价务必填「单件人民币进价」，不要填多件总价",
      "已由业务员登记「缺货退款/转挂账」的 SKU 会自动划横线跳过，无需采购",
    ],
  },
  {
    id: "receiving",
    label: "仓管入库",
    badge: "收货点验入库",
    icon: Warehouse,
    summary: "核对国内供应商发来的快递包裹，登记每个 SKU 的实到数量并交棒给质检或装箱。",
    permissions: {
      canSee: ["待入库订单的 SKU、图片、有效数量、供应商物流与实到数量"],
      hidden: ["对客售价、采购单价与订单利润"],
    },
    sopSteps: [
      {
        title: "筛选「仓库环节」订单",
        detail: (
          <>
            点击顶部 <B>仓库环节</B> 卡片查看待收货订单，打开后核对实物 SKU 与有效数量（若某型号已部分缺货取消，系统已标明「有效 X 件」）。
          </>
        ),
      },
      {
        title: "登记实到数量并推进",
        detail: (
          <>
            将对应行的到货状态选为 <B>全部到货</B>（系统自动填满有效数量），或手动填写部分实到数量；确认齐全后点底部 <B>推进到下一环节</B>。
          </>
        ),
      },
    ],
    checklist: [
      "外箱破损或少件时先填实际收到的数量，并在备注写明缺口通知采购追发",
      "全部有效件到齐后再点击推进，避免下游质检漏检",
    ],
  },
  {
    id: "inspection",
    label: "质检验货",
    badge: "验货拍照留档",
    icon: ClipboardCheck,
    summary: "核验产品型号、成色与通电状态，登记合格数量并上传高清质检实拍图。",
    permissions: {
      canSee: ["待质检订单的产品明细、参考图片、到货数量与质检照片库"],
      hidden: ["对客售价、采购成本与订单利润"],
    },
    sopSteps: [
      {
        title: "核对合格数量",
        detail: (
          <>
            打开待质检订单，将各行质检结果选为 <B>合格</B>（自动填充合格数量）；如发现错货或不良品，点底部 <B>退回上一环节</B> 填写返工原因。
          </>
        ),
      },
      {
        title: "上传质检实拍图（支持手机直拍）",
        detail: (
          <>
            点击行内 <B>传实拍</B> 或顶部醒目的 <B>上传装箱图</B> 按钮，直接拍照或批量拖拽上传，照片自动绑定订单与 SKU 归档。
          </>
        ),
      },
    ],
    checklist: [
      "至少上传 1 张清晰铭牌/实拍图后再推进至装箱环节",
    ],
  },
  {
    id: "packing",
    label: "装箱打单",
    badge: "面单 / 装箱单 / SKU标",
    icon: Boxes,
    summary: "打印 Ordoro 原版面单与装箱单、使用画布编辑器自定义打印 SKU 标签、登记纸箱箱规并上传封箱实拍图。",
    permissions: {
      canSee: ["收货地址、产品 SKU 与有效数量、Ordoro 面单/装箱单、SKU 标签模板与装箱图"],
      hidden: ["对客售价、采购单价与订单利润"],
    },
    sopSteps: [
      {
        title: "打印 Ordoro 面单与原版装箱单",
        detail: (
          <>
            打开订单点击最左侧深蓝按钮 <B>Ordoro 面单与装箱单</B>：支持直接导出 Ordoro 后台已配置好的原版 PDF 装箱单与面单，也可使用自定义中文无乱码模板。
          </>
        ),
      },
      {
        title: "可视化画布自定义 SKU 标签并存模板",
        detail: (
          <>
            点 <B>SKU 标签</B> 打开画布编辑器：像画图一样拖拽调整边框/行高列宽，<strong>双击任意单元格文字直接修改</strong>，满意后点「保存模板」供下次一键复用。
          </>
        ),
      },
      {
        title: "填写箱规并上传装箱实拍图",
        detail: (
          <>
            填写纸箱长宽高、毛重与装入数量，点击醒目的 <B>上传装箱图</B> 卡片批量上传封箱照片（手机可直接连拍），完成后推进至「物流发货」。
          </>
        ),
      },
    ],
    checklist: [
      "核对装箱单上的 Part Number 与数量是否与有效数量一致（跳过已缺货取消行）",
      "纸箱长宽高与毛重填写准确，方便物流核算体积重与货代费用",
    ],
  },
  {
    id: "shipment",
    label: "物流发货",
    badge: "运单号与货代运费",
    icon: Ship,
    summary: "拆分包裹绑定国际快递单号、录入国内货代实际人民币运费并完结订单。",
    permissions: {
      canSee: ["收货地址、箱规、包裹运单号与实际运费录入"],
      hidden: ["客户对客售价与利润明细（仅负责人/管理员可见）"],
    },
    sopSteps: [
      {
        title: "添加发货包裹并填入物流单号",
        detail: (
          <>
            在订单详情的「发货包裹」区域填写承运商（DHL/FedEx/UPS/货代）与运单号；多箱走不同渠道可拆成多个包裹。
          </>
        ),
      },
      {
        title: "录入国内货代实际运费（CNY）并标记已发货",
        detail: (
          <>
            填入货代实报的人民币运费，并将包裹状态切换为 <B>已发货</B>；点击底部 <B>完成订单</B>，系统自动锁定最终真实利润并同步至老板面板！
          </>
        ),
      },
    ],
    checklist: [
      "所有包裹状态均已改为「已发货」且已回填运单号",
      "国内货代实际运费（CNY）已填准确，便于财务核对运费毛利",
    ],
  },
];

export default function TradeGuidePage() {
  const [selectedRole, setSelectedRole] = useState<TradeGuideRoleId>("sales");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const role = new URLSearchParams(window.location.search).get("role") as TradeGuideRoleId | null;
    if (role && ROLE_HANDBOOKS.some((r) => r.id === role)) {
      setSelectedRole(role);
    }
  }, []);

  const currentHandbook = useMemo(
    () => ROLE_HANDBOOKS.find((r) => r.id === selectedRole) || ROLE_HANDBOOKS[0],
    [selectedRole],
  );
  const CurrentIcon = currentHandbook.icon;

  return (
    <AuthGuard>
      <div className="min-h-screen bg-[#f5f7fa] text-slate-900">
        {/* Sticky Top Header */}
        <header className="sticky top-[var(--mobile-impersonation-offset)] z-20 border-b border-slate-200 bg-white/95 backdrop-blur md:top-[var(--app-topbar-height)]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
            <div className="flex items-center gap-3">
              <Link
                href="/trade"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                返回外贸中心
              </Link>
              <div>
                <h1 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <BookOpen className="h-4 w-4 text-[#2F567E]" />
                  YaERP 外贸全岗位操作手册与利润核算指南
                </h1>
                <p className="text-xs text-slate-500">
                  按职位查看标准流程，或点击右侧按钮直接在浏览器高亮演示每一步操作
                </p>
              </div>
            </div>
            <Link
              href={`/trade?tour=1&role=${selectedRole}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#254668]"
            >
              <Compass className="h-4 w-4" />
              在浏览器中实景演示「{currentHandbook.label}」
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </header>

        <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 md:px-6">
          {/* Core Business & Profit Formula Playbook (Directly answers user's 2 core scenarios!) */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
            <div className="border-b border-slate-100 bg-gradient-to-r from-[#2F567E]/[0.06] via-white to-slate-50 px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#2F567E]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                    <Calculator className="h-3 w-3" /> 核心账务口径（全员必读）
                  </span>
                  <h2 className="mt-1.5 text-lg font-bold text-slate-900">
                    利润核算公式、Ordoro 客户挂账抵扣 &amp; 信用卡部分缺货退款
                  </h2>
                </div>
              </div>
              <div className="mt-3 rounded-xl border border-[#2F567E]/20 bg-white p-3.5 text-xs leading-relaxed text-slate-700">
                <div className="font-semibold text-[#2F567E]">统一利润计算公式（绝不虚增 PayPal 手续费，不漏算货代运费）：</div>
                <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <div className="text-[11px] text-slate-500">① 我方真实净收入（外币）</div>
                    <div className="mt-0.5 font-semibold text-slate-900">有效产品卖价（单价×有效数量）+ 客户付运费</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">客户代付的 PayPal 5% 手续费由平台扣走，仅用于对账、不计入利润。</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2.5">
                    <div className="text-[11px] text-slate-500">② 我方总成本（人民币 CNY）</div>
                    <div className="mt-0.5 font-semibold text-slate-900">采购单价×有效数量 + 国内货代实际运费 + 附加成本</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">运费毛利 = 客户付运费折合 CNY − 国内货代实际运费 CNY。</div>
                  </div>
                  <div className="rounded-lg bg-emerald-50/70 p-2.5">
                    <div className="text-[11px] text-emerald-700">③ 真实净利润（人民币 CNY）</div>
                    <div className="mt-0.5 font-semibold text-emerald-900">我方净收入 × 结汇汇率 − 总成本</div>
                    <div className="mt-0.5 text-[11px] text-emerald-700">已缺货退款 / 转客户挂账的型号自动从收入和成本双向扣减！</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Two Real-World Scenario Cards */}
            <div className="grid divide-y divide-slate-200 md:grid-cols-2 md:divide-x md:divide-y-0">
              {/* Scenario 1: Ordoro + PayPal + Customer Credit Ledger */}
              <div className="p-5">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                    <Wallet className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      场景一：Ordoro 一件代发（PayPal 收款 + 缺货转挂账下次抵扣）
                    </h3>
                    <p className="text-xs text-slate-500">解决“没退 PayPal，下次打款扣掉，导致利润算不对”的痛点</p>
                  </div>
                </div>
                <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-700">
                  <li className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-700">1</span>
                    <span>
                      <strong>正常多件下单：</strong>客户买 2 件（单价 $872.55，运费共收 $80，PayPal 5% 手续费 $91.26）。
                      在 <B>价格与成本核算</B> 填入数量 2、单件售价 872.55、客户付运费 80、采购单价 ¥3,900、国内货代实际运费 ¥420。
                      系统清晰算出：净收入 $1,825.10（不含 PayPal 扣走的 $91.26），采购 ¥7,800 + 货代 ¥420，真实利润一目了然。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-800">2</span>
                    <span>
                      <strong>第 1 单无货、不走 PayPal 退款：</strong>打开订单在产品行点 <B>缺货/退款</B> → 选 <B>转为客户挂账余额</B>。
                      假设该货 $520，保存后：<strong>第 1 单利润自动归零（无虚利润）</strong>，同时客户挂账账本自动记入 <strong className="text-emerald-700">+$520.00</strong>。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[11px] font-bold text-emerald-800">3</span>
                    <span>
                      <strong>第 2 单客户扣掉这笔钱再打款：</strong>第 2 单客户应付 $567（含运费和手续费），实付只转了 $47。
                      在 <B>价格与成本核算</B> 中点顶部黄色条 <B>一键抵扣 $520</B> → <strong>本次需实付显示 $47（完美对齐 PayPal 流水），而第 2 单的真实利润仍按全额净收入核算！</strong>
                    </span>
                  </li>
                </ol>
              </div>

              {/* Scenario 2: Offline Credit Card + AI Excel Import + Partial Refund */}
              <div className="p-5">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-[#2F567E]">
                    <CreditCard className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      场景二：线下信用卡 / AI 导表批单（部分型号缺货原路退款）
                    </h3>
                    <p className="text-xs text-slate-500">解决“一批货买了 2 个型号，1 个无货退钱，另 1 个照常发货算利润”</p>
                  </div>
                </div>
                <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-700">
                  <li className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-700">1</span>
                    <span>
                      <strong>快速建单不重复：</strong>手工点 <B>录入成交订单</B>，或直接对 AI 助手说「把我当前表格里成交的订单导入 ERP」，
                      AI 会按 <strong>客户名称 + 日期 + 型号</strong> 智能防重并打上「AI 自动导入」标记。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-100 text-[11px] font-bold text-rose-700">2</span>
                    <span>
                      <strong>其中 1 个型号找不到货：</strong>打开订单，在无货那一行末尾点 <B>缺货/退款</B> → 选 <B>原路退款给客户</B>（也支持同一型号 3 件里退 1 件）。
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[11px] font-bold text-emerald-800">3</span>
                    <span>
                      <strong>自动剔除不卡流程：</strong>退掉的型号（及对应退还运费）立即从本单收入、成本、采购/入库/装箱卡点中剔除；
                      剩下的有货型号照常采购、入库、打单、发货并精确算出真实利润！
                    </span>
                  </li>
                </ol>
              </div>
            </div>
          </section>

          {/* Role Switcher Tabs */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">按职位查看全套作业流程（点击切换岗位）</h2>
                <p className="text-xs text-slate-500">每个岗位有清晰的操作步骤、数据权限边界和自查清单</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
              {ROLE_HANDBOOKS.map((role) => {
                const Icon = role.icon;
                const active = role.id === selectedRole;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRole(role.id)}
                    className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                      active
                        ? "border-[#2F567E] bg-[#2F567E] text-white shadow-sm"
                        : "border-slate-200 bg-white text-slate-700 hover:border-[#2F567E]/40 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? "text-white" : "text-[#2F567E]"}`} />
                    <div className="mt-2 text-xs font-bold">{role.label}</div>
                    <div className={`mt-0.5 text-[10px] ${active ? "text-white/80" : "text-slate-400"}`}>
                      {role.badge}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Role Detailed SOP Card */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 bg-slate-50/70 px-5 py-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#2F567E] text-white">
                    <CurrentIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{currentHandbook.label} · 标准化作业流程</h3>
                      <span className="rounded-md bg-[#2F567E]/10 px-2 py-0.5 text-[11px] font-semibold text-[#2F567E]">
                        {currentHandbook.badge}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600">{currentHandbook.summary}</p>
                  </div>
                </div>
                <Link
                  href={`/trade?tour=1&role=${currentHandbook.id}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-white px-3.5 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/[0.06]"
                >
                  <Compass className="h-3.5 w-3.5" />
                  启动「{currentHandbook.label}」实景高亮指引
                </Link>
              </div>

              <div className="grid gap-6 p-5 lg:grid-cols-[1fr_320px]">
                {/* Left: Step-by-step SOP */}
                <div className="space-y-3">
                  {currentHandbook.sopSteps.map((step, idx) => (
                    <div
                      key={step.title}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4"
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#2F567E] text-xs font-bold text-white">
                          {idx + 1}
                        </span>
                        <h4 className="text-sm font-semibold text-slate-900">{step.title}</h4>
                      </div>
                      <div className="mt-2 pl-8 text-xs leading-relaxed text-slate-700">{step.detail}</div>
                      {step.tips && (
                        <div className="mt-2 ml-8 flex items-start gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                          <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span>{step.tips}</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Right: Permission Boundary & Daily Checklist */}
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <ShieldCheck className="h-4 w-4 text-[#2F567E]" />
                      本岗位数据可见边界
                    </div>
                    <div className="mt-3 space-y-2 text-xs">
                      <div className="font-semibold text-emerald-700">可见与可操作：</div>
                      <ul className="space-y-1.5 text-slate-600">
                        {currentHandbook.permissions.canSee.map((item) => (
                          <li key={item} className="flex items-start gap-1.5">
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="pt-2 font-semibold text-slate-500">系统自动隐藏 / 隔离：</div>
                      <ul className="space-y-1.5 text-slate-500">
                        {currentHandbook.permissions.hidden.map((item) => (
                          <li key={item} className="flex items-start gap-1.5">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <UserCheck className="h-4 w-4 text-[#2F567E]" />
                      本岗位交接自查清单
                    </div>
                    <ul className="mt-2.5 space-y-2 text-xs text-slate-700">
                      {currentHandbook.checklist.map((c) => (
                        <li key={c} className="flex items-start gap-2">
                          <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2F567E]" />
                          <span>{c}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Quick Feature Cheat Sheet */}
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: CloudDownload,
                title: "Ordoro 智能同步与面单",
                desc: "自动识别已导入订单防重复；直接导出 Ordoro 原版装箱单/面单或中文自定义装箱单。",
              },
              {
                icon: Tag,
                title: "画布式 SKU 标签编辑器",
                desc: "自由拖拽边框画线、双击直接修改文字并保存为客户/通用模板，打印不乱码。",
              },
              {
                icon: Sparkles,
                title: "工作簿 × ERP × AI 贯通",
                desc: "选中表格单元格直接让 AI 修改内容，或自动识别客户+日期批量导入成交订单。",
              },
              {
                icon: RotateCcw,
                title: "缺货退款 & 挂账账本",
                desc: "支持单型号或部分数量缺货处理，一键原路退款或转老客户挂账余额下次抵扣。",
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.title} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                    <Icon className="h-4 w-4 text-[#2F567E]" />
                    {card.title}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{card.desc}</p>
                </div>
              );
            })}
          </section>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <Settings className="h-3.5 w-3.5" />
              <span>提示：随时可在外贸业务中心右上角点击「实景引导」重新打开浏览器高亮教学。</span>
            </div>
            <div className="flex items-center gap-3">
              <Link href="/trade" className="font-semibold text-[#2F567E] hover:underline">
                回到外贸业务中心
              </Link>
              <Link href={`/trade?tour=1&role=${selectedRole}`} className="font-semibold text-[#2F567E] hover:underline">
                立即开启实景引导 →
              </Link>
            </div>
          </footer>
        </main>
      </div>
    </AuthGuard>
  );
}
