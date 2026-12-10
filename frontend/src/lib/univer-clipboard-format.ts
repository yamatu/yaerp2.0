/**
 * Pure helpers for clipboard number-format preservation, leading-`=` cleanup,
 * hyperlink round-tripping, and bounded cross-reload clipboard sidecar storage.
 *
 * Kept free of runtime Univer/DOM imports so it can be unit-tested directly
 * under Node's test runner.
 */

export const CLIPBOARD_CELL_TYPE_STRING = 1
export const CLIPBOARD_CELL_TYPE_NUMBER = 2
export const CLIPBOARD_CELL_TYPE_BOOLEAN = 3

export const CLIPBOARD_SIDECAR_STORAGE_KEY = 'yaerp:sheet-clipboard-meta'
const CLIPBOARD_SIDECAR_MAX_ENTRIES = 6
export const CLIPBOARD_SIDECAR_MAX_CELLS = 2500
const CLIPBOARD_SIDECAR_TTL_MS = 24 * 60 * 60 * 1000

export interface ClipboardSidecarCell {
  v?: string | number | boolean | null
  t?: number
  f?: string | null
  s?: Record<string, unknown> | null
  p?: Record<string, unknown> | null
}

export interface ClipboardSidecarEntry {
  copyId: string
  ts: number
  origin: { row: number; col: number }
  rowCount: number
  colCount: number
  cells: Record<string, ClipboardSidecarCell>
}

export interface ParsedFormattedNumber {
  value: number
  pattern?: string
  hadLeadingEquals: boolean
}

export interface ParsedExternalCellValue {
  v: string | number
  t: number
  pattern?: string
}

const EXCEL_QUOTED_TEXT_RE = /^\s*=\s*"((?:[^"]|"")*)"\s*$/
const CURRENCY_PREFIX_RE = /^(?:(CNY|RMB|USD|EUR|GBP|HKD|JPY)\s*|(US\$|HK\$|CN¥|JP¥|[¥￥$€£])\s*)/i
const STRICT_THOUSANDS_RE = /^\d{1,3}(?:,\d{3})+(?:\.(\d*))?$/
const PLAIN_NUMBER_RE = /^(?:\d+(?:\.(\d*))?|\.\d+)(?:e[-+]?\d+)?$/i
const LEADING_ZERO_INT_RE = /^0\d/
const COPY_ID_ATTR_RE = /data-copy-id="([^\s"]+)"/i
const HYPERLINK_FORMULA_RE = /^=\s*HYPERLINK\(\s*"([^"]+)"/i

export function extractCopyIdFromHtml(html: string): string | null {
  if (!html) return null
  const match = COPY_ID_ATTR_RE.exec(html)
  return match?.[1] ?? null
}

export function isSafeClipboardHyperlinkUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed) return false
  return /^(?:https?:\/\/|mailto:)/i.test(trimmed)
}

export function extractSidecarCellHyperlinkUrl(cell: ClipboardSidecarCell | null | undefined): string {
  if (!cell || typeof cell !== 'object') return ''
  const body = cell.p && typeof cell.p === 'object' ? (cell.p as { body?: { customRanges?: unknown } }).body : undefined
  const customRanges = body?.customRanges
  if (Array.isArray(customRanges)) {
    for (const item of customRanges) {
      if (!item || typeof item !== 'object') continue
      const range = item as { rangeType?: unknown; properties?: { url?: unknown } | null }
      const isLink = range.rangeType === 0 || range.rangeType === 'HYPERLINK' || range.rangeType === 'hyperlink'
      const url = typeof range.properties?.url === 'string' ? range.properties.url.trim() : ''
      if (isLink && isSafeClipboardHyperlinkUrl(url)) return url
    }
  }
  if (typeof cell.f === 'string') {
    const match = HYPERLINK_FORMULA_RE.exec(cell.f.trim())
    if (match?.[1] && isSafeClipboardHyperlinkUrl(match[1])) return match[1].trim()
  }
  return ''
}

