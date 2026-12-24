import {
  BooleanNumber,
  HorizontalAlign,
  TextDecoration,
  VerticalAlign,
  WrapStrategy,
  type ICellData,
  type IStyleData,
} from '@univerjs/core'
import {
  DocumentSkeleton,
  Font,
  FontCache,
  SheetCellDocumentViewModel,
  SpreadsheetSkeleton,
  getFontStyleString,
} from '@univerjs/engine-render'
import { HoverManagerService } from '@univerjs/sheets-ui'
import {
  DEFAULT_CELL_PADDING,
  computeFastHyperlinkHoverRect,
  computeFastWrappedLines,
  extractSimpleUniformHyperlink,
  getFontCharTable,
  sliceVisibleSingleLineText,
  type FastHyperlinkMeta,
  type FastWrappedLayout,
  type TextMetricsLike,
} from './univer-long-url-helpers'

export {
  computeFastHyperlinkHoverRect,
  computeFastWrappedLines,
  extractSimpleUniformHyperlink,
  sliceVisibleSingleLineText,
  type FastHyperlinkMeta,
  type FastWrappedLayout,
  type TextMetricsLike,
}

const OVERFLOW_CACHE_KEEP_MARGIN = 100
const LONG_SINGLE_LINE_THRESHOLD = 64
const LONG_WRAP_THRESHOLD = 20
const MAX_OVERFLOW_MEASURE_WIDTH_PX = 4096

interface FontCacheItemLike {
  documentSkeleton?: {
    calculate?: () => void
    makeDirty?: (dirty: boolean) => void
    getViewModel?: () => { getDataModel: () => { getSnapshot: () => { documentStyle?: { pageSize?: { width?: number } } } } }
  }
  vertexAngle?: number
  centerAngle?: number
  verticalAlign?: number
  horizontalAlign?: number
  wrapStrategy?: number
  imageCacheMap?: unknown
  cellData?: ICellData & { fontRenderExtension?: { leftOffset?: number; rightOffset?: number; topOffset?: number } }
  fontString?: string
  style?: IStyleData | null
  displayText?: string
  textFitsCurrentCell?: boolean
  shrinkScale?: number
  __fastHyperlink?: FastHyperlinkMeta
  __fastDataStream?: string
  __fastRangeRef?: unknown
  __singleLineSliceCache?: Map<number, { text: string; width: number }>
  __wrappedLayoutCache?: { key: string; layout: FastWrappedLayout }
  __hoverRectCache?: { key: string; rect: { top: number; bottom: number; left: number; right: number } }
  __fullTextWidth?: number
}

const fontStyleStringCache = new Map<string, string>()
const MAX_FONT_STYLE_STRING_CACHE = 256

function getCachedFontStyleString(style: IStyleData | null | undefined): string {
  if (!style) {
    let cached = fontStyleStringCache.get('__default__')
    if (cached === undefined) {
      cached = getFontStyleString(undefined).fontCache
      fontStyleStringCache.set('__default__', cached)
    }
    return cached
  }
  const key = `${style.ff ?? ''}|${style.fs ?? ''}|${style.bl ?? ''}|${style.it ?? ''}`
  let cached = fontStyleStringCache.get(key)
  if (cached !== undefined) return cached
  cached = getFontStyleString(style).fontCache
  if (fontStyleStringCache.size >= MAX_FONT_STYLE_STRING_CACHE) {
    const oldest = fontStyleStringCache.keys().next().value
    if (oldest !== undefined) fontStyleStringCache.delete(oldest)
  }
  fontStyleStringCache.set(key, cached)
  return cached
}

function drawSimpleLineDecoration(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  color: string,
  lineType?: number
) {
  if (width <= 0) return
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  if (lineType === TextDecoration.DOTTED) ctx.setLineDash([2])
  else if (lineType === TextDecoration.DASH) ctx.setLineDash([3])
  else ctx.setLineDash([])
  const py = Math.round(y) + 0.5
  ctx.beginPath()
  ctx.moveTo(x, py)
  ctx.lineTo(x + width, py)
  if (lineType === TextDecoration.DOUBLE) {
    ctx.moveTo(x, py + 2)
    ctx.lineTo(x + width, py + 2)
  }
  ctx.stroke()
  ctx.restore()
}

function resolvePadding(style: IStyleData | null | undefined) {
  const pd = style?.pd
  return {
    t: pd?.t ?? DEFAULT_CELL_PADDING.t,
    b: pd?.b ?? DEFAULT_CELL_PADDING.b,
    l: pd?.l ?? DEFAULT_CELL_PADDING.l,
    r: pd?.r ?? DEFAULT_CELL_PADDING.r,
  }
}

function defaultMeasureText(sample: string, fontStyle: string): TextMetricsLike {
  return FontCache.getMeasureText(sample, fontStyle) as TextMetricsLike
}

// ============================================================================
// Ref-counted Prototype Installer for Univer Engine-Render & HoverManager
// ============================================================================

let activeInstallCount = 0
let insideHoverCalcActiveCell = false

type AnyMethod = (...args: never[]) => unknown

