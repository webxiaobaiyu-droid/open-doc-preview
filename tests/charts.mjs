import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'
import { strToU8, zipSync } from 'fflate'

const schema = 'http://schemas.openxmlformats.org/'
const chartNs = schema + 'drawingml/2006/chart'
const relNs = schema + 'officeDocument/2006/relationships'
const rich = text =>
  '<c:title><c:tx><c:rich><a:p><a:r><a:t>' + text + '</a:t></a:r></a:p></c:rich></c:tx></c:title>'
const points = data =>
  '<c:ptCount val="' +
  data.length +
  '"/>' +
  data
    .map((value, i) =>
      value == null ? '' : '<c:pt idx="' + i + '"><c:v>' + value + '</c:v></c:pt>',
    )
    .reverse()
    .join('')

function chart(mode) {
  const axes =
    '<c:catAx>' +
    rich('季度') +
    '</c:catAx><c:valAx><c:scaling><c:min val="-2"/><c:max val="10"/>' +
    '</c:scaling><c:majorUnit val="3"/>' +
    rich('人次') +
    '</c:valAx>'
  const series =
    '<c:ser><c:tx><c:strRef><c:strCache>' +
    points(['南站']) +
    '</c:strCache></c:strRef></c:tx>' +
    '<c:spPr><a:ln><a:solidFill><a:srgbClr val="173F76"/></a:solidFill></a:ln></c:spPr>' +
    '<c:cat><c:strRef><c:f>表!B1:B4</c:f>' +
    (mode === 'missingCategory'
      ? ''
      : '<c:strCache>' + points(['春', '夏', '秋', '冬']) + '</c:strCache>') +
    '</c:strRef></c:cat>' +
    '<c:val><c:numRef><c:f>表!A1:A4</c:f>' +
    (mode === 'missing' ? '' : '<c:numCache>' + points([-2, null, 7, 1]) + '</c:numCache>') +
    '</c:numRef></c:val></c:ser>'
  const extra =
    '<c:ser><c:tx><c:v>北站</c:v></c:tx><c:val><c:numLit>' +
    points([0, 4, 2, 6]) +
    '</c:numLit></c:val></c:ser>'
  const type = mode === 'bar' ? 'barChart' : 'lineChart'
  return strToU8(
    '<c:chartSpace xmlns:c="' +
      chartNs +
      '" xmlns:a="' +
      schema +
      'drawingml/2006/main"><c:chart>' +
      rich('双向客流') +
      '<c:plotArea><c:' +
      type +
      '>' +
      series +
      (mode === 'missing' ? '' : extra) +
      '</c:' +
      type +
      '>' +
      axes +
      '</c:plotArea><c:legend/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>',
  )
}

function fixture(mode) {
  const drawing =
    '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="4572000" cy="2476500"/>' +
    '<a:graphic><a:graphicData uri="' +
    chartNs +
    '"><c:chart r:id="trend"/></a:graphicData></a:graphic>' +
    '</wp:inline></w:drawing></w:r></w:p>'
  const target =
    mode === 'link'
      ? 'TargetMode="External" Target="https://example.invalid/c.xml"'
      : 'Target="charts/chart1.xml"'
  return [
    ...zipSync({
      'word/charts/chart1.xml': chart(mode),
      'word/_rels/document.xml.rels': strToU8(
        '<Relationships><Relationship Id="trend" Type="' +
          relNs +
          '/chart" ' +
          target +
          '/></Relationships>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          schema +
          'wordprocessingml/2006/main" xmlns:r="' +
          relNs +
          '" xmlns:c="' +
          chartNs +
          '" xmlns:a="urn:a" xmlns:wp="urn:wp"><w:body>' +
          drawing +
          '<w:p><w:r><w:t>图注</w:t></w:r></w:p></w:body></w:document>',
      ),
    }),
  ]
}

export async function checkCharts(page) {
  const samples = ['line', 'missing', 'bar', 'link', 'missingCategory'].map(fixture)
  const result = await page.evaluate(
    async ({ samples, hasWasm }) => {
      const { parseDocx } = await import('/docx.js')
      const { layout, paint, fallback } = await import('/layout.js')
      const [doc, ...bad] = samples.map(bytes => parseDocx(new Uint8Array(bytes)))
      const engines = [fallback()]
      if (hasWasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      const pages = engines.map(engine => {
        const [p] = layout(doc, engine)
        const row = p.rows[0]
        const item = row.items[0]
        const labels = []
        const original = ctx.fillText
        ctx.fillText = function (value, ...args) {
          labels.push(String(value))
          original.call(this, value, ...args)
        }
        paint(canvas, p, 1)
        ctx.fillText = original
        const scale = canvas.width / p.width
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        const xs = []
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 23 && pixels[i + 1] === 63 && pixels[i + 2] === 118) {
            xs.push(((i / 4) % canvas.width) / scale)
          }
        }
        return {
          box: [item.x, row.baseline - item.height, item.width, item.height],
          labels,
          ink: xs.length,
          gap: xs.filter(x => x > 250 && x < 320).length,
          chart: item.image?.chart,
        }
      })
      return {
        pages,
        warnings: doc.warnings,
        images: doc.images.length,
        bad: bad.map(doc => ({
          warnings: doc.warnings,
          text: layout(doc)
            .flatMap(p => p.rows.flatMap(r => r.items.map(i => i.text)))
            .join(''),
        })),
      }
    },
    { samples, hasWasm },
  )
  assert.deepEqual(result.warnings, [])
  assert.equal(result.images, 0)
  const [js, wasm] = result.pages
  assert.deepEqual(js.box, [88, 88, 480, 260])
  assert.deepEqual(js.chart.categories, ['春', '夏', '秋', '冬'])
  assert.deepEqual(
    js.chart.series.map(s => [s.name, s.values]),
    [
      ['南站', [-2, null, 7, 1]],
      ['北站', [0, 4, 2, 6]],
    ],
  )
  for (const label of [
    '双向客流',
    '南站',
    '北站',
    '季度',
    '人次',
    '春',
    '夏',
    '秋',
    '冬',
    '-2',
    '1',
    '4',
    '7',
    '10',
  ]) {
    assert.ok(js.labels.includes(label), '折线图缺少标记 ' + label)
  }
  assert.ok(js.ink > 80, '应按系列颜色绘制原生折线')
  assert.equal(js.gap, 0, '缺点处不应补零或连线')
  if (hasWasm) {
    assert.deepEqual(wasm, js)
  }
  const [empty, bar, external, missingCategory] = result.bad
  assert.match(empty.warnings.join(''), /缓存/)
  assert.match(bar.warnings.join(''), /暂不支持/)
  assert.match(external.warnings.join(''), /图表/)
  assert.match(missingCategory.warnings.join(''), /分类.*缓存/)
  assert.ok(result.bad.every(item => item.text === '图注'))
}
