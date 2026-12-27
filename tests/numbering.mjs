import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'
import { strToU8, zipSync } from 'fflate'

const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const level = (i, fmt, text, extra = '') =>
  '<w:lvl w:ilvl="' +
  i +
  '"><w:start w:val="1"/>' +
  '<w:numFmt w:val="' +
  fmt +
  '"/><w:lvlText w:val="' +
  text +
  '"/>' +
  extra +
  '<w:pPr><w:ind w:left="' +
  (i + 1) * 600 +
  '" w:hanging="600"/></w:pPr></w:lvl>'
const list = (id, i = 0) =>
  '<w:numPr><w:ilvl w:val="' + i + '"/><w:numId w:val="' + id + '"/></w:numPr>'
const p = (text, prop = list(1)) =>
  '<w:p><w:pPr>' +
  prop +
  '<w:spacing w:line="300" w:lineRule="exact"/>' +
  '</w:pPr><w:r><w:t>' +
  text +
  '</w:t></w:r></w:p>'
const style = '<w:pStyle w:val="Sub"/>'

function sample(withDefinitions) {
  const doc =
    '<w:document xmlns:w="' +
    ns +
    '"><w:body>' +
    p('甲') +
    p('乙', style) +
    p('丙', list(1, 1)) +
    p('丁', list(1, 2)) +
    p('戊') +
    p('己', style) +
    p('3.</w:t></w:r><w:r><w:t>手写') +
    p('庚') +
    p('辛', list(2)) +
    p('略', style + list(0)) +
    p('壬</w:t><w:br/><w:t>续', list(1) + '<w:ind w:left="900"/>') +
    p('癸', list(2, 1)) +
    p('无', '') +
    '<w:sectPr><w:pgSz w:w="6000" w:h="4500"/><w:pgMar w:top="1500" w:bottom="1500" w:left="600" w:right="600"/>' +
    '</w:sectPr></w:body></w:document>'
  const definitions =
    '<w:numbering xmlns:w="' +
    ns +
    '"><w:abstractNum w:abstractNumId="5">' +
    level(0, 'decimal', '%1.', '<w:rPr><w:color w:val="123456"/></w:rPr>') +
    level(1, 'lowerLetter', '%1.%2)', style) +
    level(2, 'bullet', '&#xF0B7;') +
    '</w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="5"/></w:num>' +
    '<w:num w:numId="2"><w:abstractNumId w:val="5"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="7"/>' +
    '</w:lvlOverride><w:lvlOverride w:ilvl="1">' +
    level(1, 'upperRoman', '%1-%2') +
    '</w:lvlOverride></w:num></w:numbering>'
  return [
    ...zipSync({
      'word/document.xml': strToU8(doc),
      'word/styles.xml': strToU8(
        '<w:styles xmlns:w="' +
          ns +
          '"><w:style w:type="paragraph" w:styleId="Sub">' +
          '<w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style></w:styles>',
      ),
      ...(withDefinitions && { 'word/numbering.xml': strToU8(definitions) }),
    }),
  ]
}

export async function checkNumbering(page) {
  const result = await page.evaluate(
    async ({ bytes, missing, hasWasm }) => {
      const { parseDocx } = await import('/docx.js')
      const { layout, fallback } = await import('/layout.js')
      const doc = parseDocx(new Uint8Array(bytes))
      const absent = parseDocx(new Uint8Array(missing))
      const engines = [fallback()]
      if (hasWasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      const pages = engines.map(engine =>
        layout(doc, engine).map(({ rows }) =>
          rows.map(({ items }) => ({
            text: items.map(i => i.text).join(''),
            x: items[0].x,
            body: items.at(-1).x,
            color: items[0].color,
            overlaps: items.some(
              (item, i) => i && item.x + 1e-6 < items[i - 1].x + items[i - 1].width,
            ),
          })),
        ),
      )
      return {
        pages,
        warnings: doc.warnings,
        missing: absent.warnings,
        first: layout(absent)[0].rows[0].items[0].text,
      }
    },
    { bytes: sample(true), missing: sample(false), hasWasm },
  )
  const [js, wasm] = result.pages
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(
    js.map(rows => rows.map(r => r.text)),
    [
      ['1.甲', '1.a)乙', '1.b)丙', '•丁', '2.戊'],
      ['2.a)己', '3.手写', '4.庚', '7.辛', '略'],
      ['5.壬', '续', '7-I癸', '无'],
    ],
  )
  assert.deepEqual(
    js[0].map(r => [r.x, r.body]),
    [
      [40, 80],
      [80, 120],
      [80, 120],
      [120, 160],
      [40, 80],
    ],
  )
  assert.deepEqual(
    js[2].slice(0, 2).map(r => [r.x, r.body]),
    [
      [60, 100],
      [100, 100],
    ],
  )
  assert.equal(js[0][0].color, '#123456')
  assert.ok(js.flat().every(r => !r.overlaps))
  assert.match(result.missing.join(''), /编号/)
  assert.equal(result.first, '甲')
  if (hasWasm) {
    assert.deepEqual(wasm, js)
  }
}
