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
): Promise<SearchableSheetCell[] | null> {
  const needle = rawQuery.trim().toLocaleLowerCase()
  if (!needle) return []
  if (cells.length <= 20000) {
    const matches: SearchableSheetCell[] = []
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i]
      if (matchesSearchNeedle(cell, needle, exact)) matches.push(cell)
    }
    return matches
  }

  const matches: SearchableSheetCell[] = []
  let sliceStart = typeof performance !== 'undefined' ? performance.now() : Date.now()
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i]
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
