/**
 * Pure helpers that keep "filled down" formula columns aligned with their own
 * row. Nothing in here touches Univer: callers hand in formula grids read from
 * the sheet and a `move` function (Univer's `LexerTreeBuilder.moveFormulaRefOffset`
 * in the app, the same lexer in the node test), and receive a list of cells to
 * rewrite. That keeps the logic unit testable without a browser.
 *
 * Background: tables in this app are uniform columns. `O5 = M5*N5`,
 * `O6 = M6*N6`, ... Excel semantics translate references whenever the cells
 * they point at move, so a partial shift (`插入单元格，活动单元格下移` /
 * `删除单元格，下方单元格上移` on M:N only) leaves column O pointing at the
 * neighbouring row (or at `#REF!`) from the shift downwards - the totals then
 * silently compute the wrong rows. Users expect every row to keep computing
 * itself, which is what these helpers restore.
 */

/** Moves the relative references of a formula by the given offsets. */
export type MoveFormula = (formula: string, columnOffset: number, rowOffset: number) => string

/** A rectangular block of formulas read from the sheet (`''` = no formula). */
export interface FormulaGrid {
  /** Sheet row of `formulas[0]`. */
  top: number
  /** Sheet column of `formulas[*][0]`. */
  left: number
  formulas: string[][]
}

export interface FormulaRepair {
  row: number
  column: number
  /** Formula the cell holds now (`''` when it is empty). */
  current: string
  /** Formula the cell has to hold to compute its own row again. */
  expected: string
}

export type VerticalShiftDirection = 'down' | 'up'

export interface VerticalShift {
  direction: VerticalShiftDirection
  startRow: number
  endRow: number
  startColumn: number
  endColumn: number
}

export function formulaAt(grid: FormulaGrid, row: number, column: number): string {
  const value = grid.formulas[row - grid.top]?.[column - grid.left]
  return typeof value === 'string' ? value : ''
}

function gridBottom(grid: FormulaGrid) {
  return grid.top + grid.formulas.length - 1
}

function gridRight(grid: FormulaGrid) {
  let width = 0
  for (let i = 0; i < grid.formulas.length; i += 1) {
    const len = grid.formulas[i].length
    if (len > width) width = len
  }
  return grid.left + width - 1
}

function safeMove(move: MoveFormula, formula: string, columnOffset: number, rowOffset: number): string {
  if (columnOffset === 0 && rowOffset === 0) return formula
  try {
    const moved = move(formula, columnOffset, rowOffset)
    return typeof moved === 'string' ? moved : ''
  } catch {
    return ''
  }
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57
}

function isPrevIdentChar(code: number): boolean {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 95 /* _ */ || code === 46 /* . */
}

function isNextIdentOrCallChar(code: number): boolean {
  return isAsciiLetter(code) || isAsciiDigit(code) || code === 95 /* _ */ || code === 40 /* ( */ || code === 33 /* ! */
}

/** Max Excel column index (`XFD` = 16384). */
function isValidExcelColumnLetters(formula: string, start: number, end: number): boolean {
  const len = end - start
  if (len <= 0 || len > 3) return false
  if (len < 3) return true
  let col = 0
  for (let i = start; i < end; i += 1) {
    const c = formula.charCodeAt(i)
    const upper = c >= 97 ? c - 32 : c
    col = col * 26 + (upper - 64)
  }
  return col <= 16384
}

/**
 * Single-pass O(L) A1 relative-row shifter & shape extractor.
 * Computes both `shape` and the row-offset-normalized `shifted` formula in one
 * linear pass without invoking Univer's full LexerTreeBuilder AST parser on
 * every cell of a 5,000+ row sheet.
 *
 * Returns `shifted: null` whenever the formula contains syntax that needs the
 * full lexer (e.g. structured refs `[Col]`, row-only ranges `1:1`, out-of-range
 * negative rows, `#REF!`, or quoted sheet names), so callers fall back cleanly
 * to `move()`.
 */
