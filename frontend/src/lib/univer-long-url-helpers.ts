export interface FastHyperlinkRange {
  rangeId: string
  rangeType: number | string
  startIndex: number
  endIndex: number
  properties?: Record<string, unknown>
}

export interface FastHyperlinkMeta {
  text: string
  customRange: FastHyperlinkRange
  color: string
  underline: boolean
  underlineType?: number
  strikethrough: boolean
  mergedStyle: Record<string, unknown>
}

interface TextRunLike {
  st?: number
  ed?: number
  ts?: Record<string, unknown> | null
}

interface RichTextBodyLike {
  dataStream?: string
  textRuns?: TextRunLike[] | null
  customRanges?: FastHyperlinkRange[] | null
  tables?: unknown[] | null
  customBlocks?: unknown[] | null
  customDecorations?: unknown[] | null
  lists?: unknown[] | null
}

interface RichTextDocLike {
  body?: RichTextBodyLike | null
  drawings?: Record<string, unknown> | null
  drawingsOrder?: string[] | null
}

export interface FastMeasuredLine {
  text: string
  width: number
  height: number
  baseline: number
}

export interface FastWrappedLayout {
  lines: FastMeasuredLine[]
  totalHeight: number
  maxLineWidth: number
}

export interface TextMetricsLike {
  width: number
  fontBoundingBoxAscent: number
  fontBoundingBoxDescent: number
}

export const DEFAULT_HYPERLINK_COLOR = '#274FEE'
export const DEFAULT_CELL_PADDING = { t: 0, b: 2, l: 2, r: 2 }
export const SINGLE_LINE_CLIP_SLACK_PX = 28

const VERTICAL_TOP = 1
const VERTICAL_MIDDLE = 2
const HORIZONTAL_CENTER = 2
const HORIZONTAL_RIGHT = 3
const WRAP_STRATEGY_WRAP = 3

function isUnsupportedInlineTextStyle(ts: Record<string, unknown> | null | undefined): boolean {
  if (!ts || typeof ts !== 'object') return false
  if (ts.va !== undefined && ts.va !== 0) return true
  if (ts.bg !== undefined && ts.bg !== null) return true
  if (ts.bbl !== undefined && ts.bbl !== null) return true
  if (ts.textFill !== undefined && ts.textFill !== null) return true
  if (ts.glow !== undefined && ts.glow !== null) return true
  if (ts.outerShadow !== undefined && ts.outerShadow !== null) return true
  if (ts.ol && typeof ts.ol === 'object' && (ts.ol as { s?: number }).s) return true
  return false
}

function sameSimpleRunStyle(
  left: Record<string, unknown> | null | undefined,
  right: Record<string, unknown> | null | undefined
): boolean {
  const l = left || {}
  const r = right || {}
  const lCl = (l.cl as { rgb?: string } | undefined)?.rgb ?? ''
  const rCl = (r.cl as { rgb?: string } | undefined)?.rgb ?? ''
  const lUl = (l.ul as { s?: number; t?: number } | undefined)?.s ?? -1
  const rUl = (r.ul as { s?: number; t?: number } | undefined)?.s ?? -1
  const lSt = (l.st as { s?: number } | undefined)?.s ?? 0
  const rSt = (r.st as { s?: number } | undefined)?.s ?? 0
  return (
    lCl === rCl &&
    lUl === rUl &&
    lSt === rSt &&
    (l.ff ?? '') === (r.ff ?? '') &&
    (l.fs ?? 0) === (r.fs ?? 0) &&
    (l.bl ?? 0) === (r.bl ?? 0) &&
    (l.it ?? 0) === (r.it ?? 0)
  )
}

function hasOwnKeys(obj: Record<string, unknown>): boolean {
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) return true
  }
  return false
}