export function generateHyperlinkRangeId(): string {
  return `hl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function buildUniverHyperlinkCellDoc(
  displayText: string,
  url: string,
  tooltip?: string
): Record<string, unknown> {
  const cleanUrl = url.trim()
  const label = displayText.trim() || cleanUrl
  const endIndex = Math.max(0, label.length - 1)
  const properties: Record<string, string> = { url: cleanUrl }
  if (tooltip?.trim()) properties.tooltip = tooltip.trim()
  return {
    id: 'd',
    body: {
      dataStream: `${label}\r\n`,
      textRuns: [],
      paragraphs: [{ startIndex: label.length }],
      sectionBreaks: [{ startIndex: label.length + 1 }],
      customRanges: [
        {
          rangeId: generateHyperlinkRangeId(),
          rangeType: 0,
          startIndex: 0,
          endIndex,
          properties,
        },
      ],
    },
    documentStyle: {},
  }
}

export function cloneRichTextWithFreshHyperlinkIds(doc: Record<string, unknown>): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(doc)) as Record<string, unknown>
  const body = cloned.body as { customRanges?: Array<Record<string, unknown>> } | undefined
  if (Array.isArray(body?.customRanges)) {
    body.customRanges = body.customRanges.map((range) => {
      if (!range || typeof range !== 'object') return range
      const isLink = range.rangeType === 0 || range.rangeType === 'HYPERLINK' || range.rangeType === 'hyperlink'
      return isLink ? { ...range, rangeId: generateHyperlinkRangeId() } : range
    })
  }
  return cloned
}

/**
 * Unwraps Excel's CSV/text leading-zero escape syntax such as `="00123"`.
 * Returns null for empty `=""` or non-matching strings.
 */
export function unwrapExcelQuotedTextFormula(raw: string): string | null {
  const match = EXCEL_QUOTED_TEXT_RE.exec(raw)
  if (!match) return null
  const inner = match[1].replace(/""/g, '"')
  if (!inner) return null
  return inner
}

function currencySymbolForToken(token: string): string {
  const upper = token.trim().toUpperCase()
  if (upper === 'CNY' || upper === 'RMB' || upper === 'CN¥' || token === '￥' || token === '¥') return '¥'
  if (upper === 'USD' || upper === 'US$' || token === '$') return '$'
  if (upper === 'EUR' || token === '€') return '€'
  if (upper === 'GBP' || token === '£') return '£'
  if (upper === 'HKD' || upper === 'HK$') return 'HK$'
  if (upper === 'JPY' || upper === 'JP¥') return '¥'
  return token
}

function decimalPatternSuffix(decimals: number): string {
  if (decimals <= 0) return ''
  return `.${'0'.repeat(Math.min(decimals, 6))}`
}

/**
 * Parses clean numeric strings and formatted numbers (currency, percentages,
 * thousands separators, accounting negatives), optionally stripping a spurious
 * leading `=` (e.g. `=¥1,234.56`, `=12,345.00`, `=45.60%`, `=1234.56`).
 *
 * Strictly rejects real formulas (`=A2*2`, `=SUM(...)`, `=100+200`),
 * leading-zero IDs (`00123`), dates (`2026-12-10`), phone numbers, malformed
 * comma groups (`1,2,3`), and >15-digit identifiers that would lose precision.
 */
export function parseFormattedClipboardNumber(
  raw: string,
  allowLeadingEquals = true
): ParsedFormattedNumber | null {
  let text = raw.trim()
  if (!text) return null

  let hadLeadingEquals = false
  if (text.startsWith('=')) {
    if (!allowLeadingEquals) return null
    hadLeadingEquals = true
    text = text.slice(1).trim()
    if (!text) return null
  }

  // Accounting parentheses: `(1,234.56)`, `($1,234.56)`, `(45.6%)`
  let isNegative = false
  let accountingParens = false
  if (text.startsWith('(') && text.endsWith(')') && text.length > 2) {
    accountingParens = true
    isNegative = true
    text = text.slice(1, -1).trim()
  }

  if (text.startsWith('-')) {
    isNegative = !isNegative
    text = text.slice(1).trim()
  } else if (text.startsWith('+')) {
    text = text.slice(1).trim()
  }

  let currencySymbol = ''
  const currencyMatch = CURRENCY_PREFIX_RE.exec(text)
  if (currencyMatch) {
    currencySymbol = currencySymbolForToken(currencyMatch[1] || currencyMatch[2])
    text = text.slice(currencyMatch[0].length).trim()
    // Support `¥-1,234.56` and `$(1,234.56)`
    if (text.startsWith('(') && text.endsWith(')') && text.length > 2) {
      accountingParens = true
      isNegative = !isNegative
      text = text.slice(1, -1).trim()
    } else if (text.startsWith('-')) {
      isNegative = !isNegative
      text = text.slice(1).trim()
    } else if (text.startsWith('+')) {
      text = text.slice(1).trim()
    }
  }

  let isPercent = false
  if (!currencySymbol && text.endsWith('%')) {
    isPercent = true
    text = text.slice(0, -1).trim()
  }

  if (!text) return null

  const hasCommas = text.includes(',')
  let decimalCount = 0
  let numericText = text

  if (hasCommas) {
    const thousandsMatch = STRICT_THOUSANDS_RE.exec(text)
    if (!thousandsMatch) return null
    decimalCount = thousandsMatch[1]?.length ?? 0
    numericText = text.replace(/,/g, '')
  } else {
    if (LEADING_ZERO_INT_RE.test(text)) return null
    const plainMatch = PLAIN_NUMBER_RE.exec(text)
    if (!plainMatch) return null
    decimalCount = plainMatch[1]?.length ?? 0
  }

  // Avoid silent IEEE-754 precision loss on 16+ digit numeric IDs (card/order numbers).
  const integerPart = numericText.split(/[.eE]/)[0]
  if (!hasCommas && !currencySymbol && !isPercent && integerPart.length > 15) {
    return null
  }

  const parsed = Number(numericText)
  if (!Number.isFinite(parsed)) return null

  let value = isNegative ? -parsed : parsed
  if (isPercent) {
    value = Number((value / 100).toPrecision(12))
  }
  if (Object.is(value, -0)) value = 0

  let pattern: string | undefined
  if (currencySymbol) {
    const numPart = `#,##0${decimalPatternSuffix(decimalCount)}`
    pattern = `${currencySymbol}${numPart}`
  } else if (isPercent) {
    pattern = `0${decimalPatternSuffix(decimalCount)}%`
  } else if (hasCommas || accountingParens) {
    const numPart = `#,##0${decimalPatternSuffix(decimalCount)}`
    pattern = accountingParens ? `${numPart};(${numPart})` : numPart
  }

  return { value, pattern, hadLeadingEquals }
}

