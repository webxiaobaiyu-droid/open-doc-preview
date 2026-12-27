import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'

export async function checkParagraphs(page) {
  const [js, wasm] = await page.evaluate(async hasWasm => {
    const { layout, fallback } = await import('/layout.js')
    const engines = [fallback()]
    if (hasWasm) {
      const { instance } = await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))
      engines.push(instance.exports)
    }
    // 正文区恰好容纳 5 行，每行固定为 300 twip（20 px），排除字体度量差异。
    const paper = { width: 500, height: 300, left: 50, right: 50, top: 100, bottom: 100 }
    const paragraph = (text, props = {}) => ({
      type: 'paragraph',
      lineRule: 'exact',
      line: 300,
      runs: text
        .split('|')
        .flatMap((part, i) => [...(i ? [{ break: 'line' }] : []), { text: part, size: 16 }]),
      ...props,
    })
    return engines.map(engine => {
      const render = (...blocks) => layout({ blocks, page: paper }, engine)
      const text = (...blocks) =>
        render(...blocks).map(({ rows }) =>
          rows.map(row => row.items.map(item => item.text).join('')),
        )
      const hanging = render(paragraph('甲|乙', { left: 30, right: 20, indent: -12 }))[0].rows
      // 按本机字体实测字宽，确保可用行宽的边界落在单词内部。
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.font = hanging[0].items[0].font
      const right = 400 - 20.1 * ctx.measureText('中').width
      const prefix = '中'.repeat(19)
      const image = (height, width = height * 2) => ({ image: {}, width, height })
      const word = text => ({ text, size: 16 })
      const line = { break: 'line' }
      const mixed = (runs, props) => paragraph('', { runs, ...props })
      const sequence = (steps, props) =>
        mixed(
          steps.flatMap((step, i) => [
            ...(i ? [line] : []),
            typeof step === 'number' ? image(step) : word(step),
          ]),
          props,
        )
      const pages = (...blocks) =>
        render(...blocks).map(page =>
          page.rows.map(row =>
            row.items.map(item => (item.image ? item.height : item.text)).join(''),
          ),
        )
      const indented = layout(
        {
          page: { ...paper, width: 360 },
          blocks: [mixed([image(100, 500), image(100, 500)], { indent: 50 })],
        },
        engine,
      )
      const full = render(sequence(['上', 100, '下']))
      // 图片与文字共用基线时，同时检查行框和字形的实际边界，覆盖图片在文字前后的两种顺序。
      const inline = [
        [image(100), word('g')],
        [word('g'), image(100)],
      ].map(runs => {
        const [
          {
            rows: [row],
          },
        ] = render(mixed(runs))
        const pic = row.items.find(i => i.image)
        const glyph = row.items.find(i => i.text)
        ctx.font = glyph.font
        const ink = ctx.measureText(glyph.text)
        return {
          top: row.baseline - pic.height,
          bottom: row.y + row.height,
          inkTop: row.baseline - ink.actualBoundingBoxAscent,
          inkBottom: row.baseline + ink.actualBoundingBoxDescent,
          ratio: pic.width / pic.height,
          separation: row.items[1].x - row.items[0].x - row.items[0].width,
        }
      })
      return {
        indented: indented.map(p => p.rows.map(r => r.items.map(i => [i.x, i.width, i.height]))),
        full: full.map(p => p.rows.map(r => [r.y, r.height, r.items[0].text || '图'])),
        inline,
        keepImage: pages(paragraph('1|2'), sequence(['甲', 50], { keepLines: true })),
        keepCaption: pages(
          paragraph('1'),
          sequence(['题', 50], { keepNext: true }),
          paragraph('注'),
        ),
        nextImage: pages(
          paragraph('1'),
          paragraph('题', { keepNext: true }),
          sequence(['甲', 50], { keepLines: true }),
        ),
        nextWidow: pages(
          paragraph('1'),
          paragraph('题', { keepNext: true }),
          sequence(['甲', 40, '乙'], { widowControl: true }),
        ),
        widowImage: pages(paragraph('1'), sequence(['甲', 40, '乙', '丙'], { widowControl: true })),
        orphanImage: pages(paragraph('1|2'), sequence(['甲', 50, '乙'], { widowControl: true })),
        tall: pages(paragraph('1'), sequence(['甲', 50, '乙', 40], { keepLines: true })),
        manual: pages(
          mixed([word('甲'), line, image(50), { break: 'page' }, word('乙')], { keepLines: true }),
        ),
        hanging: hanging.map(row => [row.items[0].x, row.y]),
        headings: text(
          paragraph('1|2|3'),
          paragraph('大标题', { keepNext: true }),
          paragraph('副标题', { keepNext: true }),
          paragraph('正文'),
        ),
        long: text(...Array.from('123456789', n => paragraph(n, { keepNext: true }))),
        boundary: text(
          paragraph('1|2|3'),
          paragraph('大', { keepNext: true }),
          paragraph('小', { keepNext: true }),
          paragraph('正文', { pageBreakBefore: true }),
        ),
        keepNext: text(paragraph('1|2|3|4'), paragraph('题', { keepNext: true }), paragraph('文')),
        keepLines: text(paragraph('1|2|3'), paragraph('甲|乙|丙', { keepLines: true })),
        widow: text(paragraph('1'), paragraph('甲|乙|丙|丁|戊', { widowControl: true })),
        orphan: text(paragraph('1|2|3|4'), paragraph('甲|乙|丙', { widowControl: true })),
        mixed: text(
          paragraph(prefix + 'example', { right }),
          paragraph(prefix + '中。', { right }),
        ),
      }
    })
  }, hasWasm)
  assert.deepEqual(js.hanging, [
    [68, 100],
    [80, 120],
  ])
  assert.deepEqual(js.keepNext, [
    ['1', '2', '3', '4'],
    ['题', '文'],
  ])
  for (const result of [js, wasm].filter(Boolean)) {
    assert.deepEqual(result.headings, [
      ['1', '2', '3'],
      ['大标题', '副标题', '正文'],
    ])
    assert.deepEqual(result.boundary, [['1', '2', '3', '大', '小'], ['正文']])
    assert.equal(result.long.flat().join(''), '123456789')
    assert.ok(result.long.every(lines => lines.length > 0 && lines.length <= 5))
  }
  assert.deepEqual(js.keepLines, [
    ['1', '2', '3'],
    ['甲', '乙', '丙'],
  ])
  assert.deepEqual(js.widow, [
    ['1', '甲', '乙', '丙'],
    ['丁', '戊'],
  ])
  assert.deepEqual(js.orphan, [
    ['1', '2', '3', '4'],
    ['甲', '乙', '丙'],
  ])
  const prefix = '中'.repeat(19)
  assert.deepEqual(js.mixed, [[prefix, 'example', prefix, '中。']])
  assert.deepEqual(js.indented, [[[[100, 210, 42]], [[50, 260, 52]]]])
  assert.deepEqual(js.full, [[[100, 20, '上']], [[100, 100, '图']], [[100, 20, '下']]])
  for (const { top, bottom, inkTop, inkBottom, ratio, separation } of js.inline) {
    assert.ok(top >= 100 && bottom <= 200 && inkTop >= 100 && inkBottom <= 200)
    assert.equal(ratio, 2)
    assert.ok(separation >= -1e-7, 'Inline image overlaps text')
  }
  assert.deepEqual(js.keepImage, [
    ['1', '2'],
    ['甲', '50'],
  ])
  assert.deepEqual(js.keepCaption, [['1'], ['题', '50', '注']])
  assert.deepEqual(js.nextImage, [['1'], ['题', '甲', '50']])
  assert.deepEqual(js.nextWidow, [['1'], ['题', '甲', '40', '乙']])
  assert.deepEqual(js.widowImage, [
    ['1', '甲', '40'],
    ['乙', '丙'],
  ])
  assert.deepEqual(js.orphanImage, [
    ['1', '2'],
    ['甲', '50', '乙'],
  ])
  assert.deepEqual(js.tall, [
    ['1', '甲', '50'],
    ['乙', '40'],
  ])
  assert.deepEqual(js.manual, [['甲', '50'], ['乙']])
  if (hasWasm) {
    assert.deepEqual(wasm, js, 'JS and WASM paragraph layout should agree')
  }
}
