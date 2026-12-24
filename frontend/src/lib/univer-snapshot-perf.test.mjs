import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import {
  applyCellChangesCopyOnWrite,
  cloneWorksheetSnapshotFast,
  deepEqualSnapshotValue,
  diffRealtimeCellChanges,
  extractCellHyperlinkUrl,
  extractCellRichTextDisplay,
  hasSharedFormulaMembers,
  normalizeWorksheetSnapshotInPlace,
} from './univer-snapshot-perf.ts'
import { SpreadsheetAutoSaveQueue } from './spreadsheet-auto-save.ts'

test('diffRealtimeCellChanges detects additions, updates, removals and cached formula shifts', () => {
  const columns = [
    { key: 'name', name: '名称', type: 'text' },
    { key: 'amount', name: '金额', type: 'number' },
    { key: 'total', name: '合计', type: 'formula' },
  ]
  const previousSheet = {
    cellData: {
      '0': { '0': { v: '名称' }, '1': { v: '金额' }, '2': { v: '合计' } }, // header row ignored
      '1': { '0': { v: 'A' }, '1': { v: 10 }, '2': { f: '=B2*2', v: 20 } },
      '2': { '0': { v: 'B' }, '1': { v: 5 } },
    },
  }
  const nextSheet = {
    cellData: {
      '0': { '0': { v: '名称-改' }, '1': { v: '金额' }, '2': { v: '合计' } },
      '1': { '0': { v: 'A' }, '1': { v: 12 }, '2': { f: '=B2*2', v: 24 } }, // formula cached v changed
      '2': { '0': { v: 'B' } }, // col 1 cleared
      '3': { '0': { v: 'C' }, '2': { f: '=B4*2', v: 0 } }, // new row
    },
  }

  const changes = diffRealtimeCellChanges(9, previousSheet, nextSheet, columns)
  assert.deepEqual(
    changes.sort((a, b) => a.row - b.row || a.col.localeCompare(b.col)),
    [
      { sheet_id: 9, row: 0, col: 'amount', value: 12 },
      { sheet_id: 9, row: 0, col: 'total', value: '=B2*2' },
      { sheet_id: 9, row: 1, col: 'amount', value: '' },
      { sheet_id: 9, row: 2, col: 'name', value: 'C' },
      { sheet_id: 9, row: 2, col: 'total', value: '=B4*2' },
    ]
  )
})

test('deepEqualSnapshotValue compares nested objects regardless of key order', () => {
  assert.equal(deepEqualSnapshotValue({ a: 1, b: { c: 2, d: undefined } }, { b: { c: 2 }, a: 1 }), true)
  assert.equal(deepEqualSnapshotValue({ a: [1, { x: 'y' }] }, { a: [1, { x: 'z' }] }), false)
})

test('hasSharedFormulaMembers detects si-only cells accurately', () => {
  assert.equal(hasSharedFormulaMembers({ '1': { '0': { f: '=A1', si: 's1' } } }), false)
  assert.equal(hasSharedFormulaMembers({ '1': { '0': { f: '=A1', si: 's1' } }, '2': { '0': { v: 1, si: 's1' } } }), true)
})

test('diffRealtimeCellChanges detects hyperlink-only additions, URL edits, and removals', () => {
  const columns = [{ key: 'link', name: '链接', type: 'text' }]
  const linkDocA = {
    id: 'd',
    body: {
      dataStream: '查看官网\r\n',
      customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: 3, properties: { url: 'https://example.com/a' } }],
    },
  }
  const linkDocB = {
    id: 'd',
    body: {
      dataStream: '查看官网\r\n',
      customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: 3, properties: { url: 'https://example.com/b' } }],
    },
  }

  // Addition of p-only hyperlink cell
  const added = diffRealtimeCellChanges(1, { cellData: {} }, { cellData: { '1': { '0': { p: linkDocA } } } }, columns)
  assert.deepEqual(added, [{ sheet_id: 1, row: 0, col: 'link', value: '查看官网' }])

  // URL change with identical display text
  const edited = diffRealtimeCellChanges(
    1,
    { cellData: { '1': { '0': { p: linkDocA } } } },
    { cellData: { '1': { '0': { p: linkDocB } } } },
    columns
  )
  assert.deepEqual(edited, [{ sheet_id: 1, row: 0, col: 'link', value: '查看官网' }])

  // Removal of hyperlink while keeping plain text
  const removed = diffRealtimeCellChanges(
    1,
    { cellData: { '1': { '0': { v: '查看官网', p: linkDocB } } } },
    { cellData: { '1': { '0': { v: '查看官网' } } } },
    columns
  )
  assert.deepEqual(removed, [{ sheet_id: 1, row: 0, col: 'link', value: '查看官网' }])

  assert.equal(extractCellRichTextDisplay({ p: linkDocA }), '查看官网')
  assert.equal(extractCellHyperlinkUrl({ p: linkDocA }), 'https://example.com/a')
  assert.equal(extractCellHyperlinkUrl({ f: '=HYPERLINK("https://example.com/f", "链接")' }), 'https://example.com/f')
})

