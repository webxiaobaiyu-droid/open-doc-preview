import assert from 'node:assert/strict'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { sheetChartSample } from '../../../fixtures/excel/sheet-extras.mjs'

function change(bytes, path, edit) {
  const parts = unzipSync(bytes)
  parts[path] = strToU8(edit(strFromU8(parts[path])))
  return zipSync(parts)
}

export async function checkSheetCharts(page) {
  const bytes = sheetChartSample()
  const path = 'xl/charts/chart1.xml'
  const samples = [
    bytes,
    change(bytes, path, xml => xml.replace(/<c:numCache>.*?<[/]c:numCache>/, '')),
    change(bytes, path, xml => xml.replaceAll('lineChart', 'barChart')),
    change(bytes, 'xl/drawings/_rels/drawing1.xml.rels', xml =>
      xml.replace(
        'Target="../charts/chart1.xml"',
        'TargetMode="External" Target="https://example.invalid/chart.xml"',
      ),
    ),
  ]
  const result = await page.evaluate(
    async samples => {
      const { parseXlsx } = await import('/xlsx.js')
      return samples.map(data => {
        const { sheets, warnings, images } = parseXlsx(new Uint8Array(data))
        const sheet = sheets[0]
        const drawing = sheet.drawings[0]
        return {
          warnings,
          pictureCount: images.length,
          text: sheet.cells.get('1,0').text,
          box: drawing && [drawing.x, drawing.y, drawing.width, drawing.height],
          chart: drawing?.chart,
        }
      })
    },
    samples.map(bytes => [...bytes]),
  )
  const [line, noCache, unsupported, external] = result
  assert.deepEqual(line.warnings, [])
  assert.equal(line.pictureCount, 0)
  assert.deepEqual(line.box, [234, 50, 480, 260])
  assert.deepEqual(line.chart.categories, ['石桥', '旧码头', '早市', '轮渡站'])
  assert.deepEqual(line.chart.series[0].values, [48, 72, null, 84])
  assert.equal(line.chart.series[0].name, '清晨客流')
  assert.equal(line.chart.series[0].color, '#A12070')
  assert.match(noCache.warnings.join(''), /缓存/)
  assert.match(unsupported.warnings.join(''), /暂不支持/)
  assert.match(external.warnings.join(''), /图表/)
  assert.ok(result.every(item => item.text === '石桥'))

  await page.locator('#file').setInputFiles({
    name: '客流曲线.xlsx',
    buffer: Buffer.from(bytes),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  await page.locator('#filename').filter({ hasText: '客流曲线' }).waitFor()
  const canvas = page.locator('#grid canvas')
  const ink = scale =>
    canvas.evaluate(async (el, scale) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const ctx = el.getContext('2d')
      const data = ctx.getImageData(0, 0, el.width, el.height).data
      let inside = 0
      let outside = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== 161 || data[i + 1] !== 32 || data[i + 2] !== 112) {
          continue
        }
        const x = ((((i / 4) % el.width) * el.clientWidth) / el.width - 28) / scale
        const y = ((Math.floor(i / 4 / el.width) * el.clientHeight) / el.height - 20) / scale
        if (x >= 234 && x < 714 && y >= 50 && y < 310) {
          inside++
        } else {
          outside++
        }
      }
      return { inside, outside }
    }, scale)
  for (const scale of [1, 1.1]) {
    if (scale > 1) {
      await page.click('#zoomIn')
    }
    const pixels = await ink(scale)
    assert.ok(pixels.inside > 80, '折线图的系列应按原生颜色绘制')
    assert.equal(pixels.outside, 0)
  }
}
