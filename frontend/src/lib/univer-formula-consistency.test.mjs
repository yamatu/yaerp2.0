// Run with: node --experimental-strip-types src/lib/univer-formula-consistency.test.mjs
// Uses Univer's own lexer so the moved formulas match what the editor produces.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { test } from 'node:test'
import { LexerTreeBuilder } from '@univerjs/engine-formula'
import {
  findInconsistentFormulaColumns,
  findInconsistentFormulaColumnsFromSparseMatrix,
  formulaShape,
  groupRepairsIntoRuns,
  planVerticalShiftRepairs,
} from './univer-formula-consistency.ts'

const lexer = new LexerTreeBuilder()
const move = (formula, columnOffset, rowOffset) => lexer.moveFormulaRefOffset(formula, columnOffset, rowOffset)

const M = 12
const O = 14
const P = 15
const ROWS = 2000

/** Sheet rows 0..ROWS: header + `O = M*N`, `P = M*N + $Q$1` filled down. */
function filledGrid() {
  const formulas = []
  for (let row = 0; row <= ROWS; row += 1) {
    const line = new Array(17).fill('')
    if (row > 0) {
      line[O] = `=M${row + 1}*N${row + 1}`
      line[P] = `=M${row + 1}*N${row + 1}+$Q$1`
    }
    formulas.push(line)
  }
  formulas[0][16] = ''
  return { top: 0, left: 0, formulas }
}

function clone(grid) {
  return { top: grid.top, left: grid.left, formulas: grid.formulas.map((row) => row.slice()) }
}

function set(grid, row, column, value) {
  while (grid.formulas.length <= row - grid.top) grid.formulas.push(new Array(17).fill(''))
  grid.formulas[row - grid.top][column - grid.left] = value
}

function apply(grid, repairs) {
  const next = clone(grid)
  repairs.forEach((repair) => set(next, repair.row, repair.column, repair.expected))
  return next
}

function misaligned(grid) {
  const bad = []
  grid.formulas.forEach((line, index) => {
    const row = grid.top + index
    if (row === 0) return
    if (line[O] && line[O] !== `=M${row + 1}*N${row + 1}`) bad.push(`O${row + 1}=${line[O]}`)
    if (line[P] && line[P] !== `=M${row + 1}*N${row + 1}+$Q$1`) bad.push(`P${row + 1}=${line[P]}`)
  })
  return bad
}

/**
 * What Univer does on "insert cells, shift down" for M31:N31 (row index 30):
 * every reference to M/N at or below row 31 follows the moved cell, so the
 * formulas of O/P from row 31 on point one row further down.
 */
function univerInsertCellsDown(grid, startRow, count) {
  const next = clone(grid)
  // The shifted data now reaches `count` rows further down.
  set(next, ROWS + count, M, '')
  for (let row = startRow; row <= ROWS; row += 1) {
    set(next, row, O, `=M${row + 1 + count}*N${row + 1 + count}`)
    set(next, row, P, `=M${row + 1 + count}*N${row + 1 + count}+$Q$1`)
  }
  return next
}

/** "Delete cells, shift up" for M41:N41: deleted references become #REF!. */
function univerDeleteCellsUp(grid, startRow, count) {
  const next = clone(grid)
  for (let row = startRow; row <= ROWS; row += 1) {
    if (row < startRow + count) {
      set(next, row, O, '=#REF!*#REF!')
      set(next, row, P, '=#REF!*#REF!+$Q$1')
    } else {
      set(next, row, O, `=M${row + 1 - count}*N${row + 1 - count}`)
      set(next, row, P, `=M${row + 1 - count}*N${row + 1 - count}+$Q$1`)
    }
  }
  return next
}

test('reproduces the misalignment Univer leaves after shifting M:N down', () => {
  const after = univerInsertCellsDown(filledGrid(), 30, 1)
  const bad = misaligned(after)
  assert.equal(bad[0], 'O31==M32*N32')
  assert.ok(bad.length > 3000)
})

test('insert cells shift down keeps every row computing itself', () => {
  const before = filledGrid()
  const after = univerInsertCellsDown(before, 30, 1)
  const shift = { direction: 'down', startRow: 30, endRow: 30, startColumn: M, endColumn: M + 1 }
  const repairs = planVerticalShiftRepairs(before, after, shift, move)
  const repaired = apply(after, repairs)
  assert.deepEqual(misaligned(repaired), [])
  // The data was pushed one row further: the pattern follows it.
  assert.equal(repaired.formulas[ROWS + 1][O], `=M${ROWS + 2}*N${ROWS + 2}`)
})

