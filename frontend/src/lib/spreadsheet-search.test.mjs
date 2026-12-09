import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSearchMatchKeySet,
  collectVisibleSearchHits,
  filterSearchCellsChunked,
  lowerBoundHitRow,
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