interface SavedOriginals {
  setFontStylesCache?: AnyMethod
  getFont?: AnyMethod
  clearCacheOutOfVisibleRange?: AnyMethod
  calculateAutoHeightForCell?: AnyMethod
  renderText?: AnyMethod
  renderDocuments?: AnyMethod
  calcActiveCell?: AnyMethod
}

interface HoverActiveCellResult {
  location: unknown
  position: { startX: number; startY: number; endX: number; endY: number }
  overflowLocation: { row: number; col: number }
  customRange?: unknown
  bullet?: unknown
  drawing?: unknown
  rect?: { top: number; bottom: number; left: number; right: number }
}

const savedOriginals: SavedOriginals = {}
const lastDocSkeletonPageWidth = new WeakMap<object, number>()
const activePruneTimers = new Set<() => void>()

function patchPrototypesIfNeeded() {
  if (activeInstallCount > 0) {
    activeInstallCount += 1
    return
  }

  const skelProto = SpreadsheetSkeleton?.prototype as unknown as Record<string, AnyMethod> | undefined
  const fontProto = Font?.prototype as unknown as Record<string, AnyMethod> | undefined
  const hoverProto = HoverManagerService?.prototype as unknown as Record<string, AnyMethod> | undefined

  // 1. SpreadsheetSkeleton._setFontStylesCache: skip DocumentSkeleton for simple uniform hyperlinks
  if (skelProto && typeof skelProto._setFontStylesCache === 'function') {
    const origSetFont = skelProto._setFontStylesCache
    savedOriginals.setFontStylesCache = origSetFont
    skelProto._setFontStylesCache = function patchedSetFontStylesCache(
      this: Record<string, unknown>,
      row: number,
      col: number,
      cellData: ICellData | null | undefined,
      style: IStyleData | null | undefined,
      hasMergeData = true
    ) {
      try {
        if (cellData?.p && !this._renderRawFormula) {
          const tr = style?.tr as { a?: number; v?: number } | undefined
          const hasRotation = Boolean(tr && ((tr.a && tr.a !== 0) || tr.v === BooleanNumber.TRUE))
          const ht = style?.ht ?? HorizontalAlign.UNSPECIFIED
          const isFullWidthAlign = ht === HorizontalAlign.JUSTIFIED || ht === HorizontalAlign.DISTRIBUTED
          const isShrinkToFit = style?.stf === BooleanNumber.TRUE

          if (!hasRotation && !isFullWidthAlign && !isShrinkToFit) {
            const wrapStrategy = style?.tb ?? WrapStrategy.OVERFLOW
            const verticalAlign = style?.vt ?? VerticalAlign.UNSPECIFIED
            const horizontalAlign = ht
            const stylesCache = this._stylesCache as {
              fontMatrix: {
                getValue: (r: number, c: number) => FontCacheItemLike | undefined
                setValue: (r: number, c: number, v: FontCacheItemLike) => void
              }
            }
            const existing = stylesCache?.fontMatrix?.getValue?.(row, col)
            const body = (cellData.p as { body?: { dataStream?: string; customRanges?: unknown[] } } | null | undefined)?.body
            if (
              existing &&
              existing.__fastHyperlink &&
              existing.cellData === cellData &&
              existing.style === (style ?? undefined) &&
              existing.wrapStrategy === wrapStrategy &&
              existing.verticalAlign === verticalAlign &&
              existing.horizontalAlign === horizontalAlign &&
              existing.__fastDataStream === body?.dataStream &&
              existing.__fastRangeRef === body?.customRanges?.[0]
            ) {
              const emptyFontCache = this._emptyFontCache as { realDeleteValue: (r: number, c: number) => void }
              emptyFontCache?.realDeleteValue?.(row, col)
              return
            }

            const fast = extractSimpleUniformHyperlink(cellData, style as Record<string, unknown> | null | undefined)
            if (fast) {
              const emptyFontCache = this._emptyFontCache as { realDeleteValue: (r: number, c: number) => void }
              emptyFontCache?.realDeleteValue?.(row, col)

              if (
                existing &&
                existing.__fastHyperlink &&
                existing.__fastHyperlink.text === fast.text &&
                existing.__fastHyperlink.color === fast.color &&
                existing.__fastHyperlink.underline === fast.underline &&
                existing.wrapStrategy === wrapStrategy &&
                existing.verticalAlign === verticalAlign &&
                existing.horizontalAlign === horizontalAlign
              ) {
                existing.cellData = cellData
                existing.style = style ?? undefined
                existing.displayText = fast.text
                existing.__fastHyperlink = fast
                existing.__fastDataStream = body?.dataStream
                existing.__fastRangeRef = body?.customRanges?.[0]
                return
              }

              const fontString = getCachedFontStyleString(fast.mergedStyle as IStyleData)
              const fontCacheItem: FontCacheItemLike = {
                documentSkeleton: undefined,
                vertexAngle: 0,
                centerAngle: 0,
                verticalAlign,
                horizontalAlign,
                wrapStrategy,
                imageCacheMap: this._imageCacheMap,
                cellData,
                fontString,
                style: style ?? undefined,
                displayText: fast.text,
                __fastHyperlink: fast,
                __fastDataStream: body?.dataStream,
                __fastRangeRef: body?.customRanges?.[0],
              }

              if (wrapStrategy === WrapStrategy.OVERFLOW || wrapStrategy === WrapStrategy.UNSPECIFIED) {
                fontCacheItem.textFitsCurrentCell = false
                const intersectMerge =
                  hasMergeData && typeof this.intersectMergeRange === 'function'
                    ? (this.intersectMergeRange as (r: number, c: number) => boolean)(row, col)
                    : false
                if (!intersectMerge) {
                  const colAcc = this.columnWidthAccumulation as number[] | undefined
                  const colStart = colAcc?.[col - 1] || 0
                  const currentColWidth = (colAcc?.[col] || colStart) - colStart
                  const blocked =
                    typeof this._isOverflowBlockedByAdjacentCell === 'function'
                      ? (this._isOverflowBlockedByAdjacentCell as (r: number, c: number, h: number, m: boolean) => boolean)(
                          row,
                          col,
                          horizontalAlign,
                          Boolean(hasMergeData)
                        )
                      : false

                  if (!blocked) {
                    const totalSheetWidth =
                      colAcc && colAcc.length > 0 ? colAcc[colAcc.length - 1] : MAX_OVERFLOW_MEASURE_WIDTH_PX
                    const maxPossibleSpan = Math.min(
                      MAX_OVERFLOW_MEASURE_WIDTH_PX,
                      horizontalAlign === HorizontalAlign.RIGHT
                        ? colAcc?.[col] || currentColWidth
                        : Math.max(currentColWidth, totalSheetWidth - colStart)
                    )
                    const sliced = sliceVisibleSingleLineText(
                      fast.text,
                      maxPossibleSpan,
                      (s) => defaultMeasureText(s, fontString).width
                    )
                    const table = getFontCharTable(fontString, defaultMeasureText)
                    if (sliced.width < currentColWidth) {
                      fontCacheItem.textFitsCurrentCell = true
                    } else if (
                      typeof this.getOverflowPosition === 'function' &&
                      typeof this.getColumnCount === 'function' &&
                      typeof this.appendToOverflowCache === 'function'
                    ) {
                      const pos = (this.getOverflowPosition as (
                        size: { width: number; height: number },
                        h: number,
                        r: number,
                        c: number,
                        cnt: number
                      ) => { startColumn: number; endColumn: number })(
                        { width: sliced.width, height: table.lineHeight },
                        horizontalAlign,
                        row,
                        col,
                        (this.getColumnCount as () => number)()
                      )
                      if (pos && pos.startColumn !== pos.endColumn) {
                        ;(this.appendToOverflowCache as (r: number, c: number, s: number, e: number) => void)(
                          row,
                          col,
                          pos.startColumn,
                          pos.endColumn
                        )
                      }
                    }
                  }
                }
              }

              stylesCache?.fontMatrix?.setValue?.(row, col, fontCacheItem)
              return
            }
          }
        }
      } catch {
        // Fall back safely to Univer's original implementation
      }

      return (origSetFont as (...args: unknown[]) => unknown).call(this, row, col, cellData, style, hasMergeData)
    }
  }

  // 2. SpreadsheetSkeleton.getFont: lazily materialize documentSkeleton ONLY when
  //    called outside HoverManager._calcActiveCell (e.g. clicking "Edit Link" -> getCustomRangePosition).
  if (skelProto && typeof skelProto.getFont === 'function') {
    const origGetFont = skelProto.getFont
    savedOriginals.getFont = origGetFont
    skelProto.getFont = function patchedGetFont(this: Record<string, unknown>, rowIndex: number, columnIndex: number) {
      const fontItem = (origGetFont as (...args: unknown[]) => unknown).call(this, rowIndex, columnIndex) as FontCacheItemLike | null
      if (!fontItem || !fontItem.__fastHyperlink || fontItem.documentSkeleton || insideHoverCalcActiveCell) {
        return fontItem
      }
      try {
        const worksheet = this.worksheet as {
          getCellDocumentModel?: (
            cell: ICellData,
            style: IStyleData | null | undefined,
            opts: { isDeepClone: boolean; displayRawFormula: boolean }
          ) => { documentModel?: unknown; wrapStrategy?: number; horizontalAlign?: number } | null
        } | undefined
        if (worksheet?.getCellDocumentModel && fontItem.cellData) {
          const modelObject = worksheet.getCellDocumentModel(fontItem.cellData, fontItem.style, {
            isDeepClone: true,
            displayRawFormula: Boolean(this._renderRawFormula),
          })
          if (modelObject?.documentModel) {
            const viewModel = new SheetCellDocumentViewModel(modelObject.documentModel as never)
            const docSkeleton = DocumentSkeleton.create(viewModel, this._localeService as never, {
              lineGap: (this.textLineGap as number) ?? 0,
            })
            docSkeleton.calculate()
            fontItem.documentSkeleton = docSkeleton as unknown as FontCacheItemLike['documentSkeleton']
          }
        }
      } catch {
        // Keep fast fontItem intact on error
      }
      return fontItem
    }
  }

  // 3. SpreadsheetSkeleton._clearCacheOutOfVisibleRange: prune _overflowCache on idle
  //    for non-frozen out-of-view rows so hover/click scans stay O(visible) instead of O(3000+).
  if (skelProto && typeof skelProto._clearCacheOutOfVisibleRange === 'function') {
    const origClear = skelProto._clearCacheOutOfVisibleRange
    savedOriginals.clearCacheOutOfVisibleRange = origClear
    const cancelPruneBySkeleton = new WeakMap<object, () => void>()
    skelProto._clearCacheOutOfVisibleRange = function patchedClearCache(
      this: Record<string, unknown>,
      visibleStartRow: number,
      visibleEndRow: number,
      visibleStartColumn: number,
      visibleEndColumn: number
    ) {
      ;(origClear as (...args: unknown[]) => unknown).call(this, visibleStartRow, visibleEndRow, visibleStartColumn, visibleEndColumn)
      const overflowCache = this._overflowCache as {
        forValue?: (cb: (r: number, c: number) => void) => void
        realDeleteValue?: (r: number, c: number) => void
      } | undefined
      const fontMatrix = (this._stylesCache as {
        fontMatrix?: {
          forValue?: (cb: (r: number, c: number, v: FontCacheItemLike) => void) => void
        }
      } | undefined)?.fontMatrix
      if (!overflowCache?.forValue || !overflowCache?.realDeleteValue) return

      const prevCancel = cancelPruneBySkeleton.get(this)
      if (prevCancel) {
        prevCancel()
        activePruneTimers.delete(prevCancel)
      }

      const runPrune = () => {
        const activeCancel = cancelPruneBySkeleton.get(this)
        if (activeCancel) {
          cancelPruneBySkeleton.delete(this)
          activePruneTimers.delete(activeCancel)
        }
        const freezeY = ((this._worksheetData as { freeze?: { ySplit?: number } } | undefined)?.freeze?.ySplit) ?? 0
        const minRow = visibleStartRow - OVERFLOW_CACHE_KEEP_MARGIN
        const maxRow = visibleEndRow + OVERFLOW_CACHE_KEEP_MARGIN
        const toDelete: Array<[number, number]> = []
        overflowCache.forValue?.((r, c) => {
          if (r < freezeY) return
          if (r < minRow || r > maxRow) {
            toDelete.push([r, c])
          }
        })
        for (let i = 0; i < toDelete.length; i += 1) {
          overflowCache.realDeleteValue?.(toDelete[i][0], toDelete[i][1])
        }
        // Release per-cell derived caches for far-offscreen rows so memory stays flat across long scrolls.
        if (fontMatrix?.forValue) {
          const farMin = visibleStartRow - OVERFLOW_CACHE_KEEP_MARGIN * 3
          const farMax = visibleEndRow + OVERFLOW_CACHE_KEEP_MARGIN * 3
          fontMatrix.forValue((r, _c, item) => {
            if (r < freezeY || !item) return
            if (r < farMin || r > farMax) {
              if (item.__singleLineSliceCache) item.__singleLineSliceCache = undefined
              if (item.__wrappedLayoutCache) item.__wrappedLayoutCache = undefined
              if (item.__hoverRectCache) item.__hoverRectCache = undefined
            }
          })
        }
      }

      let cancel: () => void
      if (typeof requestIdleCallback === 'function') {
        const handle = requestIdleCallback(runPrune)
        cancel = () => {
          if (typeof cancelIdleCallback === 'function') cancelIdleCallback(handle)
        }
      } else {
        const handle = setTimeout(runPrune, 50)
        cancel = () => clearTimeout(handle)
      }
      cancelPruneBySkeleton.set(this, cancel)
      activePruneTimers.add(cancel)
    }
  }

  // 4. SpreadsheetSkeleton.calculateAutoHeightForCell: avoid DocumentSkeleton / O(N^2) DocSimpleSkeleton
  if (skelProto && typeof skelProto.calculateAutoHeightForCell === 'function') {
    const origAutoHeight = skelProto.calculateAutoHeightForCell
    savedOriginals.calculateAutoHeightForCell = origAutoHeight
    skelProto.calculateAutoHeightForCell = function patchedAutoHeight(
      this: Record<string, unknown>,
      row: number,
      col: number
    ) {
      try {
        const worksheet = this.worksheet as {
          getCell?: (r: number, c: number) => ICellData | null | undefined
          getComposedCellStyleByCellData?: (r: number, c: number, cell: ICellData | null | undefined) => IStyleData | null | undefined
          getCellInfoInMergeData?: (r: number, c: number) => { isMerged: boolean; isMergedMainCell: boolean; startColumn: number; endColumn: number }
        } | undefined
        const sheetData = this._worksheetData as { columnData?: Record<number, { w?: number }>; defaultColumnWidth?: number } | undefined
        if (worksheet?.getCell && worksheet.getComposedCellStyleByCellData && sheetData) {
          const cell = worksheet.getCell(row, col)
          if (cell && !(cell as { interceptorAutoHeight?: unknown }).interceptorAutoHeight) {
            const style = worksheet.getComposedCellStyleByCellData(row, col, cell)
            const tr = style?.tr as { a?: number; v?: number } | undefined
            const hasRotation = Boolean(tr && ((tr.a && tr.a !== 0) || tr.v === BooleanNumber.TRUE))
            if (!hasRotation) {
              const fast = cell.p ? extractSimpleUniformHyperlink(cell, style as Record<string, unknown> | null | undefined) : null
              const isPlainWrappedLong =
                !cell.p &&
                style?.tb === WrapStrategy.WRAP &&
                typeof cell.v === 'string' &&
                cell.v.length > LONG_WRAP_THRESHOLD

              if (fast || isPlainWrappedLong) {
                const mergeInfo = worksheet.getCellInfoInMergeData?.(row, col)
                if (this._skipAutoHeightForMergedCells && (mergeInfo?.isMerged || mergeInfo?.isMergedMainCell)) {
                  return undefined
                }
                const defaultColW = sheetData.defaultColumnWidth ?? 140
                let colWidth = sheetData.columnData?.[col]?.w ?? defaultColW
                if (mergeInfo?.isMergedMainCell) {
                  colWidth = 0
                  for (let c = mergeInfo.startColumn; c <= mergeInfo.endColumn; c += 1) {
                    colWidth += sheetData.columnData?.[c]?.w ?? defaultColW
                  }
                }
                const ext = (cell as { fontRenderExtension?: { leftOffset?: number; rightOffset?: number } }).fontRenderExtension
                colWidth -= (ext?.leftOffset ?? 0) + (ext?.rightOffset ?? 0)
                const padding = resolvePadding(style)
                const fontString = getCachedFontStyleString((fast ? fast.mergedStyle : style) as IStyleData | undefined)
                const wrapStrategy = style?.tb ?? WrapStrategy.OVERFLOW

                if (wrapStrategy === WrapStrategy.WRAP) {
                  const text = fast ? fast.text : String(cell.v ?? '')
                  const layout = computeFastWrappedLines(
                    text,
                    fontString,
                    Math.max(12, colWidth - padding.l - padding.r),
                    Number.POSITIVE_INFINITY,
                    VerticalAlign.BOTTOM,
                    (this.textLineGap as number) ?? 0,
                    defaultMeasureText
                  )
                  return layout.totalHeight + padding.t + padding.b
                } else {
                  const table = getFontCharTable(fontString, defaultMeasureText)
                  return table.lineHeight + padding.t + padding.b
                }
              }
            }
          }
        }
      } catch {
        // Fall back safely
      }
      return (origAutoHeight as (...args: unknown[]) => unknown).call(this, row, col)
    }
  }

  // 5. Font._renderText: fast visible-sliced single-line + cached vertically-culled wrapped rendering
  if (fontProto && typeof fontProto._renderText === 'function') {
    const origRenderText = fontProto._renderText
    savedOriginals.renderText = origRenderText
    fontProto._renderText = function patchedRenderText(
      this: unknown,
      ctx: CanvasRenderingContext2D,
      renderFontCtx: {
        fontCache?: FontCacheItemLike
        startX: number
        startY: number
        endX: number
        endY: number
        overflowRectangle?: { startColumn: number; endColumn: number } | null
        viewBound?: { left: number; right: number; top: number; bottom: number }
        spreadsheetSkeleton: {
          textLineGap?: number
          columnWidthAccumulation?: number[]
        }
      }
    ) {
      const fontCache = renderFontCtx?.fontCache
      const fastLink = fontCache?.__fastHyperlink
      const vertexAngle = fontCache?.vertexAngle ?? 0

      if (fontCache && vertexAngle === 0) {
        const rawText = fastLink
          ? fastLink.text
          : fontCache.displayText ??
            (typeof fontCache.cellData?.v === 'string' ? fontCache.cellData.v : undefined)

        const wrapStrategy = fontCache.wrapStrategy ?? WrapStrategy.OVERFLOW
        const isWrap = wrapStrategy === WrapStrategy.WRAP
        const shouldUseFastPath =
          Boolean(fastLink) ||
          (typeof rawText === 'string' &&
            ((isWrap && rawText.length > LONG_WRAP_THRESHOLD) ||
              (!isWrap && rawText.length > LONG_SINGLE_LINE_THRESHOLD)))

        if (shouldUseFastPath && typeof rawText === 'string') {
          const style = fontCache.style
          const padding = resolvePadding(style)
          const { startX, startY, endX, endY, overflowRectangle, viewBound, spreadsheetSkeleton } = renderFontCtx
          const cellWidth = endX - startX - padding.l - padding.r
          const cellHeight = endY - startY - padding.t - padding.b
          const fontString = fontCache.fontString || getCachedFontStyleString(style ?? undefined)
          const color = fastLink
            ? fastLink.color
            : (style?.cl as { rgb?: string } | undefined)?.rgb || 'rgb(0,0,0)'
          const underline = fastLink ? fastLink.underline : Boolean(style?.ul?.s)
          const underlineType = fastLink ? fastLink.underlineType : style?.ul?.t
          const strikethrough = fastLink ? fastLink.strikethrough : Boolean(style?.st?.s)
          const hAlign = fontCache.horizontalAlign ?? HorizontalAlign.UNSPECIFIED
          const vAlign = fontCache.verticalAlign ?? VerticalAlign.UNSPECIFIED
          const lineGap = spreadsheetSkeleton?.textLineGap ?? 0

          if (isWrap) {
            const cacheKey = `${Math.round(cellWidth)}:${Math.round(cellHeight)}:${vAlign}:${lineGap}:${fontString}`
            let layout = fontCache.__wrappedLayoutCache?.key === cacheKey ? fontCache.__wrappedLayoutCache.layout : undefined
            if (!layout) {
              layout = computeFastWrappedLines(rawText, fontString, cellWidth, cellHeight, vAlign, lineGap, defaultMeasureText)
              fontCache.__wrappedLayoutCache = { key: cacheKey, layout }
            }

            let lineTop =
              padding.t +
              (vAlign === VerticalAlign.TOP
                ? 0
                : vAlign === VerticalAlign.MIDDLE
                  ? (cellHeight - layout.totalHeight) / 2
                  : cellHeight - layout.totalHeight)

            ctx.save()
            ctx.font = fontString
            ctx.fillStyle = color
            for (let i = 0; i < layout.lines.length; i += 1) {
              const line = layout.lines[i]
              if (lineTop + line.height >= -2 && lineTop <= padding.t + cellHeight + 4) {
                let lineX = 0
                if (hAlign === HorizontalAlign.CENTER) lineX = (cellWidth - line.width) / 2
                else if (hAlign === HorizontalAlign.RIGHT) lineX = cellWidth - line.width
                const drawX = padding.l + lineX
                ctx.fillText(line.text, drawX, lineTop + line.baseline)
                if (underline && line.text) {
                  drawSimpleLineDecoration(ctx, drawX, lineTop + line.height - 1, line.width, color, underlineType)
                }
                if (strikethrough && line.text) {
                  drawSimpleLineDecoration(ctx, drawX, lineTop + line.baseline - line.height * 0.3, line.width, color)
                }
              }
              lineTop += line.height + lineGap
              if (lineTop > padding.t + cellHeight + 4) break
            }
            ctx.restore()
            return
          }

          // Single-line OVERFLOW / CLIP fast path
          const table = getFontCharTable(fontString, defaultMeasureText)
          const colAcc = spreadsheetSkeleton?.columnWidthAccumulation
          let availableWidth = Math.max(cellWidth, 0)
          if (overflowRectangle && colAcc) {
            const ovStart = colAcc[overflowRectangle.startColumn - 1] ?? 0
            const ovEnd = colAcc[overflowRectangle.endColumn] ?? ovStart
            availableWidth = Math.max(availableWidth, ovEnd - ovStart - padding.l - padding.r)
          }
          if (
            viewBound &&
            Number.isFinite(viewBound.right) &&
            (hAlign === HorizontalAlign.UNSPECIFIED || hAlign === HorizontalAlign.LEFT)
          ) {
            const visibleRightSpan = Math.max(cellWidth, viewBound.right - startX)
            availableWidth = Math.min(availableWidth, visibleRightSpan)
          }

          const lineTop =
            padding.t +
            (vAlign === VerticalAlign.TOP
              ? 0
              : vAlign === VerticalAlign.MIDDLE
                ? (cellHeight - table.lineHeight) / 2
                : cellHeight - table.lineHeight)

          let drawText = rawText
          let drawWidth = 0
          let lineX = 0

          if (hAlign === HorizontalAlign.UNSPECIFIED || hAlign === HorizontalAlign.LEFT) {
            const bucket = Math.ceil(Math.max(16, availableWidth) / 16)
            if (!fontCache.__singleLineSliceCache) fontCache.__singleLineSliceCache = new Map()
            let cached = fontCache.__singleLineSliceCache.get(bucket)
            if (!cached) {
              const sliced = sliceVisibleSingleLineText(
                rawText,
                bucket * 16,
                (s) => defaultMeasureText(s, fontString).width
              )
              cached = { text: sliced.text, width: sliced.width }
              if (fontCache.__singleLineSliceCache.size > 6) fontCache.__singleLineSliceCache.clear()
              fontCache.__singleLineSliceCache.set(bucket, cached)
            }
            drawText = cached.text
            drawWidth = cached.width
            lineX = 0
          } else {
            if (fontCache.__fullTextWidth === undefined) {
              fontCache.__fullTextWidth = defaultMeasureText(rawText, fontString).width
            }
            drawWidth = fontCache.__fullTextWidth
            lineX = hAlign === HorizontalAlign.CENTER ? (cellWidth - drawWidth) / 2 : cellWidth - drawWidth
          }

          ctx.save()
          ctx.font = fontString
          ctx.fillStyle = color
          const drawX = padding.l + lineX
          ctx.fillText(drawText, drawX, lineTop + table.baseline)
          if (underline && drawText) {
            const ulWidth =
              hAlign === HorizontalAlign.UNSPECIFIED || hAlign === HorizontalAlign.LEFT
                ? Math.min(drawWidth, availableWidth + 2)
                : drawWidth
            drawSimpleLineDecoration(ctx, drawX, lineTop + table.lineHeight - 1, ulWidth, color, underlineType)
          }
          if (strikethrough && drawText) {
            drawSimpleLineDecoration(ctx, drawX, lineTop + table.baseline - table.lineHeight * 0.3, drawWidth, color)
          }
          ctx.restore()
          return
        }
      }

      return (origRenderText as (...args: unknown[]) => unknown).call(this, ctx, renderFontCtx)
    }
  }

  // 6. Font._renderDocuments: prevent redundant documentSkeleton.calculate() on every
  //    frame for complex non-fast-path rich-text cells when page width did not change.
  if (fontProto && typeof fontProto._renderDocuments === 'function') {
    const origRenderDocs = fontProto._renderDocuments
    savedOriginals.renderDocuments = origRenderDocs
    fontProto._renderDocuments = function patchedRenderDocuments(
      this: unknown,
      ctx: unknown,
      row: number,
      col: number,
      renderFontCtx: { fontCache?: FontCacheItemLike },
      overflowCache: unknown
    ) {
      const docSkeleton = renderFontCtx?.fontCache?.documentSkeleton
      if (!docSkeleton || typeof docSkeleton.calculate !== 'function' || typeof docSkeleton.getViewModel !== 'function') {
        return (origRenderDocs as (...args: unknown[]) => unknown).call(this, ctx, row, col, renderFontCtx, overflowCache)
      }
      const origCalc = docSkeleton.calculate
      docSkeleton.calculate = function guardedCalculate(this: typeof docSkeleton) {
        const currentWidth = this.getViewModel?.()?.getDataModel?.()?.getSnapshot?.()?.documentStyle?.pageSize?.width
        const prevWidth = lastDocSkeletonPageWidth.get(this as object)
        const isDirty = (this as unknown as { _dirty?: boolean })._dirty
        if (prevWidth !== undefined && prevWidth === currentWidth && !isDirty) {
          return
        }
        origCalc.call(this)
        if (typeof currentWidth === 'number') {
          lastDocSkeletonPageWidth.set(this as object, currentWidth)
        }
      }
      try {
        return (origRenderDocs as (...args: unknown[]) => unknown).call(this, ctx, row, col, renderFontCtx, overflowCache)
      } finally {
        docSkeleton.calculate = origCalc
      }
    }
  }

  // 7. HoverManagerService._calcActiveCell: compute O(1) hyperlink hover hit-test
  //    directly from `__fastHyperlink` without constructing DocumentSkeletons on pointermove.
  if (hoverProto && typeof hoverProto._calcActiveCell === 'function') {
    const origCalcActive = hoverProto._calcActiveCell
    savedOriginals.calcActiveCell = origCalcActive
    hoverProto._calcActiveCell = function patchedCalcActiveCell(
      this: unknown,
      currentRender: unknown,
      workbook: unknown,
      worksheet: {
        getCell?: (
          r: number,
          c: number
        ) => (ICellData & { fontRenderExtension?: { topOffset?: number; leftOffset?: number } }) | null | undefined
      },
      skeletonParam: {
        skeleton: {
          stylesCache?: { fontMatrix?: { getValue: (r: number, c: number) => FontCacheItemLike | undefined } }
          overflowCache?: { getValue: (r: number, c: number) => { startColumn: number; endColumn: number } | undefined }
          columnWidthAccumulation?: number[]
          getCellWithCoordByIndex: (r: number, c: number) => {
            mergeInfo: { startX: number; endX: number; startY: number; endY: number }
          }
        }
      },
      offsetX: number,
      offsetY: number
    ) {
      insideHoverCalcActiveCell = true
      let result: HoverActiveCellResult | null = null
      try {
        result = (origCalcActive as (...args: unknown[]) => unknown).call(
          this,
          currentRender,
          workbook,
          worksheet,
          skeletonParam,
          offsetX,
          offsetY
        ) as HoverActiveCellResult | null
      } finally {
        insideHoverCalcActiveCell = false
      }
      const activeResult = result
      if (!activeResult || activeResult.customRange) return activeResult
      try {
        const skeleton = skeletonParam?.skeleton
        const { row, col } = activeResult.overflowLocation
        const font = skeleton?.stylesCache?.fontMatrix?.getValue?.(row, col)
        const fast = font?.__fastHyperlink
        if (!font || !fast) return activeResult

        const cell = skeleton.getCellWithCoordByIndex(row, col)
        const cellData = worksheet?.getCell?.(row, col)
        const topOffset = cellData?.fontRenderExtension?.topOffset ?? 0
        const leftOffset = cellData?.fontRenderExtension?.leftOffset ?? 0
        const cellWidth = cell.mergeInfo.endX - cell.mergeInfo.startX
        const cellHeight = cell.mergeInfo.endY - cell.mergeInfo.startY

        const colAcc = skeleton.columnWidthAccumulation
        const ovRange = skeleton.overflowCache?.getValue?.(row, col)
        let overflowWidth = cellWidth
        if (ovRange && colAcc) {
          const ovStart = colAcc[ovRange.startColumn - 1] ?? 0
          const ovEnd = colAcc[ovRange.endColumn] ?? ovStart
          overflowWidth = Math.max(cellWidth, ovEnd - ovStart)
        }

        const fontString = font.fontString || getCachedFontStyleString(fast.mergedStyle as IStyleData)
        const wrapStrategy = font.wrapStrategy ?? WrapStrategy.OVERFLOW
        const horizontalAlign = font.horizontalAlign ?? HorizontalAlign.UNSPECIFIED
        const verticalAlign = font.verticalAlign ?? VerticalAlign.UNSPECIFIED
        const hoverKey = `${Math.round(cellWidth)}:${Math.round(cellHeight)}:${Math.round(overflowWidth)}:${wrapStrategy}:${horizontalAlign}:${verticalAlign}`
        let linkRect = font.__hoverRectCache?.key === hoverKey ? font.__hoverRectCache.rect : undefined
        if (!linkRect) {
          linkRect = computeFastHyperlinkHoverRect({
            text: fast.text,
            fontString,
            wrapStrategy,
            horizontalAlign,
            verticalAlign,
            cellWidth,
            cellHeight,
            overflowWidth,
            padding: resolvePadding(font.style),
            cachedWrapped: font.__wrappedLayoutCache?.layout,
            measureText: defaultMeasureText,
          })
          font.__hoverRectCache = { key: hoverKey, rect: linkRect }
        }

        const posWidth = Math.max(1, activeResult.position.endX - activeResult.position.startX)
        const posHeight = Math.max(1, activeResult.position.endY - activeResult.position.startY)
        const scaleX = posWidth / Math.max(1, cellWidth)
        const scaleY = posHeight / Math.max(1, cellHeight)
        const innerX = (offsetX - activeResult.position.startX) / scaleX - leftOffset
        const innerY = (offsetY - activeResult.position.startY) / scaleY - topOffset

        if (
          innerX >= linkRect.left - 2 &&
          innerX <= linkRect.right + 2 &&
          innerY >= linkRect.top - 2 &&
          innerY <= linkRect.bottom + 2
        ) {
          const absoluteTop = linkRect.top + cell.mergeInfo.startY + topOffset
          const absoluteBottom = linkRect.bottom + cell.mergeInfo.startY + topOffset
          const absoluteLeft = linkRect.left + cell.mergeInfo.startX + leftOffset
          const absoluteRight = linkRect.right + cell.mergeInfo.startX + leftOffset
          const cellTop = cell.mergeInfo.startY + topOffset
          const cellBottom = cell.mergeInfo.endY + topOffset
          const cellLeft = cell.mergeInfo.startX + leftOffset
          const cellRight = cell.mergeInfo.endX + leftOffset
          return {
            ...activeResult,
            customRange: fast.customRange,
            rect: {
              top: Math.min(Math.max(absoluteTop, cellTop), cellTop),
              bottom: Math.min(absoluteBottom, cellBottom),
              left: Math.min(Math.max(absoluteLeft, cellLeft), cellLeft),
              right: Math.min(absoluteRight, cellRight),
            },
          }
        }
      } catch {
        // Keep original hover result on any unexpected error
      }
      return activeResult
    }
  }

  activeInstallCount = 1
}

