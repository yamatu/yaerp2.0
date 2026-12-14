'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react'

export interface FloatingDragPosition {
  x: number
  y: number
}

interface FloatingDragOrigin {
  left: number
  top: number
  width: number
  height: number
}

interface FloatingDragOptions {
  /** Element that is moved. Its own CSS positioning decides the coordinate space. */
  elementRef: RefObject<HTMLElement | null>
  /**
   * Optional positioned ancestor. When provided the stored coordinates are
   * relative to it (use together with `position: absolute`). Without it the
   * coordinates are viewport based (use together with `position: fixed`).
   */
  containerRef?: RefObject<HTMLElement | null>
  /** When false the handle is inert, e.g. while a widget is hidden. */
  enabled?: boolean
  /** Skip drags that start on an interactive child such as a button. */
  ignoreInteractive?: boolean
  /** Restored position (e.g. from storage). Falls back to the CSS default. */
  initialPosition?: FloatingDragPosition | null
}

interface FloatingDragState {
  pointerId: number
  handle: HTMLElement
  originX: number
  originY: number
  startLeft: number
  startTop: number
  moved: boolean
}

interface ResizeSize {
  width: number
  height: number
}

export interface CornerResizeInput {
  /** Size the widget had when the resize started. */
  startSize: ResizeSize
  /**
   * Explicit position when the widget was already moved away from its CSS
   * anchor, null while it still uses the default anchored layout.
   */
  startPosition: FloatingDragPosition | null
  startClientX: number
  startClientY: number
  clientX: number
  clientY: number
  /** Applies the widget's own min/max bounds. */
  clampSize: (size: ResizeSize) => ResizeSize
}

export interface CornerResizeResult {
  size: ResizeSize
  position: FloatingDragPosition | null
}

/**
 * Geometry for dragging the top-left corner of a widget whose bottom-right
 * corner is anchored to the viewport. The grabbed corner follows the pointer:
 * the size grows by the pointer delta and, once the widget has an explicit
 * position (it was dragged somewhere else), that position is shifted by the
 * same delta. Without the shift the widget would grow away from the cursor -
 * pinned `left/top` means a larger width extends to the right, so pulling the
 * corner to the left made it wider on the wrong side.
 */
export function computeTopLeftResize({
  startSize,
  startPosition,
  startClientX,
  startClientY,
  clientX,
  clientY,
  clampSize,
}: CornerResizeInput): CornerResizeResult {
  const size = clampSize({
    width: startSize.width + (startClientX - clientX),
    height: startSize.height + (startClientY - clientY),
  })
  if (!startPosition) return { size, position: null }
  return {
    size,
    position: {
      x: startPosition.x + (startSize.width - size.width),
      y: startPosition.y + (startSize.height - size.height),
    },
  }
}

const DRAG_THRESHOLD = 4

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

/**
 * Turns a floating element into a draggable widget. The widget keeps its CSS
 * default position until the user actually drags it, after which explicit
 * coordinates are applied. A real drag swallows the trailing click so dragging
 * a button does not also fire its action.
 */
