import { VerticalAlign, type ICellData, type IWorkbookData, type IWorksheetData } from '@univerjs/core'
import type { ColumnDef, Row, Sheet } from '@/types'
import { columnIndexToLetter } from './spreadsheet'

/**
 * Univer renders cell content bottom-aligned by default, and its inline cell
 * editor inherits the same fallback. Pinning the worksheet default style to
 * middle vertical alignment keeps cell text and the inline editor visually
 * consistent (the editor previously looked misaligned because it does not read
 * the worksheet default style the same way the cell renderer does).
 *
 * A default alignment explicitly configured by the user is preserved.
 */
export function ensureWorksheetVerticalAlign<T extends Partial<IWorksheetData>>(worksheet: T): T {
  const current = worksheet.defaultStyle
  if (typeof current === 'string') return worksheet
  if (current && typeof current === 'object' && (current as Record<string, unknown>).vt !== undefined) {
    return worksheet
  }

  return {
    ...worksheet,
    defaultStyle: {
      ...(current && typeof current === 'object' ? (current as Record<string, unknown>) : {}),
      vt: VerticalAlign.MIDDLE,
    },
  }
}

function normalizeRowsForUniver(rows: Row[]): Row[] {
  const normalized = rows
    .filter((row) => Number.isInteger(row.row_index) && row.row_index >= 0)
    .sort((left, right) => left.row_index - right.row_index || left.id - right.id)

  const deduped: Row[] = []
  for (const row of normalized) {
    const last = deduped[deduped.length - 1]
    if (last && last.row_index === row.row_index) {
      deduped[deduped.length - 1] = row
      continue
    }
    deduped.push(row)
  }

  return deduped
}

function getHeaderColumns(sheet: Sheet, rows: Row[]): ColumnDef[] {
  if (sheet.columns && Array.isArray(sheet.columns) && sheet.columns.length > 0) {
    return sheet.columns
  }

  const keySet = new Set<string>()
  rows.forEach((row) => {
    Object.keys(row.data || {}).forEach((key) => keySet.add(key))
  })

  return Array.from(keySet).map((key, index) => ({
    key,
    name: columnIndexToLetter(index),
    type: 'text',
    width: 140,
  }))
}

function normalizeBackendCell(raw: unknown): ICellData | null {
  if (raw == null || raw === '') return null

  if (typeof raw === 'string') {
    if (raw.startsWith('=')) {
      return { f: raw }
    }

    return { v: raw }
  }

  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return { v: raw }
  }

  if (typeof raw === 'object') {
    const data = raw as Record<string, unknown>
    const explicitFormula = typeof data.formula === 'string' ? data.formula : undefined
    const value = data.value

    if (explicitFormula) {
      return { f: normalizeUniverFormula(explicitFormula) }
    }

    if (typeof value === 'string' && value.startsWith('=')) {
      return { f: value }
    }

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return { v: value }
    }
  }

  return null
}

export function normalizeUniverFormula(formula: string) {
  const trimmed = formula.trim()
  if (!trimmed || trimmed.startsWith('=')) return trimmed
  return `=${trimmed}`
}

const numberFormatPatternCache = new Map<string, string>()
const MAX_NUMBER_FORMAT_CACHE = 512

export function normalizeUniverNumberFormatPattern(pattern: string) {
  const source = pattern.trim()
  if (!source) return ''

  const cached = numberFormatPatternCache.get(source)
  if (cached !== undefined) return cached

  let normalized = ''
  let inQuote = false
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index]
    if (current === '"') {
      inQuote = !inQuote
      normalized += current
      continue
    }
    if (inQuote) {
      normalized += current
      continue
    }
    if (current === '_' || current === '*') {
      if (index + 1 < source.length) index += 1
      continue
    }
    if (current === '\\' && index + 1 < source.length && ['(', ')', '-', '+', ' ', '_', '*'].includes(source[index + 1])) {
      normalized += source[index + 1]
      index += 1
      continue
    }
    normalized += current
  }

  const result = normalized
    .replace(/\[\$([^\]-]*)(?:-[^\]]+)?\]/g, (_token, symbol: string) => symbol.trim() ? `"${symbol.trim()}"` : '')
    .trim()

  if (numberFormatPatternCache.size >= MAX_NUMBER_FORMAT_CACHE) {
    const oldest = numberFormatPatternCache.keys().next().value
    if (oldest !== undefined) numberFormatPatternCache.delete(oldest)
  }
  numberFormatPatternCache.set(source, result)
  return result
}

