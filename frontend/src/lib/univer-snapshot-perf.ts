import type { IWorksheetData } from '@univerjs/core'
import type { CellUpdate, ColumnDef } from '@/types'

type CustomRangeLike = {
  rangeType?: unknown
  startIndex?: unknown
  endIndex?: unknown
  properties?: {
    url?: unknown
    tooltip?: unknown
  } | null
}

type CellLike = {
  f?: unknown
  v?: unknown
  t?: unknown
  si?: unknown
  s?: unknown
  p?: {
    body?: {
      dataStream?: unknown
      customRanges?: unknown
    } | null
  } | null
}

const HYPERLINK_FORMULA_URL_RE = /^=\s*HYPERLINK\(\s*"([^"]+)"/i

/**
 * Extracts display text from a Univer rich-text cell without allocating
 * intermediate regex-replaced strings for single-line URL cells.
 */
export function extractCellRichTextDisplay(cell: unknown): string {
  if (!cell || typeof cell !== 'object') return ''
  const dataStream = (cell as CellLike).p?.body?.dataStream
  if (typeof dataStream !== 'string' || !dataStream) return ''

  let end = dataStream.length
  if (end >= 2 && dataStream.charCodeAt(end - 2) === 13 && dataStream.charCodeAt(end - 1) === 10) {
    end -= 2
  } else if (end >= 1 && dataStream.charCodeAt(end - 1) === 13) {
    end -= 1
  }
  const trimmed = end === dataStream.length ? dataStream : dataStream.slice(0, end)
  return trimmed.indexOf('\r') === -1 ? trimmed : trimmed.replace(/\r/g, '\n')
}

export function extractCellHyperlinkUrl(cell: unknown): string {
  if (!cell || typeof cell !== 'object') return ''
  const data = cell as CellLike
  const customRanges = data.p?.body?.customRanges
  if (Array.isArray(customRanges)) {
    for (let i = 0; i < customRanges.length; i += 1) {
      const item = customRanges[i]
      if (!item || typeof item !== 'object') continue
      const range = item as CustomRangeLike
      const rt = range.rangeType
      if (rt !== 0 && rt !== 'HYPERLINK' && rt !== 'hyperlink') continue
      const rawUrl = range.properties?.url
      if (typeof rawUrl === 'string') {
        const url = rawUrl.trim()
        if (url) return url
      }
    }
  }
  if (typeof data.f === 'string') {
    const f = data.f
    // Fast skip before invoking regex on ordinary non-HYPERLINK formulas.
    if (f.length >= 12 && (f.includes('HYPERLINK') || f.includes('hyperlink') || f.includes('Hyperlink'))) {
      const match = HYPERLINK_FORMULA_URL_RE.exec(f.trim())
      if (match?.[1]) return match[1].trim()
    }
  }
  return ''
}

function isSameCustomRange(left: CustomRangeLike, right: CustomRangeLike): boolean {
  if (left === right) return true
  if ((left.rangeType ?? '') !== (right.rangeType ?? '')) return false
  if ((left.startIndex ?? '') !== (right.startIndex ?? '')) return false
  if ((left.endIndex ?? '') !== (right.endIndex ?? '')) return false
  const lUrl = typeof left.properties?.url === 'string' ? left.properties.url : ''
  const rUrl = typeof right.properties?.url === 'string' ? right.properties.url : ''
  if (lUrl !== rUrl) return false
  const lTip = typeof left.properties?.tooltip === 'string' ? left.properties.tooltip : ''
  const rTip = typeof right.properties?.tooltip === 'string' ? right.properties.tooltip : ''
  return lTip === rTip
}

/**
 * Zero-allocation rich-text comparator used by cell diffing. Avoids building
 * `.map().filter().join()` signature strings for thousands of unchanged URL cells.
 */