/**
 * Converts plain-text clipboard cell content for `粘贴为纯文本（仅值）`:
 * numbers (including formatted currency/thousands/percentages and spurious `=`)
 * become numeric values; leading-zero codes, real formulas, and strings stay text.
 */
export function parsePlainTextClipboardCell(text: string): { v: string | number; t: number } {
  const unwrapped = unwrapExcelQuotedTextFormula(text)
  if (unwrapped !== null) {
    return { v: unwrapped, t: CLIPBOARD_CELL_TYPE_STRING }
  }
  const parsed = parseFormattedClipboardNumber(text, true)
  if (parsed) {
    return { v: parsed.value, t: CLIPBOARD_CELL_TYPE_NUMBER }
  }
  return { v: text, t: CLIPBOARD_CELL_TYPE_STRING }
}

/**
 * Cleans an external HTML/clipboard cell string that Univer parsed as plain text.
 * Returns a replacement cell value/type/format when a spurious leading `=`,
 * Excel `="00123"` escape, or formatted numeric string should be normalized.
 */
export function parseExternalClipboardCell(
  text: string,
  existingPattern?: string
): ParsedExternalCellValue | null {
  const isExplicitTextFormat = existingPattern === '@'
  const unwrapped = unwrapExcelQuotedTextFormula(text)
  if (unwrapped !== null) {
    return { v: unwrapped, t: CLIPBOARD_CELL_TYPE_STRING, pattern: '@' }
  }
  if (isExplicitTextFormat) {
    return { v: text, t: CLIPBOARD_CELL_TYPE_STRING, pattern: '@' }
  }

  const parsed = parseFormattedClipboardNumber(text, true)
  if (!parsed) return null

  return {
    v: parsed.value,
    t: CLIPBOARD_CELL_TYPE_NUMBER,
    pattern: parsed.pattern || existingPattern || undefined,
  }
}

export function shouldRouteSingleCellTextThroughHtmlPaste(text: string): boolean {
  if (!text || /[\t\r\n]/.test(text)) return false
  if (unwrapExcelQuotedTextFormula(text) !== null) return true
  const parsed = parseFormattedClipboardNumber(text, true)
  return Boolean(parsed?.hadLeadingEquals)
}

export function encodeMsoNumberFormat(pattern: string): string {
  if (pattern === '@') return '\\@'
  return pattern.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function decodeInlineMsoNumberFormat(raw: string): string {
  let value = raw.trim()
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1)
  }
  if (value === '\\@' || value === '@') return '@'
  return value.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}

