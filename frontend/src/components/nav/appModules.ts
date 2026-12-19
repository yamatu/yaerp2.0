import {
  BarChart3,
  Bot,
  BriefcaseBusiness,
  Building2,
  CheckSquare,
  Database,
  Factory,
  FolderKanban,
  History,
  Images,
  KeyRound,
  Mail,
  MessageCircle,
  MessageSquare,
  Network,
  ScrollText,
  Settings2,
  Shield,
  Smartphone,
  Trash2,
  UserCheck,
  UserRound,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react'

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
  /** Extra search tokens (English words, aliases, ...). */
  keywords: string[]
  adminOnly?: boolean
}

export const BUSINESS_MODULES: AppModule[] = [
  {
    id: 'workbench',
    label: '业务工作台',
    description: '工作簿、文件夹与协作任务',
    href: '/',
    icon: FolderKanban,
    keywords: ['home', 'workbench', 'gongzuotai', '文件', '文件夹'],
  },
  {
    id: 'trade',
    label: '外贸业务中心',
    description: '询价、报价、采购、仓库、质检、发货',
    href: '/trade',
    icon: BriefcaseBusiness,
    keywords: ['trade', 'erp', 'order', '订单', '客户', '供应商', '询价'],
  },
  {
    id: 'mail',
    label: '邮件',
    description: '收发工作邮件、撰写与预览',
    href: '/mail',
    icon: Mail,
    keywords: ['mail', 'email', 'youxiang', '邮箱', '收件箱'],
  },
  {
    id: 'channels',
    label: '频道',
    description: '团队频道与消息协作',
    href: '/channels',
    icon: MessageSquare,
    keywords: ['channel', 'message', 'chat', '消息', '聊天', '群'],
  },
  {
    id: 'tasks',
    label: '任务中心',
    description: '待办任务与发放记录',
    href: '/tasks',
    icon: CheckSquare,
    keywords: ['task', 'todo', 'daiban', '待办', '任务'],
  },
  {
    id: 'gallery',
    label: '图库',
    description: '图片素材上传与引用',
    href: '/gallery',
    icon: Images,
    keywords: ['gallery', 'image', 'tupian', '图片', '素材'],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    description: '客户会话与消息推送',
    href: '/whatsapp',
    icon: MessageCircle,
    keywords: ['whatsapp', 'wa', '客服', '会话'],
  },
  {
    id: 'ai-summaries',
    label: 'AI 总结',
    description: '智能摘要与业务洞察',
    href: '/ai/summaries',
    icon: BarChart3,
    keywords: ['ai', 'summary', 'zongjie', '总结', '报表', '洞察'],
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
    description: '管理员 / 编辑者 / 查看者等岗位角色',
    href: '/admin/roles',
    icon: Shield,
    keywords: ['role', '角色', '岗位'],
    adminOnly: true,
  },
  {
    id: 'admin-permissions',
    label: '部门与表格权限',
    description: '部门成员，以及工作表 / 行 / 列 / 单元格的可见与可编辑范围',
    href: '/admin/permissions',
    icon: Settings2,
    keywords: ['permission', '权限', '矩阵', '部门', '区域', '单元格', '工作表'],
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
 * Groups all capabilities cleanly into modular business domains with purposeful domain colors.
 */
export const ENTERPRISE_NAV_GROUPS: EnterpriseNavGroup[] = [
  {
    id: 'workspace',
    label: '工作台与协同',
    dotColor: 'bg-sky-400/70',
    items: [
      { id: 'home', label: '经营工作台', shortLabel: '工作台', href: '/', matchPath: '/', icon: FolderKanban, iconColor: 'text-sky-600/75', activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70' },
      { id: 'tasks', label: '任务与审批', shortLabel: '审批', href: '/tasks', matchPath: '/tasks', icon: CheckSquare, badgeKey: 'tasks', iconColor: 'text-amber-600/75', activeClass: 'bg-amber-50/90 text-amber-900 ring-1 ring-inset ring-amber-200/70' },
      { id: 'channels', label: '团队频道', shortLabel: '频道', href: '/channels', matchPath: '/channels', icon: MessageSquare, badgeKey: 'channels', iconColor: 'text-emerald-600/75', activeClass: 'bg-emerald-50/90 text-emerald-900 ring-1 ring-inset ring-emerald-200/70' },
      { id: 'whatsapp', label: 'WhatsApp', shortLabel: 'WA', href: '/whatsapp', matchPath: '/whatsapp', icon: MessageCircle, iconColor: 'text-teal-600/75', activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70' },
    ],
  },
  {
    id: 'trade',
    label: '外贸供应链 ERP',
    dotColor: 'bg-indigo-400/70',
    items: [
      { id: 'trade-orders', label: '订单与履约', shortLabel: '订单', href: '/trade?view=orders', matchPath: '/trade', matchQuery: { view: 'orders' }, icon: BriefcaseBusiness, iconColor: 'text-indigo-500/80', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-quotes', label: '客户报价', shortLabel: '报价', href: '/trade?view=quotes', matchPath: '/trade', matchQuery: { view: 'quotes' }, icon: ScrollText, iconColor: 'text-sky-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-customers', label: '客户管理 CRM', shortLabel: '客户', href: '/trade?view=customers', matchPath: '/trade', matchQuery: { view: 'customers' }, icon: Building2, iconColor: 'text-sky-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-suppliers', label: '供应商管理 SRM', shortLabel: '供应商', href: '/trade?view=suppliers', matchPath: '/trade', matchQuery: { view: 'suppliers' }, icon: Factory, iconColor: 'text-cyan-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-products', label: '产品报价库', shortLabel: '报价库', href: '/trade?view=products', matchPath: '/trade', matchQuery: { view: 'products' }, icon: History, iconColor: 'text-violet-500/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
      { id: 'trade-boss', label: '经营利润报表', shortLabel: '报表', href: '/trade?view=boss', matchPath: '/trade', matchQuery: { view: 'boss' }, icon: BarChart3, iconColor: 'text-emerald-600/75', activeClass: 'bg-indigo-50/90 text-indigo-900 ring-1 ring-inset ring-indigo-200/70' },
    ],
  },
  {
    id: 'mail-assets',
    label: '企业邮箱与资产',
    dotColor: 'bg-slate-400/70',
    items: [
      { id: 'mail', label: '企业邮箱', shortLabel: '邮箱', href: '/mail', matchPath: '/mail', icon: Mail, badgeKey: 'mail', iconColor: 'text-sky-600/75', activeClass: 'bg-sky-50/90 text-sky-900 ring-1 ring-inset ring-sky-200/70' },
      { id: 'gallery', label: '图库素材', shortLabel: '图库', href: '/gallery', matchPath: '/gallery', icon: Images, iconColor: 'text-teal-600/75', activeClass: 'bg-teal-50/90 text-teal-900 ring-1 ring-inset ring-teal-200/70' },
      { id: 'ai-summaries', label: 'AI 数据总结', shortLabel: 'AI 总结', href: '/ai/summaries', matchPath: '/ai/summaries', icon: Bot, iconColor: 'text-violet-500/75', activeClass: 'bg-violet-50/90 text-violet-900 ring-1 ring-inset ring-violet-200/70' },
      { id: 'recycle-bin', label: '回收站', shortLabel: '回收站', href: '/recycle-bin', matchPath: '/recycle-bin', icon: Trash2, iconColor: 'text-rose-500/70', activeClass: 'bg-rose-50/80 text-rose-900 ring-1 ring-inset ring-rose-200/70' },
    ],
  },
  {
    id: 'admin',
    label: '系统与权限管理',
    adminOnly: true,
    dotColor: 'bg-slate-400/70',
    items: [
      { id: 'admin-overview', label: '管理后台总览', shortLabel: '总览', href: '/admin', matchPath: '/admin', icon: Shield, adminOnly: true, iconColor: 'text-slate-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-users', label: '员工与角色', shortLabel: '员工', href: '/admin/users', matchPath: '/admin/users', icon: Users, adminOnly: true, iconColor: 'text-sky-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-sheets', label: '表格与部门权限', shortLabel: '表格权', href: '/admin/permissions', matchPath: '/admin/permissions', matchQuery: { tab: 'sheets' }, icon: Settings2, adminOnly: true, iconColor: 'text-indigo-500/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-trade', label: '订单与 Ordoro', shortLabel: '订单权', href: '/admin/permissions?tab=trade', matchPath: '/admin/permissions', matchQuery: { tab: 'trade' }, icon: KeyRound, adminOnly: true, iconColor: 'text-amber-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-perm-delegations', label: '附着业务员权限', shortLabel: '附着权', href: '/admin/permissions?tab=delegations', matchPath: '/admin/permissions', matchQuery: { tab: 'delegations' }, icon: UserCheck, adminOnly: true, iconColor: 'text-emerald-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-automation', label: '流程自动化', shortLabel: '自动化', href: '/admin/automation', matchPath: '/admin/automation', icon: Workflow, adminOnly: true, iconColor: 'text-violet-500/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-app-releases', label: '移动端更新发布', shortLabel: 'APP更新', href: '/admin/app-releases', matchPath: '/admin/app-releases', icon: Smartphone, adminOnly: true, iconColor: 'text-teal-600/80', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
      { id: 'admin-proxy', label: '代理与服务配置', shortLabel: '配置', href: '/proxy', matchPath: '/proxy', icon: Network, adminOnly: true, iconColor: 'text-cyan-600/75', activeClass: 'bg-slate-100 text-slate-900 ring-1 ring-inset ring-slate-200/90' },
    ],
  },
]

export function isEnterpriseNavItemActive(item: EnterpriseNavItem, pathname: string, search: string): boolean {
  const params = new URLSearchParams(search || '')
  if (item.matchPath === '/') return pathname === '/'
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
    return { domain: '工作台与协同', domainHref: '/', page: '经营工作台与文档', backHref: '/', backLabel: '主页' }
  }
  if (pathname === '/trade') {
    const view = params.get('view') || 'orders'
    const viewMap: Record<string, string> = {
      orders: '订单与履约',
      quotes: '客户报价',
      customers: '客户管理 CRM',
      suppliers: '供应商管理 SRM',
      products: '产品报价库',
      boss: '经营利润报表',
    }
    const isOrdersHome = view === 'orders'
    return {
      domain: '外贸供应链 ERP',
      domainHref: isOrdersHome ? '/' : '/trade?view=orders',
      page: viewMap[view] || '订单与履约',
      backHref: isOrdersHome ? '/' : '/trade?view=orders',
      backLabel: isOrdersHome ? '返回主页' : '返回订单列表',
    }
  }
  if (pathname.startsWith('/trade/guide')) {
    return { domain: '外贸供应链 ERP', domainHref: '/trade?view=orders', page: '使用教程', backHref: '/trade?view=orders', backLabel: '返回外贸 ERP' }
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
    }
    return {
      domain: '系统与权限管理',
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
      domain: '系统与权限管理',
      domainHref: isAdminHome ? '/' : '/admin',
      page: adminMatch.label,
      backHref: isAdminHome ? '/' : '/admin',
      backLabel: isAdminHome ? '返回主页' : '返回管理总览',
    }
  }
  return { domain: 'YaERP 2.0', domainHref: '/', page: '企业工作台', backHref: '/', backLabel: '返回主页' }
}