function isSameRichTextBody(left: CellLike | null, right: CellLike | null): boolean {
  const leftBody = left?.p?.body
  const rightBody = right?.p?.body
  if (leftBody === rightBody) return true

  const leftStream = leftBody && typeof leftBody === 'object' && typeof leftBody.dataStream === 'string' ? leftBody.dataStream : ''
  const rightStream = rightBody && typeof rightBody === 'object' && typeof rightBody.dataStream === 'string' ? rightBody.dataStream : ''
  if (leftStream !== rightStream) return false

  const leftRanges = leftBody && typeof leftBody === 'object' && Array.isArray(leftBody.customRanges) ? leftBody.customRanges : null
  const rightRanges = rightBody && typeof rightBody === 'object' && Array.isArray(rightBody.customRanges) ? rightBody.customRanges : null
  if (leftRanges === rightRanges) return true

  const leftLen = leftRanges ? leftRanges.length : 0
  const rightLen = rightRanges ? rightRanges.length : 0
  if (leftLen === 0 && rightLen === 0) return true

  // Walk non-null object entries in lockstep to match getRichTextSignature semantics
  // without allocating filtered intermediate arrays.
  let li = 0
  let ri = 0
  while (li < leftLen || ri < rightLen) {
    while (li < leftLen && (!leftRanges![li] || typeof leftRanges![li] !== 'object')) li += 1
    while (ri < rightLen && (!rightRanges![ri] || typeof rightRanges![ri] !== 'object')) ri += 1
    const hasL = li < leftLen
    const hasR = ri < rightLen
    if (hasL !== hasR) return false
    if (!hasL) break
    if (!isSameCustomRange(leftRanges![li] as CustomRangeLike, rightRanges![ri] as CustomRangeLike)) {
      return false
    }
    li += 1
    ri += 1
  }
  return true
}

export function getPatchCellValue(cell: unknown): unknown {
  if (!cell || typeof cell !== 'object') return ''
  const data = cell as CellLike
  if (typeof data.f === 'string' && data.f.trim()) return data.f
  if (typeof data.v === 'number' || typeof data.v === 'boolean') return data.v
  if (typeof data.v === 'string' && data.v.length > 0) return data.v
  const richText = extractCellRichTextDisplay(data)
  if (richText) return richText
  if (typeof data.v === 'string') return data.v
  return ''
}

export function isSamePatchCell(left: unknown, right: unknown): boolean {
  if (left === right) return true
  const leftObj = left && typeof left === 'object' ? (left as CellLike) : null
  const rightObj = right && typeof right === 'object' ? (right as CellLike) : null
  const leftFormula = leftObj && typeof leftObj.f === 'string' && leftObj.f.trim() ? leftObj.f : ''
  const rightFormula = rightObj && typeof rightObj.f === 'string' && rightObj.f.trim() ? rightObj.f : ''
  if (leftFormula !== rightFormula) return false

  const leftVal = leftObj && (typeof leftObj.v === 'string' || typeof leftObj.v === 'number' || typeof leftObj.v === 'boolean') ? leftObj.v : ''
  const rightVal = rightObj && (typeof rightObj.v === 'string' || typeof rightObj.v === 'number' || typeof rightObj.v === 'boolean') ? rightObj.v : ''
  if (leftVal !== rightVal) return false

  const leftP = leftObj?.p ?? null
  const rightP = rightObj?.p ?? null
  if (leftP === rightP) return true
  return isSameRichTextBody(leftObj, rightObj)
}

/**
 * Computes cell-level diffs between two worksheet snapshots without allocating
 * intermediate coordinate-key Sets, Object.keys arrays, or JSON-stringifying every cell.
 */
