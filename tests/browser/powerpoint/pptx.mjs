import assert from 'node:assert/strict'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { pptxSample } from '../../../fixtures/powerpoint/pptx.mjs'
import { rgbaPng } from '../../helpers/png.mjs'

const title = '滨河步道观察报告'
const navy = [18, 60, 91]
const mint = [239, 248, 247]
const orange = [216, 124, 54]
const main = 'ppt/presentation.xml'
const first = 'ppt/slides/slide3.xml'
const rels = 'ppt/slides/_rels/slide3.xml.rels'
const external = 'https://example.invalid/route.png'

async function pixels(canvas, points) {
  return canvas.evaluate((el, points) => {
    const ctx = el.getContext('2d')
    return points.map(([x, y]) =>
      [...ctx.getImageData((x * el.width) / 960, (y * el.height) / 540, 1, 1).data].slice(0, 3),
    )
  }, points)
}

async function checkViewer(page) {
  await page.click('#pptxDemo')
  await page.locator('#engine').filter({ hasText: 'PPTX' }).waitFor()
  const canvas = page.locator('#paper')
  assert.equal(await page.textContent('#total'), '3')
  assert.match(await page.textContent('#pageText'), /滨河步道观察报告/)
  assert.equal(await page.locator('#thumbs canvas').count(), 3)
  assert.ok(await canvas.evaluate(el => Math.abs(el.width / el.height - 16 / 9) < 0.01))
  const points = [
    [10, 20],
    [67, 52],
    [900, 315],
    [772, 423],
  ]
  assert.deepEqual(
    await pixels(canvas, points),
    [navy, orange, mint, orange],
    '背景、椭圆、矩形与内嵌 PNG',
  )
  const thumb = page.locator('#thumbs canvas').first()
  await page.waitForFunction(
    () =>
      document.querySelector('#thumbs canvas').getContext('2d').getImageData(2, 2, 1, 1).data[3] ===
      255,
  )
  assert.deepEqual(
    await pixels(thumb, [
      [20, 20],
      [30, 510],
    ]),
    [navy, mint],
  )
  const initial = await canvas.evaluate(el => el.width)
  await page.click('#zoomIn')
  assert.ok((await canvas.evaluate(el => el.width)) > initial)
  assert.deepEqual(await pixels(canvas, points), [navy, orange, mint, orange])
  await page.click('#next')
  assert.match(await page.textContent('#pageText'), /怎样记录双向客流/)
  assert.deepEqual(
    await pixels(canvas, [
      [67, 261],
      [83, 300],
    ]),
    [
      [255, 255, 255],
      [243, 247, 250],
    ],
    '圆角矩形',
  )
  await page.click('#find')
  await page.fill('#query', '双向合计人次')
  assert.equal(await page.textContent('#matchCount'), '1 / 1')
  assert.equal(await page.inputValue('#page'), '3')
  assert.match(await page.textContent('#pageText'), /126/)
  await page.click('#closeFind')
  await page.locator('#thumbs button').first().click()
  assert.equal(await page.inputValue('#page'), '1')
}

async function checkLimits(page) {
  const errors = await page.evaluate(async () => {
    const { parsePptx } = await import('/pptx.js')
    const { strToU8, zipSync } = await import('/fflate.js')
    const pack = content => zipSync({ 'ppt/presentation.xml': strToU8(content) })
    const mb = 1024 * 1024
    return [
      new Uint8Array(100 * mb + 1),
      pack('<!DOCTYPE presentation><presentation/>'),
      pack(' '.repeat(2 * mb + 1)),
      pack('<presentation><sldIdLst>' + '<sldId/>'.repeat(301) + '</sldIdLst></presentation>'),
      pack('<presentation><sldSz cx="99999999999" cy="1"/></presentation>'),
    ].map(bytes => {
      try {
        parsePptx(bytes)
        return ''
      } catch (error) {
        return error.message
      }
    })
  })
  assert.match(errors[0], /PPTX.*100 MB/)
  assert.match(errors[1], /DTD/)
  assert.match(errors[2], /XML 过大/)
  assert.match(errors[3], /300 页/)
  assert.match(errors[4], /尺寸/)
}