function scanFormulaShapeAndRowShift(
  formula: string,
  rowOffset: number,
  computeShift: boolean
): { shape: string; shifted: string | null } {
  const len = formula.length
  let shape = ''
  let shifted = ''
  // Delegate cross-sheet formulas (`!`) to `move()` so Excel sheet-name quoting
  // (e.g. `S1!` -> `'S1'!`) and 3D sheet ranges match Univer's lexer verbatim.
  let canShift = computeShift && rowOffset !== 0 && formula.indexOf('!') === -1
  let index = 0

  while (index < len) {
    const code = formula.charCodeAt(index)

    // String literals `"..."` (escaped quotes `""`) stay verbatim.
    if (code === 34 /* " */) {
      let end = index + 1
      while (end < len) {
        if (formula.charCodeAt(end) === 34) {
          if (end + 1 < len && formula.charCodeAt(end + 1) === 34) {
            end += 2
            continue
          }
          break
        }
        end += 1
      }
      const lit = formula.slice(index, Math.min(len, end + 1))
      shape += lit
      if (canShift) shifted += lit
      index = end + 1
      continue
    }

    // Quoted sheet names or structured references fall back to the full lexer for shift.
    if (canShift && (code === 39 /* ' */ || code === 91 /* [ */)) {
      canShift = false
    }

    // Row-only range like `1:1` or `$1:$2` falls back to lexer for shift.
    if (
      canShift &&
      code === 58 /* : */ &&
      index > 0 &&
      isAsciiDigit(formula.charCodeAt(index - 1))
    ) {
      // Check if the token before `:` was pure digits (not preceded by a column letter).
      let p = index - 1
      while (p >= 0 && isAsciiDigit(formula.charCodeAt(p))) p -= 1
      if (p >= 0 && formula.charCodeAt(p) === 36 /* $ */) p -= 1
      if (p < 0 || !isAsciiLetter(formula.charCodeAt(p))) {
        canShift = false
      }
    }

    // Check `#REF!`
    if (
      code === 35 /* # */ &&
      index + 5 <= len &&
      formula.charCodeAt(index + 1) === 82 &&
      formula.charCodeAt(index + 2) === 69 &&
      formula.charCodeAt(index + 3) === 70 &&
      formula.charCodeAt(index + 4) === 33
    ) {
      const prevOk = index === 0 || !isPrevIdentChar(formula.charCodeAt(index - 1))
      const nextOk = index + 5 === len || !isNextIdentOrCallChar(formula.charCodeAt(index + 5))
      if (prevOk && nextOk) {
        shape += 'R'
        canShift = false
        index += 5
        continue
      }
    }

    // Check A1 cell reference: `\$?[A-Za-z]{1,3}\$?\d+`
    if (code === 36 /* $ */ || isAsciiLetter(code)) {
      const prevOk = index === 0 || !isPrevIdentChar(formula.charCodeAt(index - 1))
      if (prevOk) {
        let cursor = index
        const hasColDollar = formula.charCodeAt(cursor) === 36
        if (hasColDollar) cursor += 1

        const colStart = cursor
        while (cursor < len && cursor - colStart < 3 && isAsciiLetter(formula.charCodeAt(cursor))) {
          cursor += 1
        }
        const colEnd = cursor

        if (colEnd > colStart && cursor < len) {
          const hasRowDollar = formula.charCodeAt(cursor) === 36
          if (hasRowDollar) cursor += 1
          const digitStart = cursor
          while (cursor < len && isAsciiDigit(formula.charCodeAt(cursor))) {
            cursor += 1
          }
          const digitEnd = cursor
          if (digitEnd > digitStart) {
            const nextOk = cursor === len || !isNextIdentOrCallChar(formula.charCodeAt(cursor))
            if (nextOk) {
              shape += 'R'
              if (canShift) {
                if (!isValidExcelColumnLetters(formula, colStart, colEnd)) {
                  canShift = false
                } else if (hasRowDollar) {
                  shifted += formula.slice(index, digitEnd)
                } else {
                  const rowNum = Number(formula.slice(digitStart, digitEnd))
                  const nextRowNum = rowNum + rowOffset
                  if (!Number.isInteger(nextRowNum) || nextRowNum < 1) {
                    canShift = false
                  } else {
                    shifted += formula.slice(index, digitStart) + String(nextRowNum)
                  }
                }
              }
              index = digitEnd
              continue
            }
          }
        }
      }
    }

    const ch = formula[index]
    shape += ch
    if (canShift) shifted += ch
    index += 1
  }

  return {
    shape,
    shifted: computeShift ? (rowOffset === 0 ? formula : canShift ? shifted : null) : null,
  }
}