export function normalizeUniverStyleMap(styles: Record<string, unknown> | undefined) {
  if (!styles) return {}
  const normalized: Record<string, unknown> = {}
  for (const key in styles) {
    if (!Object.prototype.hasOwnProperty.call(styles, key)) continue
    const rawStyle = styles[key]
    if (!rawStyle || typeof rawStyle !== 'object') {
      normalized[key] = rawStyle
      continue
    }
    const style = { ...(rawStyle as Record<string, unknown>) }
    const numberFormat = style.n
    if (numberFormat && typeof numberFormat === 'object') {
      const pattern = String((numberFormat as Record<string, unknown>).pattern || '')
      style.n = {
        ...(numberFormat as Record<string, unknown>),
        pattern: normalizeUniverNumberFormatPattern(pattern),
      }
    }
    normalized[key] = style
  }
  return normalized
}

function columnDefaultNumberFormat(column: ColumnDef) {
  switch (column.type) {
    case 'currency':
      return `${column.currencyCode === 'USD' ? '$' : column.currencyCode === 'EUR' ? '€' : column.currencyCode === 'GBP' ? '£' : '¥'}#,##0.00;-${column.currencyCode === 'USD' ? '$' : column.currencyCode === 'EUR' ? '€' : column.currencyCode === 'GBP' ? '£' : '¥'}#,##0.00`
    case 'date':
      return 'yyyy-MM-dd'
    case 'percentage':
      return '0.00%'
    default:
      return ''
  }
}

export function buildUniverWorkbookData(
  workbookId: string | number,
  sheet: Sheet,
  rows: Row[],
  locale: IWorkbookData['locale']
): IWorkbookData {
  const normalizedRows = normalizeRowsForUniver(rows)
  const columns = getHeaderColumns(sheet, normalizedRows)
  const sheetKey = `sheet-${sheet.id}`
  const columnCount = Math.max(columns.length, 26)
  const maxRowIndex = normalizedRows.reduce((max, row) => Math.max(max, row.row_index), -1)
  const rowCount = Math.max(maxRowIndex + 25, 200)

  const cellData: Record<number, Record<number, ICellData>> = {
    0: {},
  }

  columns.forEach((column, index) => {
    cellData[0][index] = { v: column.name || columnIndexToLetter(index) }
  })

  normalizedRows.forEach((row) => {
    const targetRow = row.row_index + 1
    cellData[targetRow] = cellData[targetRow] || {}

    columns.forEach((column, colIndex) => {
      const normalized = normalizeBackendCell(row.data?.[column.key])
      if (normalized) {
        cellData[targetRow][colIndex] = normalized
      }
    })
  })

  const worksheetData: Partial<IWorksheetData> = ensureWorksheetVerticalAlign({
    id: sheetKey,
    name: sheet.name || 'Sheet1',
    tabColor: '',
    hidden: 0,
    freeze: {
      xSplit: 0,
      ySplit: 1,
      startRow: 1,
      startColumn: 0,
    },
    rowCount,
    columnCount,
    zoomRatio: 1,
    scrollTop: 0,
    scrollLeft: 0,
    defaultColumnWidth: 140,
    defaultRowHeight: 28,
    mergeData: [],
    cellData,
    rowData: {},
    columnData: columns.reduce<NonNullable<IWorksheetData['columnData']>>((acc, column, index) => {
      const numberFormat = columnDefaultNumberFormat(column)
      acc[index] = {
        w: column.width || 140,
        ...(numberFormat ? { s: { n: { pattern: numberFormat } } } : {}),
      }
      return acc
    }, {}),
    rowHeader: { width: 46 },
    columnHeader: { height: 30 },
    showGridlines: 1,
    rightToLeft: 0,
  })

  return {
    id: `workbook-${workbookId}-sheet-${sheet.id}`,
    name: sheet.name || 'Workbook',
    appVersion: '0.5.0',
    locale,
    styles: {},
    sheetOrder: [sheetKey],
    sheets: {
      [sheetKey]: worksheetData,
    },
  }
}

function getCellDisplayValue(cell: Record<string, unknown> | undefined): string {
  if (!cell) return ''
  if (typeof cell.f === 'string' && cell.f.trim()) return cell.f

  const value = cell.v
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }

  return ''
}

function hasWorksheetCellState(cell: Record<string, unknown> | undefined): boolean {
  if (!cell) return false
  if (getCellDisplayValue(cell).trim()) return true
  return cell.s !== undefined
}