test('delete cells shift up repairs #REF! and the shifted rows', () => {
  const before = filledGrid()
  const after = univerDeleteCellsUp(before, 40, 2)
  const shift = { direction: 'up', startRow: 40, endRow: 41, startColumn: M, endColumn: M + 1 }
  const repairs = planVerticalShiftRepairs(before, after, shift, move)
  assert.deepEqual(misaligned(apply(after, repairs)), [])
})

test('formulas that moved with the shift compute their new row', () => {
  // The shifted block itself holds a fill-down formula (column M = K*L).
  const before = filledGrid()
  for (let row = 1; row <= 50; row += 1) set(before, row, M, `=K${row + 1}*L${row + 1}`)
  const after = clone(before)
  // Univer moved M31:M50 one row down; refs to K/L did not move, so the text
  // is unchanged and now computes the row above.
  for (let row = 50; row >= 30; row -= 1) set(after, row + 1, M, before.formulas[row][M])
  set(after, 30, M, '')
  const shift = { direction: 'down', startRow: 30, endRow: 30, startColumn: M, endColumn: M }
  const repairs = planVerticalShiftRepairs(before, after, shift, move)
  const repaired = apply(after, repairs)
  for (let row = 1; row <= 51; row += 1) assert.equal(repaired.formulas[row][M], `=K${row + 1}*L${row + 1}`, `M${row + 1}`)
})

test('one-off formulas keep Excel semantics', () => {
  const before = filledGrid()
  set(before, 5, 3, '=SUM(M2:M100)')
  const after = univerInsertCellsDown(before, 30, 1)
  set(after, 5, 3, '=SUM(M2:M101)')
  const shift = { direction: 'down', startRow: 30, endRow: 30, startColumn: M, endColumn: M + 1 }
  const repairs = planVerticalShiftRepairs(before, after, shift, move)
  assert.ok(repairs.every((repair) => repair.column !== 3))
})

test('whole row inserts are already consistent and need no repair', () => {
  const grid = filledGrid()
  const result = findInconsistentFormulaColumns(grid, move)
  assert.equal(result.columns.length, 0)
})

test('the scan finds and repairs cells pointing at another row', () => {
  const broken = univerInsertCellsDown(filledGrid(), 30, 1)
  // Rows 41.. were brought back by an opposite shift: only 31..40 stay wrong.
  for (let row = 40; row <= ROWS; row += 1) {
    set(broken, row, O, `=M${row + 1}*N${row + 1}`)
    set(broken, row, P, `=M${row + 1}*N${row + 1}+$Q$1`)
  }
  set(broken, 60, O, '=#REF!*N61')
  set(broken, 3, 3, '=SUM(O2:O9)')
  const result = findInconsistentFormulaColumns(broken, move)
  assert.deepEqual(result.columns.map((column) => column.column), [O, P])
  const repairs = result.columns.flatMap((column) => column.repairs)
  assert.equal(repairs.length, 21)
  assert.deepEqual(misaligned(apply(broken, repairs)), [])
  const runs = groupRepairsIntoRuns(repairs)
  assert.equal(runs.length, 3)
})

test('formula shapes ignore row numbers and string literals', () => {
  assert.equal(formulaShape('=M5*N5'), formulaShape('=#REF!*N9'))
  assert.equal(formulaShape('=IF(A1="B2",$C$3,LOG10(D4))'), '=IF(R="B2",R,LOG10(R))')
  assert.equal(formulaShape('=S1!A5+Q1!B5'), '=S1!R+Q1!R')
})

