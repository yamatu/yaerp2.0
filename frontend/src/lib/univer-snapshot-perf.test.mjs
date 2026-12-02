import assert from 'node:assert/strict'
import test from 'node:test'
import { deepEqualSnapshotValue, diffRealtimeCellChanges, hasSharedFormulaMembers } from './univer-snapshot-perf.ts'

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
