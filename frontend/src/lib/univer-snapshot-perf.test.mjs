import assert from 'node:assert/strict'
import test from 'node:test'
import {
  deepEqualSnapshotValue,
  diffRealtimeCellChanges,
  extractCellHyperlinkUrl,
  extractCellRichTextDisplay,
  hasSharedFormulaMembers,
} from './univer-snapshot-perf.ts'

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
