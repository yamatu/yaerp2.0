'use client'

/**
 * Reference-counted page scroll lock that preserves window scroll position.
 *
 * Why NOT `document.body.style.overflow = 'hidden'`:
 * Our global CSS sets `html, body { height: 100%; overflow-x: clip; }`. When
 * `body` also receives `overflow: hidden`, Chromium clips `.app-shell-main`
 * inside the 100vh `body`, immediately collapsing `documentElement.scrollHeight`
 * to 100vh and clamping `window.scrollY` to `0`! Locking `documentElement`
 * keeps the scroll offset intact, and the saved `(scrollX, scrollY)` acts as
 * an extra guard against browser/history scroll drift on unlock.
 */
let activeLocks = 0
let savedScrollX = 0
let savedScrollY = 0
let previousHtmlOverflow = ''
let previousHtmlPaddingRight = ''
let pendingRestoreCleanup: (() => void) | null = null

export function getLockedPageScroll(): { x: number; y: number } | null {
  if (activeLocks <= 0) return null
  return { x: savedScrollX, y: savedScrollY }
}

function scheduleScrollRestore(targetX: number, targetY: number) {
  if (typeof window === 'undefined') return
  pendingRestoreCleanup?.()

  let userScrolled = false
  const markUserScrolled = () => {
    userScrolled = true
  }
  const restoreNow = () => {
    if (userScrolled) return
    if (Math.abs(window.scrollY - targetY) > 2 || Math.abs(window.scrollX - targetX) > 2) {
      window.scrollTo({ left: targetX, top: targetY, behavior: 'instant' as ScrollBehavior })
    }
  }

  window.addEventListener('wheel', markUserScrolled, { passive: true })
  window.addEventListener('touchstart', markUserScrolled, { passive: true })
  window.addEventListener('keydown', markUserScrolled, { passive: true })

  restoreNow()
  const frame = window.requestAnimationFrame(restoreNow)
  const timer = window.setTimeout(() => {
    restoreNow()
    cleanup()
  }, 80)

  const cleanup = () => {
    window.cancelAnimationFrame(frame)
    window.clearTimeout(timer)
    window.removeEventListener('wheel', markUserScrolled)
    window.removeEventListener('touchstart', markUserScrolled)
    window.removeEventListener('keydown', markUserScrolled)
    if (pendingRestoreCleanup === cleanup) {
      pendingRestoreCleanup = null
    }
  }
  pendingRestoreCleanup = cleanup
}

export function acquirePageScrollLock(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined
  }

  if (activeLocks === 0) {
    pendingRestoreCleanup?.()
    savedScrollX = window.scrollX
    savedScrollY = window.scrollY
    const root = document.documentElement
    previousHtmlOverflow = root.style.overflow
    previousHtmlPaddingRight = root.style.paddingRight
    const scrollbarWidth = Math.max(0, window.innerWidth - root.clientWidth)
    root.style.overflow = 'hidden'
    if (scrollbarWidth > 0) {
      const currentPadding = Number.parseFloat(window.getComputedStyle(root).paddingRight) || 0
      root.style.paddingRight = `${currentPadding + scrollbarWidth}px`
    }
  }
  activeLocks += 1

  let released = false
  return () => {
    if (released) return
    released = true
    activeLocks = Math.max(0, activeLocks - 1)
    if (activeLocks === 0) {
      const root = document.documentElement
      root.style.overflow = previousHtmlOverflow
      root.style.paddingRight = previousHtmlPaddingRight
      scheduleScrollRestore(savedScrollX, savedScrollY)
    }
  }
}
