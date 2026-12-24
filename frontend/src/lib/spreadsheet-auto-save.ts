import type { CellUpdate, CellUpdateResult } from '@/types'

export type SaveCallback = (success: boolean, error?: string) => void

export interface AutoSaveDeps {
  postCells: (sheetId: number, changes: CellUpdate[]) => Promise<{ code: number; message?: string; data?: CellUpdateResult }>
  broadcastChanges?: (changes: Array<{ sheet_id: number; row: number; col: string; value: unknown }>) => void
  debounceMs?: number
  maxBatchSize?: number
  maxPersistedCacheSize?: number
  registerWindowListeners?: boolean
  discardEvents?: string[]
}

const DEFAULT_DEBOUNCE_MS = 500
const DEFAULT_MAX_BATCH_SIZE = 500
const DEFAULT_MAX_PERSISTED_CACHE = 10000

function isSameCellValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (left == null || right == null) return left === right
  if (typeof left !== 'object' || typeof right !== 'object') return false
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    return false
  }
}

/**
 * Pure, testable spreadsheet cell auto-save queue:
 * - Deduplicates unchanged cell edits against a bounded persisted-value cache;
 * - Cancels pending writes if the user reverts a cell back to its saved value;
 * - Serializes flushes (never overlapping, never dropping edits added mid-flight);
 * - Chunks large batches so partial failures only re-queue unsaved chunks;
 * - Flushes cleanly on `visibilitychange` (hidden) and `pagehide`.
 */
export class SpreadsheetAutoSaveQueue {
  private pendingChanges: Map<string, CellUpdate> = new Map()
  private lastPersistedValues: Map<string, unknown> = new Map()
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private debounceMs: number
  private maxBatchSize: number
  private maxPersistedCacheSize: number
  private saving = false
  private inFlightFlush: Promise<void> | null = null
  private callback: SaveCallback | null = null
  private sessionEpoch = 0
  private postCells: AutoSaveDeps['postCells']
  private broadcastChanges: NonNullable<AutoSaveDeps['broadcastChanges']>
  private cleanupListeners: (() => void) | null = null

