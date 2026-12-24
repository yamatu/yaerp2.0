'use client'

import { memo, useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  BriefcaseBusiness,
  CheckCircle2,
  Eye,
  Languages,
  MessageSquare,
  Palette,
  Send,
  ShieldCheck,
  Sigma,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react'
import { getAIPanelOpen, subscribeAIPanelOpen, type ActiveSelectionDetail } from '@/lib/dataEvents'

interface SheetAISelectionBarProps {
  selection: ActiveSelectionDetail | null
  open: boolean
  visible: boolean
  onOpenChange: (open: boolean) => void
  onSubmitPrompt: (prompt: string, options: { autoSend: boolean }) => void
}

interface QuickAction {
  label: string
  prompt: string
  editOnly?: boolean
  icon: 'lang' | 'wand' | 'formula' | 'style' | 'analyze' | 'profit' | 'erp'
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    label: '核算表格利润',
    prompt: '请结合当前工作表（优先核查选中区域）的交易金额、成本、运费与汇率，按业务员、客户和产品型号核算利润，并标注哪些订单已存在于 ERP 中。',
    icon: 'profit',
  },
  {
    label: 'AI 导入已完成订单',
    prompt: '请识别当前工作表中交易成功的订单，按客户、成交日期与型号智能防重（过滤已导入订单，保留不同客户与不同日期的订单），生成批量导入 ERP 并自动标记「已完成」与「AI 自动导入」的待确认方案。',
    icon: 'erp',
  },
  {
    label: '翻译为英文',
    prompt: '请将当前选区内的文本精准翻译为专业商务英文（保留数字、型号/SKU与原有格式），直接修改对应单元格。',
    editOnly: true,
    icon: 'lang',
  },
  {
    label: '翻译为中文',
    prompt: '请将当前选区内的外文精准翻译为简洁商务中文（保留专有名词与数值），直接修改对应单元格。',
    editOnly: true,
    icon: 'lang',
  },
  {
    label: '规范格式',
    prompt: '请清洗并规范当前选区内的文本空格、大小写、日期或金额格式，直接更新对应单元格。',
    editOnly: true,
    icon: 'wand',
  },
  {
    label: '自动写公式',
    prompt: '请根据表头和相邻列逻辑，为当前选区写入正确的电子表格公式并自动填充。',
    editOnly: true,
    icon: 'formula',
  },
  {
    label: '标色高亮异常',
    prompt: '请检查当前选区中的异常值、重复项或缺失项，用柔和浅色底纹标出并总结问题。',
    editOnly: true,
    icon: 'style',
  },
  {
    label: '汇总分析选区',
    prompt: '请对当前选区数据进行统计汇总、趋势洞察与异常排查，以清晰表格给出结论，不修改原表。',
    icon: 'analyze',
  },
  {
    label: '检查数据错误',
    prompt: '请逐行核查当前选区是否存在逻辑错误、漏填、重复或数值异常，列出明细和建议，不修改原表。',
    icon: 'analyze',
  },
]

function actionIcon(kind: QuickAction['icon']) {
  switch (kind) {
    case 'profit':
      return <BarChart3 className="h-3 w-3 text-emerald-700" />
    case 'erp':
      return <BriefcaseBusiness className="h-3 w-3 text-[#2F567E]" />
    case 'lang':
      return <Languages className="h-3 w-3 text-[#2F567E]" />
    case 'formula':
      return <Sigma className="h-3 w-3 text-sky-700" />
    case 'style':
      return <Palette className="h-3 w-3 text-violet-700" />
    case 'wand':
      return <Wand2 className="h-3 w-3 text-emerald-700" />
    default:
      return <CheckCircle2 className="h-3 w-3 text-amber-700" />
  }
}

