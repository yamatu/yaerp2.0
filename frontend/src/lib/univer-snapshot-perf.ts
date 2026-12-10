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
  si?: unknown
  p?: {
    body?: {
      dataStream?: unknown
      customRanges?: unknown
    } | null
  } | null
}

const HYPERLINK_FORMULA_URL_RE = /^=\s*HYPERLINK\(\s*"([^"]+)"/i

export function extractCellRichTextDisplay(cell: unknown): string {
  if (!cell || typeof cell !== 'object') return ''
  const dataStream = (cell as CellLike).p?.body?.dataStream
  if (typeof dataStream !== 'string' || !dataStream) return ''
  return dataStream.replace(/\r\n$/, '').replace(/\r$/, '').replace(/\r/g, '\n')
}

export function extractCellHyperlinkUrl(cell: unknown): string {
  if (!cell || typeof cell !== 'object') return ''
  const data = cell as CellLike
  const customRanges = data.p?.body?.customRanges
  if (Array.isArray(customRanges)) {
    for (const item of customRanges) {
      if (!item || typeof item !== 'object') continue
      const range = item as CustomRangeLike
      const isLink = range.rangeType === 0 || range.rangeType === 'HYPERLINK' || range.rangeType === 'hyperlink'
      const url = typeof range.properties?.url === 'string' ? range.properties.url.trim() : ''
      if (isLink && url) return url
    }
  }
  if (typeof data.f === 'string') {
    const match = HYPERLINK_FORMULA_URL_RE.exec(data.f.trim())
    if (match?.[1]) return match[1].trim()
  }
  return ''
}

function getRichTextSignature(cell: CellLike | null): string {
  const body = cell?.p?.body
  if (!body || typeof body !== 'object') return ''
  const dataStream = typeof body.dataStream === 'string' ? body.dataStream : ''
  const customRanges = Array.isArray(body.customRanges) ? body.customRanges : []
  if (!dataStream && customRanges.length === 0) return ''
  const rangesSig = customRanges
    .map((item) => {
      if (!item || typeof item !== 'object') return ''
      const range = item as CustomRangeLike
      const rt = range.rangeType ?? ''
      const st = range.startIndex ?? ''
      const ed = range.endIndex ?? ''
      const url = typeof range.properties?.url === 'string' ? range.properties.url : ''
      const tooltip = typeof range.properties?.tooltip === 'string' ? range.properties.tooltip : ''
      return `${rt}:${st}:${ed}:${url}:${tooltip}`
    })
    .filter(Boolean)
    .join('|')
  return `${dataStream}\u0000${rangesSig}`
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
  return getRichTextSignature(leftObj) === getRichTextSignature(rightObj)
}

/**
 * Computes cell-level diffs between two worksheet snapshots without allocating
 * intermediate coordinate-key Sets or JSON-stringifying every cell.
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

  const changes: CellUpdate[] = []
  const columnKeys = columns.map((column) => column.key)

  if (prevData) {
    for (const rowKey of Object.keys(prevData)) {
      const worksheetRow = Number(rowKey)
      if (!Number.isInteger(worksheetRow) || worksheetRow <= 0) continue
      const prevRow = prevData[rowKey]
      if (!prevRow || typeof prevRow !== 'object') continue
      const nextRow = nextData?.[rowKey]

      for (const colKey of Object.keys(prevRow)) {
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
    for (const rowKey of Object.keys(nextData)) {
      const worksheetRow = Number(rowKey)
      if (!Number.isInteger(worksheetRow) || worksheetRow <= 0) continue
      const nextRow = nextData[rowKey]
      if (!nextRow || typeof nextRow !== 'object') continue
      const prevRow = prevData?.[rowKey]

      for (const colKey of Object.keys(nextRow)) {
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
 * Recursive deep equality with early-exit identity checks, avoiding huge
 * JSON.stringify buffers when comparing large worksheet snapshots.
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
  const leftKeys = Object.keys(leftRecord)
  const rightKeys = Object.keys(rightRecord)

  let leftDefined = 0
  for (let index = 0; index < leftKeys.length; index += 1) {
    const key = leftKeys[index]
    const lv = leftRecord[key]
    if (lv === undefined) continue
    leftDefined += 1
    if (!deepEqualSnapshotValue(lv, rightRecord[key])) return false
  }

  let rightDefined = 0
  for (let index = 0; index < rightKeys.length; index += 1) {
    if (rightRecord[rightKeys[index]] !== undefined) rightDefined += 1
  }

  return leftDefined === rightDefined
}

/** Quick check so sheets without shared formula markers skip full matrix scans on save. */
export function hasSharedFormulaMembers(cellData: unknown): boolean {
  if (!cellData || typeof cellData !== 'object') return false
  for (const row of Object.values(cellData as Record<string, Record<string, CellLike> | undefined>)) {
    if (!row || typeof row !== 'object') continue
    for (const cell of Object.values(row)) {
      if (!cell || typeof cell !== 'object') continue
      if (cell.si !== undefined && cell.si !== null && !(typeof cell.f === 'string' && cell.f.length > 0)) {
        return true
      }
    }
  }
  return false
}