function fastMoveRow(move: MoveFormula, formula: string, rowOffset: number, fastEnabled: boolean): string {
  if (rowOffset === 0) return formula
  if (fastEnabled) {
    const { shifted } = scanFormulaShapeAndRowShift(formula, rowOffset, true)
    if (shifted !== null) return shifted
  }
  return safeMove(move, formula, 0, rowOffset)
}

/**
 * A cell belongs to a fill-down run when its formula is the formula of the
 * cell above (or below) moved by one row. A single formula is never treated as
 * a pattern: one-off formulas (totals, lookups) keep Excel semantics.
 */
export function isFillDownCell(grid: FormulaGrid, row: number, column: number, move: MoveFormula): boolean {
  const formula = formulaAt(grid, row, column)
  if (!formula) return false
  const above = formulaAt(grid, row - 1, column)
  if (above && safeMove(move, above, 0, 1) === formula) return true
  const below = formulaAt(grid, row + 1, column)
  if (below && safeMove(move, below, 0, -1) === formula) return true
  return false
}

function isFillDownCellFast(
  grid: FormulaGrid,
  row: number,
  column: number,
  move: MoveFormula,
  fastEnabled: boolean
): boolean {
  const formula = formulaAt(grid, row, column)
  if (!formula) return false
  const above = formulaAt(grid, row - 1, column)
  if (above && fastMoveRow(move, above, 1, fastEnabled) === formula) return true
  const below = formulaAt(grid, row + 1, column)
  if (below && fastMoveRow(move, below, -1, fastEnabled) === formula) return true
  return false
}

function verifyFastMoveCompatibility(move: MoveFormula): boolean {
  try {
    return move('=A2+$B$1', 0, 3) === '=A5+$B$1' && move('=A5+$B$1', 0, -1) === '=A4+$B$1'
  } catch {
    return false
  }
}

/**
 * Plans the rewrites after a partial vertical shift. `before` must be read
 * before the command ran and `after` once it was applied; both should cover
 * the rows from just above the shift to the bottom of the used area and every
 * used column.
 *
 * - cells that stayed in place keep the formula they had (Univer translated
 *   it because the referenced cells moved);
 * - cells that moved with the shift compute the row they landed on;
 * - for a downward shift the hole opened inside a uniform column is filled
 *   with the column pattern, and columns that stay in place are extended over
 *   the rows the shifted data was pushed into, so nothing drops out of a total.
 */
