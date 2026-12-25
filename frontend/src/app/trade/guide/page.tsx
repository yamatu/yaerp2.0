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
  MessageCircle,
  MessageSquare,
  PackageCheck,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Ship,
  ShoppingCart,
  Sparkles,
  Tag,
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
    badge: "全局经营与保密管控",
    icon: BarChart3,
    summary: "配置全公司岗位与保密权限、接入 Ordoro API、通过重构后的 5 页签老板 BI 面板核查业务员月利润与客户挂账余额。",
    permissions: {
      canSee: [
        "全部业务员的订单、型号明细、双模板售价、采购成本与真实利润",
        "老板面板 5 大 BI 页签（经营总览 / 业务员利润 / 构成与排行 / 订单与型号台账 / 全景模式）",
        "全部客户挂账余额账本、权限配置、Ordoro 密钥与「附着业务员」视角",
      ],
      hidden: ["无隐藏限制（拥有全局审计与权限配置权）"],
    },
    sopSteps: [
      {
        title: "1. 配置岗位权限与采购保密隔离",
        detail: (
          <>
            在外贸中心右上角打开 <B>流程与权限</B>：为专职采购、仓管、质检、装箱、发货物流分别绑定员工账号。
            <strong>专职采购员</strong>在后端接口层、订单列表、详情抽屉以及 CSV 导出中会自动剔除客户资料、对客售价、客户挂账和利润列。
          </>
        ),
        tips: "在「Ordoro 账号」页签填好 Client ID / Secret 后，业务员可一键同步或重新导入订单，打包员可直接导出 Ordoro 原版装箱单与物流面单。",
      },
      {
        title: "2. 用重构后的 5 页签「老板面板」看业务员月利润",
        detail: (
          <>
            切换至 <B>老板面板</B>：默认 <B>经营总览</B> 聚焦核心 KPI、异常预警、在途管道、<strong>业务员利润汇总表</strong>与趋势图；
            点击任意业务员、客户、SKU 或异常提醒，系统会自动跳转到 <B>订单与型号台账</B> 展开每一笔订单的型号、有效数量、货代运费与真实净利。
          </>
        ),
        tips: "支持一键「同步表格」生成带实时公式的在线工作簿，或点击「导出 Excel」下载财务对账表，也可点击「AI 利润分析」让智能体直接出具复盘建议。",
      },
      {
        title: "3. 使用「附着业务员」远程协同处理订单",
        detail: (
          <>
            顶部导航栏点击 <B>附着业务员</B> 即可临时切换至指定业务员视角，直接协助录单、调整报价或排查工作簿数据，完成后点右上角退出附着即可恢复管理员视角。
          </>
        ),
      },
      {
        title: "4. 定期核对客户挂账余额与账期汇率",
        detail: (
          <>
            在 <B>客户</B> 页签点击 <B>仅看有挂账余额</B>，可立即筛出所有存在未抵扣余额的老客户；点击客户行上的 <B>挂账余额</B> 即可核对每笔缺货转入、新单抵扣或退还流水。
          </>
        ),
      },
    ],
    checklist: [
      "专职采购员仅分配「采购/比价」岗位，确认未误授管理员或业务卖价权限",
      "每月结算前确认所有外币订单已明确填写结汇汇率（系统不盲目套用默认汇率）",
      "已发货订单均已录入国内货代实际运费（CNY），老板面板待核算提醒已清零",
    ],
  },
  {
    id: "sales",
    label: "外贸业务员",
    badge: "录单 · 核算 · 缺货挂账",
    icon: CreditCard,
    summary: "处理 Ordoro 一件代发与信用卡/T/T 直单，使用双模板利润核算、Ordoro 一键重新导入、缺货退款/转挂账及客户跟进。",
    permissions: {
      canSee: [
        "自己名下的客户、往来订单、对客报价、客户付运费、PayPal 手续费与客户挂账余额",
        "Ordoro 同步/重新导入、AI 自动看表建单、PI 发票、面单打印与渠道沟通",
      ],
      hidden: ["其他业务员的私有客户与订单（除非管理员开启跨员可见）"],
    },
    sopSteps: [
      {
        title: "1. 四种录单方式 + Ordoro 重新导入",
        detail: (
          <>
            点击 <B>导入订单</B>。Ordoro 订单可直接同步，已核实收款的待发货订单可勾选收款确认。其他订单选择 <B>合同导入</B>，上传图片或选择 Excel 工作表，核对客户、商品、运费、手续费和总额后确认收款。
            不走 Ordoro 的信用卡/T/T 订单点击 <B>+ 录入成交订单</B>，支持直接从 Excel 复制多行粘贴。
          </>
        ),
      },
      {
        title: "2. 订单列表展开型号 + 记忆滚动位置",
        detail: (
          <>
            在订单列表直接点击行首展开箭头或顶部 <B>展开全部型号</B>，无需打开详情就能一眼确认每个订单里的 SKU 和件数。
            点击 <B>详情</B> 查看右侧抽屉后，关闭抽屉会自动停留在刚才浏览的位置，不再跳回顶部。
          </>
        ),
      },
      {
        title: "3. 抽屉内统一「价格与成本核算」与快捷锚点",
        detail: (
          <>
            订单详情顶部显示当前环节和待补信息。手机上点底部提示可定位到缺少的资料，填完后再推进。
            打开 <B>价格与成本核算</B> 可粘贴含 SKU 和采购单价的表格，核对结算汇率和货代实际运费。客户支付的 PayPal 附加费计入收入，Ordoro 含费总额只计一次。
          </>
        ),
      },
      {
        title: "4. 遇到部分或整单无货：点击「缺货/退款」",
        detail: (
          <>
            在详情的「产品与流程数据」行末点 <B>缺货/退款</B>，输入无货数量：
            <br />• <strong>Ordoro 老客户不走 PayPal 退款</strong>：选 <B>转为客户挂账余额</B>，自动从本单扣除并记入客户账本，下笔订单录单时一键抵扣。
            <br />• <strong>信用卡/批单退单个型号</strong>：选 <B>原路退款</B>，该型号货款自动剔除，其余有货型号继续采购发货。
          </>
        ),
      },
      {
        title: "5. 一键打印面单与装箱单 / WhatsApp & 群聊联动",
        detail: (
          <>
            装箱时点击 <B>装箱单</B> 核对 Ordoro 明细，点击 <B>外箱标签</B> 修改贴纸尺寸、内容和排版。
            在 <B>WhatsApp</B> 工作台可直接与客户聊天并将记录一键转发至 <B>团队频道</B> 协作。
          </>
        ),
      },
    ],
    checklist: [
      "Ordoro 订单使用「Ordoro 整单打包模板」，旧单可通过重新导入一键修正",
      "所有非 CNY 订单已明确填写结汇汇率，且已填国内货代实际运费（CNY）",
      "无货型号务必通过「缺货/退款」处理，不要直接删除整行导致对账丢失",
    ],
  },
  {
    id: "buyer",
    label: "专职采购员",
    badge: "保密视角 · 仅看成本",
    icon: ShoppingCart,
    summary: "专注找货、比价、录人民币采购单价与跟进采购状态；系统自动屏蔽对客售价、客户联系与利润信息。",
    permissions: {
      canSee: [
        "待比价/采购中的订单号、产品 SKU、规格、有效采购数量与客户要求备注",
        "供应商库、历史采购价参考、行内人民币采购单价与采购状态",
      ],
      hidden: [
        "客户名称、公司、邮箱、电话与收货地址",
        "对客售价、Ordoro 导入金额、客户付运费、PayPal 手续费、客户挂账与任何利润/毛利率数据（包括 CSV 导出）",
      ],
    },
    sopSteps: [
      {
        title: "1. 快速锁定待采购任务",
        detail: (
          <>
            打开外贸中心后，进入 <B>采购工作台</B> 页签或点击环节进度条上的 <B>采购</B>，系统自动筛出当前需要找货或下单的订单，展开行首箭头即可查看全部 SKU 与采购件数。
          </>
        ),
      },
      {
        title: "2. 维护供应商库与录入采购单价",
        detail: (
          <>
            在订单详情的「产品与流程数据」表中直接行内选择供应商、录入<strong>单件人民币采购价（CNY）</strong>（系统自动乘以有效采购数量算小计）。新合作工厂可在 <B>供应商</B> 页签随时建档。
          </>
        ),
      },
      {
        title: "3. 找不到货时及时反馈业务员",
        detail: (
          <>
            若某个型号确定停产或无货，将该行状态标记为 <B>没买到</B> 并写清备注，在团队频道 `@业务员` 提醒其通过 <B>缺货/退款</B> 做原路退款或转客户挂账。
          </>
        ),
      },
      {
        title: "4. 全部有货型号下单后交棒仓管",
        detail: (
          <>
            所有有效型号标记为 <B>已采购</B> 并填妥采购单价后，滚动至抽屉底部「推进流转」点击 <B>推进到下一环节</B>，任务自动流转至仓管入库。
          </>
        ),
      },
    ],
    checklist: [
      "每个有效 SKU 均已填好供应商与人民币采购单价（CNY）",
      "无货型号已标记「没买到」并通知业务员登记缺货结算",
      "采购下单完成后及时点击推进，避免订单卡在采购环节",
    ],
  },
  {
    id: "receiving",
    label: "仓管入库",
    badge: "收货清点 · 异常退回",
    icon: Warehouse,
    summary: "按包裹核对供应商来货型号与实到件数，无误后移交质检；少件或错货可一键退回采购重购。",
    permissions: {
      canSee: ["待入库订单的 SKU、型号名称、应到有效数量与采购状态"],
      hidden: ["客户敏感信息、对客售价、采购单价与订单利润"],
    },
    sopSteps: [
      {
        title: "1. 查看待收货清单",
        detail: (
          <>
            点击环节进度条上的 <B>到货</B>（并可勾选 <B>只看未到齐</B>），展开订单型号快速核对今天预计到达的货品。
          </>
        ),
      },
      {
        title: "2. 清点实到数量并标记入库",
        detail: (
          <>
            打开订单详情，逐行核对实到件数（注意：已做缺货取消的数量系统已自动扣除，只按有效数量清点），确认无误后将状态改为 <B>已入库</B>。
          </>
        ),
      },
      {
        title: "3. 来货异常时一键退回采购",
        detail: (
          <>
            发现发错型号、破损或短装，可点击底部的 <B>退回采购重购</B> 并填写原因，订单自动高亮异常横幅交回采购处理。
          </>
        ),
      },
    ],
    checklist: [
      "核对实物型号与系统 SKU 编码完全一致",
      "确认实到件数等于有效数量（非取消前原数量）",
      "清点完毕后及时推进到「质检」环节",
    ],
  },
  {
    id: "inspection",
    label: "质检",
    badge: "通电测试 · 留底实拍",
    icon: ClipboardCheck,
    summary: "核验外观、铭牌型号与功能测试，将质检实拍图上传至醒目的大尺寸照片上传区留档。",
    permissions: {
      canSee: ["待质检订单的产品型号、规格要求与实拍图区"],
      hidden: ["销售价格、采购成本与利润数据"],
    },
    sopSteps: [
      {
        title: "1. 定位待质检订单",
        detail: (
          <>
            筛选 <B>质检</B> 环节打开订单详情，点击吸顶快捷栏 <B>装箱 / 实拍图</B> 直达照片区。
          </>
        ),
      },
      {
        title: "2. 拍摄并上传铭牌/外观/测试实拍图",
        detail: (
          <>
            点击醒目的大框拍照/上传区域（支持手机直接调用相机或电脑拖拽多图），将型号铭牌、配件与测试状态留档，方便业务员发给海外客户确认。
          </>
        ),
      },
      {
        title: "3. 标记合格并推进到装箱",
        detail: (
          <>
            确认产品全部合格后更新行状态并推进至 <B>装箱</B>；不合格品点击 <B>退回采购重购</B>。
          </>
        ),
      },
    ],
    checklist: [
      "铭牌/序列号清晰拍照留底，便于售后追溯",
      "所有有效产品均已核验配件齐全",
      "合格后推进至「装箱」环节",
    ],
  },
  {
    id: "packing",
    label: "装箱打包",
    badge: "装箱单 · 外箱标签",
    icon: PackageCheck,
    summary: "分箱装货，打印 Ordoro 装箱单和外箱标签，上传装箱实拍图。",
    permissions: {
      canSee: ["产品型号、有效数量、收货国家/地址、Ordoro 关联单号、分箱与实拍图"],
      hidden: ["对客售价、采购成本与利润数据（装箱单与面单 PDF 自动不含价格）"],
    },
    sopSteps: [
      {
        title: "1. 打印 Ordoro 装箱单",
        detail: (
          <>
            打开订单详情，点击 <B>装箱单</B>。核对关联单号和预览中的收货信息、商品、单价与总额，再打印放入箱内。
          </>
        ),
        tips: "使用 Letter 横向双栏排版。批量打印时请按 Ordoro 账号分批选择订单。",
      },
      {
        title: "2. 编辑并打印外箱标签",
        detail: (
          <>
            点击 <B>外箱标签</B>，按贴纸实际尺寸填写宽高。可在表格中编辑单元格、粘贴内容和调整行列，核对各箱的型号与数量后再保存模板或打印。
          </>
        ),
      },
      {
        title: "3. 上传装箱实拍图与填写箱规毛重",
        detail: (
          <>
            在 <B>装箱 / 实拍图</B> 区域上传封箱前/称重实拍图，录入纸箱尺寸、重量与件数，完成后推进至 <B>发往货代</B>。
          </>
        ),
      },
    ],
    checklist: [
      "每件货品已贴好对应的 外箱标签或装箱清单",
      "已上传封箱称重实拍图并填好长宽高毛重",
      "Ordoro 订单已核对面单收件人与系统订单一致",
    ],
  },
  {
    id: "shipment",
    label: "发往货代与国际发货",
    badge: "上海/宁波货代 · 国际运单 · 实付运费",
    icon: Ship,
    summary: "先在国内发往上海/宁波等货代并跟踪签收，再由货代走 DHL/FedEx/UPS 国际快递发出，录入国际单号与实付运费（CNY）完成利润结算。",
    permissions: {
      canSee: ["收货地址、箱规件数、上海/宁波货代网点、国内快递单号、国际包裹单号与货代实付运费"],
      hidden: ["对客售价与利润（仅在具备相应权限时可见）"],
    },
    sopSteps: [
      {
        title: "1. 登记发往上海 / 宁波等货代与国内快递单号",
        detail: (
          <>
            在 <B>发往货代</B> 环节一键选择 <B>上海货代</B>、<B>宁波货代</B> 或自定义网点，填写顺丰/德邦等国内快递单号，并更新为「已发往货代」或「货代已签收」。多单发往同一货代时，可在订单列表勾选后点击 <B>批量发往货代</B>。
          </>
        ),
        tips: "在订单列表点击快捷筛选「待发货代」「上海货代」「宁波货代」，可以随时确认哪些货还没发走、哪些货已到哪个货代。",
      },
      {
        title: "2. 转入国际发货并录入 DHL / FedEx / UPS 单号与运费（CNY）",
        detail: (
          <>
            推进至 <B>国际发货</B> 后，在包裹面板录入国际承运商、追踪单号以及<strong>国内货代实际报给我们的运费成本（CNY）</strong>。
          </>
        ),
        tips: "国内货代运费直接关系到老板面板最终利润核算，请务必按真实对账金额准确填写。",
      },
      {
        title: "3. 确认国际发出并完成订单",
        detail: (
          <>
            确认货代已交由国际快递出运并标记全部包裹「已发货」后，点击 <B>推进到业务完成</B>，订单自动归入对应账期的老板面板完成利润统计。
          </>
        ),
      },
    ],
    checklist: [
      "发往上海/宁波等货代网点与国内单号已准确登记，无漏发",
      "国际追踪单号、承运商与货代实际运费（CNY）已填报",
      "发出后推进为「已完成」并同步运单给业务员通知客户",
    ],
  },
];

