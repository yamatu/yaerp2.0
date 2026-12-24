import {
  BarChart3,
  Bot,
  BriefcaseBusiness,
  Building2,
  CheckSquare,
  Database,
  Factory,
  FolderKanban,
  GanttChartSquare,
  GitPullRequestArrow,
  HardDrive,
  Headphones,
  History,
  Images,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  Mail,
  MessageCircle,
  MessageSquare,
  Network,
  Printer,
  ScrollText,
  Settings2,
  Shield,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Target,
  Trash2,
  UserCheck,
  UserRound,
  Users,
  UsersRound,
  Warehouse,
  Workflow,
  type LucideIcon,
} from 'lucide-react'
import type { ErpModuleKey } from '@/types/erpPlatform'

export const URL_QUERY_CHANGED_EVENT = 'yaerp:url-query-changed'

/**
 * Central registry of the top-level modules that can be reached from anywhere
 * in the product. Keeping it in one place lets the global command palette stay
 * in sync with the app instead of hard-coding links page by page.
 */
export interface AppModule {
  id: string
  label: string
  description: string
  href: string
  icon: LucideIcon
  /** Extra search tokens (English words, aliases, pinyin initials...). */
  keywords: string[]
  adminOnly?: boolean
  /** Optional platform module toggle key controlling visibility. */
  moduleKey?: ErpModuleKey
}