export function planVerticalShiftRepairs(
  before: FormulaGrid,
  after: FormulaGrid,
  shift: VerticalShift,
  move: MoveFormula
): FormulaRepair[] {
  const repairs: FormulaRepair[] = []
  const count = shift.endRow - shift.startRow + 1
  if (count <= 0) return repairs
  const offset = shift.direction === 'down' ? count : -count
  const firstColumn = Math.min(before.left, after.left)
  const lastColumn = Math.max(gridRight(before), gridRight(after))
  const lastRow = gridBottom(before)
  const afterBottom = gridBottom(after)
  const planned = new Set<string>()
  const fastEnabled = verifyFastMoveCompatibility(move)

  const plan = (row: number, column: number, expected: string) => {
    if (!expected || expected.includes('#REF!')) return
    const key = `${row}:${column}`
    if (planned.has(key)) return
    const current = formulaAt(after, row, column)
    if (current === expected) return
    planned.add(key)
    repairs.push({ row, column, current, expected })
  }

  for (let column = firstColumn; column <= lastColumn; column += 1) {
    const moved = column >= shift.startColumn && column <= shift.endColumn
    let lastUniformRow = -1
    let lastUniformFormula = ''
    let lastUniformChanged = false

    for (let row = shift.startRow; row <= lastRow; row += 1) {
      const formula = formulaAt(before, row, column)
      if (!formula || !isFillDownCellFast(before, row, column, move, fastEnabled)) continue
      // Cells removed by an upward shift do not exist any more.
      if (moved && shift.direction === 'up' && row <= shift.endRow) continue
      const target = moved ? row + offset : row
      const current = formulaAt(after, target, column)
      // An emptied cell was cleared on purpose (or never moved): leave it.
      if (!current) continue
      const expected = moved ? fastMoveRow(move, formula, offset, fastEnabled) : formula
      plan(target, column, expected)
      if (!moved) {
        lastUniformRow = row
        lastUniformFormula = formula
        lastUniformChanged = current !== formula
      }
    }

    if (shift.direction !== 'down') continue

    if (moved) {
      // The shift opened a hole inside a uniform column: keep it computing.
      const anchorRow = shift.startRow - 1
      const anchor = formulaAt(before, anchorRow, column)
      const continued = formulaAt(before, shift.startRow, column)
      if (
        anchor &&
        continued &&
        fastMoveRow(move, anchor, 1, fastEnabled) === continued &&
        isFillDownCellFast(before, anchorRow, column, move, fastEnabled)
      ) {
        for (let row = shift.startRow; row <= shift.endRow; row += 1) {
          if (formulaAt(after, row, column)) continue
          const value = after.formulas[row - after.top]?.[column - after.left]
          if (value === undefined) continue
          plan(row, column, safeMove(move, anchor, 0, row - anchorRow))
        }
      }
      continue
    }

    // A column that stayed in place whose last fill-down formula depended on
    // the shifted cells: the data it computed was pushed `count` rows further
    // down, so the pattern follows it.
    if (lastUniformRow >= shift.startRow && lastUniformChanged) {
      for (let step = 1; step <= count; step += 1) {
        const row = lastUniformRow + step
        if (row > afterBottom) break
        if (formulaAt(before, row, column) || formulaAt(after, row, column)) break
        plan(row, column, safeMove(move, lastUniformFormula, 0, step))
      }
    }
  }

  return repairs
}

/** Formula text with every cell reference (and `#REF!`) replaced by `R`. */
export function formulaShape(formula: string): string {
  return scanFormulaShapeAndRowShift(formula, 0, false).shape
}

export interface InconsistentFormulaColumn {
  column: number
  /** Number of formulas that follow the column pattern. */
  consistent: number
  /** A formula of the pattern and the row it sits in, for the UI. */
  sampleRow: number
  sampleFormula: string
  repairs: FormulaRepair[]
}

export interface ConsistencyOptions {
  /** Minimum number of cells that have to share the pattern. */
  minPattern?: number
  /** Share of same-shaped formulas that have to follow the pattern. */
  minShare?: number
  /** Upper bound for formulas inspected per scan. */
  maxCells?: number
}

