import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

// 期望值独立于样例生成器。以 100% 缩放下的纸张左上角为原点，坐标单位为 CSS 像素。
const reference = [
  {
    table: 512,
    images: [
      [60, 148, 600, 112],
      [60, 308, 600, 112],
    ],
    captions: [268, 428],
  },
  { table: 56, images: [[60, 486, 600, 236]], captions: [730] },
]
const totals = [48, 72, 96, 84, 60, 66, 90, 126, 108, 78]
const columns = [60, 240, 380, 520, 660]
const headings = ['时段', '往轮渡站', '往石桥', '合计（人次）']
const hour = n => String(n).padStart(2, '0') + ':00'

async function measure(hasWasm) {
  const { parseDocx } = await import('/docx.js')
  const { decodePictures } = await import('/docx-images.js')
  const { fallback, layout } = await import('/layout.js')
  const bytes = new Uint8Array(await (await fetch('/illustrated.docx')).arrayBuffer())
  const doc = parseDocx(bytes)
  await decodePictures(doc)
  const engines = [fallback()]
  if (hasWasm) {
    engines.push((await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports)
  }
  const pages = engines.map(engine =>
    layout(doc, engine).map(({ width, height, rows, cells }) => ({
      width,
      height,
      images: rows.flatMap(row =>
        row.items.filter(i => i.image).map(i => [i.x, row.baseline - i.height, i.width, i.height]),
      ),
      text: rows.filter(row => !row.clip).map(row => [row.items.map(i => i.text).join(''), row.y]),
      table: rows.filter(row => row.clip).map(row => row.items.map(i => i.text).join('')),
      cells: cells.map(c => [c.x, c.y, c.width, c.height]),
    })),
  )
  return {
    warnings: doc.warnings,
    bitmaps: doc.images.map(i => [i.bitmap.width, i.bitmap.height]),
    pages,
  }
}

function checkPage(page, index) {
  const ref = reference[index]
  assert.deepEqual([page.width, page.height], [720, 960])
  assert.deepEqual(page.images, ref.images)
  assert.deepEqual(
    page.text.filter(([s]) => /^图 [1-3]/.test(s)).map(([, y]) => y),
    ref.captions,
  )
  assert.equal(page.cells.length, 24)
  assert.equal(page.table.length, 24)
  assert.deepEqual(page.table.slice(0, 4), headings)
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 4; col++) {
      assert.deepEqual(page.cells[row * 4 + col], [
        columns[col],
        ref.table + row * 60,
        columns[col + 1] - columns[col],
        60,
      ])
    }
    if (!row) {
      continue
    }
    const i = index * 5 + row - 1
    const [time, forward, back, total] = page.table.slice(row * 4, row * 4 + 4)
    assert.equal(time, hour(i + 8) + '–' + hour(i + 9))
    assert.equal(Number(forward) + Number(back), totals[i])
    assert.equal(Number(total), totals[i])
  }
}

// 仅在同一台机器上使用固定的浏览器和字体集时启用截图对比。
async function checkSnapshot(canvas, number, mode) {
  assert.ok(['record', 'compare'].includes(mode), 'ODP_SCREENSHOTS must be record or compare')
  const dir = new URL('../target/screenshots/phase2/', import.meta.url)
  const base = new URL('illustrated-' + number + '.png', dir)
  const png = Buffer.from(await canvas.evaluate(el => el.toDataURL().split(',')[1]), 'base64')
  if (mode === 'record') {
    await mkdir(dir, { recursive: true })
    return writeFile(base, png)
  }
  if (!(await readFile(base)).equals(png)) {
    const actual = new URL('illustrated-' + number + '.actual.png', dir)
    await writeFile(actual, png)
    assert.fail('图文样例截图与基准不同，见 ' + actual.pathname)
  }
}

export async function checkIllustrated(page) {
  const {
    pages: [js, wasm],
    warnings,
    bitmaps,
  } = await page.evaluate(measure, hasWasm)
  assert.deepEqual(warnings, [])
  assert.deepEqual(bitmaps, [
    [1200, 224],
    [1200, 224],
    [1200, 472],
  ])
  assert.equal(js.length, 2)
  assert.deepEqual(js[0].text[0], ['滨河步道客流观察', 56])
  assert.ok(js[0].text.some(([text]) => text.includes('模拟数据')))
  assert.ok(js[1].text.some(([text]) => text.includes('828 人次') && text.includes('126 人次')))
  js.forEach(checkPage)
  if (hasWasm) {
    assert.deepEqual(wasm, js, 'JS and WASM should agree on the illustrated sample')
  }

  await page.click('#illustratedDemo')
  await page.locator('#filename').filter({ hasText: '滨河步道客流观察' }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('demo'), 'illustrated')
  assert.equal(await page.textContent('#total'), '2')
  assert.equal(await page.textContent('#engine'), hasWasm ? 'Rust / WebAssembly' : 'JavaScript')
  await page.click('#zoom')
  const canvas = page.locator('#paper')
  // 在路线首站、流程末节点和 15:00 峰值的内部取不透明像素，检查插图是否缺失或位置互换。
  const probes = [
    [
      [135, 210],
      [585, 329],
    ],
    [[515, 543]],
  ]
  const colors = [
    [
      [18, 60, 91],
      [8, 127, 121],
    ],
    [[216, 124, 54]],
  ]
  for (const number of [1, 2]) {
    if (number === 2) {
      await page.click('#next')
    }
    assert.equal(await page.inputValue('#page'), String(number))
    const pixels = await canvas.evaluate(
      (el, points) => {
        const ctx = el.getContext('2d')
        return points.map(([x, y]) => [
          ...ctx.getImageData((x * el.width) / 720, (y * el.height) / 960, 1, 1).data.slice(0, 3),
        ])
      },
      probes[number - 1],
    )
    assert.deepEqual(pixels, colors[number - 1])
    if (process.env.ODP_SCREENSHOTS) {
      await checkSnapshot(canvas, number, process.env.ODP_SCREENSHOTS)
    }
  }
}
