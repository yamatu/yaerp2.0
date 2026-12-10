import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_CELL_PADDING,
  DEFAULT_HYPERLINK_COLOR,
  computeFastHyperlinkHoverRect,
  computeFastWrappedLines,
  extractSimpleUniformHyperlink,
  sliceVisibleSingleLineText,
} from './univer-long-url-helpers.ts'

const TAOBAO_URL =
  'https://item.taobao.com/item.htm?abbucket=7&id=566115204735&mi_id=00002dBxeIOkAUWFFLH6Vb6P0R9hJnd6JjUVrc_T42bU9D4&ns=1&priceTId=214783aa17960258400008658e10e9&skuId=4689618384258&spm=a21n57.1.hoverItem.3&utparam=%7B%22aplus_abtest%22%3A%22a5fd708ce418b1d443888ae4995d7ca9%22%7D&xxc=taobaoSearch'

function mockMeasureText(sample) {
  let width = 0
  for (let i = 0; i < sample.length; i += 1) {
    width += sample.charCodeAt(i) > 127 ? 12 : 6.5
  }
  return { width, fontBoundingBoxAscent: 11, fontBoundingBoxDescent: 3 }
}

test('extractSimpleUniformHyperlink matches Univer & Excel-imported Taobao URL cells', () => {
  const univerCell = {
    p: {
      id: '__INTERNAL_EDITOR__',
      body: {
        dataStream: `${TAOBAO_URL}\r\n`,
        textRuns: [{ st: 0, ed: TAOBAO_URL.length, ts: { cl: { rgb: '#1155CC' }, ul: { s: 1 } } }],
        customRanges: [
          { rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: TAOBAO_URL.length - 1, properties: { url: TAOBAO_URL } },
        ],
      },
    },
  }
  const meta1 = extractSimpleUniformHyperlink(univerCell, { ff: 'Arial', fs: 10 })
  assert.ok(meta1)
  assert.equal(meta1.text, TAOBAO_URL)
  assert.equal(meta1.color, '#1155CC')
  assert.equal(meta1.underline, true)
  assert.equal(meta1.customRange.properties.url, TAOBAO_URL)

  // Excel-imported hyperlink with empty textRuns defaults to Univer hyperlink blue + underline
  const excelImported = {
    p: {
      id: 'd',
      body: {
        dataStream: `${TAOBAO_URL}\r\n`,
        textRuns: [],
        customRanges: [
          { rangeId: 'r2', rangeType: 0, startIndex: 0, endIndex: TAOBAO_URL.length - 1, properties: { url: TAOBAO_URL } },
        ],
      },
    },
  }
  const meta2 = extractSimpleUniformHyperlink(excelImported, { ff: 'Arial', fs: 10 })
  assert.ok(meta2)
  assert.equal(meta2.color, DEFAULT_HYPERLINK_COLOR)
  assert.equal(meta2.underline, true)
})

test('extractSimpleUniformHyperlink falls back for complex rich text (multi-paragraph, drawings, partial link, mixed colors)', () => {
  // Multi-paragraph rich text
  assert.equal(
    extractSimpleUniformHyperlink(
      {
        p: {
          body: {
            dataStream: 'line1\rline2\r\n',
            customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: 10, properties: { url: 'https://a.com' } }],
          },
        },
      },
      {}
    ),
    null
  )

  // Embedded drawing/image in cell
  assert.equal(
    extractSimpleUniformHyperlink(
      {
        p: {
          drawingsOrder: ['img-1'],
          body: {
            dataStream: `${TAOBAO_URL}\r\n`,
            customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: TAOBAO_URL.length - 1, properties: { url: TAOBAO_URL } }],
          },
        },
      },
      {}
    ),
    null
  )

  // Mixed inline run colors
  assert.equal(
    extractSimpleUniformHyperlink(
      {
        p: {
          body: {
            dataStream: 'hello world\r\n',
            textRuns: [
              { st: 0, ed: 5, ts: { cl: { rgb: '#ff0000' } } },
              { st: 5, ed: 11, ts: { cl: { rgb: '#0000ff' } } },
            ],
            customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 0, endIndex: 10, properties: { url: 'https://a.com' } }],
          },
        },
      },
      {}
    ),
    null
  )

  // Partial hyperlink inside plain sentence
  assert.equal(
    extractSimpleUniformHyperlink(
      {
        p: {
          body: {
            dataStream: '查看商品 https://a.com\r\n',
            customRanges: [{ rangeId: 'r1', rangeType: 0, startIndex: 5, endIndex: 17, properties: { url: 'https://a.com' } }],
          },
        },
      },
      {}
    ),
    null
  )
})

test('sliceVisibleSingleLineText slices 277-char Taobao URL to visible clip width with minimal measure calls', () => {
  let measureCalls = 0
  const measureWidth = (s) => {
    measureCalls += 1
    return mockMeasureText(s).width
  }
  const sliced = sliceVisibleSingleLineText(TAOBAO_URL, 180, measureWidth)
  assert.equal(sliced.truncated, true)
  assert.ok(sliced.text.startsWith('https://item.taobao.com/'))
  assert.ok(sliced.text.length < 45, `expected short visible prefix, got ${sliced.text.length}`)
  assert.ok(sliced.width >= 180, 'sliced width must cover full visible cell width')
  assert.ok(measureCalls <= 12, `expected <= 12 binary-search measure calls, got ${measureCalls}`)
})

test('computeFastWrappedLines wraps 277-char Taobao URL cleanly in O(N) and early-exits when top-aligned', () => {
  const full = computeFastWrappedLines(TAOBAO_URL, '10pt Arial-test', 176, 26, 2 /* MIDDLE */, 0, mockMeasureText)
  assert.ok(full.lines.length >= 10)
  assert.equal(full.lines.map((l) => l.text).join(''), TAOBAO_URL)
  for (const line of full.lines) {
    assert.ok(line.width <= 176 + 1, `line exceeded width: ${line.width}`)
  }

  const topClipped = computeFastWrappedLines(TAOBAO_URL, '10pt Arial-test', 176, 26, 1 /* TOP */, 0, mockMeasureText)
  assert.ok(topClipped.lines.length <= 4, `expected early-exit for TOP align in 26px cell, got ${topClipped.lines.length}`)
})

test('computeFastHyperlinkHoverRect covers cell width and overflow span accurately', () => {
  const rectBlocked = computeFastHyperlinkHoverRect({
    text: TAOBAO_URL,
    fontString: '10pt Arial-test',
    wrapStrategy: 1, // OVERFLOW
    horizontalAlign: 0,
    verticalAlign: 2, // MIDDLE
    cellWidth: 180,
    cellHeight: 28,
    overflowWidth: 180,
    padding: DEFAULT_CELL_PADDING,
    measureText: mockMeasureText,
  })
  assert.ok(rectBlocked.left >= 0 && rectBlocked.right >= 170)
  assert.ok(rectBlocked.top >= 0 && rectBlocked.bottom <= 28)

  const rectOverflow = computeFastHyperlinkHoverRect({
    text: TAOBAO_URL,
    fontString: '10pt Arial-test',
    wrapStrategy: 1,
    horizontalAlign: 0,
    verticalAlign: 2,
    cellWidth: 180,
    cellHeight: 28,
    overflowWidth: 900,
    padding: DEFAULT_CELL_PADDING,
    measureText: mockMeasureText,
  })
  assert.ok(rectOverflow.right > 800, `expected overflow hover hit-box > 800px, got ${rectOverflow.right}`)
})
