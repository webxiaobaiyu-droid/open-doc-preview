import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openCfb } from '../../../dist/web/cfb.js'
import { parseXls } from '../../../dist/web/xls.js'
import { makeCfb } from '../../helpers/cfb.mjs'
import { file, words, record } from '../../helpers/xls-sample.mjs'

// 实际由 Calc 导出的 BIFF8 文件，含跨 Continue 的图片、两个对它的引用、同表折线图与两条 CF 规则。
const source = readFileSync(new URL('../../../fixtures/excel/objects.xls', import.meta.url))

function seriesCache() {
  function point(row, value) {
    const n = Buffer.alloc(8)
    n.writeDoubleLE(value)
    return record(0x0203, words(row, 0, 0), n)
  }
  const labels = ['南门', '东门', '西门', '北门']
  return Buffer.concat([
    record(0x0200, words(0, 0, 4, 0, 0, 1, 0)),
    record(0x1065, words(1)),
    point(0, 20),
    point(1, 95),
    record(0x0201, words(2, 0, 0)),
    point(3, 30),
    record(0x1065, words(2)),
    ...labels.map((text, i) =>
      record(0x0204, words(i, 0, 0, text.length), Buffer.from([1]), Buffer.from(text, 'utf16le')),
    ),
    record(0x1065, words(3)),
  ])
}

// 在第一张表补入可控的图表缓存与冻结行列。后续表的 BoundSheet 偏移随插入字节调整。
function variant({ cache = true, damage } = {}) {
  const stream = Buffer.from(openCfb(source).get('Workbook'))
  const tabs = []
  const parts = []
  let chart = false
  let sheet = 0
  let inserted = 0
  function add(bytes) {
    parts.push(bytes)
    inserted += bytes.length
  }
  for (let p = 0; p < stream.length;) {
    const start = p
    const id = stream.readUInt16LE(p)
    const n = stream.readUInt16LE(p + 2)
    const data = stream.subarray(p + 4, p + 4 + n)
    p += 4 + n
    if (id === 0x0085) {
      tabs.push(data)
    }
    if (id === 0x0809) {
      chart = data.readUInt16LE(2) === 32
      if (data.readUInt16LE(2) === 16 && ++sheet === 2) {
        parts.push(stream.subarray(start))
        break
      }
    }
    if (id === 0x000a && chart && cache) {
      add(seriesCache())
      chart = false
    }
    if (id === 0x023e) {
      data[0] |= 8
    }
    if (id === 0x01ae && damage === 'external') {
      data.writeUInt16LE(1, 2)
    }
    if (id === 0x00eb && (damage === 'picture' || damage === 'decode')) {
      const png = data.indexOf(Buffer.from([137, 80, 78, 71]))
      assert.ok(png > 0)
      data[png + (damage === 'picture' ? 0 : 12)] = 0
    }
    if (id === 0x1018 && damage === 'stacked') {
      data[0] = 1
    }
    if (id === 0x01b1 && damage === 'rule') {
      data[0] = 2
    }
    if (id === 0x01b1 && damage === 'length') {
      data.writeUInt16LE(0xffff, 2)
    }
    if (id === 0x00ec && damage === 'anchor') {
      const anchor = data.indexOf(words(0, 0xf010, 18, 0))
      if (anchor >= 0) {
        data.writeUInt16LE(256, anchor + 10)
      }
    }
    parts.push(stream.subarray(start, p))
    if (id === 0x023e) {
      add(record(0x41, words(1, 1, 1, 1, 0)))
    }
  }
  for (const tab of tabs.slice(1)) {
    tab.writeUInt32LE(tab.readUInt32LE() + inserted)
  }
  return makeCfb({ Workbook: Buffer.concat(parts) })
}

function checkComparisons() {
  const value = n => Buffer.from([0x1e, n, 0])
  const text = s => Buffer.concat([Buffer.from([0x17, s.length, 1]), Buffer.from(s, 'utf16le')])
  const number = n => {
    const data = Buffer.alloc(9)
    data[0] = 0x1f
    data.writeDoubleLE(n, 1)
    return data
  }
  const label = '东岸 River'
  const rows = [1, 2, 3].map((n, i) => record(0x0203, words(i, 0, 0), number(n).subarray(1)))
  rows.push(
    record(0x0204, words(3, 0, 0, label.length), Buffer.from([1]), Buffer.from(label, 'utf16le')),
  )
  const range = words(0, 65535, 0, 0)
  const header = record(0x01b0, words(1, 0), range, words(1), range)
  const fill = words(0xffff, 0x2038, 0, 0x400, 10 << 7)
  function matches(op, a, b = Buffer.alloc(0)) {
    const rule = record(0x01b1, Buffer.from([1, op]), words(a.length, b.length), fill, a, b)
    const result = parseXls(file([], [...rows, header, rule]))
    return [...result.sheets[0].cells.values()]
      .filter(cell => cell.fill === '#FF0000')
      .map(cell => cell.text)
  }
  assert.deepEqual(matches(1, value(2), value(1)), ['1', '2'])
  assert.deepEqual(matches(2, value(2), value(1)), ['3'])
  assert.deepEqual(matches(3, text('东岸 riVER')), [label])
  assert.deepEqual(matches(4, number(2)), ['1', '3'])
  assert.deepEqual(matches(5, number(2)), ['3'])
  assert.deepEqual(matches(6, value(2)), ['1'])
  assert.deepEqual(matches(7, value(2)), ['2', '3'])
  assert.deepEqual(matches(8, number(2)), ['1', '2'])
}

