'use client'

import { useEffect, useRef, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { AI_CONTEXT_DROP_EVENT, isContextDrag, readContextDrag } from '@/lib/dataEvents'
import { useFloatingDrag, type FloatingDragPosition } from '@/hooks/useFloatingDrag'

interface AIChatFABProps {
  onClick: () => void
  onContextDrop: () => void
  isOpen?: boolean
}

const POSITION_KEY = 'yaerp:ai-fab-position'

function readPosition(): FloatingDragPosition | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(POSITION_KEY) || 'null') as Partial<FloatingDragPosition> | null
    if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') return { x: parsed.x, y: parsed.y }
  } catch {
    // Ignore malformed storage.
  }
  return null
}

export default function AIChatFAB({ onClick, onContextDrop, isOpen }: AIChatFABProps) {
  const [dropActive, setDropActive] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const wasDraggingRef = useRef(false)
  const drag = useFloatingDrag({ elementRef: buttonRef, ignoreInteractive: false })
  const { moveTo, position, reset, dragging } = drag

  useEffect(() => {
    const syncBreakpoint = () => {
      const desktop = window.innerWidth >= 768
      if (!desktop) {
        reset()
        return
      }
      const saved = readPosition()
      if (saved && saved.x >= 0 && saved.x <= window.innerWidth - 40 && saved.y >= 0 && saved.y <= window.innerHeight - 40) {
        // Guard against stale positions saved from a narrow mobile viewport
        if (saved.x < window.innerWidth * 0.45 && saved.y > window.innerHeight * 0.55) {
          reset()
          try { window.localStorage.removeItem(POSITION_KEY) } catch { /* ignore */ }
          return
        }
        moveTo(saved.x, saved.y)
      } else {
        reset()
      }
    }
    syncBreakpoint()
    const mq = window.matchMedia('(min-width: 768px)')
    mq.addEventListener('change', syncBreakpoint)
    return () => mq.removeEventListener('change', syncBreakpoint)
  }, [moveTo, reset])

  useEffect(() => {
    if (dragging) {
      wasDraggingRef.current = true
      return
    }
    if (wasDraggingRef.current && position && window.innerWidth >= 768) {
      wasDraggingRef.current = false
      try { window.localStorage.setItem(POSITION_KEY, JSON.stringify(position)) } catch { /* session only */ }
    } else {
      wasDraggingRef.current = false
    }
  }, [dragging, position])

  return (
    <button
      ref={buttonRef}
      type="button"
      {...drag.handleProps}
      style={drag.style}
      onClick={onClick}
      // Dropping a workbook or folder on the button opens the chat with it as context.
      onDragOver={(event) => {
        if (!isContextDrag(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDropActive(true)
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={(event) => {
        setDropActive(false)
        if (!isContextDrag(event.dataTransfer)) return
        event.preventDefault()
        const payload = readContextDrag(event.dataTransfer)
        if (!payload) return
        onContextDrop()
        window.dispatchEvent(new CustomEvent(AI_CONTEXT_DROP_EVENT, { detail: payload }))
      }}
      // Phones: float above the bottom tab bar (or the home indicator), and step
      // aside while the assistant is open because it then covers the screen.
      className={`fixed bottom-[calc(var(--mobile-fab-bottom)+0.75rem)] right-3 z-[60] h-10 touch-none select-none items-center justify-center gap-2 rounded-full border border-slate-200/90 bg-white/95 px-3.5 text-slate-700 shadow-md shadow-slate-900/10 backdrop-blur-xs hover:border-slate-300 hover:bg-slate-50 hover:text-slate-950 md:bottom-[calc(var(--sheet-tabbar-offset)+1.25rem)] md:right-5 ${isOpen ? 'hidden' : 'flex'} ${drag.dragging ? 'cursor-grabbing' : 'cursor-grab transition-all active:scale-95'} ${dropActive ? 'scale-105 ring-4 ring-sky-200' : ''}`}
      aria-label={isOpen ? '关闭 AI 助手' : '打开 AI 助手'}
      title="YaERP AI 智能体：点击打开，按住可拖动；也可以把工作簿或文件夹直接拖到这里"
    >
      {isOpen ? (
        <X className="h-4 w-4 shrink-0" />
      ) : (
        <>
          <span className="relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600/85">
            <Sparkles className="h-3.5 w-3.5" />
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-400 ring-1 ring-white" />
          </span>
          <span className="hidden whitespace-nowrap text-xs font-semibold leading-none text-slate-700 md:inline">AI 助手</span>
        </>
      )}
    </button>
  )
}