test('5,000-row workbook with 10,000 long Taobao/1688 URLs: fast clone, copy-on-write patch, normalize, and diff stay sub-budget', () => {
  const ROWS = 5000
  const TAOBAO_PREFIX =
    'https://item.taobao.com/item.htm?abbucket=7&mi_id=00002dBxeIOkAUWFFLH6Vb6P0R9hJnd6JjUVrc_T42bU9D4&ns=1&priceTId=214783aa17960258400008658e10e9&spm=a21n57.1.hoverItem.3&utparam=%7B%22aplus_abtest%22%3A%22a5fd708ce418b1d443888ae4995d7ca9%22%7D&xxc=taobaoSearch&id='
  const columns = [
    { key: 'sku', name: 'SKU', type: 'text' },
    { key: 'url1', name: '淘宝链接', type: 'text' },
    { key: 'url2', name: '1688链接', type: 'text' },
    { key: 'price', name: '单价', type: 'currency' },
    { key: 'total', name: '总价', type: 'formula' },
  ]
  const makeUrlCell = (url) => ({
    p: {
      id: 'd',
      body: {
        dataStream: `${url}\r\n`,
        textRuns: [{ st: 0, ed: url.length, ts: { cl: { rgb: '#1155CC' }, ul: { s: 1 } } }],
        paragraphs: [{ startIndex: url.length }],
        sectionBreaks: [{ startIndex: url.length + 1 }],
        customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: url.length - 1, properties: { url } }],
      },
      documentStyle: {},
    },
    s: 's1',
  })

  const cellData = { '0': { '0': { v: 'SKU' }, '1': { v: '淘宝链接' }, '2': { v: '1688链接' }, '3': { v: '单价' }, '4': { v: '总价' } } }
  for (let r = 1; r <= ROWS; r += 1) {
    const u1 = `${TAOBAO_PREFIX}${566115200000 + r}&skuId=${4689618300000 + r}`
    const u2 = `https://detail.1688.com/offer/${710000000000 + r}.html?spm=a2615.7691456.co_1_0_wangpu_score_0_0_0_0_0_0_0000_0.0&clickid=k${r}`
    cellData[String(r)] = {
      '0': { v: `SKU-${r}` },
      '1': makeUrlCell(u1),
      '2': makeUrlCell(u2),
      '3': { v: 19.5 + (r % 100), s: { n: { pattern: '¥#,##0.00' } } },
      '4': { f: `D${r + 1}*2`, v: (19.5 + (r % 100)) * 2 },
    }
  }
  const sheet = { id: 'sheet-5k', rowCount: ROWS + 25, columnCount: 26, cellData, rowData: {}, columnData: {} }

  const tClone = performance.now()
  const cloned = cloneWorksheetSnapshotFast(sheet)
  const cloneMs = performance.now() - tClone
  assert.notEqual(cloned.cellData['2500']['1'].p, sheet.cellData['2500']['1'].p)
  assert.equal(deepEqualSnapshotValue(cloned, sheet), true)
  assert.ok(cloneMs < 250, `cloneWorksheetSnapshotFast(5000 rows w/ 10k URLs) took ${cloneMs.toFixed(1)}ms`)

  // Single-pass normalize fills missing numeric `t` and prefixes `=` on formulas.
  const tNorm = performance.now()
  normalizeWorksheetSnapshotInPlace(cloned, (p) => p)
  const normMs = performance.now() - tNorm
  assert.equal(cloned.cellData['1']['3'].t, 2)
  assert.equal(cloned.cellData['1']['4'].f, '=D2*2')
  assert.ok(normMs < 100, `normalizeWorksheetSnapshotInPlace(5000 rows) took ${normMs.toFixed(1)}ms`)

  // Copy-on-write patch updates only touched rows and shares untouched row references.
  const tCow = performance.now()
  const patched = applyCellChangesCopyOnWrite(
    cloned,
    [
      { row: 0, col: 'price', value: 123.45 },
      { row: 2499, col: 'sku', value: 'SKU-UPDATED' },
      { row: 4999, col: 'total', value: '=D5001*3' },
    ],
    columns
  )
  const cowMs = performance.now() - tCow
  assert.equal(patched.cellData['100'], cloned.cellData['100'], 'untouched rows must share reference')
  assert.notEqual(patched.cellData['2500'], cloned.cellData['2500'])
  assert.equal(patched.cellData['2500']['0'].v, 'SKU-UPDATED')
  assert.equal(patched.cellData['5000']['4'].f, '=D5001*3')
  assert.ok(cowMs < 15, `applyCellChangesCopyOnWrite(5000 rows) took ${cowMs.toFixed(1)}ms`)

  const tDiffCow = performance.now()
  const cowChanges = diffRealtimeCellChanges(7, cloned, patched, columns)
  const diffCowMs = performance.now() - tDiffCow
  assert.equal(cowChanges.length, 3)
  assert.ok(diffCowMs < 25, `diffRealtimeCellChanges(5000 rows CoW) took ${diffCowMs.toFixed(1)}ms`)

  // Diff against completely unshared deep-cloned 5,000-row 10k-URL snapshot
  const fullClone = cloneWorksheetSnapshotFast(cloned)
  fullClone.cellData['4200']['3'] = { v: 999, t: 2 }
  const tDiffFull = performance.now()
  const fullChanges = diffRealtimeCellChanges(7, cloned, fullClone, columns)
  const diffFullMs = performance.now() - tDiffFull
  assert.deepEqual(fullChanges, [{ sheet_id: 7, row: 4199, col: 'price', value: 999 }])
  assert.ok(diffFullMs < 120, `diffRealtimeCellChanges(5000 rows full unshared w/ 10k URLs) took ${diffFullMs.toFixed(1)}ms`)
})