export function buildFormulaClipboardPayloadFromSidecar(entry: ClipboardSidecarEntry): string | undefined {
  const formulas: Array<{ row: number; column: number; f: string }> = []
  Object.entries(entry.cells).forEach(([coord, cell]) => {
    if (typeof cell?.f !== 'string') return
    const trimmed = cell.f.trim()
    if (!trimmed.startsWith('=')) return
    const [rowStr, colStr] = coord.split(':')
    const row = Number(rowStr)
    const column = Number(colStr)
    if (!Number.isInteger(row) || !Number.isInteger(column) || row < 0 || column < 0) return
    formulas.push({ row, column, f: trimmed })
  })
  if (formulas.length === 0) return undefined
  return JSON.stringify({
    rowCount: entry.rowCount,
    columnCount: entry.colCount,
    origin: { row: entry.origin.row, column: entry.origin.col },
    formulas,
  })
}

export function saveClipboardSidecar(entry: ClipboardSidecarEntry): void {
  if (typeof localStorage === 'undefined') return
  if (Object.keys(entry.cells).length > CLIPBOARD_SIDECAR_MAX_CELLS) return
  try {
    const now = Date.now()
    const raw = localStorage.getItem(CLIPBOARD_SIDECAR_STORAGE_KEY)
    const existing: ClipboardSidecarEntry[] = raw ? JSON.parse(raw) : []
    const filtered = (Array.isArray(existing) ? existing : [])
      .filter((item) => item && item.copyId !== entry.copyId && now - Number(item.ts || 0) < CLIPBOARD_SIDECAR_TTL_MS)
      .slice(-(CLIPBOARD_SIDECAR_MAX_ENTRIES - 1))
    filtered.push(entry)
    localStorage.setItem(CLIPBOARD_SIDECAR_STORAGE_KEY, JSON.stringify(filtered))
  } catch {
    // Ignore private-mode or quota errors.
  }
}

export function loadClipboardSidecar(copyId: string): ClipboardSidecarEntry | null {
  if (!copyId || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(CLIPBOARD_SIDECAR_STORAGE_KEY)
    if (!raw) return null
    const list: ClipboardSidecarEntry[] = JSON.parse(raw)
    if (!Array.isArray(list)) return null
    const now = Date.now()
    const found = list.find(
      (item) => item && item.copyId === copyId && now - Number(item.ts || 0) < CLIPBOARD_SIDECAR_TTL_MS
    )
    return found ?? null
  } catch {
    return null
  }
}

/**
 * Enhances copied HTML tables with CSS `mso-number-format` rules and `<a href>`
 * anchors so pasting into Excel/WPS/Google Sheets preserves formats and links.
 */
export function enhanceCopiedHtmlWithFormatsAndLinks(
  html: string,
  cells: Record<string, ClipboardSidecarCell>
): string {
  if (!html || typeof DOMParser === 'undefined' || Object.keys(cells).length === 0) return html
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const table = doc.querySelector('table')
    if (!table) return html

    const patternClassMap = new Map<string, string>()
    const cssRules: string[] = []
    const getPatternClass = (pattern: string) => {
      const existing = patternClassMap.get(pattern)
      if (existing) return existing
      const className = `yaerp-nf-${patternClassMap.size + 1}`
      patternClassMap.set(pattern, className)
      cssRules.push(`.${className}{mso-number-format:"${encodeMsoNumberFormat(pattern)}";}`)
      return className
    }

    const occupied = new Set<string>()
    const rows = Array.from(table.querySelectorAll('tr'))
    let modified = false

    rows.forEach((tr, rowIndex) => {
      let colIndex = 0
      Array.from(tr.children).forEach((child) => {
        if (child.tagName !== 'TD' && child.tagName !== 'TH') return
        while (occupied.has(`${rowIndex}:${colIndex}`)) colIndex += 1
        const rowSpan = Math.max(1, Number(child.getAttribute('rowspan')) || 1)
        const colSpan = Math.max(1, Number(child.getAttribute('colspan')) || 1)
        for (let r = rowIndex; r < rowIndex + rowSpan; r += 1) {
          for (let c = colIndex; c < colIndex + colSpan; c += 1) {
            occupied.add(`${r}:${c}`)
          }
        }

        const meta = cells[`${rowIndex}:${colIndex}`]
        if (meta) {
          const pattern =
            meta.s && typeof meta.s === 'object' && meta.s.n && typeof meta.s.n === 'object'
              ? String((meta.s.n as { pattern?: unknown }).pattern || '').trim()
              : ''
          if (pattern && pattern !== 'General') {
            child.classList.add(getPatternClass(pattern))
            // Univer appends a trailing ASCII space for some currency formats (e.g. `¥1,234.56 `).
            if (child.childElementCount === 0 && typeof child.textContent === 'string') {
              const trimmed = child.textContent.replace(/[ \u00a0]+$/, '')
              if (trimmed !== child.textContent) child.textContent = trimmed
            }
            modified = true
          }

          const url = extractSidecarCellHyperlinkUrl(meta)
          if (url && !child.querySelector('a[href]')) {
            const anchor = doc.createElement('a')
            anchor.setAttribute('href', url)
            anchor.setAttribute('target', '_blank')
            anchor.setAttribute('rel', 'noopener noreferrer')
            while (child.firstChild) anchor.appendChild(child.firstChild)
            if (!anchor.textContent?.trim()) anchor.textContent = url
            child.appendChild(anchor)
            modified = true
          }
        }

        colIndex += colSpan
      })
    })

    if (!modified) return html

    const styleTag = cssRules.length > 0 ? `<style>${cssRules.join('')}</style>` : ''
    const wrapper = doc.querySelector('google-sheets-html-origin')
    if (wrapper) {
      return `${styleTag}<google-sheets-html-origin>${wrapper.innerHTML}</google-sheets-html-origin>`
    }
    return `${styleTag}${table.outerHTML}`
  } catch {
    return html
  }
}