  constructor(deps: AutoSaveDeps) {
    this.debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this.maxBatchSize = Math.max(1, deps.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE)
    this.maxPersistedCacheSize = Math.max(100, deps.maxPersistedCacheSize ?? DEFAULT_MAX_PERSISTED_CACHE)
    this.postCells = deps.postCells
    this.broadcastChanges = deps.broadcastChanges ?? (() => undefined)

    if ((deps.registerWindowListeners ?? false) && typeof window !== 'undefined') {
      const discard = () => this.clearPending()
      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden' && this.pendingChanges.size > 0) {
          void this.flush()
        }
      }
      const handlePageHide = () => {
        if (this.pendingChanges.size > 0) {
          void this.flush()
        }
      }
      const discardEvents = deps.discardEvents ?? []
      for (let i = 0; i < discardEvents.length; i += 1) {
        window.addEventListener(discardEvents[i], discard)
      }
      window.addEventListener('pagehide', handlePageHide)
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange)
      }
      this.cleanupListeners = () => {
        for (let i = 0; i < discardEvents.length; i += 1) {
          window.removeEventListener(discardEvents[i], discard)
        }
        window.removeEventListener('pagehide', handlePageHide)
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityChange)
        }
      }
    }
  }

  dispose() {
    this.clearPending()
    this.cleanupListeners?.()
    this.cleanupListeners = null
    this.callback = null
  }

  clearPending() {
    this.sessionEpoch += 1
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.pendingChanges.clear()
    this.lastPersistedValues.clear()
  }

  /** Resets deduplication cache for a sheet (e.g. after remote reload or restore). */
  resetPersistedState(sheetId?: number) {
    if (sheetId === undefined) {
      this.lastPersistedValues.clear()
      return
    }
    const prefix = `${sheetId}:`
    for (const key of Array.from(this.lastPersistedValues.keys())) {
      if (key.startsWith(prefix)) this.lastPersistedValues.delete(key)
    }
  }

  /** Seeds known server-side values so unchanged edits are never re-sent. */
  seedPersistedValue(sheetId: number, row: number, col: string, value: unknown) {
    this.recordPersistedValue(`${sheetId}:${row}:${col}`, value)
  }

  private recordPersistedValue(key: string, value: unknown) {
    if (this.lastPersistedValues.has(key)) {
      this.lastPersistedValues.delete(key)
    } else if (this.lastPersistedValues.size >= this.maxPersistedCacheSize) {
      const oldest = this.lastPersistedValues.keys().next().value
      if (oldest !== undefined) this.lastPersistedValues.delete(oldest)
    }
    this.lastPersistedValues.set(key, value)
  }

  onSave(cb: SaveCallback) {
    this.callback = cb
  }

  addChange(change: CellUpdate) {
    const key = `${change.sheet_id}:${change.row}:${change.col}`
    // Skip redundant writes when the cell already matches the last persisted value.
    if (this.lastPersistedValues.has(key) && isSameCellValue(this.lastPersistedValues.get(key), change.value)) {
      this.pendingChanges.delete(key)
      if (this.pendingChanges.size === 0 && this.debounceTimer) {
        clearTimeout(this.debounceTimer)
        this.debounceTimer = null
      }
      return
    }
    this.pendingChanges.set(key, change)
    this.scheduleFlush()
  }

  private scheduleFlush() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.flush()
    }, this.debounceMs)
  }

  /**
   * Serializes flushes so overlapping triggers (debounce, unmount, visibilitychange)
   * never send concurrent out-of-order requests or drop changes added mid-flight.
   */
  flush(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.inFlightFlush) {
      return this.inFlightFlush
    }
    if (this.pendingChanges.size === 0) return Promise.resolve()

    const run = (async () => {
      this.saving = true
      try {
        while (this.pendingChanges.size > 0) {
          const flushEpoch = this.sessionEpoch
          const changes = Array.from(this.pendingChanges.values())
          this.pendingChanges.clear()

          const chunks: Array<[number, CellUpdate[]]> = []
          const bySheet = new Map<number, CellUpdate[]>()
          for (let i = 0; i < changes.length; i += 1) {
            const c = changes[i]
            let list = bySheet.get(c.sheet_id)
            if (!list) {
              list = []
              bySheet.set(c.sheet_id, list)
            }
            list.push(c)
          }
          bySheet.forEach((sheetChanges, sheetId) => {
            for (let start = 0; start < sheetChanges.length; start += this.maxBatchSize) {
              chunks.push([sheetId, sheetChanges.slice(start, start + this.maxBatchSize)])
            }
          })

          let nextUnsavedIndex = 0
          try {
            for (; nextUnsavedIndex < chunks.length; nextUnsavedIndex += 1) {
              if (flushEpoch !== this.sessionEpoch) return
              const [sheetId, sheetChanges] = chunks[nextUnsavedIndex]
              const res = await this.postCells(sheetId, sheetChanges)
              if (flushEpoch !== this.sessionEpoch) return
              if (res.code !== 0) {
                throw new Error(res.message || 'Auto-save failed')
              }
              const appliedChanges = Array.isArray(res.data?.applied_changes) ? res.data.applied_changes : sheetChanges
              for (let j = 0; j < appliedChanges.length; j += 1) {
                const applied = appliedChanges[j]
                this.recordPersistedValue(`${applied.sheet_id}:${applied.row}:${applied.col}`, applied.value)
              }
              if (appliedChanges.length > 0) {
                this.broadcastChanges(
                  appliedChanges.map((c) => ({
                    sheet_id: c.sheet_id,
                    row: c.row,
                    col: c.col,
                    value: c.value,
                  }))
                )
              }
            }
            this.callback?.(true)
          } catch (e) {
            if (flushEpoch !== this.sessionEpoch) return
            for (let i = nextUnsavedIndex; i < chunks.length; i += 1) {
              const unsaved = chunks[i][1]
              for (let j = 0; j < unsaved.length; j += 1) {
                const c = unsaved[j]
                const key = `${c.sheet_id}:${c.row}:${c.col}`
                if (!this.pendingChanges.has(key)) {
                  this.pendingChanges.set(key, c)
                }
              }
            }
            this.callback?.(false, (e as Error).message)
            if (this.pendingChanges.size > 0 && !this.debounceTimer) {
              this.scheduleFlush()
            }
            return
          }
        }
      } finally {
        this.saving = false
        this.inFlightFlush = null
      }
    })()

    this.inFlightFlush = run
    return run
  }

  hasPendingChanges(): boolean {
    return this.pendingChanges.size > 0
  }

  getPendingCount(): number {
    return this.pendingChanges.size
  }

  isSaving(): boolean {
    return this.saving
  }
}
