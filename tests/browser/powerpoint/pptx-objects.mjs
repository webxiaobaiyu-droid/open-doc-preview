import assert from 'node:assert/strict'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { pptxObjects } from '../../../fixtures/powerpoint/pptx-objects.mjs'
import { mime } from '../../helpers/server.mjs'

async function checkCanvas(canvas, thumbnail = false) {
  const result = await canvas.evaluate(el => {
    const ctx = el.getContext('2d')
    const sample = (x, y) =>
      [...ctx.getImageData((el.width * x) / 960, (el.height * y) / 540, 1, 1).data].slice(0, 3)
    const data = ctx.getImageData(0, 0, el.width, el.height).data
    let ink = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 178 && data[i + 1] === 47 && data[i + 2] === 71) {
        ink++
      }
    }
    return {
      start: sample(60, 60),
      end: sample(380, 60),
      table: [sample(160, 151), sample(62, 280)],
      border: sample(240, 210),
      overlay: sample(387, 339),
      rotated: sample(800, 370),
      outside: sample(750, 420),
      ink,
    }
  })
  assert.ok(result.start[0] > 220 && result.start[2] < 35, '渐变起始颜色')
  assert.ok(result.end[2] > 220 && result.end[0] < 35, '渐变结束颜色')
  assert.deepEqual(
    result.table,
    [
      [151, 221, 212],
      [196, 226, 236],
    ],
    '横纵合并部分均无内部边框',
  )
  assert.deepEqual(result.overlay, [216, 124, 54], '表格右下角被后续矩形覆盖')
  assert.deepEqual(result.rotated, [196, 226, 236], '组内旋转矩形')
  if (!thumbnail) {
    assert.deepEqual(result.border, [8, 127, 121], '单元格下边框')
    assert.deepEqual(result.outside, [18, 60, 91], '原始坐标无残留')
    assert.ok(result.ink > 100, '折线图数据点和线条')
  }
}

export async function checkPptxObjects(page) {
  const buffer = Buffer.from(pptxObjects())
  await page
    .locator('#file')
    .setInputFiles({ name: '原生对象.pptx', buffer, mimeType: mime['.pptx'] })
  await page.locator('#filename').filter({ hasText: '原生对象.pptx' }).waitFor()
  const canvas = page.locator('#paper')
  await checkCanvas(canvas)
  await page.waitForFunction(
    () =>
      document.querySelector('#thumbs canvas').getContext('2d').getImageData(0, 0, 1, 1).data[3] ===
      255,
  )
  await checkCanvas(page.locator('#thumbs canvas').first(), true)
  await page.click('#zoomIn')
  await checkCanvas(canvas)
  await page.click('#next')
  await page.click('#find')
  await page.fill('#query', '步道流量')
  assert.equal(await page.inputValue('#page'), '1')
  assert.equal(await page.textContent('#matchCount'), '1 / 1')
  const highlight = () =>
    canvas.evaluate(el => {
      const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
      let minX = Infinity
      let minY = Infinity
      let maxX = -1
      let maxY = -1
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] === 255 && data[i + 1] === 189 && data[i + 2] === 82) {
          const x = (((i / 4) % el.width) * 960) / el.width
          const y = (Math.floor(i / 4 / el.width) * 540) / el.height
          minX = Math.min(minX, x)
          maxX = Math.max(maxX, x)
          minY = Math.min(minY, y)
          maxY = Math.max(maxY, y)
        }
      }
      return [(minX + maxX) / 2, (minY + maxY) / 2, maxX - minX, maxY - minY]
    })
  const [cx, cy] = await highlight()
  assert.ok(Math.abs(cx - 160) < 3 && Math.abs(cy - 175) < 3, '合并格内查找高亮')
  await page.fill('#query', '北岸')
  const [x, y, w, h] = await highlight()
  assert.ok(Math.abs(x - 800) < 3 && Math.abs(y - 420) < 3 && h > w, '两次旋转后的查找高亮')
  await page.keyboard.press('Escape')
  const parts = unzipSync(buffer)
  const chart = 'ppt/charts/trend.xml'
  const rels = 'ppt/slides/_rels/slide3.xml.rels'
  const slide = 'ppt/slides/slide3.xml'
  const theme = strFromU8(parts[slide])
    .replace(
      '<a:srgbClr val="FF0000"/>',
      '<a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr>',
    )
    .replace(
      '<a:srgbClr val="0000FF"/>',
      '<a:schemeClr val="accent1"><a:lumOff val="60000"/></a:schemeClr>',
    )
    .replace('<a:lin ang="0"', '<a:lin ang="5400000"')
  await page.locator('#file').setInputFiles({
    name: '主题渐变.pptx',
    buffer: Buffer.from(zipSync({ ...parts, [slide]: strToU8(theme) })),
    mimeType: mime['.pptx'],
  })
  await page.locator('#filename').filter({ hasText: '主题渐变.pptx' }).waitFor()
  const [dark, light] = await canvas.evaluate(el =>
    [38, 102].map(
      y => el.getContext('2d').getImageData(el.width * 0.2, (el.height * y) / 540, 1, 1).data[1],
    ),
  )
  assert.ok(dark < 100 && light > 205, '同一主题色的明暗变化及垂直渐变')
  const bad = [
    [chart, /<c:numCache>.*<\/c:numCache>/, '', /缺少可用的数值缓存/],
    [chart, /lineChart/g, 'barChart', /暂不支持此类图表/],
    [
      rels,
      'Target="../charts/trend.xml"',
      'TargetMode="External" Target="https://example.invalid/trend.xml"',
      /外链/,
    ],
    [slide, 'w="1143000"', 'w="0"', /行列尺寸/],
    [slide, '<a:lin ang="0" scaled="1"/>', '<a:path path="circle"/>', /简化/],
  ]
  let external = 0
  const intercept = route => {
    external++
    return route.abort()
  }
  await page.route('https://example.invalid/**', intercept)
  try {
    for (const [i, [key, before, after, warning]] of bad.entries()) {
      const name = '降级' + i + '.pptx'
      const data = zipSync({
        ...parts,
        [key]: strToU8(strFromU8(parts[key]).replace(before, after)),
      })
      await page
        .locator('#file')
        .setInputFiles({ name, buffer: Buffer.from(data), mimeType: mime['.pptx'] })
      await page.locator('#filename').filter({ hasText: name }).waitFor()
      assert.match(await page.textContent('#help'), warning)
      assert.match(await page.textContent('#pageText'), /北岸/)
    }
    assert.equal(external, 0)
  } finally {
    await page.unroute('https://example.invalid/**', intercept)
  }
}