export default function TradeGuidePage() {
  const [selectedRole, setSelectedRole] = useState<TradeGuideRoleId>("sales");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const roleParam = new URLSearchParams(window.location.search).get("role") as TradeGuideRoleId | null;
    if (roleParam && ROLE_HANDBOOKS.some((r) => r.id === roleParam)) {
      setSelectedRole(roleParam);
    }
  }, []);

  const handbook = useMemo(
    () => ROLE_HANDBOOKS.find((r) => r.id === selectedRole) || ROLE_HANDBOOKS[0],
    [selectedRole],
  );
  const RoleIcon = handbook.icon;

  return (
    <AuthGuard>
      <div className="min-h-screen bg-[#F6F8FB] pb-16 text-slate-800">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-xs">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3">
              <Link
                href="/trade"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                返回外贸 ERP
              </Link>
              <div>
                <div className="flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-[#2F567E]" />
                  <h1 className="text-base font-bold text-slate-900">外贸供应链 ERP 2.0 完整操作手册</h1>
                </div>
                <p className="text-[11px] text-slate-500">
                  适配重构后新版工作台 · 覆盖双模板利润核算、Ordoro 重新导入、缺货挂账账本与 7 大岗位 SOP
                </p>
              </div>
            </div>
            <Link
              href={`/trade?tour=${handbook.id}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2F567E] px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#244568]"
            >
              <Compass className="h-3.5 w-3.5" />
              启动「{handbook.label}」浏览器实景引导
            </Link>
          </div>
        </header>

        <main className="mx-auto max-w-6xl space-y-6 px-4 pt-6 sm:px-6">
          {/* 1. End-to-end 7-Stage Pipeline Overview */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#2F567E]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#2F567E]">
                  <Sparkles className="h-3 w-3" />
                  企业级全链路闭环
                </span>
                <h2 className="mt-1.5 text-base font-bold text-slate-900">一张外贸订单的 7 步流转与角色交接</h2>
              </div>
              <span className="text-xs text-slate-500">每个岗位只看自己该看的数据，完成即交棒下一环节</span>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
              {[
                { step: "01", title: "录单 / 同步", role: "业务员", desc: "Ordoro / 手录 / AI 建单" },
                { step: "02", title: "报价与核算", role: "业务员", desc: "双模板核算 + 确认成交" },
                { step: "03", title: "找货采购", role: "采购员", desc: "保密视角录供应商与进价" },
                { step: "04", title: "仓管入库", role: "仓管", desc: "按有效数量收货清点" },
                { step: "05", title: "质检留档", role: "质检", desc: "外观铭牌测试与拍照" },
                { step: "06", title: "装箱打标", role: "打包员", desc: "Ordoro 装箱单 + 外箱标签" },
                { step: "07", title: "发运结算", role: "物流 / 老板", desc: "录货代运费 → 老板面板净利" },
              ].map((item) => (
                <div key={item.step} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                  <div className="flex items-center justify-between text-[11px] font-bold text-[#2F567E]">
                    <span>STEP {item.step}</span>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-600 ring-1 ring-slate-200">
                      {item.role}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-bold text-slate-900">{item.title}</div>
                  <div className="mt-0.5 text-[11px] leading-4 text-slate-500">{item.desc}</div>
                </div>
              ))}
            </div>
          </section>

          {/* 2. Role Selector & Full Role SOP */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/80 px-5 py-4">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-400">按岗位查看专属手册</div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {ROLE_HANDBOOKS.map((r) => {
                  const Icon = r.icon;
                  const active = r.id === selectedRole;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setSelectedRole(r.id)}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
                        active
                          ? "border-[#2F567E] bg-[#2F567E] text-white shadow-2xs"
                          : "border-slate-200 bg-white text-slate-700 hover:border-[#2F567E]/40 hover:text-[#2F567E]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {r.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#2F567E]/10 text-[#2F567E]">
                    <RoleIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-900">{handbook.label}</h2>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                        {handbook.badge}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">{handbook.summary}</p>
                  </div>
                </div>
                <Link
                  href={`/trade?tour=${handbook.id}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.06] px-3 text-xs font-semibold text-[#2F567E] hover:bg-[#2F567E]/12"
                >
                  <Compass className="h-3.5 w-3.5" />
                  去实景高亮演示
                  <ArrowRight className="h-3 w-3" />
                </Link>
              </div>

              {/* Permission boundary cards */}
              <div className="mt-5 grid gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    本岗位可见与可操作范围
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-5 text-emerald-950/90">
                    {handbook.permissions.canSee.map((item, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    保密隔离（自动隐藏字段）
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs leading-5 text-slate-600">
                    {handbook.permissions.hidden.map((item, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Step-by-step SOP */}
              <div className="mt-6 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">标准操作流程（SOP）</h3>
                {handbook.sopSteps.map((step, idx) => (
                  <div key={idx} className="rounded-xl border border-slate-200/90 bg-white p-4">
                    <div className="text-sm font-bold text-slate-900">{step.title}</div>
                    <div className="mt-1.5 text-xs leading-6 text-slate-600">{step.detail}</div>
                    {step.tips && (
                      <div className="mt-2.5 flex items-start gap-2 rounded-lg bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                        <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span>{step.tips}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Daily Checklist */}
              <div className="mt-6 rounded-xl border border-[#2F567E]/20 bg-[#2F567E]/[0.03] p-4">
                <div className="text-xs font-bold text-[#2F567E]">本岗位每日自查清单</div>
                <ul className="mt-2 grid gap-2 sm:grid-cols-3">
                  {handbook.checklist.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2 rounded-lg bg-white p-2.5 text-xs leading-5 text-slate-700 ring-1 ring-slate-200/80">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2F567E]" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          {/* 3. Dual-Template Profit Calculation Playbook */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="h-5 w-5 text-[#2F567E]" />
                <h2 className="text-base font-bold text-slate-900">双模板真实利润核算详解（前后端公式完全统一）</h2>
              </div>
              <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
                所有外币均按您明确填写的汇率折算 · 客户付 PayPal 费计入收入
              </span>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {/* Template A: Ordoro Bundled */}
              <div className="flex flex-col justify-between rounded-xl border border-indigo-200/90 bg-indigo-50/35 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-2 py-0.5 text-xs font-bold text-white">
                      <CloudDownload className="h-3.5 w-3.5" />
                      模板 A：Ordoro 整单打包总金额模板
                    </span>
                    <span className="text-[11px] font-semibold text-indigo-700">Ordoro 一件代发默认</span>
                  </div>
                  <p className="mt-2.5 text-xs leading-5 text-slate-600">
                    Ordoro 导入的金额本身是「产品报价×数量 + 报价运费 + 5% PayPal 费用」的总和，系统不再强行反拆假单价，而是直接按整单导入总额核算：
                  </p>
                  <div className="mt-3 space-y-1.5 rounded-lg bg-white p-3 font-mono text-[11.5px] leading-5 text-slate-800 ring-1 ring-indigo-100">
                    <div>① 导入总额 = 产品报价×数量 + 报价运费 + 5% PayPal费用</div>
                    <div>② PayPal 5% 手续费 = 导入总额 − round(导入总额 ÷ 1.05)</div>
                    <div>③ 订单收入 = 导入总额（已含手续费）− 退款或转挂账金额</div>
                    <div className="font-bold text-emerald-700">
                      ④ 实际利润 (CNY) = 订单收入 × 明确汇率 − 采购单价×有效数量 − 货代实际运费(CNY)
                    </div>
                  </div>
                </div>
                <div className="mt-3 rounded-lg bg-white/90 p-3 text-xs leading-5 text-slate-600 ring-1 ring-indigo-100">
                  <div className="font-bold text-slate-800">实算示例（订单 1062540 · 5 件）</div>
                  <div>• Ordoro 导入总额：USD 667.80（含 5% PayPal 费 USD 31.80）→ 收入 USD 667.80</div>
                  <div>• 明确结汇汇率 7.20 → 折合收入 CNY 4,808.16</div>
                  <div>• 采购 5 × CNY 300 = CNY 1,500 + 国内货代实际运费 CNY 650 = 总成本 CNY 2,150</div>
                  <div className="font-bold text-emerald-700">• 实际净利 = 4,808.16 − 2,150.00 = CNY 2,658.16（净利率 55.28%）</div>
                </div>
              </div>

              {/* Template B: Itemized */}
              <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 rounded-md bg-[#2F567E] px-2 py-0.5 text-xs font-bold text-white">
                      <Boxes className="h-3.5 w-3.5" />
                      模板 B：逐项明细报价模板
                    </span>
                    <span className="text-[11px] font-semibold text-slate-600">信用卡 / T/T / AI 导表</span>
                  </div>
                  <p className="mt-2.5 text-xs leading-5 text-slate-600">
                    适用于不走 Ordoro 的直客批量单（含多个不同型号与各自单价/运费），清晰展示每行单价×有效数量与运费拆分：
                  </p>
                  <div className="mt-3 space-y-1.5 rounded-lg bg-white p-3 font-mono text-[11.5px] leading-5 text-slate-800 ring-1 ring-slate-200/80">
                    <div>① 有效货款 = ∑ (有效数量 × 单件售价)</div>
                    <div>② 客户付运费 = 订单报价运费 + ∑ 行有效运费</div>
                    <div>③ 客户实付总额 = 有效货款 + 客户付运费 + 手续费（计入收入）</div>
                    <div className="font-bold text-emerald-700">
                      ④ 实际利润 (CNY) = (有效货款 + 客户付运费 + 客户付手续费) × 明确汇率 − 采购成本 − 货代实际运费(CNY)
                    </div>
                  </div>
                </div>
                <div className="mt-3 rounded-lg bg-white/90 p-3 text-xs leading-5 text-slate-600 ring-1 ring-slate-200/80">
                  <div className="font-bold text-slate-800">缺货退款 & 老客户挂账抵扣规则</div>
                  <div>• <strong>缺货原路退款</strong>：无货件数自动从有效收入和采购成本同步剔除，其余型号正常盈利。</div>
                  <div>• <strong>转客户挂账余额</strong>：本单扣减无货货款并自动记入客户余额账本。</div>
                  <div className="font-bold text-[#2F567E]">• 下单抵扣挂账：仅降低客户本次实付现金，绝不扣减新订单的真实利润！</div>
                </div>
              </div>
            </div>

            {/* Ordoro Re-import Callout */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950">
              <div className="flex items-start gap-2.5">
                <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <span className="font-bold">旧版 Ordoro 订单如何一键修正？</span>
                  <span className="ml-1.5 text-amber-900">
                    在「导入订单 ▾ → 从 Ordoro 同步」列表中，对已导入订单点击 <B>重新导入</B> 即可按「Ordoro 整单总金额模板」重算，
                    <strong>系统会自动保留你已录入的采购单价、供应商、货代运费、汇率、包裹和实拍照片</strong>。
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* 4. Ecosystem Integration Cards */}
          <section className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Printer className="h-4 w-4 text-[#2F567E]" />
                Ordoro 装箱单 · 外箱标签
              </div>
              <p className="mt-2 text-xs leading-6 text-slate-600">
                在订单的装箱环节点击 <B>装箱单</B> 预览 Ordoro 商品和金额。点击 <B>外箱标签</B> 编辑表格和纸张尺寸。
              </p>
              <div className="mt-3 flex items-center gap-2 text-[11px] font-semibold text-[#2F567E]">
                <Tag className="h-3.5 w-3.5" />
                装箱单显示 Ordoro 对客价格和合计，不显示内部采购成本或利润。
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Wallet className="h-4 w-4 text-amber-600" />
                缺货结算与客户挂账账本
              </div>
              <p className="mt-2 text-xs leading-6 text-slate-600">
                产品行末点击 <B>缺货/退款</B> 支持「原路退款」和「转为客户挂账余额」两种结算方式；在客户列表勾选 <B>仅看有挂账余额</B> 可秒查所有待抵扣老客户，点击 <B>挂账余额</B> 查看全量流水。
              </p>
              <div className="mt-3 flex items-center gap-2 text-[11px] font-semibold text-amber-700">
                <RotateCcw className="h-3.5 w-3.5" />
                同一订单反复修改缺货数量自动幂等校正账本
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <MessageCircle className="h-4 w-4 text-[#00A884]" />
                WhatsApp · 团队频道 · AI 联动
              </div>
              <p className="mt-2 text-xs leading-6 text-slate-600">
                新版 <B>WhatsApp</B> 支持右键会话置顶/静音/归档、右侧联系人信息与媒体抽屉、消息表情回应/编辑/转发至好友或团队频道；新版 <B>团队频道</B> 支持群图片/文件抽屉、多选批量转发与 `@成员/AI` 联想补全。
              </p>
              <div className="mt-3 flex items-center gap-3 text-[11px] font-semibold">
                <Link href="/whatsapp" className="inline-flex items-center gap-1 text-[#008069] hover:underline">
                  <MessageCircle className="h-3.5 w-3.5" />
                  打开 WhatsApp
                </Link>
                <Link href="/channels" className="inline-flex items-center gap-1 text-[#07C160] hover:underline">
                  <MessageSquare className="h-3.5 w-3.5" />
                  打开团队频道
                </Link>
                <Link href="/trade" className="inline-flex items-center gap-1 text-[#2F567E] hover:underline">
                  <Camera className="h-3.5 w-3.5" />
                  返回订单工作台
                </Link>
              </div>
            </div>
          </section>
        </main>
      </div>
    </AuthGuard>
  );
}