export const BUSINESS_MODULES: AppModule[] = [
  {
    id: 'erp-workspace',
    label: '企业工作台',
    description: '跨模块经营总览、快捷入口、指标卡片与待办提醒',
    href: '/erp',
    icon: LayoutDashboard,
    keywords: ['erp', 'workspace', 'gzt', '企业工作台', '经营总览', '仪表盘'],
    moduleKey: 'erp_workspace',
  },
  {
    id: 'workbench',
    label: '文档与工作簿',
    description: '工作簿、文件夹与协作表格',
    href: '/',
    icon: FolderKanban,
    keywords: ['home', 'workbench', 'gongzuotai', 'gzb', '文件', '文件夹', '工作簿'],
    moduleKey: 'workbench',
  },
  {
    id: 'trade',
    label: '外贸供应链',
    description: '询价、报价、采购、仓库、质检、发货与 Ordoro',
    href: '/trade',
    icon: BriefcaseBusiness,
    keywords: ['trade', 'erp', 'order', 'wm', 'dd', '订单', '客户', '供应商', '询价'],
    moduleKey: 'trade',
  },
  {
    id: 'crm',
    label: '客户关系 CRM',
    description: '销售线索、公海线索池、商机管道与客户跟进',
    href: '/erp/crm',
    icon: Target,
    keywords: ['crm', 'lead', 'opportunity', 'xs', 'sj', '线索', '商机', '客户关系', '公海'],
    moduleKey: 'crm',
  },
  {
    id: 'wms',
    label: '物料与仓储 WMS',
    description: '物料主档、多仓管理、出入库调拨、盘点与库存台账',
    href: '/erp/stock',
    icon: Warehouse,
    keywords: ['wms', 'stock', 'inventory', 'sku', 'kc', 'cc', 'wl', '仓储', '库存', '物料', '入库', '出库'],
    moduleKey: 'wms',
  },
  {
    id: 'procurement',
    label: '采购供应链',
    description: '请购单、询比价 RFQ、采购订单 PO 与供应商评分卡',
    href: '/erp/buying',
    icon: ShoppingCart,
    keywords: ['buying', 'procurement', 'po', 'rfq', 'cg', 'qg', '采购', '请购', '询比价'],
    moduleKey: 'procurement',
  },
  {
    id: 'manufacturing',
    label: '生产制造 MES',
    description: '物料清单 BOM、工艺路线、主生产计划与生产工单',
    href: '/erp/manufacturing',
    icon: Factory,
    keywords: ['manufacturing', 'mes', 'bom', 'mrp', 'wo', 'sc', 'gd', '生产', '制造', '工单', '委外'],
    moduleKey: 'manufacturing',
  },
  {
    id: 'quality',
    label: '质量管理 QMS',
    description: 'IQC/IPQC/OQC 检验模板、质检单与不合格品报告',
    href: '/erp/quality',
    icon: ShieldCheck,
    keywords: ['quality', 'qms', 'qc', 'iqc', 'oqc', 'zj', '质检', '质量', '检验'],
    moduleKey: 'quality',
  },
  {
    id: 'finance',
    label: '财务与会计中心',
    description: '科目表、应收应付、收付款核销、费用报销与三大报表',
    href: '/erp/finance',
    icon: Landmark,
    keywords: ['finance', 'accounting', 'ar', 'ap', 'cw', 'fp', 'sk', 'fk', 'bx', '财务', '会计', '发票', '报销', '损益表'],
    moduleKey: 'finance',
  },
  {
    id: 'assets',
    label: '固定资产',
    description: '固定资产台账、折旧计划、月度计提与领用调拨',
    href: '/erp/assets',
    icon: HardDrive,
    keywords: ['assets', 'depreciation', 'zc', '固定资产', '资产', '折旧'],
    moduleKey: 'assets',
  },
  {
    id: 'projects',
    label: '项目管理',
    description: 'WBS 里程碑任务、工时填报与项目毛利核算',
    href: '/erp/projects',
    icon: GanttChartSquare,
    keywords: ['projects', 'wbs', 'timesheet', 'xm', 'gs', '项目', '里程碑', '工时'],
    moduleKey: 'projects',
  },
  {
    id: 'support',
    label: '售后工单与 RMA',
    description: '售后工单、服务时效 SLA、保修退换货与维保计划',
    href: '/erp/support',
    icon: Headphones,
    keywords: ['support', 'ticket', 'sla', 'rma', 'sh', '售后', '工单', '保修', '退换货'],
    moduleKey: 'support',
  },
  {
    id: 'hr',
    label: '人事与假勤',
    description: '员工档案、部门岗位、请假审批与考勤记录',
    href: '/erp/hr',
    icon: UsersRound,
    keywords: ['hr', 'employee', 'leave', 'attendance', 'rs', 'qj', 'kq', '人事', '员工', '请假', '考勤'],
    moduleKey: 'hr',
  },
  {
    id: 'mail',
    label: '企业邮箱',
    description: '收发工作邮件、撰写与预览',
    href: '/mail',
    icon: Mail,
    keywords: ['mail', 'email', 'youxiang', 'yx', '邮箱', '收件箱'],
    moduleKey: 'mail',
  },
  {
    id: 'channels',
    label: '团队频道',
    description: '团队频道与消息协作',
    href: '/channels',
    icon: MessageSquare,
    keywords: ['channel', 'message', 'chat', 'pd', '消息', '聊天', '群'],
    moduleKey: 'channels',
  },
  {
    id: 'tasks',
    label: '任务与审批',
    description: '表格审批、ERP 单据审批与流程待办',
    href: '/tasks',
    icon: CheckSquare,
    keywords: ['task', 'todo', 'daiban', 'sp', 'rw', '待办', '任务', '审批'],
    moduleKey: 'tasks',
  },
  {
    id: 'gallery',
    label: '图库素材',
    description: '图片素材上传与引用',
    href: '/gallery',
    icon: Images,
    keywords: ['gallery', 'image', 'tupian', 'tk', '图片', '素材'],
    moduleKey: 'gallery',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    description: '客户会话与消息推送',
    href: '/whatsapp',
    icon: MessageCircle,
    keywords: ['whatsapp', 'wa', '客服', '会话'],
    moduleKey: 'whatsapp',
  },
  {
    id: 'ai-summaries',
    label: 'AI 数据总结',
    description: '智能摘要与业务洞察',
    href: '/ai/summaries',
    icon: BarChart3,
    keywords: ['ai', 'summary', 'zongjie', '总结', '报表', '洞察'],
    moduleKey: 'ai_summaries',
  },
  {
    id: 'recycle-bin',
    label: '回收站',
    description: '还原 30 天内删除的内容',
    href: '/recycle-bin',
    icon: Trash2,
    keywords: ['recycle', 'trash', 'delete', '回收', '删除', '还原'],
  },
  {
    id: 'settings',
    label: '个人设置',
    description: '账号资料、我的权限、密码与偏好',
    href: '/settings',
    icon: UserRound,
    keywords: ['settings', 'profile', 'shezhi', '设置', '密码', '偏好', '权限', 'quanxian', 'permission', '我的权限'],
  },
]

