'use client'

import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from 'react'
import Link from 'next/link'
import { BarChart3, Bot, BriefcaseBusiness, Check, CheckCircle2, ChevronDown, ChevronRight, Clock3, Copy, Crosshair, Download, ExternalLink, Eye, FileSpreadsheet, FolderOpen, Loader2, Lock, Maximize2, Minimize2, Plus, RefreshCw, RotateCcw, Search, Send, ShieldCheck, Sparkles, Square, Table2, Trash2, Wand2, Workflow, X } from 'lucide-react'
import AIMessageContent from '@/components/ai/AIMessageContent'
import { useFloatingDrag, computeTopLeftResize } from '@/hooks/useFloatingDrag'
import { useWorkbooks } from '@/hooks/useSheet'
import { useAIConversations } from '@/hooks/useAIConversations'
import { isBooleanPreference, isNullablePositiveIntegerPreference, useUserPreference } from '@/hooks/useUserPreference'
import api from '@/lib/api'
import { formatUserDisplayName } from '@/lib/formatUserName'
import { acquirePageScrollLock } from '@/lib/scrollLock'
import { ACT_AS_CHANGED_EVENT, getActAsUserId, getStoredUser } from '@/lib/auth'
import { AI_CONTEXT_DROP_EVENT, getActiveSelection, getActiveSheet, isContextDrag, prepareDataMutation, publishAIPanelOpen, readContextDrag, subscribeActiveSelection, subscribeActiveSheet, subscribeDataChanged, type ActiveSelectionDetail, type ActiveSheetDetail, type AIContextDragPayload } from '@/lib/dataEvents'
import type { AIAssistant, AIChatToolTrace, AIERPPendingPlan, AISpreadsheetOperation, Sheet, Workbook } from '@/types'

interface PersistedMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: number
  pendingOperations?: AISpreadsheetOperation[]
  pendingERPPlan?: AIERPPendingPlan
  toolTraces?: AIChatToolTrace[]
  touchedSheetIds?: number[]
  applyState?: 'idle' | 'applying' | 'applied' | 'failed'
  applyError?: string
  erpApplyState?: 'idle' | 'applying' | 'applied' | 'failed'
  erpApplyError?: string
}

interface AIChatPanelProps {
  open: boolean
  onClose: () => void
}

interface PanelSize {
  width: number
  height: number
}

interface AIComposeSelection {
  sheet_id: number
  start_row?: number
  end_row?: number
  column_keys: string[]
  range_label: string
  a1_range?: string
  selected_text?: string
  can_edit?: boolean
}

interface AIComposeEventDetail {
  prompt?: string
  workbookId?: number
  sheetId?: number
  selection?: AIComposeSelection
  autoSend?: boolean
}

interface MyPermissionSheetEntry {
  sheet_id: number
  sheet_name: string
  can_view: boolean
  can_edit: boolean
  readonly_columns?: string[]
  hidden_columns?: string[]
}

interface MyPermissionWorkbookEntry {
  workbook_id: number
  workbook_name: string
  access_level?: string
  is_locked?: boolean
  is_hidden?: boolean
  sheets?: MyPermissionSheetEntry[]
}

interface MyPermissionsSnapshot {
  user_id: number
  is_admin: boolean
  role_names?: string[]
  workbooks?: MyPermissionWorkbookEntry[]
}

type PermissionBadgeKind = 'edit' | 'partial' | 'readonly' | 'locked' | 'unknown'

function renderPermissionBadge(kind: PermissionBadgeKind, compact = false) {
  if (kind === 'unknown') return null
  const cls = compact
    ? 'inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none'
    : 'inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium leading-none'
  if (kind === 'locked') {
    return (
      <span className={`${cls} border border-rose-200/80 bg-rose-50/90 text-rose-700`}>
        <Lock className="h-2.5 w-2.5" />
        已锁定
      </span>
    )
  }
  if (kind === 'readonly') {
    return (
      <span className={`${cls} border border-amber-200/80 bg-amber-50/90 text-amber-700`}>
        <Eye className="h-2.5 w-2.5" />
        仅查看
      </span>
    )
  }
  if (kind === 'partial') {
    return (
      <span className={`${cls} border border-sky-200/80 bg-sky-50/90 text-sky-700`}>
        <ShieldCheck className="h-2.5 w-2.5" />
        部分可改
      </span>
    )
  }
  return (
    <span className={`${cls} border border-emerald-200/80 bg-emerald-50/90 text-emerald-700`}>
      <ShieldCheck className="h-2.5 w-2.5" />
      可编辑
    </span>
  )
}

const DEFAULT_PANEL_SIZE: PanelSize = { width: 576, height: 720 }
const MIN_PANEL_WIDTH = 360
const MIN_PANEL_HEIGHT = 420
const MAX_CHAT_INPUT_CHARS = 20_000

type AIIdeaIcon = 'sparkles' | 'table' | 'chart' | 'wand'

interface AIIdea {
  label: string
  icon: AIIdeaIcon
  buildPrompt: (target: string) => string
}

const AI_IDEA_BANK: AIIdea[] = [
  { label: '表格利润核算', icon: 'chart', buildPrompt: (target) => `请对「${target}」自动核算每笔交易、每位业务员和各产品型号的销售额、成本与利润，并核查哪些订单已在 ERP 中导入（避免重复）` },
  { label: 'AI 导入已完成订单', icon: 'wand', buildPrompt: (target) => `请读取「${target}」中交易成功的订单，按客户、成交日期和产品型号自动去重（避免重复导入，同时保留不同客户与不同日期的订单），生成批量导入 ERP 并标记为「已完成」和「AI 自动导入」的待确认方案` },
  { label: 'ERP 同步到在线表格', icon: 'table', buildPrompt: () => '请把外贸 ERP 本月老板面板的业务员利润汇总与订单型号明细直接同步生成一个新的在线工作簿（带实时 SUM 与利润率公式），并给我打开链接' },
  { label: '老板利润 AI 分析', icon: 'chart', buildPrompt: () => '请读取老板面板本月经营利润报表，按业务员和产品型号总结盈利与亏损原因，并指出还缺成本的待核算订单' },
  { label: '异常检查', icon: 'sparkles', buildPrompt: (target) => `检查「${target}」中的异常值、重复记录和缺失字段，并按影响程度给出处理建议` },
  { label: '跨表核对', icon: 'table', buildPrompt: (target) => `核对「${target}」与相关工作表中的金额、数量和名称，列出不一致的记录` },
  { label: '趋势洞察', icon: 'chart', buildPrompt: (target) => `分析「${target}」的时间趋势、环比变化和主要波动原因，并给出结论` },
  { label: '自动排版', icon: 'wand', buildPrompt: (target) => `优化「${target}」的表头、数字格式、颜色层级和列宽，先给我预览方案` },
  { label: '经营周报', icon: 'chart', buildPrompt: (target) => `根据「${target}」生成本周经营摘要，突出关键指标、风险和待跟进事项` },
  { label: '回款分析', icon: 'table', buildPrompt: (target) => `从「${target}」识别应收、已收和逾期情况，按客户汇总并标记高风险记录` },
  { label: '库存预警', icon: 'sparkles', buildPrompt: (target) => `检查「${target}」中的库存与出入库变化，找出缺货、积压和异常波动项目` },
  { label: '供应商对比', icon: 'chart', buildPrompt: (target) => `根据「${target}」比较供应商的采购金额、交付和异常情况，给出排序与建议` },
  { label: '任务拆分', icon: 'wand', buildPrompt: (target) => `把「${target}」中的待办事项按负责人、优先级和截止时间整理成可执行清单` },
  { label: '字段清理', icon: 'table', buildPrompt: (target) => `检查「${target}」的字段格式和命名，统一日期、金额、编号并找出脏数据` },
  { label: '客户画像', icon: 'sparkles', buildPrompt: (target) => `基于「${target}」按客户汇总交易、频次和金额，识别重点客户与流失风险` },
  { label: '管理摘要', icon: 'chart', buildPrompt: (target) => `把「${target}」整理成管理层可快速阅读的摘要，包含结论、图表建议和行动项` },
  { label: '创建客户询价', icon: 'wand', buildPrompt: () => '帮我创建一条客户询价。先搜索并确认客户，再整理询价主题、币种和产品，生成 ERP 预备数据让我确认' },
  { label: '匹配产品报价', icon: 'table', buildPrompt: () => '根据我提供的 SKU、产品名称或询价主题匹配 ERP 业务单，并把供应商报价整理成待确认方案，不要直接写入' },
  { label: '检查流程下一步', icon: 'sparkles', buildPrompt: () => '读取我当前可处理的 ERP 业务单，说明所在环节、缺失数据和下一步操作；需要写入时先让我确认' },
]

type ToolTraceRenderItem =
  | { kind: 'single'; trace: AIChatToolTrace; sourceIndex: number }
  | { kind: 'query-sheet-group'; traces: AIChatToolTrace[]; sourceIndex: number }
  | { kind: 'erp-read-group'; traces: AIChatToolTrace[]; sourceIndex: number }

const ERP_READ_TOOL_NAMES = new Set([
  'get_erp_context',
  'get_erp_actionable_summary',
  'analyze_sheet_profit',
  'get_boss_profit_report',
  'get_ordoro_order_status',
  'search_erp_quote_history',
  'search_erp_customers',
  'search_erp_orders',
  'get_erp_order',
  'search_erp_suppliers',
])

function normalizeSearchText(value: string | null | undefined) {
  return (value || '').normalize('NFKC').toLocaleLowerCase('zh-CN').trim()
}

function shuffleIdeas(seed: number) {
  const ideas = [...AI_IDEA_BANK]
  let state = seed || 1
  for (let index = ideas.length - 1; index > 0; index -= 1) {
    state = (state * 1664525 + 1013904223) >>> 0
    const swapIndex = state % (index + 1)
    ;[ideas[index], ideas[swapIndex]] = [ideas[swapIndex], ideas[index]]
  }
  return ideas
}

function groupToolTraces(traces: AIChatToolTrace[]): ToolTraceRenderItem[] {
  const querySheetTraces = traces.filter((trace) => trace.name === 'query_sheet' && trace.status !== 'running')
  const erpReadTraces = traces.filter((trace) => ERP_READ_TOOL_NAMES.has(trace.name) && trace.status !== 'running')
  if (querySheetTraces.length <= 1 && erpReadTraces.length <= 1) {
    return traces.map((trace, sourceIndex) => ({ kind: 'single', trace, sourceIndex }))
  }

  const items: ToolTraceRenderItem[] = []
  let queryGroupAdded = false
  let erpGroupAdded = false
  traces.forEach((trace, sourceIndex) => {
    if (trace.status === 'running') {
      items.push({ kind: 'single', trace, sourceIndex })
      return
    }
    if (trace.name === 'query_sheet' && querySheetTraces.length > 1) {
      if (!queryGroupAdded) {
        items.push({ kind: 'query-sheet-group', traces: querySheetTraces, sourceIndex })
        queryGroupAdded = true
      }
      return
    }
    if (ERP_READ_TOOL_NAMES.has(trace.name) && erpReadTraces.length > 1) {
      if (!erpGroupAdded) {
        items.push({ kind: 'erp-read-group', traces: erpReadTraces, sourceIndex })
        erpGroupAdded = true
      }
      return
    }
    items.push({ kind: 'single', trace, sourceIndex })
  })
  return items
}