export function useFloatingDrag({
  elementRef,
  containerRef,
  enabled = true,
  ignoreInteractive = true,
  initialPosition = null,
}: FloatingDragOptions) {
  const [position, setPosition] = useState<FloatingDragPosition | null>(initialPosition)
  const [dragging, setDragging] = useState(false)
  const stateRef = useRef<FloatingDragState | null>(null)
  const suppressClickRef = useRef(false)

  const readOrigin = useCallback((): FloatingDragOrigin => {
    const container = containerRef?.current
    if (container) {
      const rect = container.getBoundingClientRect()
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    }
    return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  }, [containerRef])

  const clampPosition = useCallback(
    (x: number, y: number): FloatingDragPosition => {
      const element = elementRef.current
      if (!element) return { x, y }
      const origin = readOrigin()
      const width = element.offsetWidth
      const height = element.offsetHeight
      if (width === 0 && height === 0) return { x, y }
      return {
        x: clamp(x, 0, Math.max(0, origin.width - width)),
        y: clamp(y, 0, Math.max(0, origin.height - height)),
      }
    },
    [elementRef, readOrigin]
  )

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || event.button !== 0) return
      if (ignoreInteractive) {
        const target = event.target as HTMLElement | null
        if (target?.closest('button, a, input, textarea, select, [role="button"]')) return
      }
      const element = elementRef.current
      if (!element) return

      const rect = element.getBoundingClientRect()
      const origin = readOrigin()
      stateRef.current = {
        pointerId: event.pointerId,
        handle: event.currentTarget,
        originX: event.clientX,
        originY: event.clientY,
        startLeft: rect.left - origin.left,
        startTop: rect.top - origin.top,
        moved: false,
      }
      // Capture on the stable handle, not the moving widget. On phones a
      // handle must also have touch-action:none BEFORE pointerdown, otherwise
      // the browser cancels pointer events after only a few pixels of panning.
      try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* unsupported pointer capture */ }
      event.stopPropagation()
      suppressClickRef.current = false
      setDragging(true)
    },
    [elementRef, enabled, ignoreInteractive, readOrigin]
  )

  useEffect(() => {
    if (!dragging) return

    const handleMove = (event: PointerEvent) => {
      const state = stateRef.current
      if (!state || event.pointerId !== state.pointerId) return
      const deltaX = event.clientX - state.originX
      const deltaY = event.clientY - state.originY
      if (!state.moved && Math.abs(deltaX) < DRAG_THRESHOLD && Math.abs(deltaY) < DRAG_THRESHOLD) {
        return
      }
      state.moved = true
      if (event.cancelable) event.preventDefault()
      setPosition(clampPosition(state.startLeft + deltaX, state.startTop + deltaY))
    }

    const handleEnd = (event: PointerEvent) => {
      const state = stateRef.current
      if (!state || event.pointerId !== state.pointerId) return
      suppressClickRef.current = state.moved
      try { if (state.handle.hasPointerCapture(state.pointerId)) state.handle.releasePointerCapture(state.pointerId) } catch { /* already released */ }
      stateRef.current = null
      setDragging(false)
      if (state.moved) {
        window.setTimeout(() => {
          suppressClickRef.current = false
        }, 320)
      }
    }

    window.addEventListener('pointermove', handleMove, { passive: false })
    window.addEventListener('pointerup', handleEnd)
    window.addEventListener('pointercancel', handleEnd)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleEnd)
      window.removeEventListener('pointercancel', handleEnd)
    }
  }, [clampPosition, dragging])

  // Keep a dragged widget inside its bounds when the viewport shrinks.
  useEffect(() => {
    if (!position) return
    const handleResize = () => setPosition((current) => (current ? clampPosition(current.x, current.y) : current))
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [clampPosition, position])

  // Clamp a restored position once the widget is enabled & mounted so a widget
  // saved on a larger screen (or hidden during a viewport resize) stays visible.
  useEffect(() => {
    if (!enabled) return
    const frame = window.requestAnimationFrame(() => {
      setPosition((current) =>
        current ? clampPosition(current.x, current.y) : current,
      )
    })
    return () => window.cancelAnimationFrame(frame)
  }, [clampPosition, enabled])

  const handleClickCapture = useCallback((event: ReactMouseEvent) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }, [])

  const style: CSSProperties | undefined = position
    ? { left: position.x, top: position.y, right: 'auto', bottom: 'auto' }
    : undefined

  const handleProps = {
    onPointerDown: startDrag,
    onClickCapture: handleClickCapture,
  }

  const reset = useCallback(() => setPosition(null), [])

  /**
   * Moves a widget that already has explicit coordinates, keeping the same
   * clamping as a normal drag. Used to keep the grabbed corner under the
   * pointer while resizing. Returns the position that was actually applied so
   * the caller can react to clamping at the viewport edge.
   */
  const moveTo = useCallback(
    (x: number, y: number) => {
      const next = clampPosition(x, y)
      setPosition(next)
      return next
    },
    [clampPosition]
  )

  return { position, dragging, handleProps, style, reset, moveTo }
}