export const ADMIN_MODULES: AppModule[] = [
  {
    id: 'admin',
    label: '管理后台',
    description: '后台总览、关键指标与推荐配置顺序',
    href: '/admin',
    icon: Shield,
    keywords: ['admin', 'manage', 'guanli', '后台', '总览', '配置向导'],
    adminOnly: true,
  },
  {
    id: 'admin-company',
    label: '企业模式与模块中心',
    description: '6 套企业模式一键切换、19 模块热开关、企业档案与基础主数据',
    href: '/admin/company',
    icon: Building2,
    keywords: ['company', 'mode', 'module', 'setup', '企业', '模式切换', '模块开关', '公司档案', '汇率', '单位', '条款'],
    adminOnly: true,
  },
  {
    id: 'admin-workflows',
    label: '审批流规则',
    description: '可视化配置采购、报销、请假与超授信多级审批流程',
    href: '/admin/workflows',
    icon: GitPullRequestArrow,
    keywords: ['workflow', 'approval', 'sp', '审批流', '审批规则', '会签', '或签'],
    adminOnly: true,
  },
  {
    id: 'admin-templates',
    label: '编号与打印模板',
    description: '单据自动编号规则、自定义扩展字段与企业打印模板',
    href: '/admin/templates',
    icon: Printer,
    keywords: ['template', 'print', 'naming', 'custom', '打印模板', '编号规则', '单号', '自定义字段'],
    adminOnly: true,
  },
  {
    id: 'admin-users',
    label: '员工账号',
    description: '开通账号、启用 / 停用、分配角色、重置密码',
    href: '/admin/users',
    icon: Users,
    keywords: ['user', 'account', '员工', '账号', '密码', '停用'],
    adminOnly: true,
  },
  {
    id: 'admin-roles',
    label: '角色管理',
    description: '管理员 / 财务 / 销售 / 采购 / 仓库等企业岗位角色',
    href: '/admin/roles',
    icon: Shield,
    keywords: ['role', '角色', '岗位'],
    adminOnly: true,
  },
  {
    id: 'admin-permissions',
    label: '权限与授权中心',
    description: '部门与表格权限、外贸权限、附着权限及 ERP 模块权限矩阵',
    href: '/admin/permissions',
    icon: Settings2,
    keywords: ['permission', '权限', '矩阵', '部门', '区域', '单元格', '工作表', 'erp权限'],
    adminOnly: true,
  },
  {
    id: 'admin-automation',
    label: '流程自动化',
    description: '表格变化 / 定时 / 手动触发的审批、通知与回写',
    href: '/admin/automation',
    icon: Workflow,
    keywords: ['automation', 'workflow', '自动化', '流程', '审批'],
    adminOnly: true,
  },
  {
    id: 'admin-ai',
    label: 'AI 助手',
    description: '模型接口、密钥、默认助手与能力开关',
    href: '/admin/ai',
    icon: Bot,
    keywords: ['ai', 'model', '模型', 'openai', '助手'],
    adminOnly: true,
  },
  {
    id: 'admin-mail',
    label: '邮件服务',
    description: 'IMAP / SMTP 服务器、邮件代理与员工邮箱绑定状态',
    href: '/admin/mail',
    icon: Mail,
    keywords: ['mail', 'smtp', 'imap', '邮件', '邮箱'],
    adminOnly: true,
  },
  {
    id: 'admin-whatsapp',
    label: 'WhatsApp',
    description: '服务开关、代理与员工 WhatsApp 登录状态',
    href: '/admin/whatsapp',
    icon: MessageCircle,
    keywords: ['whatsapp', 'wa', '代理'],
    adminOnly: true,
  },
  {
    id: 'admin-proxy',
    label: 'XTLS 代理',
    description: '订阅、节点测速与 AI / 邮件 / WhatsApp 分流',
    href: '/proxy',
    icon: Network,
    keywords: ['proxy', 'xtls', 'mihomo', 'clash', 'vless', 'vmess', '代理', '节点', '订阅'],
    adminOnly: true,
  },
  {
    id: 'admin-backup',
    label: '数据备份',
    description: '下载备份、自动备份状态与数据库还原',
    href: '/admin/backup',
    icon: Database,
    keywords: ['backup', 'restore', '备份', '还原'],
    adminOnly: true,
  },
  {
    id: 'admin-app-releases',
    label: '移动端更新',
    description: '上传编译后的 Android APK 安装包并向全部员工手机推送更新',
    href: '/admin/app-releases',
    icon: Smartphone,
    keywords: ['apk', 'app', 'mobile', 'ota', 'release', 'update', '移动端', '更新', '安装包', '版本', '推送'],
    adminOnly: true,
  },
  {
    id: 'admin-audit',
    label: '操作审计',
    description: '表格修改、版本恢复与自动化规则变更记录',
    href: '/admin/audit',
    icon: ScrollText,
    keywords: ['audit', 'log', '审计', '日志'],
    adminOnly: true,
  },
]

