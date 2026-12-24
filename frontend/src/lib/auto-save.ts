import type { CellUpdate, CellUpdateResult } from '@/types'
import { api } from './api'
import { ACT_AS_CHANGED_EVENT, AUTH_CLEARED_EVENT } from './auth'
import { SpreadsheetAutoSaveQueue, type AutoSaveDeps, type SaveCallback } from './spreadsheet-auto-save'
import { wsClient } from './ws'

export { SpreadsheetAutoSaveQueue, type AutoSaveDeps, type SaveCallback }

export class AutoSave extends SpreadsheetAutoSaveQueue {
  constructor(deps: Partial<AutoSaveDeps> = {}) {
    super({
      ...deps,
      postCells:
        deps.postCells ??
        ((sheetId: number, changes: CellUpdate[]) => api.post<CellUpdateResult>(`/sheets/${sheetId}/cells`, { changes })),
      broadcastChanges: deps.broadcastChanges ?? ((changes) => wsClient.sendBatchUpdate(changes)),
      registerWindowListeners: deps.registerWindowListeners ?? true,
      discardEvents: deps.discardEvents ?? [AUTH_CLEARED_EVENT, ACT_AS_CHANGED_EVENT],
    })
  }
}

export const autoSave = new AutoSave()
