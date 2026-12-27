import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { docLayoutSample } from './doc-layout.mjs'
import { hasWasm } from './server.mjs'

// 同一目录行同时包含左缩进、右对齐制表位和点引导符，西文数字用自己的字体槽。
function docx() {
  const xml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:pPr><w:ind w:left="300"/><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="5400"/></w:tabs></w:pPr>' +
    '<w:r><w:t>分区统计</w:t><w:tab/><w:t>12</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:autoSpaceDN/><w:autoSpaceDE w:val="0"/></w:pPr>' +
    '<w:r><w:rPr><w:rFonts w:eastAsia="楷体" w:ascii="Arial"/><w:sz w:val="24"/></w:rPr>' +
    '<w:t>甲7乙A</w:t></w:r></w:p></w:body></w:document>'
  return [...zipSync({ 'word/document.xml': strToU8(xml) })]
}

// 10% 时前五张扫描页共享清晰度额度。直接放大第五页，应能复用已离屏页的额度。
async function scanZoom(png) {
  const { pictureStore } = await import('/docx-images.js')
  const { createWordView, measureView } = await import('/page-view.js')
  const workspace = document.querySelector('#workspace')
  workspace.style.height = '550px'
  const images = Array.from({ length: 32 }, () => ({
    bytes: new Uint8Array(png),
    display: { width: 700, height: 950 },
  }))
  const pictures = pictureStore({ images, warnings: [] }, true)
  const pages = images.map(image => ({
    width: 760,
    height: 1000,
    cells: [],
    rows: [{ items: [{ image, x: 0, ...image.display }], baseline: 960 }],
  }))
  await pictures.prepare(pages[0])
  const view = createWordView({
    workspace,
    paper: document.querySelector('#paper'),
    pages,
    pictures,
    highlights: () => undefined,
    select() {},
    warn() {},
  })
  async function waitFor(ready, message) {
    const deadline = performance.now() + 5000
    while (!ready()) {
      if (performance.now() > deadline) {
        throw Error(message + '，前五页宽度为 ' + images.slice(0, 5).map(i => i.bitmap?.width))
      }
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  }
  try {
    view.resize(measureView(workspace, 'manual', 10))
    await waitFor(() => images.slice(0, 5).every(i => i.bitmap?.width), '等待五页同时解码')
    const first = images.slice(0, 4).map(image => image.bitmap)
    view.go(4, false)
    view.resize(measureView(workspace, 'manual', 200))
    await waitFor(() => images[4].bitmap?.width === 1400, '第五页放大后未恢复清晰度')
    return {
      widths: images.filter(image => image.bitmap).map(image => image.bitmap.width),
      released: first.every(bitmap => bitmap.width === 0),
      warnings: pictures.warnings,
    }
  } finally {
    view.destroy()
    pictures.close()
  }
}

export async function checkDocPrecision(page) {
  // 条纹宽度只有一个源像素。先解码缩略图再以 200% 打开，须能分辨相邻黑白像素。
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 80
    canvas.height = 40
    const ctx = canvas.getContext('2d')
    for (let x = 0; x < 80; x++) {
      ctx.fillStyle = x % 2 ? '#fff' : '#000'
      ctx.fillRect(x, 0, 1, 40)
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    return [...new Uint8Array(await blob.arrayBuffer())]
  })
  const bytes = docLayoutSample(Buffer.from(png), true)
  const [js, wasm] = await page.evaluate(
    async ({ bytes, modern, wasm }) => {
      const { parseDoc } = await import('/doc.js')
      const { parseDocx } = await import('/docx.js')
      const { pictureStore } = await import('/docx-images.js')
      const { layout, fallback, paint } = await import('/layout.js')
      const { measureParagraph } = await import('/text.js')
      const engines = [fallback()]
      if (wasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      const results = []
      for (const engine of engines) {
        const doc = parseDoc(new Uint8Array(bytes))
        const pages = layout(doc, engine)
        const [
          {
            rows: [toc, mixed],
          },
        ] = layout(parseDocx(new Uint8Array(modern)), engine)
        const heading = row => {
          const end = row.items.at(-1)
          return [
            row.items.map(i => i.text).join(''),
            end.x + end.width,
            /^\.+$/.test(row.items.find(i => i.leader)?.leader),
          ]
        }
        function lines(text, width) {
          const markStyle = { font: 'SimSun', size: 16 }
          const p = { docFormat: true, align: 'both', markStyle, runs: [{ ...markStyle, text }] }
          const { parts } = measureParagraph(p, width, engine, { glyphs: 0 })
          return parts[0].map(row => [row.items.map(i => i.text).join(''), row.end])
        }
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        const pixel = (x, y) => [
          ...ctx.getImageData(Math.floor(2 * x), Math.floor(2 * y), 1, 1).data,
        ]
        const merge = pages.slice(0, 2).map(page => {
          paint(canvas, page, 2)
          const c = page.cells[0]
          return [
            c.x,
            c.width,
            c.height,
            pixel(c.x + 30, c.y),
            pixel(c.x + 30, c.y + c.height),
            pixel(c.x, c.y + 10),
          ]
        })
        const last = pages.at(-1)
        // 模拟其余扫描页占用的纸面面积，使按整份文档均分的分辨率不足 1.1 倍。
        const source = doc.images[0]
        const images = [
          source,
          ...Array.from({ length: 48 }, () => ({
            bytes: source.bytes,
            display: { width: 700, height: 950 },
          })),
        ]
        const store = pictureStore({ images, warnings: doc.warnings }, true)
        await store.prepare(pages[0])
        store.watch(null, pages[0], () => {})
        const thumb = document.createElement('canvas')
        await new Promise(resolve =>
          store.watch(thumb, last, () => {
            paint(thumb, last, 0.15)
            resolve()
          }),
        )
        store.hide(thumb)
        await new Promise(resolve =>
          store.watch(null, last, () => {
            paint(canvas, last, 2)
            resolve()
          }),
        )
        const row = last.rows.find(r => r.items.some(i => i.image))
        const image = row.items.find(i => i.image?.bitmap)
        const stripe = ctx.getImageData(
          image.x * 2 + 8,
          Math.floor(row.baseline * 2) - 4,
          12,
          1,
        ).data
        const result = {
          count: pages.length,
          toc: [heading(pages[0].rows[0]), heading(toc)],
          font: mixed.items[0].font,
          spacing: mixed.items
            .slice(1)
            .map((item, i) => item.x - mixed.items[i].x - mixed.items[i].width),
          punct: lines('甲，乙。丙', 50),
          decimals: lines('甲乙3.14米', 46),
          merge,
          labels: pages.map(p =>
            p.rows
              .filter(r => !r.region)
              .flatMap(r => r.items.map(i => i.text))
              .join(''),
          ),
          picture: [
            image.x,
            image.width,
            image.height,
            image.image.bitmap.width,
            image.image.bitmap.height,
          ],
          stripe: [...stripe].filter((_, i) => i % 4 === 0),
          warnings: doc.warnings,
        }
        store.close()
        results.push(result)
      }
      return results
    },
    { bytes: [...bytes], modern: docx(), wasm: hasWasm },
  )
  if (wasm) {
    assert.deepEqual(wasm, js)
  }
  assert.equal(js.count, 3)
  assert.deepEqual(js.toc, [
    ['分区统计\t12', 420, true],
    ['分区统计\t12', 448, true],
  ])
  assert.match(js.font, /楷体.*Kaiti SC/)
  assert.deepEqual(js.spacing, [4, 4, 0])
  assert.deepEqual(js.punct, [
    ['甲，乙。', 50],
    ['丙', 16],
  ])
  assert.deepEqual(
    js.decimals.map(([s]) => s),
    ['甲乙', '3.14', '米'],
  )
  const blue = [0, 0, 255, 255]
  const red = [255, 0, 0, 255]
  const green = [0, 255, 0, 255]
  assert.deepEqual(js.merge, [
    [60, 120, 360, green, red, red],
    [60, 120, 360, blue, green, blue],
  ])
  assert.match(js.labels[0], /场地位置次数/)
  assert.match(js.labels[1], /^日间夜间注记$/)
  assert.match(js.labels[2], /图例.*说明/)
  assert.deepEqual(js.picture, [80, 40, 20, 80, 40])
  assert.deepEqual(js.stripe, Array(6).fill([0, 255]).flat())
  assert.deepEqual(js.warnings, [])

  await page.goto(new URL('/?blank=true', page.url()).href)
  assert.deepEqual(await page.evaluate(scanZoom, png), {
    widths: [1400],
    released: true,
    warnings: [],
  })
}