function ideaIcon(icon: AIIdeaIcon) {
  if (icon === 'table') return <Table2 className="h-3.5 w-3.5 text-emerald-600" />
  if (icon === 'chart') return <BarChart3 className="h-3.5 w-3.5 text-blue-600" />
  if (icon === 'wand') return <Wand2 className="h-3.5 w-3.5 text-amber-600" />
  return <Sparkles className="h-3.5 w-3.5 text-violet-600" />
}

function getThinkingProgress(elapsedSeconds: number) {
  if (elapsedSeconds < 3) return { label: '正在理解问题', detail: '分析你的需求和当前对话', progress: 18 + elapsedSeconds * 6 }
  if (elapsedSeconds < 8) return { label: '正在读取上下文', detail: '检查表格、ERP 范围、权限和相关数据', progress: 38 + (elapsedSeconds - 3) * 5 }
  if (elapsedSeconds < 18) return { label: '正在分析并执行工具', detail: '匹配数据或准备待确认操作', progress: 63 + (elapsedSeconds - 8) * 2 }
  return { label: '正在整理回答', detail: '生成清晰的结论和操作结果', progress: Math.min(94, 83 + Math.floor((elapsedSeconds - 18) / 4)) }
}

function clampPanelSize(size: PanelSize): PanelSize {
  if (typeof window === 'undefined') return size

  return {
    width: Math.round(Math.min(Math.max(MIN_PANEL_WIDTH, window.innerWidth - 104), Math.max(MIN_PANEL_WIDTH, size.width))),
    height: Math.round(Math.min(Math.max(MIN_PANEL_HEIGHT, window.innerHeight - 40), Math.max(MIN_PANEL_HEIGHT, size.height))),
  }
}

const EMPTY_PROMPTS = [
  '查询销售表里金额大于 10000 的记录',
  '根据客户、询价主题和 SKU 准备一条 ERP 询价',
  '检查我负责的订单还缺什么，引导我进入下一步',
  '我有哪些权限？可以编辑哪些表？',
]

const EMPTY_PROMPTS_WITH_SHEET = [
  '结合当前表格数据自动核算利润（按业务员和型号汇总），并检查 ERP 防重情况',
  '把这张表里交易成功的订单智能去重后批量导入 ERP，自动标记完成并显示 AI 自动导入标记',
  '汇总这张表的关键数据，列出异常值',
  '把表头设成浅蓝底色并加粗',
]

const TOOL_TITLES: Record<string, string> = {
  get_user_context: '读取可访问表格',
  get_my_permissions: '核对我的权限',
  get_open_workbook_context: '识别当前工作簿',
  get_erp_context: 'ERP 权限与任务',
  get_erp_actionable_summary: '分析待处理与异常订单',
  analyze_sheet_profit: '核算表格利润与防重',
  get_boss_profit_report: '读取老板利润报表',
  export_erp_to_sheet: 'ERP 同步到在线表格',
  get_ordoro_order_status: '查询 Ordoro 面单状态',
  search_erp_quote_history: '检索产品历史报价库',
  search_erp_customers: '搜索 ERP 客户',
  search_erp_orders: '搜索 ERP 业务单',
  get_erp_order: '读取 ERP 业务单',
  search_erp_suppliers: '搜索 ERP 供应商',
  preview_erp_action: '准备 ERP 待确认操作',
  query_sheet: '读取工作表',
  search_sheet_content: '检索表格内容',
  search_spreadsheets: '按名称找表格',
  search_sheet_rows: '检索数据行',
  lookup_sheet_records: '按条件查记录',
  filter_sheet_rows: '筛选数据',
  calculate_sheet_metrics: '计算统计指标',
  calculate_expression: '计算表达式',
  inspect_sheet_range: '查看列结构',
  batch_update_cells: '修改单元格',
  update_cell: '修改单元格',
  run_sheet_formulas: '填充公式',
  auto_fill_column: '填充公式',
  insert_row: '插入行',
  delete_row: '删除行',
  insert_column: '插入列',
  sort_sheet_range: '排序数据',
  dedupe_sheet_rows: '查重去重',
  run_spreadsheet_script: '执行表格脚本',
  preview_spreadsheet_plan: '生成待确认方案',
  apply_spreadsheet_plan: '执行修改方案',
  run_workflow: '执行批量操作',
  generate_report: '生成报表文件',
  schedule_daily_report: '定时报表',
  create_workbook: '创建工作簿',
  create_sheet: '创建工作表',
  update_workbook: '修改工作簿',
  update_sheet_name: '重命名工作表',
  set_cell_format: '设置列类型',
  format_cell_range: '设置单元格样式',
  configure_approval_flow: '配置审批流程',
  create_financial_report: '创建财务分析工作簿',
  list_summary_pages: '查询 AI 总结页面',
  create_summary_page: '创建 AI 总结页面',
  update_summary_page: '更新 AI 总结页面',
  list_sheet_versions: '查看版本历史',
  restore_sheet_version: '恢复历史版本',
}

function toolTitle(name: string) {
  return TOOL_TITLES[name] || '执行操作'
}

function operationTitle(operation: AISpreadsheetOperation) {
  switch (operation.kind) {
    case 'insert_row':
      return `新增第 ${(operation.row ?? 0) + 1} 行`
    case 'delete_row':
      return `删除第 ${(operation.row ?? 0) + 1} 行`
    case 'insert_column':
      return `新增列 ${operation.column_name || operation.column_key || '未命名列'}`
    case 'fill_formula':
      return `填充公式到 ${operation.column_name || operation.column_key || '目标列'}`
    default:
      return `修改 ${operation.sheet_name} / 第 ${(operation.row ?? 0) + 1} 行 / ${operation.column_name || operation.column_key || '单元格'}`
  }
}

function operationDetail(operation: AISpreadsheetOperation) {
  switch (operation.kind) {
    case 'insert_row':
      return JSON.stringify(operation.row_values || {}, null, 0)
    case 'delete_row':
      return '删除该数据行'
    case 'insert_column':
      return `列 key：${operation.column_key || '-'} / 类型：${operation.column_type || 'text'}`
    case 'fill_formula':
      return `范围：${(operation.start_row ?? 0) + 1}-${(operation.end_row ?? operation.start_row ?? 0) + 1} 行 / 模板：${operation.formula_template || ''}`
    default:
      return `当前值：${String(operation.current_value ?? '空')} -> 新值：${String(operation.value ?? '空')}`
  }
}

function renderTracePreview(trace: AIChatToolTrace) {
  const data = trace.data as Record<string, unknown> | undefined
  if (!data) return null

  if (trace.name === 'generate_report' && typeof data.download_url === 'string') {
    return (
      <a
        href={data.download_url}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 transition hover:bg-sky-100"
      >
        <Download className="h-3.5 w-3.5" />
        Download {String(data.filename || 'report')}
      </a>
    )
  }

  const openUrl = typeof data.open_url === 'string'
    ? data.open_url
    : typeof data.summary_url === 'string'
      ? data.summary_url
      : ''
  if (openUrl) {
    return (
      <Link href={openUrl} className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-semibold text-sky-700 transition hover:bg-sky-100">
        <ExternalLink className="h-3.5 w-3.5" />
        {trace.name === 'create_financial_report' ? '打开财务报表' : '打开总结页面'}
      </Link>
    )
  }

  if (trace.name === 'schedule_daily_report') {
    return (
      <div className="text-xs leading-6 text-slate-500">
        任务 #{String(data.schedule_id || '-')} · 时区 {String(data.timezone || '-')} · 计划 {String(data.cron_expr || '-')}
      </div>
    )
  }

  if (trace.name === 'query_sheet' && Array.isArray(data.rows)) {
    const previewRows = data.rows.slice(0, 3)
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="rounded-lg bg-slate-100 px-2 py-1 font-medium">
            本页 {String(data.returned_rows ?? data.rows.length)} 行 / 共 {String(data.total_rows ?? data.rows.length)} 行
          </span>
          {data.has_more === true && (
            <span className="rounded-lg bg-amber-50 px-2 py-1 font-medium text-amber-700">
              还有后续数据
            </span>
          )}
          {data.profile_included === true && (
            <span className="rounded-lg bg-sky-50 px-2 py-1 font-medium text-sky-700">
              已生成全表概况
            </span>
          )}
        </div>
        {previewRows.length > 0 && (
          <pre className="max-h-48 overflow-auto rounded-lg bg-slate-950 px-3 py-2 text-[11px] leading-5 text-slate-100">
            {JSON.stringify(previewRows, null, 2)}
          </pre>
        )}
      </div>
    )
  }

  if (trace.name === 'search_spreadsheets' && Array.isArray(data.matches)) {
    return <div className="text-xs leading-6 text-slate-600">找到 {data.matches.length} 个匹配的表格</div>
  }

  if ((trace.name === 'search_sheet_rows' || trace.name === 'lookup_sheet_records') && Array.isArray(data.rows)) {
    return <div className="text-xs leading-6 text-slate-600">返回 {data.rows.length} 行</div>
  }

  if (trace.name === 'calculate_sheet_metrics' && typeof data.matched_rows === 'number') {
    return <div className="text-xs leading-6 text-slate-600">统计了 {data.matched_rows} 行</div>
  }

  if (trace.name === 'calculate_expression' && typeof data.formatted_result === 'string') {
    return (
      <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
        {String(data.expression || '')} = {data.formatted_result}
      </div>
    )
  }

  return null
}

function renderTraceData(trace: AIChatToolTrace) {
  if (trace.data === undefined) return null

  return (
    <details className="group/data mt-2 first:mt-0">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-600 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3 w-3 transition-transform group-open/data:rotate-90" />
        <span className="group-open/data:hidden">查看返回数据</span>
        <span className="hidden group-open/data:inline">收起返回数据</span>
      </summary>
      <div className="mt-1.5">
        <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 px-3 py-2 text-[11px] leading-5 text-slate-100">
          {JSON.stringify(trace.data, null, 2)}
        </pre>
      </div>
    </details>
  )
}

