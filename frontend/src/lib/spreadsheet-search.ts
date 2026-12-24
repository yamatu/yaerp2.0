export interface SearchHitCoordinate {
  row: number
  column: number
}

export interface SearchableSheetCell extends SearchHitCoordinate {
  text: string
  /** text lowercased once when indexed */
  lower: string
}

export interface SearchVisibleBounds {
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}

export interface PreviousSearchFilterState {
  needleLower: string
  exact: boolean
  hits: readonly SearchableSheetCell[]
}

/** Zero-allocation first line extractor (avoids `text.split('\n')[0]`). */
export function firstLineOfText(text: string): string {
  const nl = text.indexOf('\n')
  return nl === -1 ? text : text.slice(0, nl)
}

/**
 * Incremental row-indexed search store.
 * Ordinary edits mark only 1..N dirty rows instead of rescanning all 5,000–10,000
 * rows of a large workbook, and maintains `rowLabels` (col 0 display text)
 * incrementally in O(dirty_rows).
 */
export class SpreadsheetSearchIndex {
  private rows = new Map<number, SearchableSheetCell[]>()
  private rowLabels = new Map<number, string>()
  private flatCache: SearchableSheetCell[] | null = null
  private _version = 0

  get version(): number {
    return this._version
  }

  get rowCount(): number {
    return this.rows.size
  }

  clear(): void {
    this.rows.clear()
    this.rowLabels.clear()
    this.flatCache = null
    this._version += 1
  }

  /** Replaces the entire index from a row-sorted flat cell list. */
  setAll(cells: readonly SearchableSheetCell[]): void {
    this.rows.clear()
    this.rowLabels.clear()
    let currentRow = -1
    let currentBucket: SearchableSheetCell[] | null = null
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i]
      if (cell.row !== currentRow) {
        currentRow = cell.row
        currentBucket = this.rows.get(currentRow) ?? null
        if (!currentBucket) {
          currentBucket = []
          this.rows.set(currentRow, currentBucket)
        }
      }
      currentBucket!.push(cell)
      if (cell.column === 0 && !this.rowLabels.has(cell.row)) {
        this.rowLabels.set(cell.row, firstLineOfText(cell.text))
      }
    }
    this.flatCache = cells.slice()
    this._version += 1
  }

  /** Replaces a single row in O(cols_in_row), patching the flat array in place when possible. */
  replaceRow(row: number, rowCells: SearchableSheetCell[]): void {
    const hadFlat = this.flatCache !== null
    if (rowCells.length === 0) {
      this.rows.delete(row)
      this.rowLabels.delete(row)
    } else {
      this.rows.set(row, rowCells)
      let label: string | undefined
      for (let i = 0; i < rowCells.length; i += 1) {
        if (rowCells[i].column === 0) {
          label = firstLineOfText(rowCells[i].text)
          break
        }
      }
      if (label !== undefined) this.rowLabels.set(row, label)
      else this.rowLabels.delete(row)
    }
    if (hadFlat && this.flatCache) {
      const flat = this.flatCache
      const start = lowerBoundHitRow(flat, row)
      let end = start
      while (end < flat.length && flat[end].row === row) end += 1
      // Produce a fresh top-level array reference so React state / memo checks see the update.
      const nextLen = flat.length - (end - start) + rowCells.length
      const next = new Array<SearchableSheetCell>(nextLen)
      for (let i = 0; i < start; i += 1) next[i] = flat[i]
      for (let i = 0; i < rowCells.length; i += 1) next[start + i] = rowCells[i]
      const tailOffset = start + rowCells.length
      for (let i = end; i < flat.length; i += 1) next[tailOffset + (i - end)] = flat[i]
      this.flatCache = next
    } else {
      this.flatCache = null
    }
    this._version += 1
  }

  /** Applies a batch of dirty row indices using the supplied row reader. */
  applyDirtyRows(dirtyRows: Iterable<number>, readRow: (row: number) => SearchableSheetCell[]): number {
    const list = Array.isArray(dirtyRows) ? dirtyRows : Array.from(dirtyRows)
    if (list.length === 0) return 0
    // For multi-row batches, drop flatCache once and rebuild lazily once in O(N)
    // instead of copying the flat array once per dirty row.
    if (list.length > 3) {
      this.flatCache = null
    }
    for (let i = 0; i < list.length; i += 1) {
      this.replaceRow(list[i], readRow(list[i]))
    }
    return list.length
  }

  getRowLabel(row: number): string | undefined {
    return this.rowLabels.get(row)
  }

  getCells(): SearchableSheetCell[] {
    if (this.flatCache !== null) return this.flatCache
    const sortedRows = Array.from(this.rows.keys()).sort((a, b) => a - b)
    const flat: SearchableSheetCell[] = []
    for (let i = 0; i < sortedRows.length; i += 1) {
      const bucket = this.rows.get(sortedRows[i])!
      for (let j = 0; j < bucket.length; j += 1) {
        flat.push(bucket[j])
      }
    }
    this.flatCache = flat
    return flat
  }
}

