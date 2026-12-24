import {
  HorizontalAlign,
  IUniverInstanceService,
  UniverInstanceType,
  VerticalAlign,
  type DocumentDataModel,
  type ICellData,
} from '@univerjs/core'
import { BEFORE_CELL_EDIT, SheetInterceptorService } from '@univerjs/sheets'
import { IEditorBridgeService, SheetCellEditorResizeService } from '@univerjs/sheets-ui'

type Injector = { get: <T>(token: unknown) => T }

function getInjector(univer: unknown): Injector | undefined {
  return (univer as { __getInjector?: () => Injector } | null)?.__getInjector?.()
}

/**
 * Univer's inline cell editor reads the cell's own style only, while the cell
 * renderer composes the worksheet default/row/column styles with the cell
 * style. As a result worksheet- or column-level alignment never reached the
 * editor and the draft text was aligned differently from the committed cell
 * content. This interceptor hands the editor the same composed style the
 * renderer uses so both stay in sync. Cells that already pin their own
 * alignment keep it, and empty cells receive a synthetic style because they
 * have no style to mirror.
 */
export function registerEditorComposedStyleInterceptor(univer: unknown): { dispose: () => void } {
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposeInterceptor: (() => void) | null = null
  let attempt = 0

  const tryRegister = () => {
    timer = null
    if (disposed) return
    const injector = getInjector(univer)
    if (!injector) return

    try {
      const service = injector.get<SheetInterceptorService | undefined>(SheetInterceptorService)
      if (!service?.writeCellInterceptor) {
        throw new Error('SheetInterceptorService is not available yet')
      }

      disposeInterceptor = service.writeCellInterceptor.intercept(BEFORE_CELL_EDIT, {
        priority: 100,
        handler: (cell, context) => {
          const vt = VerticalAlign.MIDDLE
          try {
            const worksheet = context?.worksheet
            const composedStyle =
              typeof context?.row === 'number' && typeof context?.col === 'number'
                ? worksheet?.getComposedCellStyle?.(context.row, context.col)
                : undefined
            const composed = (composedStyle || undefined) as unknown as Record<string, unknown> | undefined

            if (!cell) return { s: { ...(composed || {}), vt } } as ICellData

            const rawStyle = cell.s
            let base: Record<string, unknown> | undefined
            if (composed && Object.keys(composed).length > 0) {
              base = composed
            } else if (typeof rawStyle === 'string') {
              const getStyleDataByHash = worksheet?.getStyleDataByHash
              const styleData =
                typeof getStyleDataByHash === 'function' ? getStyleDataByHash.call(worksheet, rawStyle) : undefined
              base = (styleData || undefined) as unknown as Record<string, unknown> | undefined
            } else if (rawStyle && typeof rawStyle === 'object') {
              base = rawStyle as Record<string, unknown>
            }

            if (base && base.vt !== undefined && base.vt !== null) return { ...cell, s: { ...base } as ICellData['s'] }

            return { ...cell, s: { ...(base || {}), vt } as ICellData['s'] }
          } catch {
            return cell
          }
        },
      })
    } catch (error) {
      // Univer instantiates its plugins lazily during the first unit creation.
      if (attempt < 40) {
        attempt += 1
        timer = setTimeout(tryRegister, 50)
        return
      }
      console.warn('Failed to register the sheet editor alignment interceptor:', error)
    }
  }

  tryRegister()

  return {
    dispose: () => {
      disposed = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      disposeInterceptor?.()
      disposeInterceptor = null
    },
  }
}

/**
 * Maps each live `SheetCellEditorResizeService` instance to its owning Univer
 * injector via a WeakMap so switching sheets never retains disposed Univer DI
 * containers or calls a stale injector on subsequent sheets.
 */
const resizeServiceInjectors = new WeakMap<object, Injector>()

function normalizeCenteredCellEditorMargin(injector: Injector, resizeService: unknown) {
  const bridge = injector.get<IEditorBridgeService | undefined>(IEditorBridgeService)
  const state = bridge?.getEditCellState?.()
  const layout = state?.documentLayoutObject
  if (!layout || layout.horizontalAlign !== HorizontalAlign.CENTER) return

  const paddingLeft = layout.paddingData?.l ?? 0
  const instanceService = injector.get<IUniverInstanceService | undefined>(IUniverInstanceService)
  const documentUnit = instanceService?.getCurrentUnitOfType<DocumentDataModel>(UniverInstanceType.UNIVER_DOC)
  if (!documentUnit?.updateDocumentDataMargin) return

  documentUnit.updateDocumentDataMargin({ l: paddingLeft })

  const skeleton = (
    resizeService as { _getEditorSkeleton?: () => { calculate?: () => void } | null } | null
  )?._getEditorSkeleton?.()
  skeleton?.calculate?.()
}

/**
 * Univer re-runs `fitTextSize` for every keystroke and after every editor
 * resize, so the correction above has to run after each of those passes.
 */
export function installCellEditorAlignmentRecalculation(univer: unknown): { dispose: () => void } {
  let disposed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let boundService: object | null = null
  let attempt = 0

  const tryInstall = () => {
    timer = null
    if (disposed) return
    const injector = getInjector(univer)
    if (!injector) return

    try {
      const resizeService = injector.get<SheetCellEditorResizeService | undefined>(SheetCellEditorResizeService)
      if (!resizeService) throw new Error('SheetCellEditorResizeService is not available yet')

      boundService = resizeService as unknown as object
      resizeServiceInjectors.set(boundService, injector)

      const prototype = Object.getPrototypeOf(resizeService) as {
        fitTextSize?: (callback?: () => void) => void
        __yaerpCenteredEditorMarginFix?: boolean
      } | null
      const originalFitTextSize = prototype?.fitTextSize
      if (!prototype || typeof originalFitTextSize !== 'function') {
        throw new Error('SheetCellEditorResizeService.fitTextSize is not available yet')
      }
      // Patch the prototype once; each live service instance resolves its own
      // injector from the WeakMap so disposed sheets are GC'd cleanly.
      if (!prototype.__yaerpCenteredEditorMarginFix) {
        prototype.fitTextSize = function patchedFitTextSize(this: unknown, callback?: () => void) {
          const result = originalFitTextSize.call(this, callback)
          try {
            const activeInjector = this && typeof this === 'object' ? resizeServiceInjectors.get(this as object) : undefined
            if (activeInjector) {
              normalizeCenteredCellEditorMargin(activeInjector, this)
            }
          } catch {
            // Never break editing because of a cosmetic alignment correction.
          }
          return result
        }
        prototype.__yaerpCenteredEditorMarginFix = true
      }
    } catch (error) {
      if (attempt < 40) {
        attempt += 1
        timer = setTimeout(tryInstall, 50)
        return
      }
      console.warn('Failed to install the sheet editor alignment recalculation:', error)
    }
  }

  tryInstall()

  return {
    dispose: () => {
      disposed = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (boundService) {
        resizeServiceInjectors.delete(boundService)
        boundService = null
      }
    },
  }
}
