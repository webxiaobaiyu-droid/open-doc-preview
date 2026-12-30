import { gridNumbers } from './grid-numbers.mjs'
import assert from 'node:assert/strict'

const names = ['城市漫步点位表', '待核对点位', '说明']

async function checkWorkbook(page) {
  const result = await page.evaluate(async () => {
    const { parseXlsx } = await import('/xlsx.js')
    const bytes = new Uint8Array(await (await fetch('/sheet.xlsx')).arrayBuffer())
    const { sheets, active, warnings } = parseXlsx(bytes)
    const [main, checks, notes] = sheets
    const cell = (r, c) => main.cells.get(r + ',' + c)
    const yellow = []
    for (let r = 1; r < main.rows; r++) {
      if (main.widths.every((_, c) => cell(r, c)?.fill === '#FFF2CC')) {
        yellow.push(r)
      }
    }
    return {
      names: sheets.map(s => s.name),
      active,
      warnings,
      dimensions: [main.rows, main.cols],
      widths: main.widths.slice(0, 4),
      heights: main.heights.slice(0, 2),
      frozen: [main.freezeRows, main.freezeCols],
      selected: main.activeCell,
      header: cell(0, 0),
      stop: cell(1, 1),
      stripe: cell(2, 0).fill,
      coords: [cell(1, 2).text, cell(1, 3).text],
      yellow,
      pending: Array.from({ length: checks.rows - 1 }, (_, i) =>
        Number(checks.cells.get(i + 1 + ',0').text),
      ),
      merges: notes.merges,
      guide: notes.cells.get('0,0').text,
      grid: notes.showGridLines,
    }
  })
  assert.deepEqual(result.names, names)
  assert.equal(result.active, 0)
  assert.deepEqual(result.warnings, [])
  assert.deepEqual(result.dimensions, [41, 10])
  assert.deepEqual(result.widths, [49, 190, 105, 105])
  assert.deepEqual(result.heights, [44, 45])
  assert.deepEqual(result.frozen, [1, 0])
  assert.deepEqual(result.selected, { r: 0, c: 0 })
  assert.equal(result.header.text, '序号')
  assert.equal(result.header.fill, '#1F4E78')
  assert.equal(result.header.color, '#FFFFFF')
  assert.equal(result.header.bold, true)
  assert.equal(result.header.align, 'center')
  assert.equal(result.stop.text, '白鹭河旧码头\n南岸滨水步道起点')
  assert.equal(result.stop.wrap, true)
  assert.equal(result.stop.borders.bottom.width, 1)
  assert.equal(result.stripe, '#F4F6FC')
  assert.deepEqual(result.coords, ['118.452300', '30.291600'])
  assert.deepEqual(result.yellow, [12, 13, 14, 16])
  assert.deepEqual(result.pending, result.yellow)
  assert.equal(result.grid, false)
  assert.equal(result.guide, '城市漫步点位表使用说明')
  assert.deepEqual(result.merges[0], { r: 0, c: 0, r2: 0, c2: 7 })
}

// 网格状态更新后，要等到 requestAnimationFrame 回调才会重绘。
async function snapshot(canvas) {
  return canvas.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const ctx = el.getContext('2d')
    const { width, height } = el
    const pixels = ctx.getImageData(0, 0, width, height).data
    let navy = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 0x1f && pixels[i + 1] === 0x4e && pixels[i + 2] === 0x78) {
        navy++
      }
    }
    return { image: el.toDataURL(), header: navy > width * height * 0.01 }
  })
}

export async function checkSheet(page) {
  await checkWorkbook(page)
  await checkNumbers(page)
  await page.click('#sheetDemo')
  const canvas = page.locator('#grid canvas')
  await canvas.waitFor({ state: 'visible' })
  const tabs = page.locator('#sheetTabs button')
  assert.deepEqual(await tabs.allTextContents(), names)
  const first = await snapshot(canvas)
  assert.ok(first.header, 'The first sheet should have a painted blue header')
  await canvas.dispatchEvent('wheel', { deltaY: 360 })
  const scrolled = await snapshot(canvas)
  assert.ok(scrolled.header, 'The first row should stay frozen after scrolling')
  assert.ok(scrolled.image !== first.image, 'The sheet body should move')

  await tabs.nth(1).click()
  const pending = await snapshot(canvas)
  assert.ok(pending.header && pending.image !== first.image && pending.image !== scrolled.image)
  await tabs.nth(2).click()
  assert.equal((await snapshot(canvas)).header, false, 'The guide has no blue header band')
  await tabs.first().click()
  const restored = await snapshot(canvas)
  assert.ok(restored.header && restored.image !== pending.image)

  const zoom = async () => parseFloat(await page.textContent('#zoom'))
  const initial = await zoom()
  await page.click('#zoomIn')
  assert.ok((await zoom()) > initial)
  assert.ok((await snapshot(canvas)).image !== restored.image)
  await page.click('#zoom')
  assert.equal(await zoom(), 100)
  await page.click('#textDemo')
  await page.locator('#paper').waitFor({ state: 'visible' })
  await canvas.waitFor({ state: 'hidden' })
  await checkMobileSheet(page)
}