/**
 * Finds the first index in a row-sorted hit list whose `row >= targetRow`.
 * Runs in O(log N) so scroll-time highlight rendering stays instant even with
 * tens of thousands of search matches.
 */
export function lowerBoundHitRow<T extends SearchHitCoordinate>(hits: readonly T[], targetRow: number): number {
  let lo = 0
  let hi = hits.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (hits[mid].row < targetRow) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * Selects only the matches near the visible viewport (plus the active hit) in
 * O(log N + visibleMatches) instead of scanning the entire hit list.
 */
export function collectVisibleSearchHits<T extends SearchHitCoordinate>(
  hits: readonly T[],
  currentIndex: number,
  visible: SearchVisibleBounds | null,
  options?: { rowMargin?: number; colMargin?: number; maxShapes?: number },
): Array<{ hit: T; active: boolean }> {
  const rowMargin = options?.rowMargin ?? 20
  const colMargin = options?.colMargin ?? 4
  const maxShapes = options?.maxShapes ?? 400
  const selected: Array<{ hit: T; active: boolean }> = []
  let activeIncluded = false

  if (visible && hits.length > 0) {
    const minRow = Math.max(0, visible.startRow - rowMargin)
    const maxRow = visible.endRow + rowMargin
    const minCol = Math.max(0, visible.startColumn - colMargin)
    const maxCol = visible.endColumn + colMargin
    const startIdx = lowerBoundHitRow(hits, minRow)

    for (let i = startIdx; i < hits.length; i += 1) {
      const hit = hits[i]
      if (hit.row > maxRow) break
      if (hit.column < minCol || hit.column > maxCol) continue
      const active = i === currentIndex
      if (active) activeIncluded = true
      if (!active && selected.length >= maxShapes) continue
      selected.push({ hit, active })
    }
  }

  if (!activeIncluded && currentIndex >= 0 && currentIndex < hits.length) {
    selected.push({ hit: hits[currentIndex], active: true })
  }

  return selected
}

/**
 * Filters indexed cells synchronously for normal sheets or in timed async
 * slices for huge sheets (>20k cells) so the browser stays responsive.
 */
export function matchesSearchNeedle(cell: SearchableSheetCell, needleLower: string, exact: boolean): boolean {
  if (!needleLower) return false
  if (exact) {
    return cell.lower.trim() === needleLower
  }
  return cell.lower.includes(needleLower)
}

export async function filterSearchCellsChunked(
  cells: readonly SearchableSheetCell[],
  rawQuery: string,
  exact: boolean,
  isCancelled: () => boolean,
  chunkBudgetMs = 10,
  previousFilter?: PreviousSearchFilterState | null,
): Promise<SearchableSheetCell[] | null> {
  const needle = rawQuery.trim().toLocaleLowerCase()
  if (!needle) return []

  // Prefix narrowing: when typing extends the previous contains query
  // (e.g. "tao" -> "taob" -> "taobao"), every match must be a subset of the
  // previous hits, cutting search work by 10x–100x on large sheets.
  const source: readonly SearchableSheetCell[] =
    !exact &&
    previousFilter &&
    !previousFilter.exact &&
    previousFilter.needleLower.length > 0 &&
    needle.startsWith(previousFilter.needleLower)
      ? previousFilter.hits
      : cells

  if (source.length <= 20000) {
    const matches: SearchableSheetCell[] = []
    for (let i = 0; i < source.length; i += 1) {
      const cell = source[i]
      if (matchesSearchNeedle(cell, needle, exact)) matches.push(cell)
    }
    return matches
  }

  const matches: SearchableSheetCell[] = []
  let sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
  for (let i = 0; i < source.length; i += 1) {
    const cell = source[i]
    if (matchesSearchNeedle(cell, needle, exact)) matches.push(cell)
    if ((i & 2047) === 2047) {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if (now - sliceStart >= chunkBudgetMs) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        if (isCancelled()) return null
        sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
      }
    }
  }
  return isCancelled() ? null : matches
}

/**
 * Builds an O(1) lookup key set for table cell highlighting.
 */
export function buildSearchMatchKeySet(matches: ReadonlyArray<{ row: number; col: string }>): Set<string> {
  const set = new Set<string>()
  for (let i = 0; i < matches.length; i += 1) {
    set.add(`${matches[i].row}:${matches[i].col}`)
  }
  return set
}