function checkModel() {
  const {
    images,
    sheets: [main],
    warnings,
  } = parseXls(source)
  assert.equal(images.length, 1)
  assert.equal(main.drawings.length, 3)
  assert.equal(main.drawings[1].image, images[0])
  assert.equal(main.drawings[2].image, images[0])
  assert.deepEqual(
    main.drawings.map(d => [d.x, d.y, d.width, d.height].map(Math.round)),
    [
      [234, 50, 493, 260],
      [8, 8, 123, 22],
      [292, 368, 308, 56],
    ],
  )
  const chart = main.drawings[0].chart
  assert.deepEqual(chart.series[0].values, [48, 72, null, 84])
  assert.deepEqual(chart.categories, ['石桥', '旧码头', '早市', '轮渡站'])
  assert.match(warnings.join(''), /同表已保存/)
  const cell = r => main.cells.get(r + ',1')
  assert.equal(cell(1).fill, '#FFEECB')
  assert.equal(cell(1).italic, true)
  assert.equal(cell(2).fill, '#D0F8DD', '多个规则命中时第一条生效')
  assert.equal(cell(2).bold, true)
  assert.equal(cell(2).color, '#106044')
  assert.equal(cell(3).fill, undefined)
  assert.equal(cell(5).text, '204')
  assert.equal(cell(5).fill, '#D0F8DD', '公式按缓存数值参与条件比较')
  const {
    sheets: [cached],
  } = parseXls(variant())
  const saved = cached.drawings[0].chart
  assert.deepEqual(saved.series[0].values, [20, 95, null, 30])
  assert.deepEqual(saved.categories, ['南门', '东门', '西门', '北门'])
  assert.equal(saved.series[0].color, '#A12070')
  assert.equal(cached.cells.get('1,1').text, '48', '图表的缓存不应覆盖工作表')
  assert.equal(cached.freezeRows, 1)
  assert.equal(cached.freezeCols, 1)
  for (const [damage, message, count] of [
    ['external', /缺少可用的数值缓存/, 2],
    ['stacked', /类型暂不支持/, 2],
    ['picture', /图片/, 1],
    ['rule', /条件格式/, 3],
    ['length', /条件格式/, 3],
    ['anchor', /对象/, 0],
  ]) {
    const result = parseXls(variant({ cache: false, damage }))
    assert.match(result.warnings.join(''), message)
    assert.equal(result.sheets[0].drawings.length, count, damage)
    assert.equal(result.sheets[0].cells.get('5,1').text, '204')
  }
}

async function pixels(canvas, scale = 1, dx = 0, dy = 0) {
  return canvas.evaluate(
    async (el, { scale, dx, dy }) => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      const ctx = el.getContext('2d')
      const rgb = (x, y) =>
        [...ctx.getImageData(28 + x * scale, 20 + y * scale, 1, 1).data].slice(0, 3)
      const { width, height } = el
      const data = ctx.getImageData(0, 0, width, height).data
      let inside = 0
      let outside = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== 161 || data[i + 1] !== 32 || data[i + 2] !== 112) {
          continue
        }
        const x = (((i / 4) % width) - 28) / scale + dx
        const y = (Math.floor(i / 4 / width) - 20) / scale + dy
        if (x >= 234 && x < 728 && y >= 50 && y < 311) {
          inside++
        } else {
          outside++
        }
      }
      return {
        fixed: rgb(12, 11),
        moving: rgb(296 - dx, 371 - dy),
        low: rgb(148, 46),
        high: rgb(148, 66),
        inside,
        outside,
      }
    },
    { scale, dx, dy },
  )
}

export async function checkXlsObjects(page) {
  checkModel()
  checkComparisons()
  const upload = async (name, buffer) => {
    await page.setInputFiles('#file', { name, buffer, mimeType: 'application/vnd.ms-excel' })
    await page.locator('#filename').filter({ hasText: name }).waitFor()
  }
  await upload('观察记录.xls', variant())
  const canvas = page.locator('#grid canvas')
  const route = [239, 248, 247]
  const check = state => {
    assert.deepEqual(state.fixed, route)
    assert.deepEqual(state.moving, route)
    assert.ok(state.inside > 80)
    assert.equal(state.outside, 0, '图表不应在其他窗格留下副本')
  }
  const first = await pixels(canvas)
  check(first)
  assert.deepEqual(first.low, [255, 238, 203])
  assert.deepEqual(first.high, [208, 248, 221])
  await canvas.dispatchEvent('wheel', { deltaX: 80, deltaY: 40 })
  check(await pixels(canvas, 1, 80, 40))
  await page.click('#zoomIn')
  const zoomed = await pixels(canvas, 1.1, 80, 40)
  check(zoomed)
  const tabs = page.locator('#sheetTabs button')
  await tabs.nth(1).click()
  assert.equal((await pixels(canvas)).inside, 0)
  await tabs.first().click()
  assert.deepEqual(await pixels(canvas, 1.1, 80, 40), zoomed)
  await page.keyboard.press('Control+f')
  const query = page.locator('#query')
  await query.fill('复核终点')
  assert.equal(await page.textContent('#matchAddress'), '客流曲线!AF65')
  const far = await pixels(canvas, 1.1)
  assert.deepEqual(far.fixed, route)
  assert.equal(far.inside + far.outside, 0)
  await query.fill('204')
  assert.equal(await page.textContent('#matchAddress'), '客流曲线!B6')
  check(await pixels(canvas, 1.1, 0, 80))
  await upload('坏图.xls', variant({ damage: 'decode' }))
  assert.match(await page.textContent('#help'), /图片损坏/)
  const recovered = await pixels(canvas)
  assert.notDeepEqual(recovered.fixed, route)
  assert.ok(recovered.inside > 80)
  assert.deepEqual(recovered.high, [208, 248, 221])
}
