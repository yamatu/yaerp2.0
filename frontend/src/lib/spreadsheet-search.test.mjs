import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import {
  buildSearchMatchKeySet,
  collectVisibleSearchHits,
  filterSearchCellsChunked,
  firstLineOfText,
  lowerBoundHitRow,
  SpreadsheetSearchIndex,
} from './spreadsheet-search.ts'

test('lowerBoundHitRow and collectVisibleSearchHits stay accurate on 50,000 rows', () => {
  const hits = []
  for (let row = 1; row <= 50000; row += 1) {
    hits.push({ row, column: row % 5 })
  }
  assert.equal(lowerBoundHitRow(hits, 42000), 41999)
  const visible = collectVisibleSearchHits(
    hits,
    49500,
    { startRow: 42000, endRow: 42040, startColumn: 0, endColumn: 4 },
    { rowMargin: 5, colMargin: 0, maxShapes: 200 },
  )
  // Includes rows 41995..42045 (51 hits) plus the off-screen active hit at index 49500
  assert.equal(visible.length, 52)
  assert.equal(visible.some((item) => item.active && item.hit.row === 49501), true)
})

test('filterSearchCellsChunked supports exact match, contains match, and cancellation on large datasets', async () => {
  const cells = []
  for (let i = 0; i < 25000; i += 1) {
    const text = i === 24999 ? 'SKU-101' : `SKU-101-${i}`
    cells.push({ row: i + 1, column: 0, text, lower: text.toLowerCase() })
  }

  const containsHits = await filterSearchCellsChunked(cells, 'sku-101', false, () => false, 1)
  assert.equal(containsHits?.length, 25000)

  const exactHits = await filterSearchCellsChunked(cells, 'SKU-101', true, () => false, 1)
  assert.equal(exactHits?.length, 1)
  assert.equal(exactHits?.[0]?.row, 25000)

  let cancelled = false
  const aborted = await filterSearchCellsChunked(cells, 'sku', false, () => {
    cancelled = true
    return cancelled
  }, 0)
  assert.equal(aborted, null)
})

test('buildSearchMatchKeySet builds O(1) lookup set', () => {
  const set = buildSearchMatchKeySet([
    { row: 0, col: 'sku' },
    { row: 12345, col: 'order_no' },
  ])
  assert.equal(set.has('0:sku'), true)
  assert.equal(set.has('12345:order_no'), true)
  assert.equal(set.has('999:sku'), false)
})

test('SpreadsheetSearchIndex incremental dirty-row updates & prefix-narrowed search stay fast on 5,000 rows with long URLs', async () => {
  const ROWS = 5000
  const TAOBAO_PREFIX =
    'https://item.taobao.com/item.htm?abbucket=7&mi_id=00002dBxeIOkAUWFFLH6Vb6P0R9hJnd6JjUVrc_T42bU9D4&ns=1&priceTId=214783aa17960258400008658e10e9&spm=a21n57.1.hoverItem.3&id='
  const initial = []
  for (let r = 1; r <= ROWS; r += 1) {
    const sku = `SKU-${String(r).padStart(5, '0')}`
    const url = `${TAOBAO_PREFIX}${566115200000 + r}&skuId=${4689618300000 + r}`
    initial.push({ row: r, column: 0, text: sku, lower: sku.toLowerCase() })
    initial.push({ row: r, column: 1, text: `供应商商品\n备注${r}`, lower: `供应商商品\n备注${r}` })
    initial.push({ row: r, column: 2, text: url, lower: url.toLowerCase() })
  }

  const index = new SpreadsheetSearchIndex()
  index.setAll(initial)
  assert.equal(index.rowCount, ROWS)
  assert.equal(index.getRowLabel(2500), 'SKU-02500')
  assert.equal(firstLineOfText('第一行\n第二行'), '第一行')

  // Incremental 1-row edit should patch in place without full-sheet rescan.
  const tPatch = performance.now()
  index.applyDirtyRows([2500], (row) => [
    { row, column: 0, text: 'SKU-HOTFIX-2500', lower: 'sku-hotfix-2500' },
    { row, column: 2, text: `${TAOBAO_PREFIX}999999999999`, lower: `${TAOBAO_PREFIX}999999999999`.toLowerCase() },
  ])
  const patchedCells = index.getCells()
  const patchMs = performance.now() - tPatch
  assert.equal(patchedCells.length, initial.length - 1)
  assert.equal(index.getRowLabel(2500), 'SKU-HOTFIX-2500')
  assert.ok(patchMs < 20, `1-row incremental search update took ${patchMs.toFixed(1)}ms`)

  // Verify row ordering stays monotonically non-decreasing after row insert & delete.
  index.replaceRow(2500, [])
  const afterDelete = index.getCells()
  assert.equal(index.getRowLabel(2500), undefined)
  for (let i = 1; i < afterDelete.length; i += 1) {
    assert.ok(afterDelete[i].row >= afterDelete[i - 1].row, 'cells must remain row-sorted')
  }

  // Prefix-narrowed progressive search must match un-narrowed full scan 100%.
  const queries = ['s', 'sk', 'sku', 'sku-0', 'sku-04', 'sku-0499']
  let prev = null
  const tNarrow = performance.now()
  for (const q of queries) {
    const narrowed = await filterSearchCellsChunked(afterDelete, q, false, () => false, 10, prev)
    const full = await filterSearchCellsChunked(afterDelete, q, false, () => false, 10)
    assert.deepEqual(narrowed, full, `prefix narrowing mismatch for query "${q}"`)
    prev = { needleLower: q, exact: false, hits: narrowed }
  }
  const narrowMs = performance.now() - tNarrow
  assert.ok(narrowMs < 150, `6 progressive queries took ${narrowMs.toFixed(1)}ms`)
})