function analyzeColumnFormulas(
  column: number,
  rawCells: Array<{ row: number; formula: string }>,
  bottom: number,
  move: MoveFormula,
  fastEnabled: boolean,
  minPattern: number,
  minShare: number
): InconsistentFormulaColumn | null {
  if (rawCells.length < minPattern) return null

  // Verify fast A1 row shift against `move` once on the first non-#REF formula
  // in this column so custom move implementations remain 100% exact.
  let useFastForColumn = fastEnabled
  if (useFastForColumn) {
    for (let i = 0; i < rawCells.length; i += 1) {
      const sample = rawCells[i]
      if (sample.formula.includes('#REF!')) continue
      const delta = bottom + 1 - sample.row
      const probe = scanFormulaShapeAndRowShift(sample.formula, delta, true)
      if (probe.shifted !== null && probe.shifted !== safeMove(move, sample.formula, 0, delta)) {
        useFastForColumn = false
      }
      break
    }
  }

  const cells: Array<{ row: number; formula: string; shape: string; key: string }> = new Array(rawCells.length)
  const byKey = new Map<string, { count: number; row: number; formula: string; shape: string }>()

  for (let i = 0; i < rawCells.length; i += 1) {
    const { row, formula } = rawCells[i]
    const hasRefError = formula.includes('#REF!')
    const delta = bottom + 1 - row
    const scanned = scanFormulaShapeAndRowShift(formula, delta, useFastForColumn && !hasRefError)
    const key = hasRefError
      ? `#REF:${row}`
      : scanned.shifted !== null
        ? scanned.shifted
        : safeMove(move, formula, 0, delta)

    cells[i] = { row, formula, shape: scanned.shape, key }
    if (key && !hasRefError) {
      const entry = byKey.get(key)
      if (entry) entry.count += 1
      else byKey.set(key, { count: 1, row, formula, shape: scanned.shape })
    }
  }

  let pattern: { count: number; row: number; formula: string; shape: string } | null = null
  for (const entry of byKey.values()) {
    if (!pattern || entry.count > pattern.count) pattern = entry
  }
  if (!pattern || pattern.count < minPattern) return null

  // A pattern whose formula has no relative reference never depends on the row.
  const probe = safeMove(move, pattern.formula, 0, 1)
  if (!probe || probe === pattern.formula) return null

  const patternShape = pattern.shape
  let sameShapeCount = 0
  for (let i = 0; i < cells.length; i += 1) {
    if (cells[i].shape === patternShape) sameShapeCount += 1
  }
  if (sameShapeCount === 0 || pattern.count / sameShapeCount < minShare) return null

  const patternKey = useFastForColumn
    ? fastMoveRow(move, pattern.formula, bottom + 1 - pattern.row, true)
    : safeMove(move, pattern.formula, 0, bottom + 1 - pattern.row)

  const repairs: FormulaRepair[] = []
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i]
    if (cell.shape !== patternShape || cell.key === patternKey) continue
    const expected = safeMove(move, pattern.formula, 0, cell.row - pattern.row)
    if (!expected || expected.includes('#REF!') || expected === cell.formula) continue
    repairs.push({ row: cell.row, column, current: cell.formula, expected })
  }
  if (repairs.length === 0) return null

  return {
    column,
    consistent: pattern.count,
    sampleRow: pattern.row,
    sampleFormula: pattern.formula,
    repairs,
  }
}

/**
 * Finds formula columns where most cells follow one fill-down pattern but some
 * cells of the same shape reference another row (or `#REF!`). Those are the
 * cells a structural edit or a mis-anchored copy left behind; one-off formulas
 * with a different shape are never reported.
 */
export function findInconsistentFormulaColumns(
  grid: FormulaGrid,
  move: MoveFormula,
  options: ConsistencyOptions = {}
): InconsistentColumnResult {
  const minPattern = options.minPattern ?? 4
  const minShare = options.minShare ?? 0.6
  const maxCells = options.maxCells ?? 60000
  const columns: InconsistentFormulaColumn[] = []
  const bottom = gridBottom(grid)
  const right = gridRight(grid)
  const fastEnabled = verifyFastMoveCompatibility(move)
  let inspected = 0
  let truncated = false

  for (let column = grid.left; column <= right && !truncated; column += 1) {
    const rawCells: Array<{ row: number; formula: string }> = []
    for (let row = grid.top; row <= bottom; row += 1) {
      const formula = formulaAt(grid, row, column)
      if (!formula) continue
      inspected += 1
      if (inspected > maxCells) {
        truncated = true
        break
      }
      rawCells.push({ row, formula })
    }
    if (truncated) break
    const colResult = analyzeColumnFormulas(column, rawCells, bottom, move, fastEnabled, minPattern, minShare)
    if (colResult) columns.push(colResult)
  }

  return { columns, truncated }
}