function inferColumnTypeFromStyle(
  column: ColumnDef | undefined,
  cell: Record<string, unknown> | undefined,
  styles?: Record<string, unknown>,
  defaultStyle?: unknown
): ColumnDef['type'] | undefined {
  const rawStyle = cell?.s ?? defaultStyle
  const resolvedStyle = typeof rawStyle === 'string' && styles?.[rawStyle] && typeof styles[rawStyle] === 'object'
    ? styles[rawStyle] as Record<string, unknown>
    : rawStyle && typeof rawStyle === 'object'
      ? rawStyle as Record<string, unknown>
      : null
  if (!resolvedStyle) return column?.type

  const pattern = resolvedStyle.n && typeof resolvedStyle.n === 'object'
    ? String((resolvedStyle.n as Record<string, unknown>).pattern || '').toLowerCase()
    : ''

  if (!pattern) return column?.type
  if (pattern.includes('yy') || pattern.includes('yyyy') || pattern.includes('mm') || pattern.includes('dd') || pattern.includes('hh') || pattern.includes('am/pm')) {
    return 'date'
  }
  if (pattern.includes('%')) {
    return 'percentage'
  }
  if (/[$¥€£]/.test(pattern) || pattern.includes('[$')) {
    return 'currency'
  }
  if (pattern.includes('#') || pattern.includes('0')) {
    return column?.type === 'formula' ? 'formula' : 'number'
  }

  return column?.type
}

function isAutoGeneratedColumn(column: ColumnDef | undefined, index: number): boolean {
  if (!column) return true

  return column.key === `col_${index + 1}` &&
    (column.name || columnIndexToLetter(index)) === columnIndexToLetter(index) &&
    (column.type || 'text') === 'text' &&
    (column.width ?? 140) === 140 &&
    !column.currencyCode &&
    !column.currencySource &&
    !column.options?.length &&
    !column.formula &&
    !column.required &&
    !column.validation
}

export function deriveColumnsFromUniverSheet(
  worksheetData: Partial<IWorksheetData>,
  fallbackColumns: ColumnDef[],
  styles?: Record<string, unknown>
): ColumnDef[] {
  const cellData = (worksheetData.cellData || {}) as Record<number, Record<number, Record<string, unknown> | undefined>>
  const columnData = (worksheetData.columnData || {}) as Record<number, { w?: number; s?: unknown } | undefined>
  const defaultColumnWidth = worksheetData.defaultColumnWidth || 140
  let maxMeaningfulIndex = -1

  fallbackColumns.forEach((column, index) => {
    if (!isAutoGeneratedColumn(column, index)) {
      maxMeaningfulIndex = Math.max(maxMeaningfulIndex, index)
    }
  })

  const cellDataMap = cellData as Record<string, Record<string, Record<string, unknown> | undefined> | undefined>
  for (const rowKey in cellDataMap) {
    const row = cellDataMap[rowKey]
    if (!row) continue
    for (const colKey in row) {
      const index = Number(colKey)
      if (index <= maxMeaningfulIndex || !Number.isInteger(index) || index < 0) continue
      if (hasWorksheetCellState(row[colKey])) {
        maxMeaningfulIndex = index
      }
    }
  }

  const columnDataMap = columnData as Record<string, { w?: number; s?: unknown } | undefined>
  for (const colKey in columnDataMap) {
    const index = Number(colKey)
    if (index <= maxMeaningfulIndex || !Number.isInteger(index) || index < 0) continue
    const meta = columnDataMap[colKey]
    if (!meta) continue
    if ((meta.w && meta.w !== defaultColumnWidth) || meta.s !== undefined) {
      maxMeaningfulIndex = index
    }
  }

  const columnCount = Math.max(maxMeaningfulIndex + 1, 1)

  return Array.from({ length: columnCount }, (_, index) => {
    const existing = fallbackColumns[index]
    const rowZero = cellData[0] || {}
    const rowZeroCell = rowZero[index] as Record<string, unknown> | undefined
    const rowZeroValue = getCellDisplayValue(rowZeroCell)

    return {
      ...(existing || {}),
      key: existing?.key || `col_${index + 1}`,
      name: existing?.name || rowZeroValue || columnIndexToLetter(index),
      type: inferColumnTypeFromStyle(existing, rowZeroCell, styles, columnData[index]?.s) || existing?.type || 'text',
      width:
        columnData[index]?.w ||
        existing?.width ||
        140,
    }
  })
}