export interface ExternalHtmlCellHint {
  numfmt?: string
  url?: string
  label?: string
}

/**
 * Extracts inline `mso-number-format` (including `@` text format) and `<a href>`
 * links from external HTML tables (Excel/WPS/Google Sheets/Web) that Univer's
 * built-in HtmlToUSMService ignores or drops.
 */
export function extractExternalHtmlCellHints(html: string): Map<string, ExternalHtmlCellHint> {
  const hints = new Map<string, ExternalHtmlCellHint>()
  if (!html || typeof DOMParser === 'undefined') return hints
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html')

    // Collect `<style>` rules with `mso-number-format` (specifically capturing `\@` text format too).
    const styleClassNumfmt = new Map<string, string>()
    doc.querySelectorAll('style').forEach((styleEl) => {
      const css = styleEl.textContent || ''
      const ruleRe = /([^{]+)\{([^}]*)\}/g
      let match: RegExpExecArray | null
      while ((match = ruleRe.exec(css)) !== null) {
        const nfMatch = match[2].match(/mso-number-format\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^;]+)/i)
        if (!nfMatch) continue
        const decoded = decodeInlineMsoNumberFormat(nfMatch[1])
        if (!decoded) continue
        match[1].split(',').forEach((sel) => {
          const clean = sel.trim()
          if (clean) styleClassNumfmt.set(clean, decoded)
        })
      }
    })

    const table = doc.querySelector('table')
    if (!table) return hints

    const occupied = new Set<string>()
    const rows = Array.from(table.querySelectorAll('tr'))

    rows.forEach((tr, rowIndex) => {
      let colIndex = 0
      Array.from(tr.children).forEach((child) => {
        if (child.tagName !== 'TD' && child.tagName !== 'TH') return
        while (occupied.has(`${rowIndex}:${colIndex}`)) colIndex += 1
        const rowSpan = Math.max(1, Number(child.getAttribute('rowspan')) || 1)
        const colSpan = Math.max(1, Number(child.getAttribute('colspan')) || 1)
        for (let r = rowIndex; r < rowIndex + rowSpan; r += 1) {
          for (let c = colIndex; c < colIndex + colSpan; c += 1) {
            occupied.add(`${r}:${c}`)
          }
        }

        const hint: ExternalHtmlCellHint = {}
        const inlineStyle = child.getAttribute('style') || ''
        const inlineNf = inlineStyle.match(/mso-number-format\s*:\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^;]+)/i)
        if (inlineNf) {
          hint.numfmt = decodeInlineMsoNumberFormat(inlineNf[1])
        } else {
          for (const cls of Array.from(child.classList)) {
            const mapped = styleClassNumfmt.get(`.${cls}`)
            if (mapped) {
              hint.numfmt = mapped
              break
            }
          }
          if (!hint.numfmt) {
            const tagMapped = styleClassNumfmt.get(child.tagName.toLowerCase())
            if (tagMapped) hint.numfmt = tagMapped
          }
        }

        const anchor = child.querySelector('a[href]')
        const href = anchor?.getAttribute('href')?.trim() || ''
        if (href && isSafeClipboardHyperlinkUrl(href)) {
          hint.url = href
          hint.label = (anchor?.textContent || child.textContent || '').trim() || href
        }

        if (hint.numfmt || hint.url) {
          hints.set(`${rowIndex}:${colIndex}`, hint)
        }
        colIndex += colSpan
      })
    })
  } catch {
    // Ignore malformed external HTML.
  }
  return hints
}