function stripTrailingLineEnd(dataStream: string): string {
  let end = dataStream.length
  if (end >= 2 && dataStream.charCodeAt(end - 2) === 13 && dataStream.charCodeAt(end - 1) === 10) {
    end -= 2
  } else if (end >= 1 && dataStream.charCodeAt(end - 1) === 13) {
    end -= 1
  }
  return end === dataStream.length ? dataStream : dataStream.slice(0, end)
}

/**
 * Identifies rich-text cells whose content is a single uniform clickable
 * hyperlink (no embedded images, tables, multiple paragraphs, or mixed inline
 * formatting). These represent virtually all pasted/imported URL cells (such as
 * 277-char Taobao/1688 supplier links) and can be rendered directly on the fast
 * canvas text path without instantiating a heavyweight Docs `DocumentSkeleton`
 * for every visible row.
 */
export function extractSimpleUniformHyperlink(
  cellData: { p?: unknown } | null | undefined,
  style: Record<string, unknown> | null | undefined
): FastHyperlinkMeta | null {
  const doc = cellData?.p as RichTextDocLike | null | undefined
  if (!doc || typeof doc !== 'object') return null
  if (Array.isArray(doc.drawingsOrder) && doc.drawingsOrder.length > 0) return null
  if (doc.drawings && typeof doc.drawings === 'object' && hasOwnKeys(doc.drawings)) return null

  const body = doc.body
  if (!body || typeof body !== 'object') return null
  const dataStream = body.dataStream
  if (typeof dataStream !== 'string' || !dataStream) return null
  if (Array.isArray(body.tables) && body.tables.length > 0) return null
  if (Array.isArray(body.customBlocks) && body.customBlocks.length > 0) return null
  if (Array.isArray(body.customDecorations) && body.customDecorations.length > 0) return null
  if (Array.isArray(body.lists) && body.lists.length > 0) return null

  const customRanges = Array.isArray(body.customRanges) ? body.customRanges : null
  if (!customRanges || customRanges.length !== 1) return null
  const customRange = customRanges[0]
  if (!customRange || typeof customRange !== 'object') return null
  if (customRange.rangeType !== 0 && customRange.rangeType !== 'HYPERLINK') return null
  if (typeof customRange.startIndex !== 'number' || typeof customRange.endIndex !== 'number') return null

  const text = stripTrailingLineEnd(dataStream)
  if (!text || text.indexOf('\r') !== -1 || text.indexOf('\n') !== -1) return null
  if (customRange.startIndex !== 0 || customRange.endIndex < text.length - 1) return null

  const rawRuns = Array.isArray(body.textRuns) ? body.textRuns : null
  let runStyle: Record<string, unknown> | null = null
  if (rawRuns && rawRuns.length > 0) {
    let hasEffectiveRun = false
    let coveredUpTo = 0
    for (let i = 0; i < rawRuns.length; i += 1) {
      const run = rawRuns[i]
      if (!run || typeof run !== 'object') continue
      const st = typeof run.st === 'number' ? run.st : 0
      const ed = typeof run.ed === 'number' ? run.ed : 0
      if (ed <= st || st >= text.length) continue
      if (isUnsupportedInlineTextStyle(run.ts)) return null
      if (!hasEffectiveRun) {
        hasEffectiveRun = true
        runStyle = run.ts ?? null
      } else if (!sameSimpleRunStyle(runStyle, run.ts)) {
        return null
      }
      const clampedSt = st > 0 ? st : 0
      const clampedEd = ed < text.length ? ed : text.length
      if (clampedSt > coveredUpTo) return null
      if (clampedEd > coveredUpTo) coveredUpTo = clampedEd
    }
    if (hasEffectiveRun && coveredUpTo < text.length) return null
  }

  const runCl = (runStyle?.cl as { rgb?: string } | undefined)?.rgb
  const runUl = runStyle?.ul as { s?: number; t?: number } | undefined
  const runSt = runStyle?.st as { s?: number } | undefined
  const styleUl = style?.ul as { s?: number; t?: number } | undefined
  const styleSt = style?.st as { s?: number } | undefined

  const color = typeof runCl === 'string' && runCl.trim() ? runCl : DEFAULT_HYPERLINK_COLOR
  const underline = runUl && typeof runUl.s === 'number' ? runUl.s !== 0 : true
  const underlineType = typeof runUl?.t === 'number' ? runUl.t : styleUl?.t
  const strikethrough = Boolean(
    runSt && typeof runSt.s === 'number' ? runSt.s !== 0 : styleSt?.s
  )

  const hasRunFontOverrides =
    (typeof runStyle?.ff === 'string' && runStyle.ff.length > 0) ||
    (typeof runStyle?.fs === 'number' && runStyle.fs > 0) ||
    typeof runStyle?.bl === 'number' ||
    typeof runStyle?.it === 'number'

  const mergedStyle: Record<string, unknown> = hasRunFontOverrides
    ? {
        ...(style || {}),
        ...(typeof runStyle?.ff === 'string' && runStyle.ff ? { ff: runStyle.ff } : {}),
        ...(typeof runStyle?.fs === 'number' && runStyle.fs > 0 ? { fs: runStyle.fs } : {}),
        ...(typeof runStyle?.bl === 'number' ? { bl: runStyle.bl } : {}),
        ...(typeof runStyle?.it === 'number' ? { it: runStyle.it } : {}),
      }
    : style || {}

  return {
    text,
    customRange,
    color,
    underline,
    underlineType,
    strikethrough,
    mergedStyle,
  }
}

