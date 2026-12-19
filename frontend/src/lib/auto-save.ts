import type { CellUpdate, CellUpdateResult } from '@/types'
import { api } from './api'
import { ACT_AS_CHANGED_EVENT, AUTH_CLEARED_EVENT } from './auth'
import { wsClient } from './ws'

type SaveCallback = (success: boolean, error?: string) => void

class AutoSave {
  private pendingChanges: Map<string, CellUpdate> = new Map()
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private debounceMs = 500
  private saving = false
  private callback: SaveCallback | null = null
  private sessionEpoch = 0

  constructor() {
    if (typeof window !== 'undefined') {
      const discard = () => this.clearPending()
      window.addEventListener(AUTH_CLEARED_EVENT, discard)
      window.addEventListener(ACT_AS_CHANGED_EVENT, discard)
    }
  }

  clearPending() {
    this.sessionEpoch += 1
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.pendingChanges.clear()
  }

  onSave(cb: SaveCallback) {
    this.callback = cb
  }

  addChange(change: CellUpdate) {
    const key = `${change.sheet_id}:${change.row}:${change.col}`
    this.pendingChanges.set(key, change)
    this.scheduleFlush()
  }

  private scheduleFlush() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => this.flush(), this.debounceMs)
  }

  async flush() {
    if (this.saving || this.pendingChanges.size === 0) return

    this.saving = true
    const flushEpoch = this.sessionEpoch
    const changes = Array.from(this.pendingChanges.values())
    this.pendingChanges.clear()

    // Group by sheet and track which sheets were not yet persisted so partial
    // failures only re-queue unsaved changes instead of re-sending saved sheets.
    const bySheet = new Map<number, CellUpdate[]>()
    for (const c of changes) {
      if (!bySheet.has(c.sheet_id)) bySheet.set(c.sheet_id, [])
      bySheet.get(c.sheet_id)!.push(c)
    }
    const remainingEntries = Array.from(bySheet.entries())
    let nextUnsavedIndex = 0

    try {
      for (; nextUnsavedIndex < remainingEntries.length; nextUnsavedIndex++) {
        if (flushEpoch !== this.sessionEpoch) return
        const [sheetId, sheetChanges] = remainingEntries[nextUnsavedIndex]
        const res = await api.post<CellUpdateResult>(`/sheets/${sheetId}/cells`, {
          changes: sheetChanges,
        })
        if (flushEpoch !== this.sessionEpoch) return
        if (res.code !== 0) {
          throw new Error(res.message)
        }
        // Broadcast via WebSocket
        const appliedChanges = Array.isArray(res.data?.applied_changes) ? res.data.applied_changes : sheetChanges
        if (appliedChanges.length > 0) wsClient.sendBatchUpdate(
          appliedChanges.map((c) => ({
            sheet_id: c.sheet_id,
            row: c.row,
            col: c.col,
            value: c.value,
          }))
        )
      }
      this.callback?.(true)
    } catch (e) {
      if (flushEpoch !== this.sessionEpoch) return
      // Re-add only unsaved sheet changes so newer edits to those keys still win.
      for (let i = nextUnsavedIndex; i < remainingEntries.length; i++) {
        for (const c of remainingEntries[i][1]) {
          const key = `${c.sheet_id}:${c.row}:${c.col}`
          if (!this.pendingChanges.has(key)) {
            this.pendingChanges.set(key, c)
          }
        }
      }
      this.callback?.(false, (e as Error).message)
    } finally {
      this.saving = false
      // If edits arrived while this flush was in flight, schedule another flush
      // so they are never stranded in pendingChanges.
      if (this.pendingChanges.size > 0 && !this.debounceTimer) {
        this.scheduleFlush()
      }
    }
  }

  hasPendingChanges(): boolean {
    return this.pendingChanges.size > 0
  }
}

export const autoSave = new AutoSave()