function uninstallPrototypesIfUnused() {
  if (activeInstallCount <= 0) return
  activeInstallCount -= 1
  if (activeInstallCount > 0) return

  activePruneTimers.forEach((cancel) => {
    try {
      cancel()
    } catch {
      // ignore
    }
  })
  activePruneTimers.clear()

  const skelProto = SpreadsheetSkeleton?.prototype as unknown as Record<string, unknown> | undefined
  const fontProto = Font?.prototype as unknown as Record<string, unknown> | undefined
  const hoverProto = HoverManagerService?.prototype as unknown as Record<string, unknown> | undefined

  if (skelProto) {
    if (savedOriginals.setFontStylesCache) skelProto._setFontStylesCache = savedOriginals.setFontStylesCache
    if (savedOriginals.getFont) skelProto.getFont = savedOriginals.getFont
    if (savedOriginals.clearCacheOutOfVisibleRange) skelProto._clearCacheOutOfVisibleRange = savedOriginals.clearCacheOutOfVisibleRange
    if (savedOriginals.calculateAutoHeightForCell) skelProto.calculateAutoHeightForCell = savedOriginals.calculateAutoHeightForCell
  }
  if (fontProto) {
    if (savedOriginals.renderText) fontProto._renderText = savedOriginals.renderText
    if (savedOriginals.renderDocuments) fontProto._renderDocuments = savedOriginals.renderDocuments
  }
  if (hoverProto && savedOriginals.calcActiveCell) {
    hoverProto._calcActiveCell = savedOriginals.calcActiveCell
  }
  savedOriginals.setFontStylesCache = undefined
  savedOriginals.getFont = undefined
  savedOriginals.clearCacheOutOfVisibleRange = undefined
  savedOriginals.calculateAutoHeightForCell = undefined
  savedOriginals.renderText = undefined
  savedOriginals.renderDocuments = undefined
  savedOriginals.calcActiveCell = undefined
}

/**
 * Installs long-URL spreadsheet rendering, wrapping, overflow-cache pruning,
 * auto-height, and hyperlink hover fast paths. Call BEFORE `createWorkbook` so
 * the very first viewport paint also benefits, and dispose in editor cleanup.
 */
export function installLongUrlSpreadsheetPerf(): { dispose: () => void } {
  let disposed = false
  try {
    patchPrototypesIfNeeded()
  } catch (error) {
    console.warn('Failed to install long-URL spreadsheet performance optimizations:', error)
  }
  return {
    dispose: () => {
      if (disposed) return
      disposed = true
      try {
        uninstallPrototypesIfUnused()
      } catch {
        // Ignore cleanup errors
      }
    },
  }
}