/**
 * Slices a long single-line string down to only the prefix that can possibly be
 * visible within `maxPixelWidth` (+ a small slack so canvas clipping still clips
 * the final partial glyph identically). Uses binary search (<= 8 measurements)
 * so canvas never shapes or rasterizes 250+ off-screen URL characters.
 */
export function sliceVisibleSingleLineText(
  text: string,
  maxPixelWidth: number,
  measureWidth: (sample: string) => number
): { text: string; width: number; truncated: boolean } {
  if (!text) return { text: '', width: 0, truncated: false }
  const targetWidth = Math.max(16, maxPixelWidth) + SINGLE_LINE_CLIP_SLACK_PX
  if (text.length <= 36) {
    return { text, width: measureWidth(text), truncated: false }
  }

  const probeLen = Math.min(32, text.length)
  const probeWidth = measureWidth(text.slice(0, probeLen))
  const avgCharWidth = Math.max(3, probeWidth / probeLen)
  const estimatedFit = Math.ceil(targetWidth / avgCharWidth)

  if (estimatedFit >= text.length) {
    const fullWidth = measureWidth(text)
    if (fullWidth <= targetWidth) {
      return { text, width: fullWidth, truncated: false }
    }
  }

  let lo = 1
  let hi = Math.min(text.length, Math.max(probeLen, Math.ceil(estimatedFit * 1.45) + 8))
  while (hi < text.length && measureWidth(text.slice(0, hi)) < targetWidth) {
    lo = hi
    hi = Math.min(text.length, hi * 2)
  }

  let bestLen = hi
  let bestWidth = measureWidth(text.slice(0, hi))
  if (bestWidth <= targetWidth) {
    return { text: text.slice(0, hi), width: bestWidth, truncated: hi < text.length }
  }

  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const midWidth = measureWidth(text.slice(0, mid))
    if (midWidth < targetWidth) {
      lo = mid + 1
    } else {
      bestLen = mid
      bestWidth = midWidth
      hi = mid
    }
  }

  const finalLen = Math.min(text.length, Math.max(1, bestLen))
  return {
    text: text.slice(0, finalLen),
    width: bestWidth,
    truncated: finalLen < text.length,
  }
}

export interface FontCharTable {
  ascii: Float32Array
  other: Map<string, number>
  lineHeight: number
  baseline: number
}

const fontCharTableCache = new Map<string, FontCharTable>()
const MAX_FONT_TABLES = 64

