import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildFormulaClipboardPayloadFromSidecar,
  buildUniverHyperlinkCellDoc,
  CLIPBOARD_CELL_TYPE_NUMBER,
  CLIPBOARD_CELL_TYPE_STRING,
  cloneRichTextWithFreshHyperlinkIds,
  extractCopyIdFromHtml,
  extractSidecarCellHyperlinkUrl,
  parseExternalClipboardCell,
  parseFormattedClipboardNumber,
  parsePlainTextClipboardCell,
  shouldRouteSingleCellTextThroughHtmlPaste,
  unwrapExcelQuotedTextFormula,
} from './univer-clipboard-format.ts'

test('parseFormattedClipboardNumber handles currency, percent, thousands, accounting negatives and spurious leading equals', () => {
  assert.deepEqual(parseFormattedClipboardNumber('¥1,234.56 '), {
    value: 1234.56,
    pattern: '¥#,##0.00',
    hadLeadingEquals: false,
  })
  assert.deepEqual(parseFormattedClipboardNumber('=¥1,234.56'), {
    value: 1234.56,
    pattern: '¥#,##0.00',
    hadLeadingEquals: true,
  })
  assert.deepEqual(parseFormattedClipboardNumber('=$99.50'), {
    value: 99.5,
    pattern: '$#,##0.00',
    hadLeadingEquals: true,
  })
  assert.deepEqual(parseFormattedClipboardNumber('45.60%'), {
    value: 0.456,
    pattern: '0.00%',
    hadLeadingEquals: false,
  })
  assert.deepEqual(parseFormattedClipboardNumber('=45.60%'), {
    value: 0.456,
    pattern: '0.00%',
    hadLeadingEquals: true,
  })
  assert.deepEqual(parseFormattedClipboardNumber('12,345.00'), {
    value: 12345,
    pattern: '#,##0.00',
    hadLeadingEquals: false,
  })
  assert.deepEqual(parseFormattedClipboardNumber('=12,345.00'), {
    value: 12345,
    pattern: '#,##0.00',
    hadLeadingEquals: true,
  })
  assert.deepEqual(parseFormattedClipboardNumber('(1,234.50)'), {
    value: -1234.5,
    pattern: '#,##0.00;(#,##0.00)',
    hadLeadingEquals: false,
  })
  assert.deepEqual(parseFormattedClipboardNumber('=1234.56'), {
    value: 1234.56,
    pattern: undefined,
    hadLeadingEquals: true,
  })
})

test('parseFormattedClipboardNumber never corrupts real formulas, leading-zero codes, dates, or long IDs', () => {
  assert.equal(parseFormattedClipboardNumber('=A2*2'), null)
  assert.equal(parseFormattedClipboardNumber('=SUM(A2:A10)'), null)
  assert.equal(parseFormattedClipboardNumber('=100+200'), null)
  assert.equal(parseFormattedClipboardNumber('=HYPERLINK("https://example.com","官网")'), null)
  assert.equal(parseFormattedClipboardNumber('00123'), null)
  assert.equal(parseFormattedClipboardNumber('2026-12-10'), null)
  assert.equal(parseFormattedClipboardNumber('1,2,3'), null)
  assert.equal(parseFormattedClipboardNumber('6222021234567890123'), null)
})

test('unwrapExcelQuotedTextFormula and plain/external cell parsers preserve leading zeros and strip spurious equals', () => {
  assert.equal(unwrapExcelQuotedTextFormula('="00123"'), '00123')
  assert.equal(unwrapExcelQuotedTextFormula('=""'), null)

  assert.deepEqual(parsePlainTextClipboardCell('="00123"'), { v: '00123', t: CLIPBOARD_CELL_TYPE_STRING })
  assert.deepEqual(parsePlainTextClipboardCell('00123'), { v: '00123', t: CLIPBOARD_CELL_TYPE_STRING })
  assert.deepEqual(parsePlainTextClipboardCell('=¥1,234.56'), { v: 1234.56, t: CLIPBOARD_CELL_TYPE_NUMBER })
  assert.deepEqual(parsePlainTextClipboardCell('¥1,234.56 '), { v: 1234.56, t: CLIPBOARD_CELL_TYPE_NUMBER })
  assert.deepEqual(parsePlainTextClipboardCell('45.60%'), { v: 0.456, t: CLIPBOARD_CELL_TYPE_NUMBER })
  assert.deepEqual(parsePlainTextClipboardCell('=A2*2'), { v: '=A2*2', t: CLIPBOARD_CELL_TYPE_STRING })

  assert.deepEqual(parseExternalClipboardCell('="00123"'), {
    v: '00123',
    t: CLIPBOARD_CELL_TYPE_STRING,
    pattern: '@',
  })
  assert.deepEqual(parseExternalClipboardCell('00123', '@'), {
    v: '00123',
    t: CLIPBOARD_CELL_TYPE_STRING,
    pattern: '@',
  })
  assert.deepEqual(parseExternalClipboardCell('=¥1,234.56'), {
    v: 1234.56,
    t: CLIPBOARD_CELL_TYPE_NUMBER,
    pattern: '¥#,##0.00',
  })
  assert.equal(shouldRouteSingleCellTextThroughHtmlPaste('=¥1,234.56'), true)
  assert.equal(shouldRouteSingleCellTextThroughHtmlPaste('="00123"'), true)
  assert.equal(shouldRouteSingleCellTextThroughHtmlPaste('=A2*2'), false)
})

test('hyperlink document builder, rangeId cloning, and sidecar formula payload work cleanly', () => {
  const doc = buildUniverHyperlinkCellDoc('查看官网', 'https://example.com/quote', '报价链接')
  const url = extractSidecarCellHyperlinkUrl({ p: doc })
  assert.equal(url, 'https://example.com/quote')

  const cloned = cloneRichTextWithFreshHyperlinkIds(doc)
  const origId = doc.body.customRanges[0].rangeId
  const clonedId = cloned.body.customRanges[0].rangeId
  assert.notEqual(origId, clonedId)
  assert.equal(extractCopyIdFromHtml('<table data-copy-id="abc123"></table>'), 'abc123')

  const payload = buildFormulaClipboardPayloadFromSidecar({
    copyId: 'abc123',
    ts: Date.now(),
    origin: { row: 1, col: 0 },
    rowCount: 1,
    colCount: 6,
    cells: {
      '0:0': { v: 1234.56, t: 2, s: { n: { pattern: '¥#,##0.00' } } },
      '0:4': { v: 2469.12, t: 2, f: '=A2*2', s: { n: { pattern: '¥#,##0.00' } } },
    },
  })
  assert.ok(payload)
  const parsed = JSON.parse(payload)
  assert.deepEqual(parsed, {
    rowCount: 1,
    columnCount: 6,
    origin: { row: 1, column: 0 },
    formulas: [{ row: 0, column: 4, f: '=A2*2' }],
  })
})