function SheetAISelectionBar({
  selection,
  open,
  visible,
  onOpenChange,
  onSubmitPrompt,
}: SheetAISelectionBarProps) {
  const [prompt, setPrompt] = useState('')
  const [aiPanelOpen, setAiPanelOpen] = useState(() => getAIPanelOpen())
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => subscribeAIPanelOpen(setAiPanelOpen), [])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 30)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!selection && open) {
      onOpenChange(false)
    }
  }, [selection, open, onOpenChange])

  if (!selection) return null

  const rangeBadge = selection.a1Range || selection.rangeLabel
  const actions = QUICK_ACTIONS.filter((action) => !action.editOnly || selection.canEdit)

  const handleDispatch = (text: string, autoSend: boolean) => {
    const trimmed = text.trim()
    if (!trimmed) return
    onSubmitPrompt(trimmed, { autoSend })
    setPrompt('')
    onOpenChange(false)
  }

  if (!open) {
    if (!visible || aiPanelOpen) return null
    return (
      <div className="pointer-events-none fixed bottom-[calc(var(--mobile-fab-bottom)+0.75rem)] left-1/2 z-[38] flex max-w-[calc(100vw-1rem)] -translate-x-1/2 md:bottom-[calc(var(--sheet-tabbar-offset)+1.25rem)]">
        <button
          type="button"
          data-sheet-ai-selection-trigger="true"
          onClick={() => onOpenChange(true)}
          className="pointer-events-auto inline-flex max-w-full items-center gap-1.5 rounded-full border border-slate-200/95 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-700 shadow-md shadow-slate-900/10 backdrop-blur-sm transition hover:border-[#2F567E]/40 hover:bg-white hover:text-[#2F567E] active:scale-[0.98] sm:gap-2 sm:px-3.5"
          title={
            selection.canEdit
              ? `使用 AI 直接编辑或分析选中区域 ${rangeBadge}（快捷键 Alt+K）`
              : `使用 AI 分析选中区域 ${rangeBadge}（当前选区为只读，快捷键 Alt+K）`
          }
        >
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#2F567E]/10 text-[#2F567E]">
            <Sparkles className="h-3 w-3" />
          </span>
          <span className="whitespace-nowrap">{selection.canEdit ? 'AI 编辑选区' : 'AI 分析选区'}</span>
          <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-slate-600">
            {rangeBadge}
          </span>
          <span className="hidden text-[10px] text-slate-400 sm:inline">
            {selection.rowCount}×{selection.colCount}
          </span>
          <kbd className="hidden rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-mono text-[9.5px] text-slate-400 sm:inline">
            Alt+K
          </kbd>
        </button>
      </div>
    )
  }

  return (
    <div
      data-sheet-ai-selection-bar="true"
      className="fixed bottom-[calc(var(--mobile-fab-bottom)+0.75rem)] left-1/2 z-[76] w-[min(37rem,calc(100vw-1rem))] -translate-x-1/2 rounded-2xl border border-slate-200/95 bg-white/98 p-2.5 shadow-2xl shadow-slate-900/15 backdrop-blur-md sm:p-3 md:bottom-[calc(var(--sheet-tabbar-offset)+1.5rem)]"
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onOpenChange(false)
        }
      }}
      onKeyUp={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#2F567E] text-white">
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-semibold text-slate-800">AI 选区工作台</span>
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#2F567E]">
            {rangeBadge}
          </span>
          <span className="text-[11px] text-slate-400">
            {selection.rowCount} 行 × {selection.colCount} 列
          </span>
          {selection.canEdit ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/80 bg-emerald-50/90 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700">
              <ShieldCheck className="h-3 w-3" />
              可编辑
            </span>
          ) : (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50/90 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700"
              title={selection.readOnlyReason || '当前账号对所选单元格仅有查看权限'}
            >
              <Eye className="h-3 w-3" />
              仅查看 · 仅分析
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          aria-label="关闭 AI 选区编辑栏"
          title="关闭 (Esc)"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {selection.selectedText && (
        <div className="mb-2 truncate rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1 text-[11px] text-slate-500">
          <span className="mr-1.5 font-medium text-slate-600">选中内容:</span>
          {selection.selectedText}
        </div>
      )}

      <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 focus-within:border-[#2F567E]/50 focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2F567E]/10">
        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              handleDispatch(prompt, true)
            }
          }}
          placeholder={
            selection.canEdit
              ? '输入选区指令，如「翻译为英文」「单价上调 5%」「补全公式」…'
              : '输入分析问题，如「统计选中总金额」「排查异常行」…'
          }
          className="min-w-0 flex-1 bg-transparent text-xs text-slate-800 placeholder:text-slate-400 outline-none"
        />
        <button
          type="button"
          disabled={!prompt.trim()}
          onClick={() => handleDispatch(prompt, false)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40"
          title="将选区与提示词填入右侧 AI 对话框，稍后再发送"
        >
          <MessageSquare className="h-3 w-3" />
          填入对话
        </button>
        <button
          type="button"
          disabled={!prompt.trim()}
          onClick={() => handleDispatch(prompt, true)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg bg-[#2F567E] px-2.5 text-[11px] font-semibold text-white transition hover:bg-[#254566] disabled:opacity-40"
          title="立即交由 AI 智能体执行 (Enter)"
        >
          <Send className="h-3 w-3" />
          执行
        </button>
      </div>

      <div className="mt-2 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] sm:mt-2.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
        <span className="shrink-0 text-[10.5px] font-medium text-slate-400">快捷指令:</span>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            onClick={() => handleDispatch(action.prompt, true)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200/90 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-[#2F567E]/35 hover:bg-sky-50/40 hover:text-[#2F567E]"
          >
            {actionIcon(action.icon)}
            <span>{action.label}</span>
            <ArrowRight className="h-2.5 w-2.5 text-slate-300" />
          </button>
        ))}
      </div>
    </div>
  )
}

export default memo(SheetAISelectionBar)