export function getFontCharTable(
  fontStyle: string,
  measureText: (sample: string, font: string) => TextMetricsLike
): FontCharTable {
  const existing = fontCharTableCache.get(fontStyle)
  if (existing) return existing

  const sampleA = measureText('A', fontStyle)
  const baseline = sampleA.fontBoundingBoxAscent || 11
  const lineHeight = (sampleA.fontBoundingBoxAscent + sampleA.fontBoundingBoxDescent) || 14
  const ascii = new Float32Array(128)
  for (let code = 32; code < 127; code += 1) {
    ascii[code] = measureText(String.fromCharCode(code), fontStyle).width || 6
  }

  const table: FontCharTable = {
    ascii,
    other: new Map(),
    lineHeight,
    baseline,
  }
  if (fontCharTableCache.size >= MAX_FONT_TABLES) {
    const oldest = fontCharTableCache.keys().next().value
    if (oldest !== undefined) fontCharTableCache.delete(oldest)
  }
  fontCharTableCache.set(fontStyle, table)
  return table
}

function getCharAdvance(
  table: FontCharTable,
  ch: string,
  fontStyle: string,
  measureText: (sample: string, font: string) => TextMetricsLike
): number {
  const code = ch.charCodeAt(0)
  if (code < 128) {
    return table.ascii[code] || 6
  }
  const cached = table.other.get(ch)
  if (cached !== undefined) return cached
  const width = measureText(ch, fontStyle).width || 12
  if (table.other.size < 2048) table.other.set(ch, width)
  return width
}

function isUrlOrBreakOpportunity(code: number): boolean {
  return (
    code === 32 ||
    code === 47 ||
    code === 63 ||
    code === 38 ||
    code === 61 ||
    code === 45 ||
    code === 95 ||
    code === 44 ||
    code === 59
  )
}

/**
 * Fast O(N) wrapped-line layout using a per-font cached character advance table.
 * Eliminates Univer's uncached O(N^2) `DocSimpleSkeleton` measureText loop for
 * wrapped 277-char URLs and stops immediately once `maxHeight` is exceeded for
 * top-aligned cells.
 */
export function computeFastWrappedLines(
  text: string,
  fontStyle: string,
  maxWidth: number,
  maxHeight: number,
  vAlign: number,
  lineGap: number,
  measureText: (sample: string, font: string) => TextMetricsLike
): FastWrappedLayout {
  const table = getFontCharTable(fontStyle, measureText)
  const { lineHeight, baseline } = table
  const safeWidth = Math.max(12, maxWidth)

  if (!text) {
    return {
      lines: [{ text: '', width: 0, height: lineHeight, baseline }],
      totalHeight: lineHeight,
      maxLineWidth: 0,
    }
  }

  const lines: FastMeasuredLine[] = []
  let totalHeight = 0
  let maxLineWidth = 0
  const stopAtHeight = vAlign === VERTICAL_TOP && Number.isFinite(maxHeight) && maxHeight > 0

  const paragraphs = text.split(/\r\n|\r|\n/)
  for (let p = 0; p < paragraphs.length; p += 1) {
    const para = paragraphs[p]
    if (!para) {
      lines.push({ text: '', width: 0, height: lineHeight, baseline })
      totalHeight += lineHeight + (lines.length > 1 ? lineGap : 0)
      if (stopAtHeight && totalHeight > maxHeight + lineHeight) break
      continue
    }

    let start = 0
    const len = para.length
    while (start < len) {
      let width = 0
      let i = start
      let lastBreakIdx = -1
      let lastBreakWidth = 0

      while (i < len) {
        const ch = para[i]
        const adv = getCharAdvance(table, ch, fontStyle, measureText)
        if (width + adv > safeWidth && i > start) {
          break
        }
        width += adv
        const code = ch.charCodeAt(0)
        if (isUrlOrBreakOpportunity(code) || code >= 0x2e80) {
          lastBreakIdx = i + 1
          lastBreakWidth = width
        }
        i += 1
      }

      let end = i
      let lineWidth = width
      if (end < len && lastBreakIdx > start && lastBreakWidth >= safeWidth * 0.65) {
        end = lastBreakIdx
        lineWidth = lastBreakWidth
      }

      const slice = para.slice(start, end)
      lines.push({ text: slice, width: lineWidth, height: lineHeight, baseline })
      if (lineWidth > maxLineWidth) maxLineWidth = lineWidth
      totalHeight += lineHeight + (lines.length > 1 ? lineGap : 0)
      start = end

      if (stopAtHeight && totalHeight > maxHeight + lineHeight) {
        return { lines, totalHeight, maxLineWidth }
      }
    }
  }

  return { lines, totalHeight, maxLineWidth }
}

