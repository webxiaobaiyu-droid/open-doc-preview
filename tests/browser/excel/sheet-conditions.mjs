import assert from 'node:assert/strict'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { sheetConditionsSample } from '../../../fixtures/excel/sheet-extras.mjs'

export async function checkSheetConditions(page) {
  const bytes = sheetConditionsSample()
  const parse = buffer =>
    page.evaluate(
      async data => {
        const { parseXlsx } = await import('/xlsx.js')
        const { sheets, warnings } = parseXlsx(new Uint8Array(data))
        const column = c =>
          Array.from({ length: 5 }, (_, i) => sheets[0].cells.get(i + 1 + ',' + c))
        return { warnings, columns: [0, 1, 2, 3, 4].map(column) }
      },
      [...buffer],
    )
  const {
    warnings,
    columns: [scale, rates, progress, notes, ids],
  } = await parse(bytes)
  assert.deepEqual(warnings, ['公式显示上次保存的结果', '部分公式没有缓存结果'])
  const fills = cells => cells.map(cell => cell.fill)
  assert.deepEqual(fills(scale), ['#EE6464', '#F7A87E', '#FFEC98', '#B0D588', '#60BE78'])
  const green = '#D0F8DD'
  const yellow = '#FFEECB'
  assert.deepEqual(
    rates.map(cell => cell.text),
    ['25%', '50%', '50%', '100%', ''],
  )
  assert.deepEqual(
    fills(rates),
    [yellow, yellow, green, green, undefined],
    '以公式缓存而非格式化文字比较',
  )
  assert.equal(rates[1].italic, true)
  assert.equal(rates[2].bold, true)
  assert.equal(rates[2].color, '#106044')
  assert.equal(rates[2].italic, false, 'stopIfTrue 应跳过低优先级规则')
  assert.deepEqual(fills(notes), [yellow, undefined, yellow, undefined, yellow])
  assert.deepEqual(fills(ids), [undefined, green, green, undefined, yellow])
  assert.deepEqual(
    progress.map(cell => cell.bar?.end),
    [0, 0.25, 0.5, 0.75, 1],
  )
  await page.locator('#file').setInputFiles({
    name: '现场统计.xlsx',
    buffer: Buffer.from(bytes),
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  await page.locator('#filename').filter({ hasText: '现场统计' }).waitFor()
  const pixels = await page.locator('#grid canvas').evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const ctx = canvas.getContext('2d')
    const pixel = (x, y) =>
      [
        ...ctx.getImageData(
          ((28 + x) * canvas.width) / canvas.clientWidth,
          ((20 + y) * canvas.height) / canvas.clientHeight,
          1,
          1,
        ).data,
      ].slice(0, 3)
    return [pixel(6, 28), pixel(118, 52), pixel(118, 76), pixel(240, 76), pixel(300, 76)]
  })
  assert.deepEqual(pixels, [
    [238, 100, 100],
    [255, 238, 203],
    [208, 248, 221],
    [82, 154, 208],
    [255, 255, 255],
  ])

  const parts = unzipSync(bytes)
  const path = 'xl/worksheets/sheet1.xml'
  parts[path] = strToU8(
    strFromU8(parts[path]).replace(
      '</worksheet>',
      '<conditionalFormatting sqref="A1:XFD1048576"><cfRule type="expression" priority="8" dxfId="1">' +
        '<formula>INDIRECT("A2")</formula></cfRule></conditionalFormatting></worksheet>',
    ),
  )
  const unsupported = await parse(zipSync(parts))
  assert.match(unsupported.warnings.join(''), /条件格式/)
  assert.deepEqual(unsupported.columns[1], rates, '未知公式不应改动已匹配的样式')
}
