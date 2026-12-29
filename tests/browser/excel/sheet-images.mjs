import assert from 'node:assert/strict'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { sheetImagesSample } from '../../../fixtures/excel/sheet-extras.mjs'

const route = [239, 248, 247]
const method = [243, 247, 250]
const white = [255, 255, 255]

async function sample(canvas, points, scale = 1) {
  return canvas.evaluate(
    async (el, { points, scale }) => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const ctx = el.getContext('2d')
      return points.map(([x, y]) =>
        [
          ...ctx.getImageData(
            ((28 + x * scale) * el.width) / el.clientWidth,
            ((20 + y * scale) * el.height) / el.clientHeight,
            1,
            1,
          ).data,
        ].slice(0, 3),
      )
    },
    { points, scale },
  )
}

export async function checkSheetImages(page) {
  const bytes = sheetImagesSample()
  const model = await page.evaluate(
    async data => {
      const { parseXlsx } = await import('/xlsx.js')
      const book = parseXlsx(new Uint8Array(data))
      return {
        warnings: book.warnings,
        images: book.images?.length,
        boxes: book.sheets[0].drawings?.map(d => [d.x, d.y, d.width, d.height]),
      }
    },
    [...bytes],
  )
  assert.deepEqual(model.warnings, [])
  assert.equal(model.images, 2, '重复引用只解码一次')
  assert.deepEqual(model.boxes, [
    [8, 8, 120, 22],
    [133, 34, 610, 112],
    [295, 228, 300, 56],
    [1700, 940, 300, 56],
  ])
  const open = async (name, data) => {
    await page.locator('#file').setInputFiles({
      name,
      buffer: Buffer.from(data),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    await page.locator('#filename').filter({ hasText: name }).waitFor()
  }
  await open('图示.xlsx', bytes)
  const canvas = page.locator('#grid canvas')
  const tabs = page.locator('#sheetTabs button')
  const fixed = [
    [12, 11],
    [135, 37],
    [347, 37],
    [135, 74],
  ]
  assert.deepEqual(await sample(canvas, [...fixed, [298, 231], [592, 281], [601, 281]]), [
    route,
    method,
    method,
    method,
    route,
    route,
    white,
  ])
  await canvas.dispatchEvent('wheel', { deltaX: 80, deltaY: 60 })
  const points = [...fixed, [218, 171], [512, 221], [298, 231], [666, 37]]
  const expected = [route, method, method, method, route, route, white, white]
  assert.deepEqual(await sample(canvas, points), expected, '滚动后跨冻结窗格的部分分别裁剪')
  await page.click('#zoomIn')
  assert.deepEqual(await sample(canvas, points, 1.1), expected)
  await tabs.nth(1).click()
  assert.notDeepEqual(await sample(canvas, [[12, 11]]), [route])
  await tabs.first().click()
  assert.equal(await page.textContent('#zoom'), '110%')
  assert.deepEqual(await sample(canvas, points, 1.1), expected, '切表后恢复同一视图')
  await page.click('#zoom')
  const { width, height } = await canvas.boundingBox()
  const x = width - 448
  const y = height - 100
  await canvas.dispatchEvent('wheel', { deltaX: 1703 - 80 - x, deltaY: 943 - 60 - y })
  assert.deepEqual(await sample(canvas, [[x, y]]), [route], '可滚动至末尾单元格以外的绝对锚点')

  const parts = unzipSync(bytes)
  const rels = 'xl/drawings/_rels/drawing1.xml.rels'
  const external = 'https://example.invalid/sheet.png'
  parts[rels] = strToU8(
    strFromU8(parts[rels]).replace(
      'Target="/xl/media/route.png"',
      'TargetMode="External" Target="' + external + '"',
    ),
  )
  parts['xl/media/method.png'] = strToU8('bad png')
  let requests = 0
  const intercept = route => {
    requests++
    return route.abort()
  }
  await page.route(external, intercept)
  try {
    await open('损坏与外链.xlsx', zipSync(parts))
    assert.equal(requests, 0)
    const message = await page.textContent('#help')
    assert.match(message, /外链|未显示/)
    assert.match(message, /损坏/)
    assert.deepEqual(
      await sample(canvas, [
        [12, 11],
        [298, 231],
      ]),
      [route, white],
    )
  } finally {
    await page.unroute(external, intercept)
  }
}
