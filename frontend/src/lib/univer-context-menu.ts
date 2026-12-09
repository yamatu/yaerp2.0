import { CommandType, ICommandService } from '@univerjs/core'
import {
  ContextMenuGroup,
  ContextMenuPosition,
  IMenuManagerService,
  MenuItemType,
  MenuManagerPosition,
  type IMenuItem,
} from '@univerjs/ui'

type Injector = { get: <T>(token: unknown) => T }

function getInjector(univer: unknown): Injector | undefined {
  return (univer as { __getInjector?: () => Injector } | null)?.__getInjector?.()
}

export const YAERP_AI_SELECTION_COMMAND_ID = 'yaerp-open-ai-selection'
export const YAERP_NUMBER_FORMAT_COMMAND_ID = 'yaerp-open-number-format'
export const YAERP_TOGGLE_FILTER_COMMAND_ID = 'yaerp-toggle-filter'
export const YAERP_TOGGLE_FREEZE_HEADER_COMMAND_ID = 'yaerp-toggle-freeze-header'

const AI_SELECTION_MENU_KEY = 'yaerpAISelectionEdit'
const NUMBER_FORMAT_MENU_KEY = 'yaerpNumberFormat'
const TOGGLE_FILTER_MENU_KEY = 'yaerpToggleFilter'
const TOGGLE_FREEZE_HEADER_MENU_KEY = 'yaerpToggleFreezeHeader'

interface QuickMenuCallbacks {
  onOpenAISelectionEdit?: () => void
  onOpenNumberFormat: () => void
  onToggleFilter: () => void
  onToggleFreezeHeader: () => void
}

/**
 * Adds familiar WPS / Excel right-click shortcuts (number format, filter
 * toggle, freeze top header row) into Univer's context menu so users don't
 * have to hunt through floating buttons.
 */
export function registerSpreadsheetContextMenuShortcuts(
  univer: unknown,
  callbacks: QuickMenuCallbacks
): { dispose: () => void } | null {
  try {
    const injector = getInjector(univer)
    const commandService = injector?.get<ICommandService | undefined>(ICommandService)
    if (!commandService?.registerCommand) return null

    const disposables = [
      commandService.registerCommand({
        id: YAERP_AI_SELECTION_COMMAND_ID,
        type: CommandType.OPERATION,
        handler: () => {
          callbacks.onOpenAISelectionEdit?.()
          return true
        },
      }),
      commandService.registerCommand({
        id: YAERP_NUMBER_FORMAT_COMMAND_ID,
        type: CommandType.OPERATION,
        handler: () => {
          callbacks.onOpenNumberFormat()
          return true
        },
      }),
      commandService.registerCommand({
        id: YAERP_TOGGLE_FILTER_COMMAND_ID,
        type: CommandType.OPERATION,
        handler: () => {
          callbacks.onToggleFilter()
          return true
        },
      }),
      commandService.registerCommand({
        id: YAERP_TOGGLE_FREEZE_HEADER_COMMAND_ID,
        type: CommandType.OPERATION,
        handler: () => {
          callbacks.onToggleFreezeHeader()
          return true
        },
      }),
    ]

    const menuManager = injector?.get<{ mergeMenu?: (source: unknown) => unknown } | undefined>(IMenuManagerService)
    if (menuManager?.mergeMenu) {
      const mainEntries = {
        [AI_SELECTION_MENU_KEY]: {
          order: 805,
          menuItemFactory: (): IMenuItem => ({
            id: AI_SELECTION_MENU_KEY,
            commandId: YAERP_AI_SELECTION_COMMAND_ID,
            title: '✨ AI 编辑 / 分析选中区域 (Alt+K)',
            type: MenuItemType.BUTTON,
          }),
        },
        [NUMBER_FORMAT_MENU_KEY]: {
          order: 810,
          menuItemFactory: (): IMenuItem => ({
            id: NUMBER_FORMAT_MENU_KEY,
            commandId: YAERP_NUMBER_FORMAT_COMMAND_ID,
            title: '设置数字与默认格式...',
            type: MenuItemType.BUTTON,
          }),
        },
        [TOGGLE_FILTER_MENU_KEY]: {
          order: 811,
          menuItemFactory: (): IMenuItem => ({
            id: TOGGLE_FILTER_MENU_KEY,
            commandId: YAERP_TOGGLE_FILTER_COMMAND_ID,
            title: '启用 / 清除筛选',
            type: MenuItemType.BUTTON,
          }),
        },
        [TOGGLE_FREEZE_HEADER_MENU_KEY]: {
          order: 812,
          menuItemFactory: (): IMenuItem => ({
            id: TOGGLE_FREEZE_HEADER_MENU_KEY,
            commandId: YAERP_TOGGLE_FREEZE_HEADER_COMMAND_ID,
            title: '冻结 / 取消冻结首行',
            type: MenuItemType.BUTTON,
          }),
        },
      }
      menuManager.mergeMenu({
        [MenuManagerPosition.CONTEXT_MENU]: {
          [ContextMenuPosition.MAIN_AREA]: {
            [ContextMenuGroup.OTHERS]: mainEntries,
          },
          [ContextMenuPosition.ROW_HEADER]: {
            [ContextMenuGroup.OTHERS]: {
              [AI_SELECTION_MENU_KEY]: mainEntries[AI_SELECTION_MENU_KEY],
              [TOGGLE_FREEZE_HEADER_MENU_KEY]: mainEntries[TOGGLE_FREEZE_HEADER_MENU_KEY],
            },
          },
          [ContextMenuPosition.COL_HEADER]: {
            [ContextMenuGroup.OTHERS]: {
              [AI_SELECTION_MENU_KEY]: mainEntries[AI_SELECTION_MENU_KEY],
              [NUMBER_FORMAT_MENU_KEY]: mainEntries[NUMBER_FORMAT_MENU_KEY],
              [TOGGLE_FILTER_MENU_KEY]: mainEntries[TOGGLE_FILTER_MENU_KEY],
            },
          },
        },
      })
    }

    return {
      dispose: () => disposables.forEach((item) => item?.dispose?.()),
    }
  } catch (error) {
    console.warn('Failed to register spreadsheet context menu shortcuts:', error)
    return null
  }
}