export function diffRealtimeCellChanges(
  sheetId: number,
  previousSheet: Partial<IWorksheetData> | undefined,
  nextSheet: Partial<IWorksheetData>,
  columns: ColumnDef[]
): CellUpdate[] {
  const prevData = previousSheet?.cellData as Record<string, Record<string, unknown> | undefined> | undefined
  const nextData = nextSheet.cellData as Record<string, Record<string, unknown> | undefined> | undefined
  if (!prevData && !nextData) return []
  if (prevData === nextData) return []

  const changes: CellUpdate[] = []
  const columnKeys = columns.map((column) => column.key)

  if (prevData) {
    for (const rowKey in prevData) {
      if (!Object.prototype.hasOwnProperty.call(prevData, rowKey)) continue
      const worksheetRow = Number(rowKey)
      if (!Number.isInteger(worksheetRow) || worksheetRow <= 0) continue
      const prevRow = prevData[rowKey]
      if (!prevRow || typeof prevRow !== 'object') continue
      const nextRow = nextData?.[rowKey]
      if (prevRow === nextRow) continue

      for (const colKey in prevRow) {
        if (!Object.prototype.hasOwnProperty.call(prevRow, colKey)) continue
        const columnIndex = Number(colKey)
        const key = Number.isInteger(columnIndex) && columnIndex >= 0 ? columnKeys[columnIndex] : ''
        if (!key) continue
        const prevCell = prevRow[colKey]
        const nextCell = nextRow?.[colKey]
        if (isSamePatchCell(prevCell, nextCell)) continue
        changes.push({
          sheet_id: sheetId,
          row: worksheetRow - 1,
          col: key,
          value: getPatchCellValue(nextCell) ?? '',
        })
      }
    }
  }

  if (nextData) {
    for (const rowKey in nextData) {
      if (!Object.prototype.hasOwnProperty.call(nextData, rowKey)) continue
      const worksheetRow = Number(rowKey)
      if (!Number.isInteger(worksheetRow) || worksheetRow <= 0) continue
      const nextRow = nextData[rowKey]
      if (!nextRow || typeof nextRow !== 'object') continue
      const prevRow = prevData?.[rowKey]
      if (prevRow === nextRow) continue

      for (const colKey in nextRow) {
        if (!Object.prototype.hasOwnProperty.call(nextRow, colKey)) continue
        if (prevRow && Object.prototype.hasOwnProperty.call(prevRow, colKey)) continue
        const columnIndex = Number(colKey)
        const key = Number.isInteger(columnIndex) && columnIndex >= 0 ? columnKeys[columnIndex] : ''
        if (!key) continue
        const nextCell = nextRow[colKey]
        if (isSamePatchCell(undefined, nextCell)) continue
        changes.push({
          sheet_id: sheetId,
          row: worksheetRow - 1,
          col: key,
          value: getPatchCellValue(nextCell) ?? '',
        })
      }
    }
  }

  return changes
}

/**
 * Fast plain-JSON recursive clone for Univer worksheet snapshots.
 * Avoids `structuredClone` C++ serialization overhead on tens of thousands of
 * small cell / rich-text AST objects while preserving full mutation isolation.
 */
export function cloneWorksheetSnapshotFast<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    const len = value.length
    const out = new Array(len)
    for (let i = 0; i < len; i += 1) {
      const item = value[i]
      out[i] = item !== null && typeof item === 'object' ? cloneWorksheetSnapshotFast(item) : item
    }
    return out as unknown as T
  }
  const src = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key in src) {
    if (!Object.prototype.hasOwnProperty.call(src, key)) continue
    const v = src[key]
    out[key] = v !== null && typeof v === 'object' ? cloneWorksheetSnapshotFast(v) : v
  }
  return out as T
}

/**
 * Copy-on-write patch of realtime cell updates onto a baseline worksheet
 * snapshot in O(changes) instead of cloning all 5,000+ untouched rows on every
 * collaborator WebSocket message or save response.
 */
export function applyCellChangesCopyOnWrite(
  sheetData: Partial<IWorksheetData> | null | undefined,
  changes: ReadonlyArray<{ row: number; col: string; value: unknown }>,
  columns: ReadonlyArray<Pick<ColumnDef, 'key'>>
): Partial<IWorksheetData> {
  const base = sheetData || {}
  if (changes.length === 0) return base

  const colIndexByKey = new Map<string, number>()
  for (let i = 0; i < columns.length; i += 1) {
    colIndexByKey.set(columns[i].key, i)
  }

  const prevCellData = (base.cellData || {}) as Record<string, Record<string, unknown> | undefined>
  let nextCellData: Record<string, Record<string, unknown> | undefined> | null = null
  const clonedRows = new Set<string>()

  for (let i = 0; i < changes.length; i += 1) {
    const change = changes[i]
    const columnIndex = colIndexByKey.get(change.col)
    if (columnIndex === undefined || change.row < 0) continue

    if (!nextCellData) {
      nextCellData = { ...prevCellData }
    }
    const rowKey = String(change.row + 1)
    if (!clonedRows.has(rowKey)) {
      const existingRow = nextCellData[rowKey]
      nextCellData[rowKey] = existingRow && typeof existingRow === 'object' ? { ...existingRow } : {}
      clonedRows.add(rowKey)
    }
    const val = change.value
    nextCellData[rowKey]![String(columnIndex)] =
      typeof val === 'string' && val.startsWith('=') ? { f: val } : { v: val ?? '' }
  }

  if (!nextCellData) return base
  return {
    ...base,
    cellData: nextCellData as IWorksheetData['cellData'],
  }
}