async function checkMobileSheet(page) {
  const context = await page
    .context()
    .browser()
    .newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    })
  try {
    const phone = await context.newPage()
    phone.setDefaultTimeout(8000)
    await phone.goto(new URL('/?demo=sheet', page.url()).href)
    const canvas = phone.locator('#grid canvas')
    await canvas.waitFor({ state: 'visible' })
    const tabs = phone.locator('#sheetTabs button')
    assert.deepEqual(await tabs.allTextContents(), names)
    const inBounds = () =>
      phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    assert.ok(await inBounds(), 'The mobile document should fit the viewport')
    await phone.tap('#toolsToggle')
    for (const button of [phone.locator('#open'), phone.locator('#sheetDemo'), tabs.first()]) {
      const box = await button.boundingBox()
      assert.ok(
        box && box.width > 0 && box.x >= 0 && box.x + box.width <= 391,
        'Button outside mobile viewport',
      )
    }

    await phone.tap('#closeTools')
    const zoom = async () => parseFloat(await phone.textContent('#zoom'))
    const initial = await zoom()
    const { x, y } = await canvas.boundingBox()
    // 行号栏宽度固定为 28 CSS 像素，列标栏高度固定为 20 CSS 像素。
    const tap = (dx, dy) => phone.touchscreen.tap(x + dx, y + dy)
    await tap(28 + ((49 + 190 + 52) * initial) / 100, 20 + ((44 + 22) * initial) / 100)
    assert.match(await canvas.getAttribute('aria-label'), / C2 118[.]452300/)
    await phone.tap('#toolsToggle')
    await phone.tap('#extendRange')
    await tap(48, 40)
    assert.match(await canvas.getAttribute('aria-label'), / A1:C2$/)
    assert.ok(await inBounds())

    // Playwright 的 touchscreen.tap 仅支持单指操作。通过 Chrome 模拟多点触控，
    // 让双指缩放和拖动同时覆盖指针捕获逻辑。
    const input = await context.newCDPSession(phone)
    const touch = (type, ...xs) =>
      input.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: xs.map((dx, id) => ({ x: x + dx, y: y + 230, id })),
      })
    await touch('touchStart', 130, 250)
    await touch('touchMove', 115, 265)
    await touch('touchMove', 100, 280)
    await touch('touchEnd')
    const expanded = await zoom()
    assert.ok(expanded > initial, 'Pinching out should enlarge the sheet')
    assert.equal(await phone.evaluate(() => window.visualViewport.scale), 1)

    // 向左拖动前后分别点击冻结表头的同一屏幕位置，确认露出了后面的列。
    await tap(185, 42)
    assert.match(await canvas.getAttribute('aria-label'), / B1 /)
    await touch('touchStart', 340)
    await touch('touchMove', 215)
    await touch('touchMove', 65)
    await touch('touchEnd')
    await tap(185, 42)
    assert.match(
      await canvas.getAttribute('aria-label'),
      / [C-Z]1 /,
      'Dragging should expose a later column',
    )
    await phone.tap('#toolsToggle')
    await tabs.nth(1).tap()
    assert.ok((await canvas.getAttribute('aria-label')).startsWith(names[1]))
    await phone.tap('#toolsToggle')
    await tabs.first().tap()
    assert.ok((await canvas.getAttribute('aria-label')).startsWith(names[0]))
    assert.equal(await zoom(), expanded, 'Returning to the first sheet should retain its zoom')
    assert.ok(await inBounds(), 'Pinching and panning should not widen the document')
  } finally {
    await context.close()
  }
}

async function checkNumbers(page) {
  const values = await page.evaluate(gridNumbers)
  assert.deepEqual(values.values, ['12345678', '-12345678'])
  for (const column of [values.narrow, values.wide]) {
    assert.deepEqual(column, { hasInk: true, identical: false })
  }
  assert.equal(values.usd, 'USD1,234.56')
  assert.equal(values.hits, 1)
  const result = await page.evaluate(async () => {
    document.querySelector('#audit-grid').remove()
    const { formatNumber } = await import('/xlsx-format.js')
    const format = (n, code) => formatNumber(String(n), 165, new Map([[165, code]]), false)
    const usd = '[$USD-409]#,##0.00'
    const { parseXls } = await import('/xls.js')
    const { createGrid } = await import('/grid.js')
    const sheet = parseXls(new Uint8Array(await (await fetch('/sheet.xls')).arrayBuffer()))
      .sheets[0]
    const value = sheet.cells.get('10,4')
    const container = document.createElement('div')
    container.style.cssText = 'position:fixed;inset:0'
    document.body.append(container)
    const grid = createGrid(container)
    const canvas = container.querySelector('canvas')
    const ctx = canvas.getContext('2d')
    const paints = []
    const draw = ctx.fillText.bind(ctx)
    ctx.fillText = (text, ...args) => {
      if (text.startsWith('#') || text === value.text) {
        paints.push(text)
      }
      draw(text, ...args)
    }
    const labels = []
    for (const zoom of [100, 175]) {
      grid.show(
        {
          ...sheet,
          drawings: [],
          merges: [],
          freezeRows: 0,
          freezeCols: 0,
          widths: [60, 15],
          cells: new Map([
            ['0,0', { text: '左邻' }],
            ['0,1', value],
          ]),
          activeCell: { r: 0, c: 1 },
        },
        { zoom },
      )
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      labels.push(container.querySelector('output')?.textContent)
    }
    grid.destroy()
    container.remove()
    return {
      paints,
      labels,
      formats: [
        format(-1234.56, usd),
        format(0, usd),
        format(12, '0.00" USD"'),
        format(7, '0\\d'),
        format(45658, 'yyyy-mm-dd'),
        format(2, '"day 0"0"%"'),
      ],
    }
  })
  assert.ok(result.paints.length >= 2 && result.paints.every(text => /^#+$/.test(text)))
  assert.deepEqual(result.labels, ['8,482', '8,482'])
  assert.deepEqual(result.formats, [
    '-USD1,234.56',
    'USD0.00',
    '12.00 USD',
    '7d',
    '2025-01-01',
    'day 02%',
  ])
}
