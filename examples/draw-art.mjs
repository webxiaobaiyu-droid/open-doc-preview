// 可在安装了苹方（PingFang SC）的 macOS 上离线重绘。
// 常规构建直接读取仓库中的 2 倍分辨率 PNG，无需浏览器或相应字体。
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

function draw() {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  const navy = '#123C5B'
  const teal = '#087F79'
  const orange = '#D87C36'
  const white = '#FFFFFF'
  const slate = '#486478'
  const images = {}

  function start(height, background) {
    canvas.width = 1200
    canvas.height = height * 2
    ctx.scale(2, 2)
    ctx.fillStyle = background
    ctx.fillRect(0, 0, 600, height)
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.textBaseline = 'middle'
  }

  function path(d, stroke, width = 2, fill) {
    const shape = new Path2D(d)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(shape)
    }
    if (stroke) {
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.stroke(shape)
    }
  }

  function dot(x, y, radius, color) {
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, 2 * Math.PI)
    ctx.fillStyle = color
    ctx.fill()
  }

  function label(text, x, y, size, color = navy, weight = 600, align = 'center') {
    ctx.font = weight + ' ' + size + 'px "PingFang SC", sans-serif'
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.fillText(text, x, y)
  }

  function station(index, name, icon) {
    const x = 75 + index * 150
    dot(x, 62, 10, white)
    dot(x, 62, 7, index === 3 ? orange : navy)
    label(name, x, 92, 16)
    ctx.save()
    ctx.translate(x, 30)
    icon()
    ctx.restore()
  }

  // 四个站点沿河道的弯曲方向排列。
  start(112, '#EFF8F7')
  const river =
    'M-20 57 Q24 71 75 62 C142 48 160 76 225 62 S310 48 375 62 S458 76 525 62 Q580 51 620 63'
  path(river, '#D3EFEB', 22)
  path(river, '#A9DBD5', 1.5)
  path('M75 62 C142 48 160 76 225 62 S310 48 375 62 S458 76 525 62', teal, 3)
  for (const x of [150, 300, 450]) {
    ctx.save()
    ctx.translate(x, x === 300 ? 51.5 : x === 450 ? 72.5 : 62)
    if (x === 150) {
      ctx.rotate(0.23)
    }
    path('M-4 -4 L2 0 L-4 4', teal, 2.5)
    ctx.restore()
  }
  station(0, '石桥', () => {
    path('M-23 12 L-23 3 Q0 -11 23 3 V12 H14 C12 -3 -12 -3 -14 12 Z', navy, 2, white)
    path('M-23 2 V-4 M-12 -3 V-9 M0 -5 V-11 M12 -3 V-9 M23 2 V-4 M-23 -4 Q0 -18 23 -4', navy)
    path('M-9 12 Q-6 9 -3 12 T3 12 T9 12', teal)
  })
  station(1, '旧码头', () => {
    path('M-22 5 H22 V9 H-22 Z M-16 9 V15 M-6 9 V14 M14 9 V15', navy, 2, white)
    path('M-16 4 V-6 H5 V4 M-20 -6 L-6 -15 L9 -6 Z', navy, 2, white)
    path('M-10 3 V-1 H-4 V3 M16 4 V-13', navy)
    path('M17 -13 L26 -10 L17 -7 Z', null, 0, orange)
    path('M0 15 H8 M18 15 H24 M-24 15 H-21', teal)
  })
  station(2, '早市', () => {
    path('M-14 -11 H14 L19 -2 H-19 Z', navy, 2, white)
    path('M-9 -10 H-3 L-4 -2 H-12 Z M3 -10 H9 L12 -2 H4 Z', null, 0, teal)
    path('M-19 -2 Q-14 6 -9 -2 Q-4 6 0 -2 Q4 6 9 -2 Q14 6 19 -2 M-15 2 V15 H15 V2', navy)
    dot(-6, 7, 2.5, orange)
    dot(0, 7, 2.5, teal)
    path('M-14 9 H14 M-20 15 H20', navy)
  })
  station(3, '轮渡站', () => {
    path('M-15 3 V-7 H9 L14 3 M-5 -7 V-13 H3 V-7', navy, 2, white)
    path('M-22 3 H21 L14 11 H-15 Z', navy, 2, white)
    path('M-10 -2 H-8 M-3 -2 H-1 M4 -2 H6', teal, 3)
    path('M-20 15 Q-16 12 -12 15 T-4 15 T4 15 T12 15 T20 15', teal)
  })
  images.route = canvas.toDataURL()

  start(112, '#F3F7FA')
  for (const x of [150, 300, 450]) {
    path('M' + (x - 36) + ' 41 h72 m-6 -5 l6 5 -6 5', '#70ADA9', 2)
  }
  const steps = [
    [
      '选点',
      'M0 12 C-4 7 -10 1 -10 -4 A10 10 0 0 1 10 -4 C10 1 4 7 0 12 Z M-3.5 -4 a3.5 3.5 0 1 0 7 0 a3.5 3.5 0 1 0 -7 0',
    ],
    ['计数', 'M-9 -9 V9 M-3 -9 V9 M3 -9 V9 M9 -9 V9 M-13 7 L13 -7'],
    ['复核', 'M-4 -10 H-10 V12 H10 V-10 H4 M-4 -13 H4 V-7 H-4 Z M-5 2 L-1 6 L6 -1'],
    ['汇总', 'M-11 11 H11 M-8 5 V-1 M0 5 V-10 M8 5 V-5'],
  ]
  for (const [i, [name, icon]] of steps.entries()) {
    const x = 75 + 150 * i
    dot(x, 41, 25, i === 3 ? teal : navy)
    ctx.save()
    ctx.translate(x, 41)
    path(icon, white, i === 3 ? 3 : 2)
    ctx.restore()
    label('0' + (i + 1), x - 21, 87, 13, teal)
    label(name, x + 11, 87, 16)
  }
  images.method = canvas.toDataURL()

  start(236, white)
  const counts = [48, 72, 96, 84, 60, 66, 90, 126, 108, 78]
  const peak = Math.max(...counts)
  const x = i => 56 + i * 57
  const y = value => 196 - 1.1 * value
  label('合计（人次）', 15, 13, 13, slate, 500, 'left')
  const line = counts.map((value, i) => (i ? 'L' : 'M') + x(i) + ' ' + y(value)).join(' ')
  const area = ctx.createLinearGradient(0, y(peak), 0, y(0))
  area.addColorStop(0, '#B5E6DE')
  area.addColorStop(1, '#F1FAF8')
  path(line + ' V196 H56 Z', null, 0, area)
  for (let value = 0; value <= 150; value += 30) {
    path('M48 ' + y(value) + ' H582', value ? '#CCDFE4' : '#99B0BA', 1)
    label(value, 38, y(value), 12, slate, 500, 'right')
  }
  // 先遮住各标签下方的网格，再画折线，避免标签底色盖住相邻的陡峭线段。
  ctx.fillStyle = white
  counts.forEach((value, i) => ctx.fillRect(x(i) - 14, y(value) - 26, 28, 17))
  path(line, teal, 3)
  for (const [i, value] of counts.entries()) {
    const px = x(i)
    const py = y(value)
    const hour = String(i + 8).padStart(2, '0') + ':00'
    label(hour, px, 216, 12, slate, 500)
    dot(px, py, 6.5, white)
    dot(px, py, 4.5, value === peak ? orange : teal)
    if (value === peak) {
      ctx.beginPath()
      ctx.roundRect(px - 26, py - 39, 52, 25, 5)
      ctx.fillStyle = '#AD501A'
      ctx.fill()
      label(value, px, py - 26, 15, white)
    } else {
      label(value, px, py - 17, 13)
    }
  }
  images.trend = canvas.toDataURL()
  return images
}

const directory = new URL('./art/', import.meta.url)
await mkdir(directory, { recursive: true })
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
try {
  const page = await browser.newPage({ offline: true })
  for (const [name, data] of Object.entries(await page.evaluate(draw))) {
    await writeFile(new URL(name + '.png', directory), Buffer.from(data.split(',')[1], 'base64'))
  }
} finally {
  await browser.close()
}