function ToolTraceCard({ trace }: { trace: AIChatToolTrace }) {
  const isRunning = trace.status === 'running'
  const isError = trace.status === 'error'
  const title = trace.label || toolTitle(trace.name)
  const hasDetail = trace.data !== undefined || Boolean(renderTracePreview(trace))

  return (
    <details
      className={`group/trace overflow-hidden rounded-lg border transition-colors ${
        isRunning
          ? 'border-[#2F567E]/30 bg-sky-50/40'
          : isError
            ? 'border-rose-200/80 bg-rose-50/20'
            : 'border-slate-200/90 bg-white'
      }`}
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 hover:bg-slate-50/80 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
              isRunning
                ? 'bg-[#2F567E]/10 text-[#2F567E]'
                : isError
                  ? 'bg-rose-50 text-rose-600'
                  : 'bg-emerald-50 text-emerald-600'
            }`}
          >
            {isRunning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : trace.name === 'schedule_daily_report' ? (
              <Clock3 className="h-3.5 w-3.5" />
            ) : trace.name === 'preview_spreadsheet_plan' ? (
              <Wand2 className="h-3.5 w-3.5" />
            ) : trace.name.includes('erp') ? (
              <BriefcaseBusiness className="h-3.5 w-3.5" />
            ) : (
              <Bot className="h-3.5 w-3.5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-[12.5px] font-semibold text-slate-800">{title}</span>
              {trace.args_preview && (
                <span className="max-w-[210px] truncate rounded bg-slate-100/90 px-1.5 py-0.5 text-[10.5px] font-normal text-slate-600">
                  {trace.args_preview}
                </span>
              )}
              {isRunning && (
                <span className="inline-flex items-center gap-1 rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2F567E]">
                  执行中
                </span>
              )}
              {!isRunning && typeof trace.duration_ms === 'number' && trace.duration_ms >= 0 && (
                <span className="text-[10px] tabular-nums text-slate-400">
                  {trace.duration_ms < 1000 ? `${trace.duration_ms}ms` : `${(trace.duration_ms / 1000).toFixed(1)}s`}
                </span>
              )}
            </div>
            <div className={`mt-0.5 line-clamp-2 text-[11.5px] leading-5 ${isError ? 'text-rose-600' : 'text-slate-500'}`}>
              {trace.summary || (isRunning ? '正在调用工具并同步数据…' : isError ? '执行失败' : '执行成功')}
            </div>
          </div>
        </div>
        {hasDetail && (
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-open/trace:rotate-90" />
        )}
      </summary>
      {hasDetail && (
        <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-2.5">
          {renderTracePreview(trace)}
          {renderTraceData(trace)}
        </div>
      )}
    </details>
  )
}

function QuerySheetTraceItem({ trace, index }: { trace: AIChatToolTrace; index: number }) {
  const [open, setOpen] = useState(false)
  const data = trace.data as Record<string, unknown> | undefined
  const sheetName = typeof data?.sheet_name === 'string' && data.sheet_name.trim()
    ? data.sheet_name.trim()
    : typeof data?.sheet_id === 'number'
      ? '工作表'
      : `读取记录 ${index + 1}`
  const returned = typeof data?.returned_rows === 'number' ? data.returned_rows : Array.isArray(data?.rows) ? data.rows.length : 0
  const total = typeof data?.total_rows === 'number' ? data.total_rows : Array.isArray(data?.rows) ? data.rows.length : 0

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group/query-item overflow-hidden rounded-lg border border-slate-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform group-open/query-item:rotate-90" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold text-slate-800">{sheetName}</div>
          <div className={`mt-0.5 truncate text-[11px] ${trace.status === 'success' ? 'text-emerald-600' : 'text-rose-600'}`}>
            {trace.summary || (trace.status === 'success' ? '读取成功' : '读取失败')}
          </div>
        </div>
        <span className="shrink-0 rounded-md bg-slate-100 px-2 py-1 text-[10px] tabular-nums text-slate-500">
          {returned}/{total} 行
        </span>
      </summary>
      {open && (
        <div className="border-t border-slate-200 bg-slate-50/70 px-3 py-3">
          {renderTracePreview(trace)}
          {renderTraceData(trace)}
        </div>
      )}
    </details>
  )
}

function QuerySheetTraceGroup({ traces }: { traces: AIChatToolTrace[] }) {
  const [open, setOpen] = useState(false)
  const returnedRows = traces.reduce((sum, trace) => {
    const data = trace.data as Record<string, unknown> | undefined
    return sum + (typeof data?.returned_rows === 'number' ? data.returned_rows : Array.isArray(data?.rows) ? data.rows.length : 0)
  }, 0)
  const totalRowsBySheet = new Map<string, number>()
  traces.forEach((trace, index) => {
    const data = trace.data as Record<string, unknown> | undefined
    const key = typeof data?.sheet_id === 'number'
      ? `id:${data.sheet_id}`
      : typeof data?.sheet_name === 'string'
        ? `name:${data.sheet_name}`
        : `trace:${index}`
    const total = typeof data?.total_rows === 'number' ? data.total_rows : Array.isArray(data?.rows) ? data.rows.length : 0
    totalRowsBySheet.set(key, Math.max(totalRowsBySheet.get(key) || 0, total))
  })
  const totalRows = Array.from(totalRowsBySheet.values()).reduce((sum, total) => sum + total, 0)
  const hasMoreCount = traces.filter((trace) => (trace.data as Record<string, unknown> | undefined)?.has_more === true).length
  const failedCount = traces.filter((trace) => trace.status !== 'success').length

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group/query-traces overflow-hidden rounded-lg border border-slate-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-2 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${failedCount === 0 ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
            <Table2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-slate-800">读取工作表</div>
            <div className={`line-clamp-2 text-xs leading-5 ${failedCount === 0 ? 'text-slate-500' : 'text-rose-600'}`}>
              已合并 {traces.length} 次读取 · {totalRowsBySheet.size} 张工作表 · 返回 {returnedRows}/{totalRows} 行{hasMoreCount > 0 ? ` · ${hasMoreCount} 张仍有后续数据` : ''}{failedCount > 0 ? ` · ${failedCount} 次失败` : ''}
            </div>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition-transform group-open/query-traces:rotate-90" />
      </summary>
      {open && (
        <div className="space-y-2 border-t border-slate-200 bg-slate-50/60 p-2.5">
          {traces.map((trace, index) => <QuerySheetTraceItem key={`${trace.name}-${index}`} trace={trace} index={index} />)}
        </div>
      )}
    </details>
  )
}

function ERPReadTraceGroup({ traces }: { traces: AIChatToolTrace[] }) {
  const [open, setOpen] = useState(false)
  const failedCount = traces.filter((trace) => trace.status !== 'success').length
  const orderReads = traces.filter((trace) => trace.name === 'search_erp_orders' || trace.name === 'get_erp_order').length
  const directoryReads = traces.length - orderReads

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="group/erp-traces overflow-hidden rounded-lg border border-slate-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-3 [&::-webkit-details-marker]:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${failedCount === 0 ? 'bg-sky-50 text-sky-700' : 'bg-rose-50 text-rose-600'}`}>
            <BriefcaseBusiness className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-slate-900">读取 ERP 数据</div>
            <div className={`line-clamp-2 text-xs ${failedCount === 0 ? 'text-sky-700' : 'text-rose-600'}`}>
              已合并 {traces.length} 次权限内查询{orderReads > 0 ? ` · ${orderReads} 次业务单匹配` : ''}{directoryReads > 0 ? ` · ${directoryReads} 次客户/供应商/权限查询` : ''}{failedCount > 0 ? ` · ${failedCount} 次失败` : ''}
            </div>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open/erp-traces:rotate-90" />
      </summary>
      {open && (
        <div className="space-y-2 border-t border-slate-200 bg-slate-50/60 p-2.5">
          {traces.map((trace, index) => <ToolTraceCard key={`${trace.name}-${index}`} trace={trace} />)}
        </div>
      )}
    </details>
  )
}