async function checkPositions(page) {
  const result = await page.evaluate(async () => {
    const { parsePptx } = await import('/pptx.js')
    const { strFromU8, strToU8, zipSync, unzipSync } = await import('/fflate.js')
    const parts = unzipSync(new Uint8Array(await (await fetch('/slides.pptx')).arrayBuffer()))
    const ph = '<p:nvSpPr><p:nvPr><p:ph idx="2" type="body"/></p:nvPr></p:nvSpPr>'
    const layout = 'ppt/slideLayouts/slideLayout1.xml'
    const slide = 'ppt/slides/slide3.xml'
    // 版式坐标为 (80,90)，组合框为 (100,200)，子坐标系原点 (10,20)，缩放 2 倍。
    parts[layout] = strToU8(
      strFromU8(parts[layout]).replace(
        '</p:spTree>',
        '<p:sp>' +
          ph +
          '<p:spPr><a:xfrm><a:off x="762000" y="857250"/><a:ext cx="3810000" cy="1905000"/></a:xfrm></p:spPr>' +
          '<p:txBody><a:p><a:r><a:t>版式提示</a:t></a:r></a:p></p:txBody></p:sp></p:spTree>',
      ),
    )
    parts[slide] = strToU8(
      strFromU8(parts[slide]).replace(
        '</p:spTree>',
        '<p:sp>' +
          ph +
          '<p:spPr/><p:txBody><a:bodyPr lIns="0" tIns="0"/><a:p><a:r><a:t>版式正文</a:t></a:r></a:p></p:txBody></p:sp>' +
          '<p:grpSp><p:grpSpPr><a:xfrm><a:off x="952500" y="1905000"/><a:ext cx="1905000" cy="1905000"/>' +
          '<a:chOff x="10" y="20"/><a:chExt cx="100" cy="100"/></a:xfrm></p:grpSpPr>' +
          '<p:sp><p:spPr><a:xfrm><a:off x="30" y="60"/><a:ext cx="30" cy="40"/></a:xfrm>' +
          '<a:solidFill><a:srgbClr val="123C5B"/></a:solidFill></p:spPr></p:sp></p:grpSp></p:spTree>',
      ),
    )
    const { pages, images, warnings } = parsePptx(zipSync(parts))
    const rows = pages[0].rows
    const text = rows.at(-2)
    const { x, y, width, height } = rows.at(-1).shape
    return {
      warnings,
      images: images.length,
      group: [x, y, width, height],
      box: [text.items[0].x, text.y],
      labels: rows
        .map(row => row.items.map(i => i.text).join(''))
        .filter(s => s.startsWith('版式')),
    }
  })
  assert.deepEqual(result, {
    warnings: [],
    images: 3,
    group: [140, 280, 60, 80],
    box: [80, 90],
    labels: ['版式正文'],
  })
}

export async function checkPptx(page) {
  await checkViewer(page)
  await checkLimits(page)
  await checkPositions(page)
  const parts = unzipSync(pptxSample())
  const replace = (path, before, after) => strToU8(strFromU8(parts[path]).replace(before, after))
  const upload = (name, changes) =>
    page.locator('#file').setInputFiles({
      name,
      buffer: Buffer.from(zipSync({ ...parts, ...changes })),
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    })
  const open = async (name, changes) => {
    await upload(name, changes)
    await page.locator('#filename').filter({ hasText: name }).waitFor()
    assert.equal(await page.isVisible('#error'), false)
  }
  const canvas = page.locator('#paper')
  // 顺序来自 sldIdLst，修改 r:id 后同一批部件必须按新次序显示。
  await open('次序.PPTX', {
    [main]: strToU8(
      strFromU8(parts[main]).replace(/r:id="s([13])"/g, (_, n) =>
        n === '1' ? 'r:id="s3"' : 'r:id="s1"',
      ),
    ),
  })
  assert.match(await page.textContent('#pageText'), /怎样记录双向客流/)
  await upload('损坏.pptx', { [main]: replace(main, 'r:id="s3"', 'r:id="missing"') })
  await page.locator('#error').waitFor({ state: 'visible' })
  assert.match(await page.textContent('#error'), /幻灯片引用/)
  assert.equal(await page.textContent('#filename'), '次序.PPTX')
  assert.match(await page.textContent('#pageText'), /怎样记录双向客流/)
  const jpeg = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#FF0000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg'))
    return [...new Uint8Array(await blob.arrayBuffer())]
  })
  await open('图层.pptx', {
    [rels]: replace(rels, 'route.png', 'test.jpg'),
    'ppt/media/test.jpg': Uint8Array.from(jpeg),
    [first]: replace(
      first,
      '</p:spTree>',
      '<p:sp><p:spPr><a:xfrm><a:off x="3810000" y="3810000"/><a:ext cx="952500" cy="95250"/></a:xfrm>' +
        '<a:solidFill><a:srgbClr val="123C5B"/></a:solidFill></p:spPr></p:sp></p:spTree>',
    ),
  })
  const [red, overlay] = await pixels(canvas, [
    [300, 405],
    [440, 405],
  ])
  assert.ok(red[0] >= 250 && red[1] <= 5 && red[2] <= 5, 'JPEG 像素')
  assert.deepEqual(overlay, navy, '后绘制的图形盖住图片')
  let requests = 0
  const intercept = route => {
    requests++
    return route.abort()
  }
  await page.route(external, intercept)
  try {
    await open('外链.pptx', {
      [rels]: replace(
        rels,
        'Target="../media/route.png"',
        `TargetMode="External" Target="${external}"`,
      ),
      'ppt/media/method.png': strToU8('broken PNG'),
    })
    assert.equal(requests, 0)
    assert.match(await page.textContent('#help'), /外链/)
    assert.ok((await page.textContent('#pageText')).includes(title))
    assert.deepEqual(await pixels(canvas, [[772, 423]]), [mint])
  } finally {
    await page.unroute(external, intercept)
  }
  // 两张各略超 50 MiB 的 PNG 经 ZIP 压缩后远小于文件限额，像素合计也在预算内。
  // 第一幅应可见，第二幅使累计解压量超限，省略图片后仍可阅读文字。
  const png = rgbaPng(orange, 4096, 3200)
  await open('图片解压量.pptx', {
    'ppt/media/route.png': png,
    'ppt/media/method.png': png,
  })
  assert.match(await page.textContent('#help'), /图片解压总量超过 100 MB/)
  assert.deepEqual(await pixels(canvas, [[300, 405]]), [orange])
  await page.click('#next')
  assert.match(await page.textContent('#pageText'), /怎样记录双向客流/)
  assert.deepEqual(await pixels(canvas, [[300, 340]]), [[243, 247, 250]])
}
