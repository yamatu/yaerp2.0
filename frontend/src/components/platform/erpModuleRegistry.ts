import {
  Bot,
  BriefcaseBusiness,
  Building2,
  CheckSquare,
  Factory,
  FolderKanban,
  GanttChartSquare,
  HardDrive,
  Headphones,
  Images,
  Landmark,
  LayoutDashboard,
  Mail,
  MessageCircle,
  MessageSquare,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Target,
  UsersRound,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'
import type { CompanyMode, ErpModuleKey, ErpNavGroupId } from '@/types/erpPlatform'

export interface ErpModuleSubAction {
  label: string
  href: string
  kind: 'list' | 'create' | 'report'
  keywords?: string[]
}

export interface ErpModuleMeta {
  module_key: ErpModuleKey
  label: string
  shortLabel: string
  description: string
  icon: LucideIcon
  group_id: ErpNavGroupId
  href: string
  iconColor: string
  tileClass: string
  activeClass: string
  keywords: string[]
  requires?: ErpModuleKey[]
  isErpDomain?: boolean
  isCore?: boolean
  subActions: ErpModuleSubAction[]
}

export interface ErpNavGroupMeta {
  id: ErpNavGroupId
  label: string
  dotColor: string
}

export interface CompanyModePresetMeta {
  mode: CompanyMode
  label: string
  tagline: string
  description: string
  badge?: string
  icon: LucideIcon
  accentClass: string
  enabledModules: ErpModuleKey[]
}

export const ERP_NAV_GROUP_META: ErpNavGroupMeta[] = [
  { id: 'workspace', label: '工作台与协同', dotColor: 'bg-sky-400/70' },
  { id: 'sales_crm', label: '销售与外贸', dotColor: 'bg-indigo-400/70' },
  { id: 'supply_chain', label: '供应链与仓储', dotColor: 'bg-teal-400/70' },
  { id: 'production', label: '生产与品质', dotColor: 'bg-amber-500/70' },
  { id: 'finance_ops', label: '财务与资产', dotColor: 'bg-emerald-500/70' },
  { id: 'service_hr', label: '项目、售后与人事', dotColor: 'bg-violet-400/70' },
  { id: 'mail_assets', label: '企业邮箱与资产', dotColor: 'bg-slate-400/70' },
]

/**
 * Authoritative 19-module registry aligned with Migration 087 & Master Blueprint Section 2.2.
 */
export const ERP_MODULE_REGISTRY: ErpModuleMeta[] = [
  {
    module_key: 'erp_workspace',
    label: '企业工作台',
    shortLabel: '工作台',
    description: '跨模块快捷入口、经营 KPI 指标卡与待办总览',
    icon: LayoutDashboard,
    group_id: 'workspace',
    href: '/erp',
    iconColor: 'text-[#2F567E]',
    tileClass: 'bg-[#2F567E]/10 text-[#2F567E]',
    activeClass: 'bg-[#2F567E]/10 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25',
    keywords: ['erp', 'workspace', 'home', 'gzt', '企业工作台', '经营工作台', '首页'],
    isCore: true,
    subActions: [
      { label: '企业工作台总览', href: '/erp', kind: 'list', keywords: ['gzt', 'dashboard'] },
    ],
  },
  {
    module_key: 'workbench',
    label: '文档与工作簿',
    shortLabel: '工作簿',
    description: '在线电子表格、工作簿与文件夹协作空间',
    icon: FolderKanban,
    group_id: 'workspace',
    href: '/',
    iconColor: 'text-sky-600/75',
    tileClass: 'bg-sky-50 text-sky-700',
    activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70',
    keywords: ['workbench', 'workbook', 'sheet', 'gzb', '工作簿', '表格', '文档', '文件夹'],
    isCore: true,
    subActions: [
      { label: '工作簿列表', href: '/', kind: 'list', keywords: ['gzb', 'sheet'] },
    ],
  },
  {
    module_key: 'tasks',
    label: '任务与审批',
    shortLabel: '审批',
    description: '表格变更审批、ERP 业务单据审批与流程任务待办',
    icon: CheckSquare,
    group_id: 'workspace',
    href: '/tasks',
    iconColor: 'text-amber-600/75',
    tileClass: 'bg-amber-50 text-amber-700',
    activeClass: 'bg-amber-50/90 text-amber-900 ring-1 ring-inset ring-amber-200/70',
    keywords: ['tasks', 'approval', 'sp', 'rw', '审批', '任务', '待办'],
    isCore: true,
    subActions: [
      { label: '待我审批', href: '/tasks?tab=erpApprovals', kind: 'list', keywords: ['sp', 'approval'] },
      { label: '任务与审批中心', href: '/tasks', kind: 'list', keywords: ['rw', 'task'] },
    ],
  },
  {
    module_key: 'channels',
    label: '团队频道',
    shortLabel: '频道',
    description: '企业内部群组沟通与业务协作频道',
    icon: MessageSquare,
    group_id: 'workspace',
    href: '/channels',
    iconColor: 'text-emerald-600/75',
    tileClass: 'bg-emerald-50 text-emerald-700',
    activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70',
    keywords: ['channels', 'chat', 'pd', '频道', '消息', '聊天'],
    subActions: [
      { label: '团队频道', href: '/channels', kind: 'list', keywords: ['pd', 'chat'] },
    ],
  },
  {
    module_key: 'whatsapp',
    label: 'WhatsApp',
    shortLabel: 'WA',
    description: '海外客户 WhatsApp 即时会话与消息跟进',
    icon: MessageCircle,
    group_id: 'workspace',
    href: '/whatsapp',
    iconColor: 'text-teal-600/75',
    tileClass: 'bg-green-50 text-green-700',
    activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70',
    keywords: ['whatsapp', 'wa', '客服', '会话', '海外'],
    subActions: [
      { label: 'WhatsApp 会话', href: '/whatsapp', kind: 'list', keywords: ['wa'] },
    ],
  },
  {
    module_key: 'trade',
    label: '外贸供应链',
    shortLabel: '外贸',
    description: '跨境一件代发、询报价、代采、质检、货代与 Ordoro 履约',
    icon: BriefcaseBusiness,
    group_id: 'sales_crm',
    href: '/trade',
    iconColor: 'text-indigo-500/80',
    tileClass: 'bg-indigo-50 text-indigo-700',
    activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70',
    keywords: ['trade', 'wm', 'dd', 'xj', '外贸', '订单', '报价', 'ordoro', '货代'],
    subActions: [
      { label: '外贸订单列表', href: '/trade?view=orders', kind: 'list', keywords: ['dd', 'order'] },
      { label: '新建外贸业务单', href: '/trade?view=orders&action=new', kind: 'create', keywords: ['xj', 'new order'] },
      { label: '经营利润报表', href: '/trade?view=boss', kind: 'report', keywords: ['lr', 'profit', '报表'] },
    ],
  },
  {
    module_key: 'crm',
    label: '客户关系 CRM',
    shortLabel: 'CRM',
    description: '销售线索、公海线索池、商机管道与客户跟进提醒',
    icon: Target,
    group_id: 'sales_crm',
    href: '/erp/crm',
    iconColor: 'text-sky-600/80',
    tileClass: 'bg-sky-50 text-sky-700',
    activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70',
    keywords: ['crm', 'lead', 'opportunity', 'xs', 'sj', 'kh', '线索', '商机', '公海', '客户关系'],
    isErpDomain: true,
    subActions: [
      { label: '商机管道列表', href: '/erp/crm?tab=opportunities', kind: 'list', keywords: ['sj', 'opportunity'] },
      { label: '新建销售线索', href: '/erp/crm?tab=leads&action=new', kind: 'create', keywords: ['xs', 'new lead'] },
      { label: '新建商机', href: '/erp/crm?tab=opportunities&action=new', kind: 'create', keywords: ['sj', 'new opp'] },
      { label: '销售漏斗分析', href: '/erp/crm?tab=analytics', kind: 'report', keywords: ['ld', 'funnel', '报表'] },
    ],
  },
  {
    module_key: 'wms',
    label: '物料与仓储 WMS',
    shortLabel: '仓储',
    description: '物料主档 SKU 库、多仓管理、出入库单、盘点与库存台账',
    icon: Warehouse,
    group_id: 'supply_chain',
    href: '/erp/stock',
    iconColor: 'text-teal-600/80',
    tileClass: 'bg-teal-50 text-teal-700',
    activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70',
    keywords: ['wms', 'stock', 'inventory', 'sku', 'kc', 'cc', 'wl', '库存', '仓储', '物料', '入库', '出库', '盘点'],
    isErpDomain: true,
    subActions: [
      { label: '物料主档列表', href: '/erp/stock?tab=items', kind: 'list', keywords: ['wl', 'sku', 'item'] },
      { label: '新建物料主档', href: '/erp/stock?tab=items&action=new', kind: 'create', keywords: ['wl', 'new item'] },
      { label: '新建出入库单', href: '/erp/stock?tab=entries&action=new', kind: 'create', keywords: ['rk', 'ck', 'stock entry'] },
      { label: '库存流水台账', href: '/erp/stock?tab=ledger', kind: 'report', keywords: ['tz', 'ledger', '报表'] },
    ],
  },
  {
    module_key: 'procurement',
    label: '采购供应链',
    shortLabel: '采购',
    description: '请购单、多供应商询比价 RFQ、采购订单 PO 与供应商绩效',
    icon: ShoppingCart,
    group_id: 'supply_chain',
    href: '/erp/buying',
    iconColor: 'text-cyan-600/80',
    tileClass: 'bg-cyan-50 text-cyan-700',
    activeClass: 'bg-cyan-50/90 text-cyan-900 ring-1 ring-inset ring-cyan-200/70',
    keywords: ['buying', 'procurement', 'po', 'rfq', 'mr', 'cg', 'qg', '采购', '请购', '询比价', '供应商评分'],
    isErpDomain: true,
    subActions: [
      { label: '采购订单列表', href: '/erp/buying?tab=purchase_orders', kind: 'list', keywords: ['po', 'cg'] },
      { label: '新建采购订单', href: '/erp/buying?tab=purchase_orders&action=new', kind: 'create', keywords: ['po', 'new po'] },
      { label: '新建请购单', href: '/erp/buying?tab=material_requests&action=new', kind: 'create', keywords: ['mr', 'qg'] },
      { label: '供应商绩效评分卡', href: '/erp/buying?tab=scorecards', kind: 'report', keywords: ['pf', 'scorecard', '报表'] },
    ],
  },
  {
    module_key: 'manufacturing',
    label: '生产制造 MES',
    shortLabel: '生产',
    description: '多级 BOM、工艺路线、生产计划 MRP、生产工单与委外加工',
    icon: Factory,
    group_id: 'production',
    href: '/erp/manufacturing',
    iconColor: 'text-amber-600/80',
    tileClass: 'bg-amber-50 text-amber-700',
    activeClass: 'bg-amber-50/90 text-amber-900 ring-1 ring-inset ring-amber-200/70',
    keywords: ['manufacturing', 'mes', 'bom', 'mrp', 'wo', 'sc', 'gd', '生产', '制造', '工单', '委外', '工艺'],
    requires: ['wms'],
    isErpDomain: true,
    subActions: [
      { label: '生产工单列表', href: '/erp/manufacturing?tab=work_orders', kind: 'list', keywords: ['wo', 'gd'] },
      { label: '新建物料清单 (BOM)', href: '/erp/manufacturing?tab=boms&action=new', kind: 'create', keywords: ['bom'] },
      { label: '新建生产工单', href: '/erp/manufacturing?tab=work_orders&action=new', kind: 'create', keywords: ['wo', 'gd'] },
      { label: '主生产计划 (MRP)', href: '/erp/manufacturing?tab=plans', kind: 'report', keywords: ['mrp'] },
    ],
  },
  {
    module_key: 'quality',
    label: '质量管理 QMS',
    shortLabel: '质检',
    description: 'IQC/IPQC/OQC 检验模板、质检单与不合格品 CAPA 闭环',
    icon: ShieldCheck,
    group_id: 'production',
    href: '/erp/quality',
    iconColor: 'text-emerald-600/80',
    tileClass: 'bg-emerald-50 text-emerald-700',
    activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70',
    keywords: ['quality', 'qms', 'qc', 'iqc', 'oqc', 'ncr', 'zj', '质检', '质量', '检验', '不合格'],
    isErpDomain: true,
    subActions: [
      { label: '质检单列表', href: '/erp/quality?tab=inspections', kind: 'list', keywords: ['qc', 'zj'] },
      { label: '新建质检单', href: '/erp/quality?tab=inspections&action=new', kind: 'create', keywords: ['qc', 'new qc'] },
      { label: '合格率统计报表', href: '/erp/quality?tab=reports', kind: 'report', keywords: ['fpy', '报表'] },
    ],
  },
  {
    module_key: 'finance',
    label: '财务与会计中心',
    shortLabel: '财务',
    description: '科目表、应收应付、收付款核销、记账凭证、报销与三大报表',
    icon: Landmark,
    group_id: 'finance_ops',
    href: '/erp/finance',
    iconColor: 'text-emerald-600/80',
    tileClass: 'bg-emerald-50 text-emerald-700',
    activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70',
    keywords: ['finance', 'accounting', 'ar', 'ap', 'gl', 'cw', 'fp', 'sk', 'fk', 'bx', '财务', '会计', '应收', '应付', '发票', '收款', '付款', '报销', '损益表', '资产负债表', '账龄'],
    isErpDomain: true,
    subActions: [
      { label: '应收发票列表', href: '/erp/finance?tab=ar', kind: 'list', keywords: ['ar', 'ys', '发票'] },
      { label: '新建应收发票', href: '/erp/finance?tab=ar&action=new', kind: 'create', keywords: ['ar', '开票'] },
      { label: '新建收付款单', href: '/erp/finance?tab=payments&action=new', kind: 'create', keywords: ['pay', 'sk', 'fk'] },
      { label: '新建费用报销单', href: '/erp/finance?tab=expenses&action=new', kind: 'create', keywords: ['exp', 'bx'] },
      { label: '损益表与财务报表', href: '/erp/finance?tab=reports', kind: 'report', keywords: ['pnl', 'bs', '损益表', '资产负债表', '账龄'] },
    ],
  },
  {
    module_key: 'assets',
    label: '固定资产',
    shortLabel: '资产',
    description: '固定资产台账、自动折旧计划、月度计提与领用调拨',
    icon: HardDrive,
    group_id: 'finance_ops',
    href: '/erp/assets',
    iconColor: 'text-slate-600/80',
    tileClass: 'bg-slate-100 text-slate-700',
    activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90',
    keywords: ['assets', 'depreciation', 'zc', 'zj', '固定资产', '资产', '折旧', '设备'],
    isErpDomain: true,
    subActions: [
      { label: '固定资产台账', href: '/erp/assets?tab=assets', kind: 'list', keywords: ['zc'] },
      { label: '新建固定资产', href: '/erp/assets?tab=assets&action=new', kind: 'create', keywords: ['zc'] },
      { label: '折旧计划与计提', href: '/erp/assets?tab=depreciation', kind: 'report', keywords: ['zj'] },
    ],
  },
  {
    module_key: 'projects',
    label: '项目管理',
    shortLabel: '项目',
    description: 'WBS 里程碑与任务、工时填报与实时项目毛利核算',
    icon: GanttChartSquare,
    group_id: 'service_hr',
    href: '/erp/projects',
    iconColor: 'text-violet-600/80',
    tileClass: 'bg-violet-50 text-violet-700',
    activeClass: 'bg-violet-50/90 text-violet-900 ring-1 ring-inset ring-violet-200/70',
    keywords: ['projects', 'wbs', 'timesheet', 'xm', 'gs', '项目', '里程碑', '工时', '甘特'],
    isErpDomain: true,
    subActions: [
      { label: '项目列表', href: '/erp/projects?tab=projects', kind: 'list', keywords: ['xm'] },
      { label: '新建项目', href: '/erp/projects?tab=projects&action=new', kind: 'create', keywords: ['xm'] },
      { label: '工时填报', href: '/erp/projects?tab=timesheets&action=new', kind: 'create', keywords: ['gs'] },
      { label: '项目毛利核算', href: '/erp/projects?tab=profitability', kind: 'report', keywords: ['ml', '报表'] },
    ],
  },
  {
    module_key: 'support',
    label: '售后工单与 RMA',
    shortLabel: '售后',
    description: '售后工单、服务时效 SLA、质保退换货 RMA 与维保计划',
    icon: Headphones,
    group_id: 'service_hr',
    href: '/erp/support',
    iconColor: 'text-rose-600/75',
    tileClass: 'bg-rose-50 text-rose-700',
    activeClass: 'bg-rose-50/90 text-rose-900 ring-1 ring-inset ring-rose-200/70',
    keywords: ['support', 'ticket', 'sla', 'rma', 'sh', 'gd', '售后', '工单', '保修', '退换货'],
    isErpDomain: true,
    subActions: [
      { label: '售后工单列表', href: '/erp/support?tab=tickets', kind: 'list', keywords: ['sh', 'ticket'] },
      { label: '新建售后工单', href: '/erp/support?tab=tickets&action=new', kind: 'create', keywords: ['sh'] },
      { label: '新建保修与 RMA', href: '/erp/support?tab=rma&action=new', kind: 'create', keywords: ['rma'] },
    ],
  },
  {
    module_key: 'hr',
    label: '人事与假勤',
    shortLabel: '人事',
    description: '员工档案、部门岗位树、请假审批与月度考勤记录',
    icon: UsersRound,
    group_id: 'service_hr',
    href: '/erp/hr',
    iconColor: 'text-indigo-600/75',
    tileClass: 'bg-indigo-50 text-indigo-700',
    activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70',
    keywords: ['hr', 'employee', 'leave', 'attendance', 'rs', 'qj', 'kq', '人事', '员工', '请假', '考勤'],
    isErpDomain: true,
    subActions: [
      { label: '员工档案列表', href: '/erp/hr?tab=employees', kind: 'list', keywords: ['rs', 'yg'] },
      { label: '发起请假申请', href: '/erp/hr?tab=leaves&action=new', kind: 'create', keywords: ['qj', 'leave'] },
      { label: '月度考勤汇总', href: '/erp/hr?tab=attendance', kind: 'report', keywords: ['kq', '报表'] },
    ],
  },
  {
    module_key: 'mail',
    label: '企业邮箱',
    shortLabel: '邮箱',
    description: '收发企业邮件、邮件模板与外贸往来归档',
    icon: Mail,
    group_id: 'mail_assets',
    href: '/mail',
    iconColor: 'text-sky-600/75',
    tileClass: 'bg-sky-50 text-sky-700',
    activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70',
    keywords: ['mail', 'email', 'yx', '邮箱', '邮件', '收件箱'],
    subActions: [
      { label: '企业邮箱', href: '/mail', kind: 'list', keywords: ['yx', 'mail'] },
    ],
  },
  {
    module_key: 'gallery',
    label: '图库素材',
    shortLabel: '图库',
    description: '产品图片、验货照片与素材库集中管理',
    icon: Images,
    group_id: 'mail_assets',
    href: '/gallery',
    iconColor: 'text-teal-600/75',
    tileClass: 'bg-violet-50 text-violet-700',
    activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70',
    keywords: ['gallery', 'image', 'tk', '图库', '图片', '素材'],
    subActions: [
      { label: '图库素材', href: '/gallery', kind: 'list', keywords: ['tk'] },
    ],
  },
  {
    module_key: 'ai_summaries',
    label: 'AI 数据总结',
    shortLabel: 'AI 总结',
    description: '跨工作簿与业务数据的智能洞察与摘要报表',
    icon: Bot,
    group_id: 'mail_assets',
    href: '/ai/summaries',
    iconColor: 'text-violet-500/75',
    tileClass: 'bg-amber-50 text-amber-700',
    activeClass: 'bg-violet-50/90 text-violet-900 ring-1 ring-inset ring-violet-200/70',
    keywords: ['ai', 'summary', 'zj', '总结', '洞察', '智能'],
    subActions: [
      { label: 'AI 数据总结', href: '/ai/summaries', kind: 'report', keywords: ['ai'] },
    ],
  },
]

export const ALL_MODULE_KEYS: ErpModuleKey[] = ERP_MODULE_REGISTRY.map((m) => m.module_key)

export const ERP_MODULE_MAP: Record<ErpModuleKey, ErpModuleMeta> = ERP_MODULE_REGISTRY.reduce(
  (acc, item) => {
    acc[item.module_key] = item
    return acc
  },
  {} as Record<ErpModuleKey, ErpModuleMeta>,
)

export function getModuleMeta(moduleKey: string): ErpModuleMeta | undefined {
  return ERP_MODULE_MAP[moduleKey as ErpModuleKey]
}

/**
 * 6 Company Mode Presets (1-click switching; disabling a module NEVER deletes database data).
 */
export const COMPANY_MODE_PRESETS: CompanyModePresetMeta[] = [
  {
    mode: 'foreign_trade',
    label: '外贸一件代发',
    tagline: '跨境代发 · Ordoro 履约 · 极简清爽',
    description: '保留现有外贸全链路（询报价、代采、质检、货代、老板看板），关闭其余企业模块，侧边栏零干扰。',
    badge: '默认推荐',
    icon: BriefcaseBusiness,
    accentClass: 'border-indigo-200 bg-indigo-50/50 text-indigo-800',
    enabledModules: [
      'erp_workspace',
      'workbench',
      'tasks',
      'channels',
      'whatsapp',
      'trade',
      'mail',
      'gallery',
      'ai_summaries',
    ],
  },
  {
    mode: 'trading',
    label: '标准贸易 / 批发分销',
    tagline: '现货进销存 · 客户授信 · 应收应付',
    description: '适用于有现货仓库与 B2B 批发的贸易企业，涵盖 CRM、仓储 WMS、采购治理、财务对账与售后工单。',
    icon: ShoppingCart,
    accentClass: 'border-sky-200 bg-sky-50/50 text-sky-800',
    enabledModules: [
      'erp_workspace',
      'workbench',
      'tasks',
      'channels',
      'whatsapp',
      'crm',
      'trade',
      'wms',
      'procurement',
      'finance',
      'support',
      'mail',
      'gallery',
      'ai_summaries',
    ],
  },
  {
    mode: 'manufacturing',
    label: '生产制造 / 工贸一体',
    tagline: '多级 BOM · MRP 排产 · 质检与资产',
    description: '适用于自有工厂或委外组装企业，打通 BOM、工单领料完工、IQC/IPQC/OQC 质检、财务与固定资产。',
    icon: Factory,
    accentClass: 'border-amber-200 bg-amber-50/50 text-amber-800',
    enabledModules: [
      'erp_workspace',
      'workbench',
      'tasks',
      'channels',
      'crm',
      'trade',
      'wms',
      'procurement',
      'manufacturing',
      'quality',
      'finance',
      'assets',
      'mail',
      'gallery',
    ],
  },
  {
    mode: 'project_service',
    label: '工程项目 / 技术服务',
    tagline: 'WBS 里程碑 · 工时毛利 · 售后 SLA',
    description: '适用于工程实施、系统集成与技术服务团队，聚焦 CRM、项目管理、工时利润、售后 SLA、人事与财务。',
    icon: GanttChartSquare,
    accentClass: 'border-violet-200 bg-violet-50/50 text-violet-800',
    enabledModules: [
      'erp_workspace',
      'workbench',
      'tasks',
      'channels',
      'crm',
      'projects',
      'support',
      'finance',
      'hr',
      'mail',
      'gallery',
    ],
  },
  {
    mode: 'enterprise_full',
    label: '全功能企业集团',
    tagline: '人财物产供销 · 全部 19 模块全开',
    description: '适用于多业态综合集团，一次性开启全部 19 个业务与协同模块，构建完整一体化业财管理平台。',
    icon: Building2,
    accentClass: 'border-emerald-200 bg-emerald-50/50 text-emerald-800',
    enabledModules: ALL_MODULE_KEYS,
  },
  {
    mode: 'custom',
    label: '自由组合（自定义）',
    tagline: '按阶段按需勾选 · 灵活演进',
    description: '自由组合开启或隐藏任意业务模块；开启存在前置依赖的模块时系统将自动提示联动开启。',
    icon: SlidersHorizontal,
    accentClass: 'border-slate-200 bg-slate-50 text-slate-800',
    enabledModules: [
      'erp_workspace',
      'workbench',
      'tasks',
      'channels',
      'trade',
      'mail',
    ],
  },
]

export function getCompanyModePreset(mode: CompanyMode | string): CompanyModePresetMeta {
  return (
    COMPANY_MODE_PRESETS.find((item) => item.mode === mode) ||
    COMPANY_MODE_PRESETS[0]
  )
}

/**
 * Standard Chinese doctype metadata shared across Naming Series, Custom Fields,
 * Print Templates, Workflows, Connections Bar, and Timeline.
 */
export interface ErpDoctypeMeta {
  doctype: string
  label: string
  module_key: ErpModuleKey
  hrefPrefix: string
  createHref?: string
}

export const ERP_DOCTYPE_CATALOG: ErpDoctypeMeta[] = [
  { doctype: 'trade_order', label: '外贸订单', module_key: 'trade', hrefPrefix: '/trade?view=orders&orderId=', createHref: '/trade?view=orders&action=new' },
  { doctype: 'crm_lead', label: '销售线索', module_key: 'crm', hrefPrefix: '/erp/crm?tab=leads&id=', createHref: '/erp/crm?tab=leads&action=new' },
  { doctype: 'crm_opportunity', label: '商机', module_key: 'crm', hrefPrefix: '/erp/crm?tab=opportunities&id=', createHref: '/erp/crm?tab=opportunities&action=new' },
  { doctype: 'item', label: '物料主档', module_key: 'wms', hrefPrefix: '/erp/stock?tab=items&id=', createHref: '/erp/stock?tab=items&action=new' },
  { doctype: 'stock_entry', label: '出入库单', module_key: 'wms', hrefPrefix: '/erp/stock?tab=entries&id=', createHref: '/erp/stock?tab=entries&action=new' },
  { doctype: 'stock_reconciliation', label: '库存盘点单', module_key: 'wms', hrefPrefix: '/erp/stock?tab=reconciliation&id=', createHref: '/erp/stock?tab=reconciliation&action=new' },
  { doctype: 'purchase_receipt', label: '采购入库单', module_key: 'wms', hrefPrefix: '/erp/stock?tab=receipts&id=', createHref: '/erp/stock?tab=receipts&action=new' },
  { doctype: 'delivery_note', label: '销售出库单', module_key: 'wms', hrefPrefix: '/erp/stock?tab=deliveries&id=', createHref: '/erp/stock?tab=deliveries&action=new' },
  { doctype: 'material_request', label: '请购单', module_key: 'procurement', hrefPrefix: '/erp/buying?tab=material_requests&id=', createHref: '/erp/buying?tab=material_requests&action=new' },
  { doctype: 'rfq', label: '询比价单 (RFQ)', module_key: 'procurement', hrefPrefix: '/erp/buying?tab=rfqs&id=', createHref: '/erp/buying?tab=rfqs&action=new' },
  { doctype: 'purchase_order', label: '采购订单 (PO)', module_key: 'procurement', hrefPrefix: '/erp/buying?tab=purchase_orders&id=', createHref: '/erp/buying?tab=purchase_orders&action=new' },
  { doctype: 'ar_invoice', label: '应收发票', module_key: 'finance', hrefPrefix: '/erp/finance?tab=ar&id=', createHref: '/erp/finance?tab=ar&action=new' },
  { doctype: 'ap_bill', label: '应付账单', module_key: 'finance', hrefPrefix: '/erp/finance?tab=ap&id=', createHref: '/erp/finance?tab=ap&action=new' },
  { doctype: 'payment', label: '收付款核销单', module_key: 'finance', hrefPrefix: '/erp/finance?tab=payments&id=', createHref: '/erp/finance?tab=payments&action=new' },
  { doctype: 'journal_entry', label: '记账凭证', module_key: 'finance', hrefPrefix: '/erp/finance?tab=journals&id=', createHref: '/erp/finance?tab=journals&action=new' },
  { doctype: 'expense_claim', label: '费用报销单', module_key: 'finance', hrefPrefix: '/erp/finance?tab=expenses&id=', createHref: '/erp/finance?tab=expenses&action=new' },
  { doctype: 'bom', label: '物料清单 (BOM)', module_key: 'manufacturing', hrefPrefix: '/erp/manufacturing?tab=boms&id=', createHref: '/erp/manufacturing?tab=boms&action=new' },
  { doctype: 'work_order', label: '生产工单', module_key: 'manufacturing', hrefPrefix: '/erp/manufacturing?tab=work_orders&id=', createHref: '/erp/manufacturing?tab=work_orders&action=new' },
  { doctype: 'subcontract_order', label: '委外加工单', module_key: 'manufacturing', hrefPrefix: '/erp/manufacturing?tab=subcontracting&id=', createHref: '/erp/manufacturing?tab=subcontracting&action=new' },
  { doctype: 'quality_inspection', label: '质检单', module_key: 'quality', hrefPrefix: '/erp/quality?tab=inspections&id=', createHref: '/erp/quality?tab=inspections&action=new' },
  { doctype: 'project', label: '项目', module_key: 'projects', hrefPrefix: '/erp/projects?tab=projects&id=', createHref: '/erp/projects?tab=projects&action=new' },
  { doctype: 'support_ticket', label: '售后工单', module_key: 'support', hrefPrefix: '/erp/support?tab=tickets&id=', createHref: '/erp/support?tab=tickets&action=new' },
  { doctype: 'warranty_rma', label: '保修与 RMA', module_key: 'support', hrefPrefix: '/erp/support?tab=rma&id=', createHref: '/erp/support?tab=rma&action=new' },
  { doctype: 'leave_application', label: '请假申请', module_key: 'hr', hrefPrefix: '/erp/hr?tab=leaves&id=', createHref: '/erp/hr?tab=leaves&action=new' },
  { doctype: 'asset', label: '固定资产', module_key: 'assets', hrefPrefix: '/erp/assets?tab=assets&id=', createHref: '/erp/assets?tab=assets&action=new' },
]

export function getDoctypeMeta(doctype: string): ErpDoctypeMeta | undefined {
  return ERP_DOCTYPE_CATALOG.find((item) => item.doctype === doctype)
}

export function resolveDoctypeHref(doctype: string, docId?: number): string {
  const meta = getDoctypeMeta(doctype)
  if (!meta) return '/erp'
  if (docId && docId > 0) return `${meta.hrefPrefix}${docId}`
  return meta.hrefPrefix.replace(/&?(orderId|id)=$/, '')
}
