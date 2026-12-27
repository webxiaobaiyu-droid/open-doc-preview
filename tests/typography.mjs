import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'
import { strToU8 } from 'fflate'
import { docxSample, word as ns } from './docx-sample.mjs'

function typographySample() {
  const paragraph = (text, props = '', format = '') =>
    '<w:p><w:pPr><w:pStyle w:val="Body"/>' +
    props +
    '</w:pPr>' +
    '<w:r><w:rPr>' +
    format +
    '</w:rPr><w:t>' +
    text +
    '</w:t></w:r></w:p>'
  const body =
    paragraph('中A7é。') +
    paragraph('城W3', '', '<w:rFonts w:ascii="Courier New"/>') +
    paragraph(
      '第三段',
      '<w:contextualSpacing w:val="0"/><w:spacing w:before="180"/>' +
        '<w:ind w:left="600" w:hangingChars="100"/>',
    ) +
    paragraph('第四段', '<w:ind w:firstLine="0"/>', '<w:rFonts w:eastAsia="微软雅黑"/>')
  return [
    ...docxSample(body, {
      'word/styles.xml': strToU8(
        '<w:styles xmlns:w="' +
          ns +
          '">' +
          '<w:style w:type="paragraph" w:styleId="Body"><w:pPr><w:contextualSpacing/>' +
          '<w:spacing w:before="90" w:after="150" w:line="360" w:lineRule="exact"/>' +
          '<w:ind w:firstLine="150" w:firstLineChars="200"/></w:pPr>' +
          '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Georgia" w:eastAsia="SimSun"/>' +
          '<w:sz w:val="30"/></w:rPr></w:style></w:styles>',
      ),
    }),
  ]
}

async function checkFontChange(page) {
  const data = docxSample(
    '<w:p><w:r><w:rPr><w:rFonts w:ascii="ReviewSans"/><w:sz w:val="45"/></w:rPr><w:t>' +
      'i'.repeat(90) +
      '</w:t></w:r></w:p>',
  )
  const results = await page.evaluate(
    async bytes => {
      const { parseDocx } = await import('/docx.js')
      const { layout } = await import('/layout.js')
      const sample = () => {
        const rows = layout(parseDocx(new Uint8Array(bytes)))[0].rows
        const item = rows[0].items[0]
        const context = document.createElement('canvas').getContext('2d')
        context.font = item.font
        const metrics = context.measureText('国Mg')
        return {
          width: item.width,
          expected: context.measureText('i').width,
          height: rows[0].height,
          expectedHeight: metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent,
          lines: rows.length,
        }
      }
      const before = sample()
      const buffer = await (
        await fetch('/pdf-assets/standard_fonts/LiberationSans-Regular.ttf')
      ).arrayBuffer()
      const face = await new FontFace('ReviewSans', buffer).load()
      document.fonts.add(face)
      await document.fonts.ready
      const after = sample()
      document.fonts.delete(face)
      return [before, after, sample()]
    },
    [...data],
  )
  for (const sample of results) {
    assert.ok(Math.abs(sample.width - sample.expected) < 1e-5, JSON.stringify(sample))
    if (sample.expectedHeight) {
      assert.equal(sample.height, sample.expectedHeight)
    }
  }
  assert.deepEqual(results[0], results[2])
}

export async function checkTypography(page) {
  await checkFontChange(page)
  const [js, wasm] = await page.evaluate(
    async ({ bytes, hasWasm }) => {
      const { parseDocx } = await import('/docx.js')
      const { layout, fallback } = await import('/layout.js')
      const doc = parseDocx(new Uint8Array(bytes))
      const engines = [fallback()]
      if (hasWasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      const ctx = document.createElement('canvas').getContext('2d')
      return engines.map(engine => {
        const [{ rows }] = layout(doc, engine)
        const letters = rows[0].items
        ctx.font = '20px Arial'
        const expected = ctx.measureText('A').width + ctx.measureText('7').width

        // 按本机字体实测宽度，让断行边界恰好落在两个不同格式的文本片段之间。
        function wrap(a, b) {
          const paragraph = {
            type: 'paragraph',
            runs: [{ text: a }, { text: b, color: '#445566' }],
          }
          const line = layout([paragraph], engine)[0].rows[0]
          const width = line.items.slice(0, 3).reduce((sum, item) => sum + item.width, 0.1)
          return layout({ page: { width: 176 + width }, blocks: [paragraph] }, engine)[0].rows.map(
            row => row.items.map(item => item.text).join(''),
          )
        }

        return {
          fonts: rows.map(row => row.items.map(i => i.font)),
          expected,
          actual: letters[3].x - letters[1].x,
          positions: rows.map(row => [row.items[0].x, row.y]),
          open: wrap('甲乙［', '丙丁'),
          close: wrap('甲乙丙', '］丁'),
          pair: wrap('甲乙—', '—丁'),
        }
      })
    },
    { hasWasm, bytes: typographySample() },
  )
  const [mixed, override, , sans] = js.fonts
  assert.match(mixed[0], /"SimSun".*"Songti SC"/)
  assert.match(mixed[1], /20px "Arial"/)
  assert.equal(mixed[2], mixed[1])
  assert.match(mixed[3], /20px "Georgia"/)
  assert.equal(mixed[4], mixed[0])
  assert.ok(Math.abs(js.expected - js.actual) < 1e-6, '测量和绘制须使用相同的西文字体')
  assert.equal(override[0], mixed[0])
  assert.match(override[1], /20px "Courier New"/)
  assert.match(sans[0], /"微软雅黑".*"PingFang SC".*sans-serif/)
  // 字号为 20 px，首行缩进两字符。同样式段落仅取消启用 contextualSpacing 一侧的间距。
  // 段落直接设置的绝对缩进应覆盖样式中的字符缩进。
  assert.deepEqual(js.positions, [
    [128, 94],
    [128, 118],
    [108, 154],
    [88, 188],
  ])
  assert.deepEqual(js.open, ['甲乙', '［丙丁'])
  assert.deepEqual(js.close, ['甲乙', '丙］丁'])
  assert.deepEqual(js.pair, ['甲乙', '——丁'])
  if (hasWasm) {
    assert.deepEqual(wasm, js)
  }
}