/**
 * Single-pass in-place normalizer for freshly loaded worksheet snapshots:
 * fills missing numeric/boolean cell types (`t`), ensures formulas start with
 * `=`, and normalizes inline cell number-format patterns without allocating
 * `Object.values()` arrays per row.
 */
export function normalizeWorksheetSnapshotInPlace(
  snapshot: Partial<IWorksheetData>,
  normalizePattern: (pattern: string) => string
): Partial<IWorksheetData> {
  const cellData = snapshot.cellData as Record<string, Record<string, CellLike | null | undefined> | undefined> | undefined
  if (!cellData) return snapshot

  for (const rowKey in cellData) {
    if (!Object.prototype.hasOwnProperty.call(cellData, rowKey)) continue
    const row = cellData[rowKey]
    if (!row || typeof row !== 'object') continue

    for (const colKey in row) {
      if (!Object.prototype.hasOwnProperty.call(row, colKey)) continue
      const cell = row[colKey]
      if (!cell || typeof cell !== 'object') continue

      if (typeof cell.f === 'string' && cell.f.length > 0) {
        const trimmed = cell.f.trim()
        if (trimmed && trimmed.charCodeAt(0) !== 61 /* '=' */) {
          cell.f = `=${trimmed}`
        }
      } else if (cell.t == null && !cell.si) {
        if (typeof cell.v === 'number') cell.t = 2
        else if (typeof cell.v === 'boolean') cell.t = 3
      }

      if (cell.s && typeof cell.s === 'object') {
        const style = cell.s as Record<string, unknown>
        if (style.n && typeof style.n === 'object') {
          const numfmt = style.n as Record<string, unknown>
          const raw = String(numfmt.pattern || '')
          if (raw) {
            numfmt.pattern = normalizePattern(raw)
          }
        }
      }
    }
  }
  return snapshot
}

/**
 * Recursive deep equality with early-exit identity checks, avoiding huge
 * JSON.stringify buffers and Object.keys array allocations when comparing large
 * worksheet snapshots.
 */
export function deepEqualSnapshotValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (left == null || right == null) return left === right
  if (typeof left !== typeof right) return false
  if (typeof left !== 'object') return false

  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false
    for (let index = 0; index < left.length; index += 1) {
      if (!deepEqualSnapshotValue(left[index], right[index])) return false
    }
    return true
  }
  if (Array.isArray(right)) return false

  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>

  let leftDefined = 0
  for (const key in leftRecord) {
    if (!Object.prototype.hasOwnProperty.call(leftRecord, key)) continue
    const lv = leftRecord[key]
    if (lv === undefined) continue
    leftDefined += 1
    if (!deepEqualSnapshotValue(lv, rightRecord[key])) return false
  }

  let rightDefined = 0
  for (const key in rightRecord) {
    if (!Object.prototype.hasOwnProperty.call(rightRecord, key)) continue
    if (rightRecord[key] !== undefined) rightDefined += 1
  }

  return leftDefined === rightDefined
}

/** Quick zero-allocation check so sheets without shared formula markers skip full matrix scans on save. */
export function hasSharedFormulaMembers(cellData: unknown): boolean {
  if (!cellData || typeof cellData !== 'object') return false
  const rows = cellData as Record<string, Record<string, CellLike> | undefined>
  for (const rowKey in rows) {
    if (!Object.prototype.hasOwnProperty.call(rows, rowKey)) continue
    const row = rows[rowKey]
    if (!row || typeof row !== 'object') continue
    for (const colKey in row) {
      if (!Object.prototype.hasOwnProperty.call(row, colKey)) continue
      const cell = row[colKey]
      if (!cell || typeof cell !== 'object') continue
      if (cell.si !== undefined && cell.si !== null && !(typeof cell.f === 'string' && cell.f.length > 0)) {
        return true
      }
    }
  }
  return false
}