export default function AIChatPanel({ open, onClose }: AIChatPanelProps) {
  const userId = getStoredUser()?.id ?? 0
  const [actAsUserId, setActAsUserId] = useState<number | null>(() => getActAsUserId())
  useEffect(() => {
    const syncActAs = () => setActAsUserId(getActAsUserId())
    window.addEventListener(ACT_AS_CHANGED_EVENT, syncActAs)
    return () => window.removeEventListener(ACT_AS_CHANGED_EVENT, syncActAs)
  }, [])
  const effectiveUserId = actAsUserId || userId
  const cloud = useAIConversations(userId, open)
  const { messages, loading } = cloud
  const [sendError, setSendError] = useState('')
  const [inputValue, setInputValue] = useState('')
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [thinkingElapsed, setThinkingElapsed] = useState(0)
  const [permSnapshot, setPermSnapshot] = useState<MyPermissionsSnapshot | null>(null)
  const [screenActiveSheet, setScreenActiveSheet] = useState<ActiveSheetDetail | null>(() => getActiveSheet())
  const [isFollowingActiveSheet, setIsFollowingActiveSheet] = useState(false)
  const [liveSelection, setLiveSelection] = useState<ActiveSelectionDetail | null>(() => getActiveSelection())
  const [attachLiveSelection, setAttachLiveSelection] = useState(true)
  const [pendingAutoSend, setPendingAutoSend] = useState<{ prompt: string; context?: Record<string, unknown> } | null>(null)
  // Live activity of the running agent turn. It is derived from the SSE event
  // stream so the panel can show what the agent is doing right now instead of
  // an opaque spinner.
  const liveActivity = cloud.liveActivity
  const streamingMessageId = loading ? cloud.run?.message_id || null : null
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const [assistants, setAssistants] = useState<AIAssistant[]>([])
  const [assistantId, setAssistantId] = useUserPreference<number | null>(
    userId,
    'ai.assistant-id',
    null,
    isNullablePositiveIntegerPreference
  )
  const [panelSize, setPanelSize] = useState<PanelSize>(DEFAULT_PANEL_SIZE)
  const [resizing, setResizing] = useState(false)
  const [contextPickerOpen, setContextPickerOpen] = useState(false)
  const [contextWorkbookSearch, setContextWorkbookSearch] = useState('')
  const [contextOnlyMine, setContextOnlyMine] = useUserPreference(
    userId,
    'ai.context-only-mine',
    false,
    isBooleanPreference
  )
  const [composerExpanded, setComposerExpanded] = useUserPreference(
    userId,
    'ai.composer-expanded',
    false,
    isBooleanPreference
  )
  // Agent mode keeps a multi-step task running: after the employee approves a
  // prepared spreadsheet plan or ERP step, the assistant is asked to continue
  // on its own instead of waiting for another typed instruction.
  const [agentMode, setAgentMode] = useUserPreference(
    userId,
    'ai.agent-mode',
    true,
    isBooleanPreference
  )
  const [isDesktopViewport, setIsDesktopViewport] = useState(false)
  const [contextWorkbook, setContextWorkbook] = useState<Workbook | null>(null)
  const [contextSheetIds, setContextSheetIds] = useState<number[]>([])
  const [contextSelection, setContextSelection] = useState<AIComposeSelection | null>(null)
  // Workbooks or a folder the employee dragged into the chat.
  const [contextFolder, setContextFolder] = useState<{ id: number; name: string } | null>(null)
  const [contextExtraWorkbooks, setContextExtraWorkbooks] = useState<{ id: number; name: string }[]>([])
  const [contextDropActive, setContextDropActive] = useState(false)
  const [loadingContextWorkbookId, setLoadingContextWorkbookId] = useState<number | null>(null)
  const [suggestionSeed, setSuggestionSeed] = useState(0)
  const { workbooks } = useWorkbooks(open || contextPickerOpen)
  const messagesScrollRef = useRef<HTMLDivElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const resizeCleanupRef = useRef<(() => void) | null>(null)
  // The apply handlers run from callbacks that must not re-create on every
  // keystroke, so keep the values they need for a follow-up agent turn in refs.
  const loadingRef = useRef(false)
  const panelSizeStorageKey = userId ? `yaerp_ai_panel_size_${userId}` : 'yaerp_ai_panel_size_guest'
  const panelDrag = useFloatingDrag({ elementRef: panelRef, enabled: isDesktopViewport && open })

  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)')
    const sync = () => setIsDesktopViewport(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  loadingRef.current = loading

  useEffect(() => {
    const selected = cloud.conversations.find((item) => item.id === cloud.conversationId)
    if (selected?.assistant_id) setAssistantId(selected.assistant_id)
  }, [cloud.conversationId, setAssistantId])

  const refreshPermissionSnapshot = useCallback(async () => {
    try {
      const res = await api.get<MyPermissionsSnapshot>('/me/permissions')
      if (res.code === 0 && res.data) {
        setPermSnapshot(res.data)
      }
    } catch {
      // Keep previous snapshot when offline.
    }
  }, [])

  useEffect(() => {
    if (!open && !contextPickerOpen) return
    void refreshPermissionSnapshot()
  }, [open, contextPickerOpen, effectiveUserId, refreshPermissionSnapshot])

  useEffect(() => {
    if (!open && !contextPickerOpen) return
    return subscribeDataChanged((detail) => {
      if (detail.resourcesChanged || detail.sheetIds.length > 0) {
        void refreshPermissionSnapshot()
      }
    })
  }, [open, contextPickerOpen, refreshPermissionSnapshot])

  const { workbookPermMap, sheetPermMap } = useMemo(() => {
    const wbMap = new Map<number, MyPermissionWorkbookEntry>()
    const shMap = new Map<number, MyPermissionSheetEntry>()
    for (const wb of permSnapshot?.workbooks || []) {
      wbMap.set(wb.workbook_id, wb)
      for (const sh of wb.sheets || []) {
        shMap.set(sh.sheet_id, sh)
      }
    }
    return { workbookPermMap: wbMap, sheetPermMap: shMap }
  }, [permSnapshot])

  const getSheetPermBadge = useCallback((sheet: Sheet, workbook?: Workbook | null): PermissionBadgeKind => {
    if (workbook?.is_locked || sheet.is_locked || sheet.is_archived) return 'locked'
    const entry = sheetPermMap.get(sheet.id)
    if (entry) {
      if (!entry.can_edit) return 'readonly'
      if ((entry.readonly_columns?.length || 0) > 0 || (entry.hidden_columns?.length || 0) > 0) return 'partial'
      return 'edit'
    }
    if (permSnapshot?.is_admin) return 'edit'
    return 'unknown'
  }, [permSnapshot?.is_admin, sheetPermMap])

  const getWorkbookPermBadge = useCallback((workbook: Workbook): PermissionBadgeKind => {
    if (workbook.is_locked) return 'locked'
    const entry = workbookPermMap.get(workbook.id)
    if (entry) {
      if (entry.is_locked) return 'locked'
      const sheets = entry.sheets || []
      if (sheets.length === 0) return entry.access_level === 'admin' || entry.access_level === 'owner' ? 'edit' : 'unknown'
      const editableCount = sheets.filter((s) => s.can_edit).length
      if (editableCount === 0) return 'readonly'
      const hasRestrictedCols = sheets.some((s) => (s.readonly_columns?.length || 0) > 0 || (s.hidden_columns?.length || 0) > 0)
      if (editableCount < sheets.length || hasRestrictedCols) return 'partial'
      return 'edit'
    }
    if (permSnapshot?.is_admin) return 'edit'
    return 'unknown'
  }, [permSnapshot?.is_admin, workbookPermMap])

  const filteredContextWorkbooks = useMemo(() => {
    const keyword = normalizeSearchText(contextWorkbookSearch)
    return [...workbooks]
      .filter((workbook) => !contextOnlyMine || workbook.owner_id === effectiveUserId)
      .filter((workbook) => {
        if (!keyword) return true
        return [workbook.name, workbook.description, workbook.owner_name, ...(workbook.sheets || []).map((sheet) => sheet.name)]
          .some((value) => normalizeSearchText(value).includes(keyword))
      })
      .sort((left, right) => {
        const activeOrder = Number(right.id === screenActiveSheet?.workbookId) - Number(left.id === screenActiveSheet?.workbookId)
        const ownerOrder = Number(right.owner_id === effectiveUserId) - Number(left.owner_id === effectiveUserId)
        return activeOrder || ownerOrder || right.updated_at.localeCompare(left.updated_at) || left.name.localeCompare(right.name, 'zh-CN')
      })
  }, [contextOnlyMine, contextWorkbookSearch, effectiveUserId, screenActiveSheet?.workbookId, workbooks])

  const filteredContextSheets = useMemo(() => {
    if (!contextWorkbook) return []
    const keyword = normalizeSearchText(contextWorkbookSearch)
    const workbookMatches = [contextWorkbook.name, contextWorkbook.description, contextWorkbook.owner_name]
      .some((value) => normalizeSearchText(value).includes(keyword))
    if (!keyword || workbookMatches) return contextWorkbook.sheets || []
    return (contextWorkbook.sheets || []).filter((sheet) => normalizeSearchText(sheet.name).includes(keyword))
  }, [contextWorkbook, contextWorkbookSearch])

  const suggestionTarget = useMemo(() => {
    if (contextWorkbook) {
      const selectedSheets = (contextWorkbook.sheets || [])
        .filter((sheet) => contextSheetIds.includes(sheet.id))
        .map((sheet) => sheet.name)
      return selectedSheets.length > 0
        ? `${contextWorkbook.name} / ${selectedSheets.slice(0, 2).join('、')}${selectedSheets.length > 2 ? `等 ${selectedSheets.length} 张工作表` : ''}`
        : contextWorkbook.name
    }
    return workbooks.find((workbook) => workbook.owner_id === userId)?.name || workbooks[0]?.name || '当前可访问的表格'
  }, [contextSheetIds, contextWorkbook, userId, workbooks])

  const dynamicSuggestions = useMemo(() => shuffleIdeas(suggestionSeed).slice(0, 3).map((idea) => ({
    ...idea,
    prompt: idea.buildPrompt(suggestionTarget),
  })), [suggestionSeed, suggestionTarget])

  const isNearBottomRef = useRef(true)
  const needsInstantBottomRef = useRef(true)
  const prevConversationIdRef = useRef<number | null>(null)
  const prevMessageCountRef = useRef(0)

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const scroller = messagesScrollRef.current
    if (!scroller) return
    if (behavior === 'smooth') {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
    } else {
      scroller.scrollTop = scroller.scrollHeight
    }
    isNearBottomRef.current = true
  }, [])

  const handleMessagesScroll = useCallback(() => {
    const scroller = messagesScrollRef.current
    if (!scroller) return
    const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    isNearBottomRef.current = distanceFromBottom < 120
  }, [])

  const resizeComposer = useCallback(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    const minimumHeight = composerExpanded ? Math.min(220, Math.max(140, panelSize.height * 0.28)) : 46
    const maximumHeight = composerExpanded ? Math.min(380, panelSize.height * 0.48) : Math.min(168, panelSize.height * 0.26)
    textarea.style.height = 'auto'
    const nextHeight = Math.min(maximumHeight, Math.max(minimumHeight, textarea.scrollHeight))
    textarea.style.height = `${nextHeight}px`
    textarea.style.overflowY = textarea.scrollHeight > maximumHeight ? 'auto' : 'hidden'
  }, [composerExpanded, panelSize.height])

  useEffect(() => {
    resizeComposer()
  }, [inputValue, open, resizeComposer])

  // Anchor synchronously at the latest message BEFORE paint whenever the panel
  // opens, switches conversations, or finishes initial load — never smoothly
  // scrolling from message #1 all the way down.
  useLayoutEffect(() => {
    if (!open) {
      needsInstantBottomRef.current = true
      return
    }
    const scroller = messagesScrollRef.current
    if (!scroller) return
    const conversationChanged = prevConversationIdRef.current !== cloud.conversationId
    const initialLoadPopulated = prevMessageCountRef.current === 0 && messages.length > 0
    if (conversationChanged) {
      prevConversationIdRef.current = cloud.conversationId
      needsInstantBottomRef.current = true
      isNearBottomRef.current = true
    }
    if (needsInstantBottomRef.current || initialLoadPopulated) {
      scroller.scrollTop = scroller.scrollHeight
      if (messages.length > 0) {
        needsInstantBottomRef.current = false
        isNearBottomRef.current = true
      }
    } else if (isNearBottomRef.current) {
      scroller.scrollTop = scroller.scrollHeight
    }
    prevMessageCountRef.current = messages.length
  }, [open, cloud.conversationId, messages])

  useEffect(() => {
    publishAIPanelOpen(open)
    return () => publishAIPanelOpen(false)
  }, [open])

  useEffect(() => {
    // On phones focusing would immediately cover half the sheet with the
    // keyboard, so the employee taps the input when they are ready to type.
    if (open && textareaRef.current && window.matchMedia('(min-width: 768px)').matches) {
      setTimeout(() => textareaRef.current?.focus(), 100)
    }
    if (open) {
      setSuggestionSeed(Date.now())
    }
  }, [open])

  useEffect(() => {
    if (contextAutoRef.current) return
    if (!contextOnlyMine || !contextWorkbook || contextWorkbook.owner_id === effectiveUserId) return
    setContextWorkbook(null)
    setContextSheetIds([])
    setContextSelection(null)
  }, [contextOnlyMine, contextWorkbook, effectiveUserId])

  // The context follows the sheet on screen until the employee picks one by
  // hand; switching to another sheet hands control back to the screen.
  const contextAutoRef = useRef(false)
  const contextWorkbookRef = useRef<Workbook | null>(null)
  contextWorkbookRef.current = contextWorkbook

  useEffect(() => {
    const unsubscribe = subscribeActiveSelection((detail) => {
      setLiveSelection(detail)
      if (detail) {
        setAttachLiveSelection(true)
        setContextSelection(null)
      }
    })
    return unsubscribe
  }, [])

  const matchingLiveSelection = useMemo(() => {
    if (!liveSelection || !contextWorkbook) return null
    if (liveSelection.workbookId !== contextWorkbook.id) return null
    if (contextSheetIds.length > 0 && !contextSheetIds.includes(liveSelection.sheetId)) return null
    return liveSelection
  }, [contextSheetIds, contextWorkbook, liveSelection])

  const effectiveSelection = useMemo<AIComposeSelection | null>(() => {
    if (contextSelection) return contextSelection
    if (!attachLiveSelection || !matchingLiveSelection) return null
    return {
      sheet_id: matchingLiveSelection.sheetId,
      start_row: matchingLiveSelection.startRow,
      end_row: matchingLiveSelection.endRow,
      column_keys: matchingLiveSelection.columnKeys,
      range_label: matchingLiveSelection.rangeLabel,
      a1_range: matchingLiveSelection.a1Range,
      selected_text: matchingLiveSelection.selectedText,
      can_edit: matchingLiveSelection.canEdit,
    }
  }, [attachLiveSelection, contextSelection, matchingLiveSelection])

  const activeContextPermBadge = useMemo<PermissionBadgeKind>(() => {
    if (!contextWorkbook) return 'unknown'
    if (contextSheetIds.length === 1) {
      const targetSheet = (contextWorkbook.sheets || []).find((s) => s.id === contextSheetIds[0])
      if (targetSheet) return getSheetPermBadge(targetSheet, contextWorkbook)
    }
    return getWorkbookPermBadge(contextWorkbook)
  }, [contextSheetIds, contextWorkbook, getSheetPermBadge, getWorkbookPermBadge])

  const hasContext = Boolean(contextWorkbook || contextFolder || contextExtraWorkbooks.length)
  const contextLabel = contextFolder
    ? `文件夹「${contextFolder.name}」· 含子文件夹`
    : contextWorkbook
      ? `${contextWorkbook.name}${contextExtraWorkbooks.length ? ` 等 ${contextExtraWorkbooks.length + 1} 个工作簿` : contextSheetIds.length === 1 ? ` / ${(contextWorkbook.sheets || []).find((s) => s.id === contextSheetIds[0])?.name || '工作表'}` : contextSheetIds.length > 1 ? ` · ${contextSheetIds.length} 张工作表` : ' · 整个工作簿'}`
      : ''
  const chatContextPayload = useMemo(() => {
    if (!contextWorkbook && !contextFolder && contextExtraWorkbooks.length === 0) return undefined
    return {
      ...(contextWorkbook ? { workbook_id: contextWorkbook.id, sheet_ids: contextSheetIds, selection: effectiveSelection || undefined } : {}),
      ...(contextExtraWorkbooks.length ? { workbook_ids: contextExtraWorkbooks.map((workbook) => workbook.id) } : {}),
      ...(contextFolder ? { folder_id: contextFolder.id } : {}),
    }
  }, [contextExtraWorkbooks, contextFolder, contextSheetIds, contextWorkbook, effectiveSelection])

  const followActiveSheetDetail = useCallback(async (detail: ActiveSheetDetail | null) => {
    setScreenActiveSheet(detail)
    if (!detail) {
      if (contextAutoRef.current) {
        setContextWorkbook(null); setContextSheetIds([]); setContextSelection(null)
      }
      contextAutoRef.current = false
      setIsFollowingActiveSheet(false)
      return
    }
    let workbook = contextWorkbookRef.current?.id === detail.workbookId ? contextWorkbookRef.current : null
    if (!workbook) {
      const res = await api.get<Workbook>(`/workbooks/${detail.workbookId}`)
      if (res.code !== 0 || !res.data) return
      workbook = res.data
    }
    const current = getActiveSheet()
    if (current?.workbookId !== detail.workbookId || current.sheetId !== detail.sheetId) return
    contextAutoRef.current = true
    setIsFollowingActiveSheet(true)
    setContextFolder(null)
    setContextExtraWorkbooks([])
    setContextWorkbook(workbook)
    setContextSheetIds([detail.sheetId])
    setContextSelection(null)
  }, [])

  useEffect(() => {
    const current = getActiveSheet()
    if (current) void followActiveSheetDetail(current)
    return subscribeActiveSheet((detail) => { void followActiveSheetDetail(detail) })
  }, [followActiveSheetDetail])

  useEffect(() => {
    const handleCompose = (event: Event) => {
      const detail = (event as CustomEvent<AIComposeEventDetail>).detail || {}
      const trimmedPrompt = (detail.prompt || '').trim().slice(0, MAX_CHAT_INPUT_CHARS)
      const active = getActiveSheet()
      const matchesScreen = Boolean(active && detail.workbookId && active.workbookId === detail.workbookId && (!detail.sheetId || active.sheetId === detail.sheetId))
      contextAutoRef.current = matchesScreen
      setIsFollowingActiveSheet(matchesScreen)

      if (detail.selection) {
        setContextSelection(detail.selection)
        setAttachLiveSelection(true)
      }
      if (!detail.autoSend && detail.prompt) {
        setInputValue(detail.prompt)
      }

      if (detail.autoSend && trimmedPrompt) {
        const explicitContext = detail.workbookId
          ? {
              workbook_id: detail.workbookId,
              sheet_ids: detail.sheetId ? [detail.sheetId] : [],
              ...(detail.selection ? { selection: detail.selection } : {}),
            }
          : undefined
        setInputValue('')
        setPendingAutoSend({ prompt: trimmedPrompt, context: explicitContext })
      }

      if (!detail.workbookId) return
      void (async () => {
        const res = await api.get<Workbook>(`/workbooks/${detail.workbookId}`)
        if (res.code !== 0 || !res.data) return
        setContextFolder(null)
        setContextExtraWorkbooks([])
        setContextWorkbook(res.data)
        setContextSheetIds(detail.sheetId ? [detail.sheetId] : [])
        setContextPickerOpen(false)
      })()
    }
    window.addEventListener('yaerp:ai-compose', handleCompose)
    return () => window.removeEventListener('yaerp:ai-compose', handleCompose)
  }, [])

  useEffect(() => {
    if (!open) return
    let active = true
    ;(async () => {
      try {
        const res = await api.get<AIAssistant[]>('/ai/assistants')
        if (!active || res.code !== 0 || !Array.isArray(res.data)) return
        setAssistants(res.data)
        setAssistantId((current) => {
          if (current !== null && res.data?.some((item) => item.id === current)) return current
          return res.data?.find((item) => item.is_default)?.id ?? res.data?.[0]?.id ?? null
        })
      } catch {
        // The chat request will surface configuration errors when needed.
      }
    })()
    return () => { active = false }
  }, [effectiveUserId, open, setAssistantId])


  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const saved = JSON.parse(localStorage.getItem(panelSizeStorageKey) || '') as Partial<PanelSize>
      if (typeof saved.width === 'number' && typeof saved.height === 'number') {
        setPanelSize(clampPanelSize({ width: saved.width, height: saved.height }))
      }
    } catch {
      setPanelSize(clampPanelSize(DEFAULT_PANEL_SIZE))
    }

    const handleViewportResize = () => setPanelSize((current) => clampPanelSize(current))
    window.addEventListener('resize', handleViewportResize)
    return () => window.removeEventListener('resize', handleViewportResize)
  }, [panelSizeStorageKey])

  useEffect(() => () => resizeCleanupRef.current?.(), [])

  // The phone layout is a full-screen sheet: keep the page underneath still.
  useEffect(() => {
    if (!open || isDesktopViewport) return
    return acquirePageScrollLock()
  }, [isDesktopViewport, open])

  useEffect(() => {
    const el = messagesScrollRef.current
    if (!el) return

    const handleScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      setShowScrollToBottom(distance > 80)
    }

    handleScroll()
    el.addEventListener('scroll', handleScroll)
    return () => el.removeEventListener('scroll', handleScroll)
  }, [open, messages.length])

  useEffect(() => {
    if (!loading) {
      setThinkingElapsed(0)
      return
    }
    const startedAt = Date.now()
    const update = () => setThinkingElapsed(Math.floor((Date.now() - startedAt) / 1000))
    update()
    const timer = window.setInterval(update, 700)
    return () => window.clearInterval(timer)
  }, [loading])


  const runChatTurn = useCallback(async (prompt: string, overrideContext?: Record<string, unknown>) => {
    if (loadingRef.current || !cloud.ready) return
    const origin = cloud.conversationId
    setSendError('')
    try {
      await prepareDataMutation()
      await cloud.start(prompt, assistantId, overrideContext ?? chatContextPayload)
    } catch (error) {
      setSendError(error instanceof Error ? error.message : '提交失败，请重试')
      if (cloud.isCurrent(origin)) setInputValue(prompt)
    }
  }, [assistantId, chatContextPayload, cloud.start, cloud.ready, cloud.conversationId, cloud.isCurrent])

  useEffect(() => {
    if (!pendingAutoSend || !open || !cloud.ready || loading) return
    const task = pendingAutoSend
    setPendingAutoSend(null)
    void runChatTurn(task.prompt, task.context)
  }, [cloud.ready, loading, open, pendingAutoSend, runChatTurn])

  const handleQuoteSelection = useCallback((quotedText: string) => {
    const clean = quotedText.replace(/\s+/g, ' ').trim()
    if (!clean) return
    setInputValue((prev) => {
      const prefix = `关于「${clean}」：`
      return prev.trim() ? `${prefix}\n${prev}` : prefix
    })
    window.setTimeout(() => textareaRef.current?.focus(), 40)
  }, [])

  const handleRegenerateMessage = useCallback((messageIndex: number) => {
    if (loading || !cloud.ready) return
    for (let idx = messageIndex - 1; idx >= 0; idx -= 1) {
      if (messages[idx]?.role === 'user' && messages[idx].content.trim()) {
        void runChatTurn(messages[idx].content.trim())
        return
      }
    }
  }, [cloud.ready, loading, messages, runChatTurn])

  // Closing the panel/browser only disconnects observation. This button is the
  // ONLY action that explicitly cancels the owner-authorized backend run.
  const handleStop = useCallback(() => {
    void cloud.stop().catch((error) => setSendError(error instanceof Error ? error.message : '停止失败'))
  }, [cloud.stop])

  const handleSend = async () => {
    const trimmed = inputValue.trim().slice(0, MAX_CHAT_INPUT_CHARS)
    if (!trimmed || loading || !cloud.ready) return

    setInputValue('')
    await runChatTurn(trimmed)
  }

  // Approval, writes, receipts and the next step ALL run on the backend.
  const handleApplyApproved = useCallback(async (messageId: string, kind: 'apply' | 'erp') => {
    if (loading || !cloud.ready) return
    setSendError('')
    try {
      await prepareDataMutation()
      await cloud.startAction(messageId, kind, agentMode, assistantId, chatContextPayload)
    } catch (error) {
      setSendError(error instanceof Error ? error.message : '提交确认方案失败')
    }
  }, [loading, cloud.ready, cloud.startAction, agentMode, assistantId, chatContextPayload])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  const handleDrop = useCallback((event: React.DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
	const text = event.dataTransfer.getData('text/plain')
	if (text) {
		setInputValue((prev) => (prev ? `${prev}\n${text}` : text))
	}
  }, [])

  const handleDragOver = useCallback((event: React.DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }, [])

  const handleClearHistory = () => {
    if (!window.confirm('确定删除这个对话吗？其它历史对话会保留；运行中的任务需先显式停止。')) return
    void cloud.remove().catch((error) => setSendError(error instanceof Error ? error.message : '删除失败'))
  }

  const handleResizeStart = useCallback((event: React.PointerEvent<HTMLButtonElement>) => {
    if (!window.matchMedia('(min-width: 768px)').matches) return

    event.preventDefault()
    event.stopPropagation()
    resizeCleanupRef.current?.()

    const startX = event.clientX
    const startY = event.clientY
    const startSize = panelSize
    const startPosition = panelDrag.position
    const moveTo = panelDrag.moveTo
    setResizing(true)
    document.body.style.userSelect = 'none'

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const next = computeTopLeftResize({
        startSize,
        startPosition,
        startClientX: startX,
        startClientY: startY,
        clientX: moveEvent.clientX,
        clientY: moveEvent.clientY,
        clampSize: clampPanelSize,
      })
      if (!next.position || !startPosition) {
        setPanelSize(next.size)
        return
      }
      // Once the panel has been moved off its anchored position the size alone
      // is not enough: the explicit left/top has to travel with the corner.
      // When the corner hits a viewport edge the size is derived from the
      // position that was actually applied, so the panel stops growing instead
      // of extending away from the cursor.
      const applied = moveTo(next.position.x, next.position.y)
      setPanelSize(clampPanelSize({
        width: startSize.width + startPosition.x - applied.x,
        height: startSize.height + startPosition.y - applied.y,
      }))
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', cleanup)
      document.body.style.userSelect = ''
      resizeCleanupRef.current = null
      setResizing(false)
    }

    const handlePointerUp = () => {
      setPanelSize((current) => {
        const nextSize = clampPanelSize(current)
        localStorage.setItem(panelSizeStorageKey, JSON.stringify(nextSize))
        return nextSize
      })
      cleanup()
    }

    resizeCleanupRef.current = cleanup
    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', cleanup)
  }, [panelSize, panelSizeStorageKey, panelDrag.position, panelDrag.moveTo])

  const resetPanelSize = useCallback(() => {
    const nextSize = clampPanelSize(DEFAULT_PANEL_SIZE)
    setPanelSize(nextSize)
    localStorage.setItem(panelSizeStorageKey, JSON.stringify(nextSize))
    panelDrag.reset()
  }, [panelSizeStorageKey, panelDrag])

  const selectContextWorkbook = useCallback(async (workbook: Workbook) => {
    contextAutoRef.current = false
    setIsFollowingActiveSheet(false)
    setContextFolder(null)
    setContextExtraWorkbooks([])
    setLoadingContextWorkbookId(workbook.id)
    try {
      const res = await api.get<Workbook>(`/workbooks/${workbook.id}`)
      if (res.code !== 0 || !res.data) return
      setContextWorkbook(res.data)
      setContextSheetIds([])
      setContextSelection(null)
    } finally {
      setLoadingContextWorkbookId(null)
    }
  }, [])

  const clearContext = useCallback(() => {
    contextAutoRef.current = false
    setIsFollowingActiveSheet(false)
    setContextWorkbook(null); setContextSheetIds([]); setContextSelection(null)
    setContextFolder(null); setContextExtraWorkbooks([])
    setContextPickerOpen(false)
  }, [])

  const applyContextDrop = useCallback(async (payload: AIContextDragPayload) => {
    contextAutoRef.current = false
    setIsFollowingActiveSheet(false)
    setContextSelection(null)
    setContextPickerOpen(false)
    if (payload.folder) {
      setContextFolder(payload.folder); setContextExtraWorkbooks([])
      setContextWorkbook(null); setContextSheetIds([])
      return
    }
    const dropped = payload.workbooks ?? []
    if (dropped.length === 0) return
    const res = await api.get<Workbook>(`/workbooks/${dropped[0].id}`)
    if (res.code !== 0 || !res.data) { setSendError(res.message || '无法读取拖入的工作簿'); return }
    setContextFolder(null)
    setContextExtraWorkbooks(dropped.slice(1))
    setContextWorkbook(res.data); setContextSheetIds([])
  }, [])

  // The AI button outside the panel accepts drops too and forwards them here.
  useEffect(() => {
    const onContextDrop = (event: Event) => {
      const payload = (event as CustomEvent<AIContextDragPayload>).detail
      if (payload) void applyContextDrop(payload)
    }
    window.addEventListener(AI_CONTEXT_DROP_EVENT, onContextDrop)
    return () => window.removeEventListener(AI_CONTEXT_DROP_EVENT, onContextDrop)
  }, [applyContextDrop])

  const toggleContextSheet = useCallback((sheetId: number) => {
    contextAutoRef.current = false
    setIsFollowingActiveSheet(false)
    setContextSelection(null)
    setContextSheetIds((current) => current.includes(sheetId)
      ? current.filter((id) => id !== sheetId)
      : [...current, sheetId])
  }, [])

  if (!open) return null

  const thinkingProgress = getThinkingProgress(thinkingElapsed)

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="AI 工作助手"
      // Phones: a full-screen sheet sized to the *visible* viewport, so the
      // on-screen keyboard pushes the composer up instead of covering it.
      className={`fixed inset-x-0 top-[var(--vv-top)] z-[75] flex h-[var(--vv-height)] flex-col overflow-hidden bg-white md:inset-x-auto md:top-auto md:bottom-5 md:right-5 md:z-[70] md:h-[var(--ai-panel-height)] md:max-h-[calc(100vh-40px)] md:w-[var(--ai-panel-width)] md:rounded-xl md:border md:border-slate-200/90 md:shadow-2xl ${resizing || panelDrag.dragging ? 'select-none' : ''}`}
      style={{
        '--ai-panel-width': `${panelSize.width}px`,
        '--ai-panel-height': `${panelSize.height}px`,
        ...(isDesktopViewport && panelDrag.style ? panelDrag.style : {}),
      } as React.CSSProperties}
      onDragEnterCapture={(event) => { if (isContextDrag(event.dataTransfer)) { event.preventDefault(); setContextDropActive(true) } }}
      onDragOverCapture={(event) => { if (isContextDrag(event.dataTransfer)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setContextDropActive(false) }}
      onDropCapture={(event) => {
        if (!isContextDrag(event.dataTransfer)) return
        event.preventDefault()
        event.stopPropagation()
        setContextDropActive(false)
        const payload = readContextDrag(event.dataTransfer)
        if (payload) void applyContextDrop(payload)
      }}
    >
      {contextDropActive && (
        <div className="pointer-events-none absolute inset-2 z-[60] flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-amber-400 bg-amber-50/90 text-center text-sm font-semibold text-amber-800">
          <FolderOpen className="h-8 w-8" />
          松开后让 AI 读取这些工作簿
          <span className="text-xs font-normal text-amber-700">只会读取你有权限查看的内容</span>
        </div>
      )}
      <button
        type="button"
        onPointerDown={handleResizeStart}
        onDoubleClick={resetPanelSize}
        className="group absolute left-0 top-0 z-20 hidden h-9 w-9 cursor-nwse-resize items-start justify-start md:flex"
        aria-label="拖动左上角调整 AI 对话框大小"
        title="拖动左上角调整大小 · 双击恢复默认"
      >
        <span
          className={`h-9 w-9 rounded-tl-lg transition ${resizing ? 'opacity-90' : 'opacity-40 group-hover:opacity-90'}`}
          style={{
            backgroundImage: 'repeating-linear-gradient(135deg, rgba(255,255,255,0.9) 0 2px, transparent 2px 7px)',
            clipPath: 'polygon(0 0, 100% 0, 0 100%)',
          }}
        />
      </button>
      {resizing && (
        <div className="pointer-events-none absolute left-11 top-2.5 z-30 rounded-md border border-white/20 bg-white/95 px-2 py-1 text-[11px] font-semibold tabular-nums text-slate-900 shadow-lg">
          {panelSize.width} × {panelSize.height}
        </div>
      )}
      <div
        {...(isDesktopViewport ? panelDrag.handleProps : {})}
        className={`flex shrink-0 items-center justify-between border-b border-slate-200/80 bg-[#2C3E50] px-3 pb-2.5 pt-[calc(0.6rem+var(--safe-top))] text-white md:cursor-move md:px-4 md:py-3 ${panelDrag.dragging ? 'cursor-grabbing' : ''}`}
      >
        <div className="flex min-w-0 items-center gap-2.5 md:pl-5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/12 text-sky-200">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold leading-none text-white" title="按住标题栏可拖动对话框">YaERP AI 智能体</h2>
              <span className="inline-flex h-4 items-center rounded bg-white/15 px-1.5 text-[10px] font-medium leading-none text-slate-200">Copilot</span>
            </div>
            <select value={assistantId ?? ''} onChange={(event) => setAssistantId(Number(event.target.value) || null)} aria-label="选择 AI 助手" className="mt-1 max-w-[180px] rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-slate-200 outline-none hover:bg-white/15 sm:max-w-[230px]">
              {assistants.length === 0 && <option value="" className="text-slate-900">默认智能体</option>}
              {assistants.map((assistant) => <option key={assistant.id} value={assistant.id} className="text-slate-900">{assistant.name} · {assistant.model}</option>)}
            </select>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAgentMode(!agentMode)}
            aria-pressed={agentMode}
            className={`mr-1 hidden h-7 items-center justify-center gap-1.5 rounded-md px-2 text-[11px] font-medium leading-none transition md:inline-flex ${
              agentMode ? 'bg-emerald-400/20 text-emerald-200 ring-1 ring-inset ring-emerald-300/30 hover:bg-emerald-400/30' : 'bg-white/10 text-slate-300 hover:bg-white/20 hover:text-white'
            }`}
            title={agentMode ? '智能体模式：确认方案后自动继续执行后续步骤' : '智能体模式已关闭：每次都需要手动发起下一步'}
          >
            <Workflow className="h-3.5 w-3.5 shrink-0" />
            <span>{agentMode ? 'Agent 自动连贯' : '单步模式'}</span>
          </button>
          <button
            type="button"
            onClick={resetPanelSize}
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-blue-100 transition hover:bg-white/15 hover:text-white md:inline-flex"
            aria-label="恢复默认对话框大小"
            title="恢复默认大小"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setAgentMode(!agentMode)}
            aria-pressed={agentMode}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-lg transition md:hidden ${agentMode ? 'bg-emerald-400 text-slate-950' : 'text-blue-100 hover:bg-white/15'}`}
            aria-label={agentMode ? '关闭智能体模式' : '开启智能体模式'}
            title={agentMode ? '智能体模式已开启' : '智能体模式已关闭'}
          >
            <Workflow className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={handleClearHistory}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-blue-100 transition hover:bg-white/15 hover:text-white"
            aria-label="删除当前对话"
            title="删除当前对话"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-blue-100 transition hover:bg-white/15 hover:text-white"
            aria-label="关闭"
            title="关闭 AI 面板"
          >
            <ChevronDown className="h-5 w-5 md:hidden" />
            <X className="hidden h-4 w-4 md:block" />
          </button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 border-b border-slate-200/80 bg-slate-50/80 px-3 py-2" title="对话已云端同步：手机和电脑可以接着聊，关闭页面不会停止后台任务">
        <select aria-label="选择历史对话" value={cloud.conversationId || ''} onChange={(event) => { setSendError(''); setInputValue(''); void cloud.select(Number(event.target.value)).catch((error) => setSendError(error.message)) }} className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-slate-400">
          {!cloud.ready && <option value="">正在同步历史对话…</option>}
          {cloud.conversations.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.title}</option>)}
        </select>
        <button type="button" disabled={!cloud.ready} onClick={() => { setSendError(''); setInputValue(''); void cloud.create(assistantId).catch((error) => setSendError(error.message)) }} className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold leading-none text-slate-700 shadow-2xs transition hover:bg-slate-100 disabled:opacity-50"><Plus className="h-3.5 w-3.5 text-[#2F567E]" /><span>新对话</span></button>
      </div>
      {(sendError || cloud.error) && <div role="alert" className="shrink-0 border-b border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{sendError || cloud.error}</div>}
      <div ref={messagesScrollRef} onScroll={handleMessagesScroll} className="app-scroll relative min-h-0 flex-1 space-y-4 overflow-y-auto bg-slate-50/40 px-3 py-4 md:px-4">
        {messages.length === 0 && (
          <div className="mx-auto mt-3 max-w-lg px-1">
            <div className="rounded-xl border border-slate-200/80 bg-white p-4 text-center shadow-2xs">
              <div className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-[#2F567E]">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="text-sm font-semibold text-slate-900">
                {contextWorkbook ? `已挂载「${contextWorkbook.name}」` : '外贸 ERP 与在线表格智能体'}
              </div>
              <div className="mt-1 text-xs leading-5 text-slate-500">
                可直接查单催办、检索历史报价库、操作表格公式与生成待确认 ERP 方案
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(contextWorkbook
                ? [
                    { title: '全表汇总与异常核查', desc: '自动识别异常值、空值与汇总指标', prompt: EMPTY_PROMPTS_WITH_SHEET[0], tone: 'border-slate-200/85 bg-white hover:border-sky-200 hover:bg-sky-50/30', badge: '表格分析', badgeTone: 'bg-sky-50 text-sky-700' },
                    { title: '筛选待处理记录', desc: '按条件快速提取重点数据行', prompt: EMPTY_PROMPTS_WITH_SHEET[1], tone: 'border-slate-200/85 bg-white hover:border-amber-200 hover:bg-amber-50/30', badge: '数据筛选', badgeTone: 'bg-amber-50 text-amber-700' },
                    { title: '追加行并继承公式', desc: '安全生成待确认表格修改方案', prompt: EMPTY_PROMPTS_WITH_SHEET[2], tone: 'border-slate-200/85 bg-white hover:border-emerald-200 hover:bg-emerald-50/30', badge: '智能写入', badgeTone: 'bg-emerald-50 text-emerald-700' },
                    { title: '美化表头样式', desc: '一键设置主题底色、加粗与列宽', prompt: EMPTY_PROMPTS_WITH_SHEET[3], tone: 'border-slate-200/85 bg-white hover:border-violet-200 hover:bg-violet-50/30', badge: '自动排版', badgeTone: 'bg-violet-50 text-violet-700' },
                  ]
                : [
                    { title: '今日待办与异常订单排查', desc: '统计各阶段单量、卡单、缺资料与 Ordoro 状态', prompt: '帮我分析今天最需要优先处理的外贸订单，列出可推进、异常重购或缺失资料的业务单及下一步建议', tone: 'border-slate-200/85 bg-white hover:border-indigo-200 hover:bg-indigo-50/30', badge: '外贸 ERP', badgeTone: 'bg-indigo-50 text-indigo-700' },
                    { title: '查历史报价与供应商比价', desc: '从产品报价库按 SKU/品名检索历史最低成本与对客报价', prompt: '帮我检索产品历史报价库中最近的报价记录，并汇总常见产品的供应商成本区间', tone: 'border-slate-200/85 bg-white hover:border-emerald-200 hover:bg-emerald-50/30', badge: '报价核价', badgeTone: 'bg-emerald-50 text-emerald-700' },
                    { title: '智能创建客户询价', desc: '匹配客户与产品，生成可一键确认写入的 ERP 方案', prompt: '根据客户、询价主题和 SKU 准备一条 ERP 询价（先生成预备数据让我核对确认）', tone: 'border-slate-200/85 bg-white hover:border-sky-200 hover:bg-sky-50/30', badge: '快速建单', badgeTone: 'bg-sky-50 text-sky-700' },
                    { title: '核查账号与表格权限', desc: '查看我可编辑的工作簿、外贸岗位与数据范围', prompt: '我有哪些系统权限？可以查看和编辑哪些外贸环节和业务工作簿？', tone: 'border-slate-200/85 bg-white hover:border-amber-200 hover:bg-amber-50/30', badge: '权限自查', badgeTone: 'bg-amber-50 text-amber-700' },
                  ]
              ).map((card) => (
                <button
                  key={card.title}
                  type="button"
                  onClick={() => { setInputValue(card.prompt); textareaRef.current?.focus() }}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left shadow-2xs transition ${card.tone}`}
                >
                  <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none ${card.badgeTone}`}>{card.badge}</span>
                  <span className="mt-1.5 text-xs font-semibold text-slate-800">{card.title}</span>
                  <span className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-500">{card.desc}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((message, messageIndex) => (
          <div key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[94%] ${message.role === 'user' ? 'items-end' : 'items-start'} flex flex-col gap-2.5`}>
              {message.role === 'assistant' && (message.toolTraces?.length ?? 0) > 0 && (
                <div className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/85 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 shadow-2xs">
                  {message.toolTraces?.some((t) => t.status === 'running')
                    ? <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#2F567E]" />
                    : <Sparkles className="h-3 w-3 shrink-0 text-[#2F567E]" />}
                  <span>
                    {message.toolTraces?.some((t) => t.status === 'running')
                      ? `正在执行工具步骤 (${message.toolTraces.filter((t) => t.status !== 'running').length}/${message.toolTraces.length})`
                      : `智能体执行了 ${message.toolTraces?.length} 个动作`}
                  </span>
                  {message.pendingOperations && message.pendingOperations.length > 0 ? ' · 待确认表格写入' : ''}
                  {message.pendingERPPlan ? ' · 待确认 ERP 写入' : ''}
                </div>
              )}

              {/* Execution steps come first, the answer they produced below them. */}
              {message.role === 'assistant' && Array.isArray(message.toolTraces) && message.toolTraces.some((trace) => !(message.pendingERPPlan && trace.name === 'preview_erp_action' && trace.status === 'success')) && (
                <div className="w-full space-y-2">
                  {groupToolTraces(message.toolTraces.filter((trace) => !(message.pendingERPPlan && trace.name === 'preview_erp_action' && trace.status === 'success'))).map((item) => item.kind === 'query-sheet-group'
                    ? <QuerySheetTraceGroup key={`${message.id}-query-sheet-group-${item.sourceIndex}`} traces={item.traces} />
                    : item.kind === 'erp-read-group'
                      ? <ERPReadTraceGroup key={`${message.id}-erp-read-group-${item.sourceIndex}`} traces={item.traces} />
                      : <ToolTraceCard key={`${message.id}-trace-${item.trace.id || item.sourceIndex}`} trace={item.trace} />)}
                </div>
              )}

              <div
                className={`group/msg relative min-w-0 max-w-full rounded-2xl text-sm leading-6 shadow-2xs ${
                  message.role === 'user'
                    ? 'whitespace-pre-wrap rounded-br-sm bg-[#2F567E] px-3.5 py-2.5 text-white'
                    : 'rounded-bl-sm border border-slate-200/90 bg-white px-4 py-3 text-slate-800'
                }`}
              >
                {message.role === 'assistant'
                  ? <AIMessageContent content={message.content} onQuoteSelection={handleQuoteSelection} />
                  : message.content}
                {message.role === 'assistant' && message.content && (
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
                    <span className="text-[10.5px] text-slate-400">划选文字可追问</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={loading || !cloud.ready}
                        onClick={() => handleRegenerateMessage(messageIndex)}
                        className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40"
                        title="基于同一问题重新生成"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>重试</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(message.content)
                          setCopiedMessageId(message.id)
                          window.setTimeout(() => setCopiedMessageId((cur) => (cur === message.id ? null : cur)), 1600)
                        }}
                        className="inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-slate-500 transition hover:bg-slate-100 hover:text-[#2F567E]"
                        title="复制回复内容"
                      >
                        {copiedMessageId === message.id ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
                        <span>{copiedMessageId === message.id ? '已复制' : '复制'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {message.role === 'assistant' && Array.isArray(message.pendingOperations) && message.pendingOperations.length > 0 && (
                <div className="w-full rounded-xl border border-amber-200 bg-amber-50/80 p-3.5">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-amber-800">
                    <Wand2 className="h-4 w-4" />
                    待确认表格修改方案
                  </div>
                  <div className="space-y-2">
                    {message.pendingOperations.map((operation, index) => (
                      <div key={`${message.id}-op-${index}`} className="rounded-lg border border-amber-200 bg-white/90 px-3 py-2">
                        <div className="text-sm font-semibold text-slate-900">{operationTitle(operation)}</div>
                        <div className="mt-1 text-xs leading-6 text-slate-500">{operationDetail(operation)}</div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-amber-700">确认后会直接写入数据库，并自动刷新当前在线表格。</div>
                    <div className="flex gap-2">
                      {message.applyState === 'applied' ? (
                        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          已写入表格
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleApplyApproved(message.id, 'apply')}
                          disabled={loading || !cloud.ready || message.applyState === 'applying' || message.applyState === 'failed'}
                          className="inline-flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {message.applyState === 'applying' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                          {message.applyState === 'applying' ? '后台写入中...' : message.applyState === 'failed' ? '请核对后生成新方案' : '确认写入表格'}
                        </button>
                      )}
                    </div>
                  </div>
                  {message.applyState === 'failed' && message.applyError && (
                    <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                      {message.applyError}
                    </div>
                  )}
                </div>
              )}

              {message.role === 'assistant' && message.pendingERPPlan && (
                <div className="w-full rounded-xl border border-sky-200 bg-sky-50/80 p-3.5">
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-sky-900">
                    <BriefcaseBusiness className="h-4 w-4" />
                    待确认 ERP 预备数据
                  </div>
                  <div className="rounded-2xl border border-sky-200 bg-white/95 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-950">{message.pendingERPPlan.action.title}</div>
                        {message.pendingERPPlan.action.target_label && (
                          <div className="mt-1 text-xs font-medium text-sky-700">{message.pendingERPPlan.action.target_label}</div>
                        )}
                      </div>
                      <span className="rounded-lg bg-sky-100 px-2 py-1 text-[10px] font-semibold text-sky-700">尚未写入</span>
                    </div>
                    <p className="mt-3 text-xs leading-6 text-slate-600">{message.pendingERPPlan.action.description}</p>
                    {Array.isArray(message.pendingERPPlan.action.details) && message.pendingERPPlan.action.details.length > 0 && (
                      <div className="mt-3 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70">
                        {message.pendingERPPlan.action.details.map((detail, index) => (
                          <div key={`${message.id}-erp-detail-${index}`} className="px-3 py-2 text-xs leading-5 text-slate-700">{detail}</div>
                        ))}
                      </div>
                    )}
                  </div>
                  {Array.isArray(message.pendingERPPlan.warnings) && message.pendingERPPlan.warnings.length > 0 && (
                    <div className="mt-3 space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
                      {message.pendingERPPlan.warnings.map((warning, index) => <div key={`${message.id}-erp-warning-${index}`}>{warning}</div>)}
                    </div>
                  )}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs leading-5 text-sky-800">
                      <span>不确认不会写入；方案约 30 分钟后失效，执行时会再次校验当前员工权限和最新流程状态。</span>
                      {message.pendingERPPlan.action.order_id && (
                        <Link
                          href={`/trade?order=${message.pendingERPPlan.action.order_id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
                        >
                          打开 ERP 核对
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                      {message.pendingERPPlan.action.kind === 'import_completed_orders' && (
                        <Link
                          href="/trade?view=boss"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#2F567E] underline decoration-sky-300 underline-offset-2 hover:text-slate-900"
                        >
                          查看老板利润面板
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                    </div>
                    {message.erpApplyState === 'applied' ? (
                      <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        已确认导入
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleApplyApproved(message.id, 'erp')}
                        disabled={loading || !cloud.ready || message.erpApplyState === 'applying' || message.erpApplyState === 'failed'}
                        className="inline-flex items-center gap-2 rounded-full bg-sky-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {message.erpApplyState === 'applying' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                        {message.erpApplyState === 'applying' ? '后台校验并导入...' : message.erpApplyState === 'failed' ? '请核对后生成新方案' : '确认导入 ERP'}
                      </button>
                    )}
                  </div>
                  {message.erpApplyState === 'failed' && message.erpApplyError && (
                    <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                      {message.erpApplyError}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex justify-start">
            <div className="w-[min(90%,360px)] rounded-2xl rounded-bl-sm border border-slate-200 bg-slate-50 px-4 py-3 text-slate-900 shadow-sm">
              <div className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-600" />
                <div className="min-w-0 flex-1"><div className="truncate text-xs font-semibold text-slate-800">{liveActivity?.label || thinkingProgress.label}</div><div className="mt-0.5 truncate text-[11px] text-slate-500">{liveActivity?.detail || thinkingProgress.detail}</div></div>
                <span className="shrink-0 text-[11px] tabular-nums text-slate-400">{thinkingElapsed}s</span>
              </div>
              {liveActivity ? (
                <div className="mt-3 flex items-center gap-2">
                  <span className="inline-flex h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                    <span className="h-full w-1/3 animate-[ai-stream_1.2s_ease-in-out_infinite] rounded-full bg-sky-500" />
                  </span>
                  <span className="text-[10px] text-slate-400">实时</span>
                </div>
              ) : (
                <>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-sky-500 transition-[width] duration-700" style={{ width: `${thinkingProgress.progress}%` }} /></div>
                  <div className="mt-1.5 text-[10px] text-slate-400">估算进度 {Math.round(thinkingProgress.progress)}%</div>
                </>
              )}
            </div>
          </div>
        )}
        {showScrollToBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            className="sticky bottom-2 ml-auto flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-lg transition hover:bg-slate-50"
            title="跳到最新对话"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="shrink-0 border-t border-slate-200 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5 md:py-3">
        <div className="-mx-3 mb-2.5 flex items-center gap-2 overflow-x-auto px-3 md:mx-0 md:mb-3 md:flex-wrap md:overflow-visible md:px-0">
          {dynamicSuggestions.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => setInputValue(item.prompt)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-white"
              title={item.prompt}
            >
              {ideaIcon(item.icon)}
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setSuggestionSeed(Date.now())}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 md:h-7 md:w-7"
            aria-label="换一批 AI 建议"
            title="换一批建议"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <Link href="/ai/summaries" onClick={() => { if (!window.matchMedia('(min-width: 768px)').matches) onClose() }} className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-sky-700 hover:bg-sky-50"><BarChart3 className="h-3 w-3" />总结中心</Link>
        </div>
        <div className="relative mb-2 space-y-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setContextPickerOpen((current) => !current)}
              className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition md:h-8 ${
                hasContext
                  ? 'border-[#2F567E]/25 bg-[#2F567E]/[0.06] text-[#2F567E]'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
              title="选择 AI 需要读取的工作簿或工作表，实时同步员工配置权限"
            >
              <Table2 className="h-3.5 w-3.5" />
              {hasContext ? '当前表格' : '选择表格'}
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            {hasContext ? (
              <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/90 px-2.5 py-1.5 text-xs text-slate-700">
                {contextFolder && <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#2F567E]" />}
                {isFollowingActiveSheet && (
                  <span className="shrink-0 rounded bg-[#2F567E]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#2F567E]">
                    自动识别
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate font-medium" title={contextLabel}>{contextLabel}</span>
                {!contextFolder && renderPermissionBadge(activeContextPermBadge, true)}
                <button type="button" onClick={clearContext} className="-my-1 inline-flex h-7 w-7 shrink-0 items-center justify-center text-slate-400 hover:text-slate-700 md:my-0 md:h-auto md:w-auto" title="清除表格上下文"><X className="h-3.5 w-3.5" /></button>
              </div>
            ) : screenActiveSheet ? (
              <button
                type="button"
                onClick={() => void followActiveSheetDetail(screenActiveSheet)}
                className="inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-dashed border-[#2F567E]/30 bg-sky-50/40 px-2.5 py-1.5 text-xs font-medium text-[#2F567E] transition hover:bg-sky-50"
                title="点击自动挂载当前屏幕打开的工作表"
              >
                <Crosshair className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">挂载当前打开的表{screenActiveSheet.sheetName ? `：${screenActiveSheet.sheetName}` : ''}</span>
              </button>
            ) : null}
          </div>

          {(matchingLiveSelection || contextSelection) && (
            <div
              className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] transition ${
                effectiveSelection
                  ? 'border-[#2F567E]/25 bg-sky-50/50 text-slate-700'
                  : 'border-slate-200 bg-slate-50/60 text-slate-500'
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <Crosshair className={`h-3.5 w-3.5 shrink-0 ${effectiveSelection ? 'text-[#2F567E]' : 'text-slate-400'}`} />
                <span className="truncate font-medium">
                  {effectiveSelection
                    ? `已绑定选区 ${effectiveSelection.a1_range || effectiveSelection.range_label}`
                    : `检测到表格选区 ${matchingLiveSelection?.a1Range || matchingLiveSelection?.rangeLabel}`}
                </span>
                {matchingLiveSelection && (
                  <span className="shrink-0 text-[10.5px] text-slate-500">
                    ({matchingLiveSelection.rowCount}行×{matchingLiveSelection.colCount}列)
                  </span>
                )}
                {renderPermissionBadge(
                  (contextSelection?.can_edit ?? matchingLiveSelection?.canEdit) === false ? 'readonly' : 'edit',
                  true
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {contextSelection ? (
                  <button
                    type="button"
                    onClick={() => setContextSelection(null)}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition hover:bg-white hover:text-slate-800"
                  >
                    取消锁定
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAttachLiveSelection((cur) => !cur)}
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
                      attachLiveSelection
                        ? 'bg-white/90 text-[#2F567E] hover:bg-white'
                        : 'bg-[#2F567E] text-white hover:bg-[#254566]'
                    }`}
                  >
                    {attachLiveSelection ? '暂不限定选区' : '绑定该选区'}
                  </button>
                )}
              </div>
            </div>
          )}

          {contextPickerOpen && (
            <div className="absolute bottom-full left-0 z-30 mb-2 flex max-h-[min(26rem,calc(var(--vv-height)-180px))] w-[min(580px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 p-2">
                <div className="flex h-8 min-w-[160px] flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-600 focus-within:border-[#2F567E]/40">
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <input
                    type="text"
                    value={contextWorkbookSearch}
                    onChange={(event) => setContextWorkbookSearch(event.target.value)}
                    placeholder="搜索工作簿或工作表"
                    aria-label="搜索工作簿或工作表"
                    autoComplete="off"
                    className="min-w-0 flex-1 bg-transparent outline-none"
                  />
                  {contextWorkbookSearch && (
                    <button type="button" onClick={() => setContextWorkbookSearch('')} className="text-slate-400 hover:text-slate-700" title="清除搜索">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {screenActiveSheet && !isFollowingActiveSheet && (
                  <button
                    type="button"
                    onClick={() => {
                      void followActiveSheetDetail(screenActiveSheet)
                      setContextPickerOpen(false)
                    }}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#2F567E]/30 bg-[#2F567E]/[0.08] px-2.5 text-xs font-medium text-[#2F567E] transition hover:bg-[#2F567E]/15"
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    回到当前表
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setContextOnlyMine((current) => !current)}
                  aria-pressed={contextOnlyMine}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${contextOnlyMine ? 'border-[#2F567E]/30 bg-[#2F567E]/[0.08] text-[#2F567E]' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  <span className={`flex h-3.5 w-3.5 items-center justify-center rounded border ${contextOnlyMine ? 'border-[#2F567E] bg-[#2F567E] text-white' : 'border-slate-300'}`}>
                    {contextOnlyMine && <Check className="h-2.5 w-2.5" />}
                  </span>
                  仅看我的
                </button>
              </div>
              <div className="flex items-center justify-between border-b border-slate-100 bg-white px-3 py-1.5 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  已同步当前员工权限（{permSnapshot?.is_admin ? '管理员 · 全量权限' : permSnapshot?.role_names?.join(' / ') || '按岗位与表格授权生效'}）
                </span>
                <span className="text-[10.5px] text-slate-400">只读表仅支持分析，不会写入</span>
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-[minmax(175px,1fr)_minmax(175px,1fr)] overflow-hidden">
                <div className="min-h-0 overflow-y-auto border-r border-slate-200 p-1.5">
                  <div className="flex items-center justify-between px-2 py-1.5 text-[11px] font-semibold text-slate-400"><span>工作簿</span><span className="font-normal">{filteredContextWorkbooks.length}</span></div>
                  {filteredContextWorkbooks.length === 0 ? (
                    <div className="px-3 py-10 text-center text-xs text-slate-400">没有匹配的工作簿</div>
                  ) : filteredContextWorkbooks.map((workbook) => {
                    const isScreenOpen = screenActiveSheet?.workbookId === workbook.id
                    const permBadge = getWorkbookPermBadge(workbook)
                    return (
                      <button
                        key={workbook.id}
                        type="button"
                        onClick={() => void selectContextWorkbook(workbook)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs transition ${
                          contextWorkbook?.id === workbook.id ? 'bg-[#2F567E]/[0.08] text-[#2F567E]' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {loadingContextWorkbookId === workbook.id ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1">
                            <span className="truncate font-medium">{workbook.name}</span>
                            {isScreenOpen && (
                              <span className="shrink-0 rounded bg-sky-50 px-1 py-0.5 text-[9.5px] font-medium text-sky-700">当前打开</span>
                            )}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5">
                            {renderPermissionBadge(permBadge, true)}
                            {!contextOnlyMine && workbook.owner_id !== effectiveUserId && (
                              <span className="truncate text-[10px] text-slate-400">{formatUserDisplayName(workbook.owner_name) || '共享成员'}</span>
                            )}
                          </span>
                        </span>
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" />
                      </button>
                    )
                  })}
                </div>
                <div className="min-h-0 overflow-y-auto p-1.5">
                  <div className="flex items-center justify-between px-2 py-1.5 text-[11px] font-semibold text-slate-400">
                    <span>工作表</span>
                    {contextWorkbook && (
                      <button
                        type="button"
                        onClick={() => {
                          contextAutoRef.current = false
                          setIsFollowingActiveSheet(false)
                          setContextSheetIds([])
                        }}
                        className="font-medium text-[#2F567E] hover:underline"
                      >
                        选整个工作簿
                      </button>
                    )}
                  </div>
                  {!contextWorkbook ? (
                    <div className="px-2 py-8 text-center text-xs text-slate-400">先选择左侧工作簿</div>
                  ) : filteredContextSheets.length === 0 ? (
                    <div className="px-2 py-8 text-center text-xs text-slate-400">没有匹配的工作表</div>
                  ) : filteredContextSheets.map((sheet) => {
                    const selected = contextSheetIds.includes(sheet.id)
                    const isScreenSheet = screenActiveSheet?.sheetId === sheet.id
                    const permBadge = getSheetPermBadge(sheet, contextWorkbook)
                    return (
                      <button
                        key={sheet.id}
                        type="button"
                        onClick={() => toggleContextSheet(sheet.id)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs transition ${
                          selected ? 'bg-[#2F567E]/[0.08] text-[#2F567E]' : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${selected ? 'border-[#2F567E] bg-[#2F567E] text-white' : 'border-slate-300 bg-white'}`}>
                          {selected && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1">
                            <span className="truncate font-medium">{sheet.name}</span>
                            {isScreenSheet && (
                              <span className="shrink-0 rounded bg-sky-50 px-1 py-0.5 text-[9.5px] font-medium text-sky-700">当前</span>
                            )}
                          </span>
                        </span>
                        {renderPermissionBadge(permBadge, true)}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            value={inputValue}
            onChange={(event) => setInputValue(event.target.value)}
            onKeyDown={handleKeyDown}
            onDrop={handleDrop}
            onDragOver={handleDragOver}
            maxLength={MAX_CHAT_INPUT_CHARS}
            placeholder="输入消息，或拖入单元格内容..."
            rows={1}
            enterKeyHint="send"
            className="min-h-[46px] min-w-0 flex-1 resize-none rounded-lg border border-slate-200 px-3 py-2.5 text-sm leading-6 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-100"
          />
          <button
            type="button"
            onClick={() => setComposerExpanded((current) => !current)}
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition ${composerExpanded ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'}`}
            aria-label={composerExpanded ? '收起消息输入框' : '放大消息输入框'}
            title={composerExpanded ? '收起输入框' : '放大输入框'}
          >
            {composerExpanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={loading ? handleStop : () => void handleSend()}
            disabled={!loading && !inputValue.trim()}
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-2xs transition disabled:cursor-not-allowed ${loading ? 'bg-rose-600/90 hover:bg-rose-700' : 'bg-[#2F567E] hover:bg-[#254668] disabled:opacity-40'}`}
            aria-label={loading ? '停止生成' : '发送'}
            title={loading ? '停止生成（已生成的内容会保留）' : '发送'}
          >
            {loading ? <Square className="h-4 w-4" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  )
}