/**
 * Sparse-matrix variant that reads formulas directly from Univer's cellMatrix
 * without allocating a dense `rows * cols` 2D string array. Sheets with zero
 * formulas exit in <1ms even at 10,000+ rows.
 */
export function findInconsistentFormulaColumnsFromSparseMatrix(
  matrix: Record<string, Record<string, { f?: unknown } | null | undefined> | undefined>,
  move: MoveFormula,
  options: ConsistencyOptions = {}
): InconsistentColumnResult {
  const minPattern = options.minPattern ?? 4
  const minShare = options.minShare ?? 0.6
  const maxCells = options.maxCells ?? 60000

  const byColumn = new Map<number, Array<{ row: number; formula: string }>>()
  let bottom = 0
  let inspected = 0
  let truncated = false

  for (const rowKey in matrix) {
    if (!Object.prototype.hasOwnProperty.call(matrix, rowKey)) continue
    const row = Number(rowKey)
    if (!Number.isInteger(row) || row < 0) continue
    const rowObj = matrix[rowKey]
    if (!rowObj || typeof rowObj !== 'object') continue
    if (row > bottom) bottom = row

    for (const colKey in rowObj) {
      if (!Object.prototype.hasOwnProperty.call(rowObj, colKey)) continue
      const cell = rowObj[colKey]
      const f = cell && typeof cell === 'object' ? cell.f : undefined
      if (typeof f !== 'string' || f.length === 0) continue
      const column = Number(colKey)
      if (!Number.isInteger(column) || column < 0) continue

      inspected += 1
      if (inspected > maxCells) {
        truncated = true
        break
      }
      let list = byColumn.get(column)
      if (!list) {
        list = []
        byColumn.set(column, list)
      }
      list.push({ row, formula: f })
    }
    if (truncated) break
  }

  if (byColumn.size === 0) {
    return { columns: [], truncated }
  }

  const fastEnabled = verifyFastMoveCompatibility(move)
  const columnIds = Array.from(byColumn.keys()).sort((a, b) => a - b)
  const columns: InconsistentFormulaColumn[] = []

  for (let i = 0; i < columnIds.length; i += 1) {
    const column = columnIds[i]
    const rawCells = byColumn.get(column)!
    if (rawCells.length < minPattern) continue
    // Ensure ascending row order for deterministic sampleRow & repairs.
    rawCells.sort((a, b) => a.row - b.row)
    const colResult = analyzeColumnFormulas(column, rawCells, bottom, move, fastEnabled, minPattern, minShare)
    if (colResult) columns.push(colResult)
  }

  return { columns, truncated }
}

export interface InconsistentColumnResult {
  columns: InconsistentFormulaColumn[]
  /** True when the sheet held more formulas than one scan inspects. */
  truncated: boolean
}

/**
 * Groups repairs into vertical runs so callers can write a whole run with a
 * single `setValues` call (and a single undo step per run).
 */
export function groupRepairsIntoRuns(repairs: FormulaRepair[]): Array<{ column: number; startRow: number; formulas: string[] }> {
  const sorted = repairs.slice().sort((left, right) => left.column - right.column || left.row - right.row)
  const runs: Array<{ column: number; startRow: number; formulas: string[] }> = []
  sorted.forEach((repair) => {
    const last = runs[runs.length - 1]
    if (last && last.column === repair.column && last.startRow + last.formulas.length === repair.row) {
      last.formulas.push(repair.expected)
      return
    }
    runs.push({ column: repair.column, startRow: repair.row, formulas: [repair.expected] })
  })
  return runs
}