test('SpreadsheetAutoSaveQueue deduplicates unchanged edits, serializes overlapping flushes, and chunks batches', async () => {
  const requests = []
  const broadcasts = []
  let releaseFirst = null
  let callNum = 0

  const queue = new SpreadsheetAutoSaveQueue({
    debounceMs: 50,
    maxBatchSize: 2,
    postCells: async (sheetId, changes) => {
      callNum += 1
      requests.push({ sheetId, changes })
      if (callNum === 1) {
        await new Promise((resolve) => {
          releaseFirst = resolve
        })
      }
      return { code: 0, data: { applied_changes: changes } }
    },
    broadcastChanges: (changes) => broadcasts.push(changes),
  })

  // Seed persisted value; unchanged edit must be skipped, revert-to-saved must cancel pending edit.
  queue.seedPersistedValue(1, 0, 'sku', 'A-1')
  queue.addChange({ sheet_id: 1, row: 0, col: 'sku', value: 'A-1' })
  assert.equal(queue.hasPendingChanges(), false)

  queue.addChange({ sheet_id: 1, row: 0, col: 'sku', value: 'A-2' })
  assert.equal(queue.getPendingCount(), 1)
  queue.addChange({ sheet_id: 1, row: 0, col: 'sku', value: 'A-1' })
  assert.equal(queue.hasPendingChanges(), false)

  // Queue 3 changes (maxBatchSize=2 -> 2 chunks) and trigger overlapping flush with mid-flight edit.
  queue.addChange({ sheet_id: 1, row: 1, col: 'a', value: 'v1' })
  queue.addChange({ sheet_id: 1, row: 2, col: 'a', value: 'v2' })
  queue.addChange({ sheet_id: 1, row: 3, col: 'a', value: 'v3' })

  const flush1 = queue.flush()
  assert.equal(queue.isSaving(), true)

  // Add another edit while first request is in-flight and invoke a concurrent flush.
  queue.addChange({ sheet_id: 1, row: 4, col: 'a', value: 'v4' })
  const flush2 = queue.flush()
  assert.strictEqual(flush1, flush2, 'overlapping flush must share the active serialized flush promise')

  releaseFirst()
  await flush2

  assert.equal(queue.hasPendingChanges(), false)
  assert.equal(queue.isSaving(), false)
  // Expect 3 POST calls: [v1, v2], [v3], then [v4] from the serialized follow-up pass.
  assert.equal(requests.length, 3)
  assert.deepEqual(
    requests.map((r) => r.changes.map((c) => c.value)),
    [['v1', 'v2'], ['v3'], ['v4']]
  )
  assert.equal(broadcasts.length, 3)

  // Re-sending already-persisted value after flush must be a no-op.
  queue.addChange({ sheet_id: 1, row: 4, col: 'a', value: 'v4' })
  assert.equal(queue.hasPendingChanges(), false)
  queue.dispose()
})