/**
 * Computes the cell-local clickable bounding box for a fast-path hyperlink cell
 * in O(1) without instantiating a `DocumentSkeleton` on pointermove.
 */
export function computeFastHyperlinkHoverRect(params: {
  text: string
  fontString: string
  wrapStrategy: number
  horizontalAlign: number
  verticalAlign: number
  cellWidth: number
  cellHeight: number
  overflowWidth: number
  padding: { t: number; b: number; l: number; r: number }
  cachedWrapped?: FastWrappedLayout
  measureText: (sample: string, font: string) => TextMetricsLike
}): { top: number; bottom: number; left: number; right: number } {
  const {
    text,
    fontString,
    wrapStrategy,
    horizontalAlign,
    verticalAlign,
    cellWidth,
    cellHeight,
    overflowWidth,
    padding,
    cachedWrapped,
    measureText,
  } = params

  const table = getFontCharTable(fontString, measureText)
  const innerWidth = Math.max(0, cellWidth - padding.l - padding.r)
  const innerHeight = Math.max(0, cellHeight - padding.t - padding.b)

  if (wrapStrategy === WRAP_STRATEGY_WRAP) {
    const layout =
      cachedWrapped ||
      computeFastWrappedLines(text, fontString, innerWidth, innerHeight, verticalAlign, 0, measureText)
    const contentH = Math.min(innerHeight, layout.totalHeight)
    const contentW = Math.min(innerWidth, layout.maxLineWidth || innerWidth)
    const top =
      padding.t +
      (verticalAlign === VERTICAL_TOP
        ? 0
        : verticalAlign === VERTICAL_MIDDLE
          ? Math.max(0, (innerHeight - contentH) / 2)
          : Math.max(0, innerHeight - contentH))
    const left =
      padding.l +
      (horizontalAlign === HORIZONTAL_CENTER
        ? Math.max(0, (innerWidth - contentW) / 2)
        : horizontalAlign === HORIZONTAL_RIGHT
          ? Math.max(0, innerWidth - contentW)
          : 0)
    return {
      top,
      bottom: Math.min(cellHeight, top + contentH),
      left,
      right: Math.min(cellWidth, left + contentW),
    }
  }

  const effectiveWidth = Math.max(innerWidth, overflowWidth - padding.l - padding.r)
  const sliced = sliceVisibleSingleLineText(text, effectiveWidth, (s) => measureText(s, fontString).width)
  const renderedWidth = Math.min(effectiveWidth, sliced.width)
  const lineH = table.lineHeight
  const top =
    padding.t +
    (verticalAlign === VERTICAL_TOP
      ? 0
      : verticalAlign === VERTICAL_MIDDLE
        ? (innerHeight - lineH) / 2
        : innerHeight - lineH)
  const left =
    padding.l +
    (horizontalAlign === HORIZONTAL_CENTER
      ? (innerWidth - renderedWidth) / 2
      : horizontalAlign === HORIZONTAL_RIGHT
        ? innerWidth - renderedWidth
        : 0)
  return {
    top: Math.max(0, top),
    bottom: Math.min(cellHeight, top + lineH),
    left: Math.max(0, left),
    right: Math.max(left, left + renderedWidth),
  }
}