test('short sheet names like S1!, Q1!, FY26! are never corrupted by fast row shifting or shape scanning', () => {
  const formulasBefore = []
  const formulasAfter = []
  for (let row = 0; row <= 20; row += 1) {
    const lineB = ['', '', '']
    const lineA = ['', '', '']
    if (row > 0) {
      lineB[1] = `='S1'!A${row + 1}+'Q1'!B${row + 1}+'FY26'!C${row + 1}+Sheet1!D${row + 1}+FY26!$E$1`
      // Simulate Univer moving column 1 cells down by 1 from row 5 (leaving old row refs)
      lineA[1] = row >= 6 ? `='S1'!A${row}+'Q1'!B${row}+'FY26'!C${row}+Sheet1!D${row}+FY26!$E$1` : row === 5 ? '' : lineB[1]
    }
    formulasBefore.push(lineB)
    formulasAfter.push(lineA)
  }
  formulasAfter.push(['', `='S1'!A21+'Q1'!B21+'FY26'!C21+Sheet1!D21+FY26!$E$1`, ''])

  const repairs = planVerticalShiftRepairs(
    { top: 0, left: 0, formulas: formulasBefore },
    { top: 0, left: 0, formulas: formulasAfter },
    { direction: 'down', startRow: 5, endRow: 5, startColumn: 1, endColumn: 1 },
    move
  )
  assert.ok(repairs.length > 0)
  for (const repair of repairs) {
    assert.equal(
      repair.expected,
      `='S1'!A${repair.row + 1}+'Q1'!B${repair.row + 1}+'FY26'!C${repair.row + 1}+Sheet1!D${repair.row + 1}+FY26!$E$1`,
      `sheet names S1!/Q1!/FY26!/Sheet1! must remain intact at row ${repair.row}`
    )
  }

  // Also verify unquoted S1!/Q1! in inconsistent scan never turns S1 into S2.
  const scanRows = Array.from({ length: 12 }, (_, row) => [
    row === 0 ? '' : row === 7 ? '=S1!A9+Q1!B9' : `=S1!A${row + 1}+Q1!B${row + 1}`,
  ])
  const scanRes = findInconsistentFormulaColumns({ top: 0, left: 0, formulas: scanRows }, move)
  assert.equal(scanRes.columns.length, 1)
  assert.equal(scanRes.columns[0].repairs.length, 1)
  assert.equal(scanRes.columns[0].repairs[0].row, 7)
  assert.equal(scanRes.columns[0].repairs[0].expected, "='S1'!A8+'Q1'!B8")
})

test('5,000-row sparse formula scan (10k formulas + 0-formula URL sheet) stays accurate and fast', () => {
  const ROWS_5K = 5000
  const matrixWithFormulas = { '0': { '0': { v: 'SKU' }, '6': { v: 'Total' }, '7': { v: 'Profit' } } }
  const matrixNoFormulas = { '0': { '0': { v: 'SKU' }, '1': { v: 'URL' } } }
  const longUrl = 'https://item.taobao.com/item.htm?abbucket=7&id=566115204735&skuId=4689618384258&spm=a21n57.1.hoverItem.3'

  for (let r = 1; r <= ROWS_5K; r += 1) {
    matrixWithFormulas[String(r)] = {
      '0': { v: `SKU-${r}` },
      '2': { v: longUrl },
      '6': { f: r === 2500 ? `=E${r + 2}*F${r + 2}` : `=E${r + 1}*F${r + 1}`, v: r * 10 },
      '7': { f: r === 3000 ? '=#REF!*0.25+$H$1' : `=G${r + 1}*0.25+$H$1`, v: r * 2.5 },
    }
    matrixNoFormulas[String(r)] = {
      '0': { v: `SKU-${r}` },
      '1': { v: `${longUrl}&row=${r}` },
    }
  }

  const tZero = performance.now()
  const emptyRes = findInconsistentFormulaColumnsFromSparseMatrix(matrixNoFormulas, move)
  const zeroMs = performance.now() - tZero
  assert.equal(emptyRes.columns.length, 0)
  assert.ok(zeroMs < 40, `5,000-row 0-formula sparse scan took ${zeroMs.toFixed(1)}ms`)

  const tFormulas = performance.now()
  const formulaRes = findInconsistentFormulaColumnsFromSparseMatrix(matrixWithFormulas, move)
  const formulasMs = performance.now() - tFormulas
  assert.equal(formulaRes.columns.length, 2)
  assert.deepEqual(formulaRes.columns.map((c) => c.column), [6, 7])
  assert.equal(formulaRes.columns[0].repairs.length, 1)
  assert.equal(formulaRes.columns[0].repairs[0].row, 2500)
  assert.equal(formulaRes.columns[0].repairs[0].expected, '=E2501*F2501')
  assert.equal(formulaRes.columns[1].repairs.length, 1)
  assert.equal(formulaRes.columns[1].repairs[0].row, 3000)
  assert.equal(formulaRes.columns[1].repairs[0].expected, '=G3001*0.25+$H$1')
  assert.ok(formulasMs < 150, `5,000-row 10k-formula sparse scan took ${formulasMs.toFixed(1)}ms`)
})
