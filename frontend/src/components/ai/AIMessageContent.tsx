'use client'

import { isValidElement, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Components } from 'react-markdown'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'
import { Check, Copy, MessageSquarePlus, Table2 } from 'lucide-react'

const REMARK_PLUGINS = [remarkGfm, remarkMath]
const REHYPE_PLUGINS: Parameters<typeof ReactMarkdown>[0]['rehypePlugins'] = [
  [rehypeKatex, { strict: false, throwOnError: false }],
]

interface Props {
  content: string
  onQuoteSelection?: (quotedText: string) => void
}

function normalizeLatexDelimiters(content: string) {
  return content
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part) => {
      if (part.startsWith('`')) return part

      return part
        .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expression: string) => `\n$$\n${expression.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expression: string) => `$${expression.trim()}$`)
    })
    .join('')
}

function extractTextFromChildren(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractTextFromChildren).join('')
  if (isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromChildren(node.props.children)
  }
  return ''
}

function CodeBlock({ children }: { children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false)
  let lang = ''
  if (isValidElement<{ className?: string }>(children)) {
    const match = /language-([\w-]+)/.exec(children.props.className || '')
    if (match) lang = match[1]
  }
  const rawText = useMemo(() => extractTextFromChildren(children).replace(/\n$/, ''), [children])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-slate-200/90 bg-slate-50/80">
      <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-100/80 px-2.5 py-1 text-[11px] text-slate-500">
        <span className="font-mono uppercase tracking-wider">{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:bg-white hover:text-slate-900"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
          {copied ? '已复制' : '复制代码'}
        </button>
      </div>
      <pre className="!my-0 !rounded-none !border-0 !bg-transparent overflow-x-auto p-2.5 text-[12px] leading-relaxed">
        {children}
      </pre>
    </div>
  )
}

function MarkdownTable({ children, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  const tableRef = useRef<HTMLTableElement | null>(null)
  const [copied, setCopied] = useState(false)

  const handleCopyTSV = async () => {
    const tableEl = tableRef.current
    if (!tableEl) return
    const lines: string[] = []
    tableEl.querySelectorAll('tr').forEach((tr) => {
      const cells: string[] = []
      tr.querySelectorAll('th, td').forEach((cell) => {
        cells.push((cell.textContent || '').replace(/\s+/g, ' ').trim())
      })
      if (cells.length > 0) lines.push(cells.join('\t'))
    })
    if (lines.length === 0) return
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-slate-200/90 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-2.5 py-1 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1 font-medium text-slate-600">
          <Table2 className="h-3 w-3 text-[#2F567E]" />
          数据表
        </span>
        <button
          type="button"
          onClick={() => void handleCopyTSV()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-600 transition-colors hover:bg-white hover:text-[#2F567E]"
          title="复制为制表符分隔格式，可直接粘贴到电子表格"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
          {copied ? '已复制 TSV' : '复制表格'}
        </button>
      </div>
      <div className="ai-markdown-table-wrap !my-0 !rounded-none !border-0">
        <table ref={tableRef} {...props}>
          {children}
        </table>
      </div>
    </div>
  )
}

const markdownComponents: Components = {
  a: ({ children, node: _node, ...props }) => (
    <a {...props} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  table: ({ children, node: _node, ...props }) => <MarkdownTable {...props}>{children}</MarkdownTable>,
}

function AIMessageContentInner({ content, onQuoteSelection }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [selectionPopover, setSelectionPopover] = useState<{
    text: string
    top: number
    left: number
  } | null>(null)
  const [copiedQuote, setCopiedQuote] = useState(false)
  const normalizedContent = useMemo(() => normalizeLatexDelimiters(content), [content])

  const clearSelectionPopover = useCallback(() => {
    setSelectionPopover(null)
    setCopiedQuote(false)
  }, [])

  useEffect(() => {
    if (!selectionPopover) return
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        clearSelectionPopover()
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [selectionPopover, clearSelectionPopover])

  const handleMouseUp = () => {
    if (!onQuoteSelection) return
    const container = containerRef.current
    if (!container) return
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      clearSelectionPopover()
      return
    }
    const text = sel.toString().trim()
    if (text.length < 2) {
      clearSelectionPopover()
      return
    }
    const range = sel.getRangeAt(0)
    if (!container.contains(range.commonAncestorContainer)) {
      clearSelectionPopover()
      return
    }
    const rect = range.getBoundingClientRect()
    const boxRect = container.getBoundingClientRect()
    const top = Math.max(4, rect.top - boxRect.top - 36)
    const left = Math.min(Math.max(8, rect.left - boxRect.left + rect.width / 2 - 72), Math.max(8, boxRect.width - 156))
    setSelectionPopover({ text: text.slice(0, 300), top, left })
    setCopiedQuote(false)
  }

  return (
    <div ref={containerRef} onMouseUp={handleMouseUp} className="ai-markdown relative min-w-0 break-words">
      {selectionPopover && onQuoteSelection && (
        <div
          style={{ top: selectionPopover.top, left: selectionPopover.left }}
          className="absolute z-20 flex items-center gap-1 rounded-lg border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur-sm"
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            onClick={() => {
              onQuoteSelection(selectionPopover.text)
              window.getSelection()?.removeAllRanges()
              clearSelectionPopover()
            }}
            className="inline-flex items-center gap-1 rounded-md bg-[#2F567E] px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#254566]"
          >
            <MessageSquarePlus className="h-3 w-3" />
            划词追问
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(selectionPopover.text)
                setCopiedQuote(true)
                setTimeout(() => clearSelectionPopover(), 900)
              } catch {
                clearSelectionPopover()
              }
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            {copiedQuote ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            {copiedQuote ? '已复制' : '复制'}
          </button>
        </div>
      )}
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={markdownComponents}
        skipHtml
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  )
}

const AIMessageContent = memo(AIMessageContentInner)
export default AIMessageContent