export function allModules(admin: boolean): AppModule[] {
  return admin
    ? [...BUSINESS_MODULES, ...ADMIN_MODULES]
    : BUSINESS_MODULES
}

export function findModuleById(id: string): AppModule | undefined {
  return [...BUSINESS_MODULES, ...ADMIN_MODULES].find((item) => item.id === id)
}

export interface EnterpriseNavItem {
  id: string
  label: string
  shortLabel?: string
  href: string
  icon: LucideIcon
  matchPath: string
  matchQuery?: Record<string, string>
  badgeKey?: 'tasks' | 'mail' | 'channels'
  adminOnly?: boolean
  moduleKey?: ErpModuleKey
  iconColor?: string
  activeClass?: string
}

export interface EnterpriseNavGroup {
  id: string
  label: string
  adminOnly?: boolean
  dotColor?: string
  items: EnterpriseNavItem[]
}

export interface EnterpriseBreadcrumb {
  domain: string
  domainHref: string
  page: string
  backHref: string
  backLabel: string
}

/**
 * Enterprise ERP domain navigation tree shown in the collapsible desktop left rail.
 * Groups and items are filtered dynamically by PlatformProvider (enabled modules + RBAC),
 * so disabled domains disappear completely with zero empty groups.
 */
export const ENTERPRISE_NAV_GROUPS: EnterpriseNavGroup[] = [
  {
    id: 'workspace',
    label: '工作台与协同',
    dotColor: 'bg-sky-400/70',
    items: [
      { id: 'erp-home', label: '企业工作台', shortLabel: '企业台', href: '/erp', matchPath: '/erp', icon: LayoutDashboard, moduleKey: 'erp_workspace', iconColor: 'text-[#2F567E]', activeClass: 'bg-[#2F567E]/10 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25' },
      { id: 'home', label: '文档与工作簿', shortLabel: '工作簿', href: '/', matchPath: '/', icon: FolderKanban, moduleKey: 'workbench', iconColor: 'text-sky-600/75', activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70' },
      { id: 'tasks', label: '任务与审批', shortLabel: '审批', href: '/tasks', matchPath: '/tasks', icon: CheckSquare, moduleKey: 'tasks', badgeKey: 'tasks', iconColor: 'text-amber-600/75', activeClass: 'bg-amber-50/90 text-amber-900 ring-1 ring-inset ring-amber-200/70' },
      { id: 'channels', label: '团队频道', shortLabel: '频道', href: '/channels', matchPath: '/channels', icon: MessageSquare, moduleKey: 'channels', badgeKey: 'channels', iconColor: 'text-emerald-600/75', activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70' },
      { id: 'whatsapp', label: 'WhatsApp', shortLabel: 'WA', href: '/whatsapp', matchPath: '/whatsapp', icon: MessageCircle, moduleKey: 'whatsapp', iconColor: 'text-teal-600/75', activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70' },
    ],
  },
  {
    id: 'sales_crm',
    label: '销售与外贸',
    dotColor: 'bg-indigo-400/70',
    items: [
      { id: 'trade-orders', label: '订单与履约', shortLabel: '订单', href: '/trade?view=orders', matchPath: '/trade', matchQuery: { view: 'orders' }, icon: BriefcaseBusiness, moduleKey: 'trade', iconColor: 'text-indigo-500/80', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-quotes', label: '客户报价', shortLabel: '报价', href: '/trade?view=quotes', matchPath: '/trade', matchQuery: { view: 'quotes' }, icon: ScrollText, moduleKey: 'trade', iconColor: 'text-sky-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-customers', label: '客户档案', shortLabel: '客户', href: '/trade?view=customers', matchPath: '/trade', matchQuery: { view: 'customers' }, icon: Building2, moduleKey: 'trade', iconColor: 'text-sky-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-suppliers', label: '供应商档案', shortLabel: '供应商', href: '/trade?view=suppliers', matchPath: '/trade', matchQuery: { view: 'suppliers' }, icon: Factory, moduleKey: 'trade', iconColor: 'text-cyan-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-products', label: '产品报价库', shortLabel: '报价库', href: '/trade?view=products', matchPath: '/trade', matchQuery: { view: 'products' }, icon: History, moduleKey: 'trade', iconColor: 'text-violet-500/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-boss', label: '经营利润报表', shortLabel: '报表', href: '/trade?view=boss', matchPath: '/trade', matchQuery: { view: 'boss' }, icon: BarChart3, moduleKey: 'trade', iconColor: 'text-emerald-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'erp-crm', label: '客户关系 CRM', shortLabel: 'CRM', href: '/erp/crm', matchPath: '/erp/crm', icon: Target, moduleKey: 'crm', iconColor: 'text-sky-600/80', activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70' },
    ],
  },
  {
    id: 'supply_chain',
    label: '供应链与仓储',
    dotColor: 'bg-teal-400/70',
    items: [
      { id: 'erp-wms', label: '物料与仓储 WMS', shortLabel: '仓储', href: '/erp/stock', matchPath: '/erp/stock', icon: Warehouse, moduleKey: 'wms', iconColor: 'text-teal-600/80', activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70' },
      { id: 'erp-procurement', label: '采购供应链', shortLabel: '采购', href: '/erp/buying', matchPath: '/erp/buying', icon: ShoppingCart, moduleKey: 'procurement', iconColor: 'text-cyan-600/80', activeClass: 'bg-cyan-50/90 text-cyan-900 ring-1 ring-inset ring-cyan-200/70' },
    ],
  },
  {
    id: 'production',
    label: '生产与品质',
    dotColor: 'bg-amber-500/70',
    items: [
      { id: 'erp-manufacturing', label: '生产制造 MES', shortLabel: '生产', href: '/erp/manufacturing', matchPath: '/erp/manufacturing', icon: Factory, moduleKey: 'manufacturing', iconColor: 'text-amber-600/80', activeClass: 'bg-amber-50/90 text-amber-900 ring-1 ring-inset ring-amber-200/70' },
      { id: 'erp-quality', label: '质量管理 QMS', shortLabel: '质检', href: '/erp/quality', matchPath: '/erp/quality', icon: ShieldCheck, moduleKey: 'quality', iconColor: 'text-emerald-600/80', activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70' },
    ],
  },
  {
    id: 'finance_ops',
    label: '财务与资产',
    dotColor: 'bg-emerald-500/70',
    items: [
      { id: 'erp-finance', label: '财务与会计中心', shortLabel: '财务', href: '/erp/finance', matchPath: '/erp/finance', icon: Landmark, moduleKey: 'finance', iconColor: 'text-emerald-600/80', activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70' },
      { id: 'erp-assets', label: '固定资产', shortLabel: '资产', href: '/erp/assets', matchPath: '/erp/assets', icon: HardDrive, moduleKey: 'assets', iconColor: 'text-slate-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
    ],
  },
  {
    id: 'service_hr',
    label: '项目、售后与人事',
    dotColor: 'bg-violet-400/70',
    items: [
      { id: 'erp-projects', label: '项目管理', shortLabel: '项目', href: '/erp/projects', matchPath: '/erp/projects', icon: GanttChartSquare, moduleKey: 'projects', iconColor: 'text-violet-600/80', activeClass: 'bg-violet-50/90 text-violet-900 ring-1 ring-inset ring-violet-200/70' },
      { id: 'erp-support', label: '售后工单与 RMA', shortLabel: '售后', href: '/erp/support', matchPath: '/erp/support', icon: Headphones, moduleKey: 'support', iconColor: 'text-rose-600/75', activeClass: 'bg-rose-50/90 text-rose-900 ring-1 ring-inset ring-rose-200/70' },
      { id: 'erp-hr', label: '人事与假勤', shortLabel: '人事', href: '/erp/hr', matchPath: '/erp/hr', icon: UsersRound, moduleKey: 'hr', iconColor: 'text-indigo-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
    ],
  },
  {
    id: 'mail-assets',
    label: '企业邮箱与资产',
    dotColor: 'bg-slate-400/70',
    items: [
      { id: 'mail', label: '企业邮箱', shortLabel: '邮箱', href: '/mail', matchPath: '/mail', icon: Mail, moduleKey: 'mail', badgeKey: 'mail', iconColor: 'text-sky-600/75', activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70' },
      { id: 'gallery', label: '图库素材', shortLabel: '图库', href: '/gallery', matchPath: '/gallery', icon: Images, moduleKey: 'gallery', iconColor: 'text-teal-600/75', activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70' },
      { id: 'ai-summaries', label: 'AI 数据总结', shortLabel: 'AI 总结', href: '/ai/summaries', matchPath: '/ai/summaries', icon: Bot, moduleKey: 'ai_summaries', iconColor: 'text-violet-500/75', activeClass: 'bg-violet-50/90 text-violet-900 ring-1 ring-inset ring-violet-200/70' },
      { id: 'recycle-bin', label: '回收站', shortLabel: '回收站', href: '/recycle-bin', matchPath: '/recycle-bin', icon: Trash2, iconColor: 'text-rose-500/70', activeClass: 'bg-rose-50/80 text-rose-900 ring-1 ring-inset ring-rose-200/70' },
    ],
  },
  {
    id: 'admin',
    label: '系统与企业配置',
    adminOnly: true,
    dotColor: 'bg-slate-400/70',
    items: [
      { id: 'admin-overview', label: '管理后台总览', shortLabel: '总览', href: '/admin', matchPath: '/admin', icon: Shield, adminOnly: true, iconColor: 'text-slate-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-company', label: '企业模式与模块', shortLabel: '模式', href: '/admin/company', matchPath: '/admin/company', icon: Building2, adminOnly: true, iconColor: 'text-[#2F567E]', activeClass: 'bg-[#2F567E]/10 text-[#224264] ring-1 ring-inset ring-[#2F567E]/25' },
      { id: 'admin-workflows', label: '审批流规则', shortLabel: '审批流', href: '/admin/workflows', matchPath: '/admin/workflows', icon: GitPullRequestArrow, adminOnly: true, iconColor: 'text-amber-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-templates', label: '编号与打印模板', shortLabel: '模板', href: '/admin/templates', matchPath: '/admin/templates', icon: Printer, adminOnly: true, iconColor: 'text-teal-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-users', label: '员工与角色', shortLabel: '员工', href: '/admin/users', matchPath: '/admin/users', icon: Users, adminOnly: true, iconColor: 'text-sky-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-sheets', label: '表格与部门权限', shortLabel: '表格权', href: '/admin/permissions', matchPath: '/admin/permissions', matchQuery: { tab: 'sheets' }, icon: Settings2, adminOnly: true, iconColor: 'text-indigo-500/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-trade', label: '订单与 Ordoro', shortLabel: '订单权', href: '/admin/permissions?tab=trade', matchPath: '/admin/permissions', matchQuery: { tab: 'trade' }, icon: KeyRound, adminOnly: true, iconColor: 'text-amber-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-delegations', label: '附着业务员权限', shortLabel: '附着权', href: '/admin/permissions?tab=delegations', matchPath: '/admin/permissions', matchQuery: { tab: 'delegations' }, icon: UserCheck, adminOnly: true, iconColor: 'text-emerald-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-erp', label: 'ERP 模块权限', shortLabel: '模块权', href: '/admin/permissions?tab=erp', matchPath: '/admin/permissions', matchQuery: { tab: 'erp' }, icon: Layers, adminOnly: true, iconColor: 'text-[#2F567E]', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-automation', label: '流程自动化', shortLabel: '自动化', href: '/admin/automation', matchPath: '/admin/automation', icon: Workflow, adminOnly: true, iconColor: 'text-violet-500/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-app-releases', label: '移动端更新发布', shortLabel: 'APP更新', href: '/admin/app-releases', matchPath: '/admin/app-releases', icon: Smartphone, adminOnly: true, iconColor: 'text-teal-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-proxy', label: '代理与服务配置', shortLabel: '配置', href: '/proxy', matchPath: '/proxy', icon: Network, adminOnly: true, iconColor: 'text-cyan-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
    ],
  },
]

export function isEnterpriseNavItemActive(item: EnterpriseNavItem, pathname: string, search: string): boolean {
  const params = new URLSearchParams(search || '')
  if (item.matchPath === '/') return pathname === '/'
  if (item.matchPath === '/erp') return pathname === '/erp'
  if (item.matchPath === '/admin') return pathname === '/admin'
  if (item.matchPath === '/trade') {
    if (pathname !== '/trade') return false
    const currentView = params.get('view') || 'orders'
    return item.matchQuery?.view === currentView
  }
  if (item.matchPath === '/admin/permissions') {
    if (pathname !== '/admin/permissions') return false
    const currentTab = params.get('tab') || 'sheets'
    return (item.matchQuery?.tab || 'sheets') === currentTab
  }
  return pathname === item.matchPath || pathname.startsWith(`${item.matchPath}/`)
}

export function resolveEnterpriseBreadcrumb(pathname: string, search: string): EnterpriseBreadcrumb {
  const params = new URLSearchParams(search || '')
  if (pathname === '/') {
    return { domain: '工作台与协同', domainHref: '/', page: '文档与工作簿', backHref: '/', backLabel: '主页' }
  }
  if (pathname === '/erp') {
    return { domain: '工作台与协同', domainHref: '/erp', page: '企业工作台', backHref: '/', backLabel: '返回文档主页' }
  }
  if (pathname.startsWith('/erp/crm')) {
    return { domain: '销售与外贸', domainHref: '/erp', page: '客户关系 CRM', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/stock')) {
    return { domain: '供应链与仓储', domainHref: '/erp', page: '物料与仓储 WMS', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/buying')) {
    return { domain: '供应链与仓储', domainHref: '/erp', page: '采购供应链', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/manufacturing')) {
    return { domain: '生产与品质', domainHref: '/erp', page: '生产制造 MES', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/quality')) {
    return { domain: '生产与品质', domainHref: '/erp', page: '质量管理 QMS', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/finance')) {
    return { domain: '财务与资产', domainHref: '/erp', page: '财务与会计中心', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/assets')) {
    return { domain: '财务与资产', domainHref: '/erp', page: '固定资产', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/projects')) {
    return { domain: '项目、售后与人事', domainHref: '/erp', page: '项目管理', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/support')) {
    return { domain: '项目、售后与人事', domainHref: '/erp', page: '售后工单与 RMA', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname.startsWith('/erp/hr')) {
    return { domain: '项目、售后与人事', domainHref: '/erp', page: '人事与假勤', backHref: '/erp', backLabel: '返回企业工作台' }
  }
  if (pathname === '/trade') {
    const view = params.get('view') || 'orders'
    const viewMap: Record<string, string> = {
      orders: '订单与履约',
      quotes: '客户报价',
      customers: '客户档案',
      suppliers: '供应商档案',
      products: '产品报价库',
      boss: '经营利润报表',
    }
    const isOrdersHome = view === 'orders'
    return {
      domain: '销售与外贸',
      domainHref: isOrdersHome ? '/erp' : '/trade?view=orders',
      page: viewMap[view] || '订单与履约',
      backHref: isOrdersHome ? '/' : '/trade?view=orders',
      backLabel: isOrdersHome ? '返回主页' : '返回订单列表',
    }
  }
  if (pathname.startsWith('/trade/guide')) {
    return { domain: '销售与外贸', domainHref: '/trade?view=orders', page: '使用教程', backHref: '/trade?view=orders', backLabel: '返回外贸供应链' }
  }
  if (pathname.startsWith('/mail')) {
    return { domain: '企业邮箱与资产', domainHref: '/', page: '企业邮箱', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/tasks')) {
    return { domain: '工作台与协同', domainHref: '/', page: '任务与审批', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/channels')) {
    return { domain: '工作台与协同', domainHref: '/', page: '团队频道', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/whatsapp')) {
    return { domain: '工作台与协同', domainHref: '/channels', page: 'WhatsApp 客户会话', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/gallery')) {
    return { domain: '企业邮箱与资产', domainHref: '/', page: '图库素材', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/ai/summaries')) {
    return { domain: '企业邮箱与资产', domainHref: '/', page: 'AI 数据总结', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/recycle-bin')) {
    return { domain: '企业邮箱与资产', domainHref: '/', page: '回收站', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname.startsWith('/settings')) {
    return { domain: '账户中心', domainHref: '/', page: '个人设置与权限', backHref: '/', backLabel: '返回主页' }
  }
  if (pathname === '/admin/permissions') {
    const tabMap: Record<string, string> = {
      sheets: '表格与部门权限',
      trade: '订单与 Ordoro 权限',
      delegations: '附着业务员权限',
      erp: 'ERP 模块权限矩阵',
    }
    return {
      domain: '系统与企业配置',
      domainHref: '/admin',
      page: tabMap[params.get('tab') || 'sheets'] || '权限与授权中心',
      backHref: '/admin',
      backLabel: '返回管理总览',
    }
  }
  const adminMatch = ADMIN_MODULES.find((m) => pathname === m.href || (m.href !== '/admin' && pathname.startsWith(m.href)))
  if (adminMatch) {
    const isAdminHome = pathname === '/admin'
    return {
      domain: '系统与企业配置',
      domainHref: isAdminHome ? '/' : '/admin',
      page: adminMatch.label,
      backHref: isAdminHome ? '/' : '/admin',
      backLabel: isAdminHome ? '返回主页' : '返回管理总览',
    }
  }
  return { domain: 'YaERP 2.0', domainHref: '/erp', page: '企业工作台', backHref: '/', backLabel: '返回主页' }
}
