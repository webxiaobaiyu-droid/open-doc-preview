import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'

export async function checkLongRow(page) {
  const paper = { width: 560, height: 480, left: 48, right: 48, top: 48, bottom: 48 }
  const expected = Array.from({ length: 32 }, (_, i) => '巡查第' + (i + 1) + '段')
  const [js, wasm] = await page.evaluate(
    async ({ paper, expected, hasWasm }) => {
      const { layout, fallback } = await import('/layout.js')
      const engines = [fallback()]
      if (hasWasm) {
        const { instance } = await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))
        engines.push(instance.exports)
      }
      // 显式换行并将行高固定为 360 twip（24 px），避免本机字体影响分页。
      const paragraph = lines => ({
        type: 'paragraph',
        lineRule: 'exact',
        line: 360,
        runs: lines.flatMap((text, i) => [...(i ? [{ break: 'line' }] : []), { text, size: 16 }]),
      })
      const cell = lines => ({ colSpan: 1, paragraphs: [paragraph(lines)] })
      const table = {
        type: 'table',
        grid: [96, 368],
        rows: [
          { header: true, cells: [cell(['区域']), cell(['检查事项'])] },
          { header: false, cells: [cell(['南堤']), cell(expected)] },
          { header: false, cells: [cell(['合计']), cell(['已复核'])] },
        ],
      }
      const blocks = [table, paragraph(['记录结束'])]
      // 无标题时，24 px 的表头和两个 80 px 的数据行可同页显示。
      // 加上标题后，当前页只能容纳表头和第一个数据行。
      const mergeRows = labels => ({
        ...table,
        rows: [
          table.rows[0],
          {
            minHeight: 80,
            cells: [{ ...cell(labels), vMerge: 'restart', align: 'center' }, cell(['首条'])],
          },
          {
            minHeight: 80,
            cells: [{ colSpan: 1, paragraphs: [], vMerge: 'continue' }, cell(['续条'])],
          },
        ],
      })
      const merged = mergeRows(['北堤'])
      const multiline = mergeRows(['北堤', '南堤', '东堤'])
      const dense = mergeRows(expected.slice(0, 7))
      const oversized = structuredClone(mergeRows(expected.slice(0, 4)))
      const largeHeader = {
        ...table,
        rows: [
          { ...table.rows[0], minHeight: 85 },
          { cells: [cell(['南堤']), cell(['首条'])] },
          { cells: [cell(['北堤']), cell(['续条'])] },
        ],
      }
      oversized.padding = { top: 6, bottom: 6 }
      for (const row of oversized.rows) {
        if (!row.header) {
          row.minHeight = 104
        }
        for (const c of row.cells) {
          for (const p of c.paragraphs) {
            p.line = 300
          }
        }
      }
      return engines.map(engine => {
        const render = (blocks, page = paper) =>
          layout({ blocks, page }, engine).map(({ rows, cells }) => ({
            rows: rows.map(row => ({
              text: row.items.map(item => item.text).join(''),
              y: row.y,
              x: row.items.map(item => item.x),
              baseline: row.baseline,
              clip: row.clip,
            })),
            bottoms: cells.map(cell => cell.y + cell.height),
            heights: cells.map(cell => cell.height),
          }))
        const shortPaper = { ...paper, height: paper.top + paper.bottom + 192 }
        // 正文高 100 px，扣除表头后剩 76 px。两种行高模式都要为单元格上下内边距共预留 10 px。
        const pictures = [false, true].map(exactHeight => {
          const image = { image: {}, width: 160, height: 160 }
          const photo = { padding: { top: 5, bottom: 5 }, paragraphs: [{ runs: [image] }] }
          const rows = [
            table.rows[0],
            { cells: [cell(['照片']), photo], exactHeight, minHeight: 60 },
          ]
          const [page] = layout(
            { blocks: [{ ...table, rows }], page: { ...paper, height: 196 } },
            engine,
          )
          const row = page.rows.find(row => row.items[0].image)
          return [
            row.baseline - row.items[0].height,
            row.items[0].width,
            row.items[0].height,
            row.clip.height,
          ]
        })
        return {
          pictures,
          pages: render(blocks),
          titled: render([paragraph(['巡查记录']), ...blocks]),
          together: render([merged], shortPaper),
          split: render([paragraph(['题名']), merged], shortPaper),
          multiline: render([paragraph(['题名']), multiline], shortPaper),
          dense: render([dense], { ...paper, height: paper.top + paper.bottom + 144 }),
          oversized: render([oversized], { ...paper, height: paper.top + paper.bottom + 110 }),
          largeHeader: render([largeHeader], { ...paper, height: paper.top + paper.bottom + 100 }),
        }
      })
    },
    { paper, expected, hasWasm },
  )

  if (hasWasm) {
    assert.deepEqual(wasm, js, 'JS and WASM should agree on tall rows and split merges')
  }
  const { pages, titled, together, split } = js
  assert.deepEqual(js.pictures, [
    [77, 66, 66, 76],
    [77, 50, 50, 60],
  ])
  // 85 px 的表头下只剩 15 px。若在续页重复表头，每行 24 px 的文字都会被裁剪。
  assert.deepEqual(
    js.largeHeader.map(p => p.rows.map(r => r.text)),
    [
      ['区域', '检查事项'],
      ['南堤', '首条', '北堤', '续条'],
    ],
  )
  const limit = paper.height - paper.bottom + 0.01
  assert.ok(pages.filter(page => page.rows.some(row => row.text.startsWith('巡查'))).length >= 3)
  for (const { rows, bottoms } of pages) {
    if (bottoms.length) {
      assert.deepEqual(
        rows.slice(0, 2).map(row => row.text),
        ['区域', '检查事项'],
      )
      assert.ok(
        bottoms.every(bottom => bottom <= limit),
        'Table exceeded the bottom margin',
      )
    }
    assert.ok(
      rows.every(row => row.y + 24 <= limit),
      'Line exceeded the bottom margin',
    )
    const lines = rows.filter(row => row.text.startsWith('巡查'))
    for (let i = 1; i < lines.length; i++) {
      assert.equal(lines[i].y - lines[i - 1].y, 24)
    }
  }
  const content = pages.flatMap(({ rows, bottoms }) =>
    rows.slice(bottoms.length ? 2 : 0).map(row => row.text),
  )
  assert.deepEqual(content, ['南堤', ...expected, '合计', '已复核', '记录结束'])

  // 首个数据行即使超高，也应从标题下的剩余空间开始排版。
  const first = titled[0].rows.map(row => row.text)
  assert.deepEqual(first.slice(0, 3), ['巡查记录', '区域', '检查事项'])
  assert.ok(first.includes(expected[0]), 'First data row should begin on the title page')
  const entries = titled
    .flatMap(page => page.rows.map(row => row.text))
    .filter(text => text.startsWith('巡查第'))
  assert.deepEqual(entries, expected)

  assert.equal(together.length, 1)
  assert.deepEqual(
    together[0].heights.toSorted((a, b) => a - b),
    [24, 24, 80, 80, 160],
  )
  assert.deepEqual(
    split.map(page => page.rows.map(row => row.text)),
    [
      ['题名', '区域', '检查事项', '北堤', '首条'],
      ['区域', '检查事项', '续条'],
    ],
  )
  for (const { heights, rows } of split) {
    assert.deepEqual(heights, [24, 24, 80, 80], 'Split at the row boundary in both columns')
    for (const { y, clip } of rows) {
      if (clip) {
        assert.ok(y >= clip.y && y + 24 <= clip.y + clip.height, 'Text clipped at a merge boundary')
      }
    }
  }
  // 垂直居中的三行标签跨越分页处。若只上移中间一行，它会与标题页的第一行重叠 12 px。
  const labels = js.multiline.map(page => page.rows.filter(row => row.text.endsWith('堤')))
  assert.deepEqual(
    labels.map(rows => rows.map(row => row.text)),
    [['北堤', '南堤'], ['东堤']],
  )
  assert.equal(labels[0][1].y - labels[0][0].y, 24)
  for (const { y, clip } of labels.flat()) {
    assert.ok(y >= clip.y && y + 24 <= clip.y + clip.height)
  }

  // 两个 84 px 的片段无法直接容纳 7 行高 24 px 的文字，重排后第 4 行不能被裁剪或与其他行重叠。
  // 同时验证单个数据行超出可用页高时，跨行合并的标签仍完整显示。
  assert.equal(js.dense.length, 2)
  assert.equal(js.oversized.length, 3)
  for (const [pages, count, line, header, height] of [
    [js.dense, 7, 24, 24, 144],
    [js.oversized, 4, 20, 32, 110],
  ]) {
    const labels = pages.map(page => page.rows.filter(row => row.text.startsWith('巡查')))
    assert.deepEqual(
      labels.flat().map(r => r.text),
      expected.slice(0, count),
    )
    for (const rows of labels) {
      let bottom = paper.top + header
      for (const { y, clip } of rows) {
        assert.ok(y >= bottom && y >= clip.y && y + line <= clip.y + clip.height)
        bottom = y + line
      }
      assert.ok(bottom <= paper.top + height)
    }
  }
}
