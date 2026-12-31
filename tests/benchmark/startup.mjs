import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release } from 'node:os'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { createWebServer } from '../helpers/server.mjs'
import { median } from './bench-stats.mjs'

const repeat = Number(process.env.ODP_RUNS ?? 5)
assert.ok(Number.isSafeInteger(repeat) && repeat >= 1 && repeat % 2 === 1, 'ODP_RUNS 应为正奇数')
const variants = ['web-dev', 'web']
const viewport = { width: 1280, height: 800 }
const [devHtml, productionHtml] = await Promise.all(
  variants.map(dir => readFile('dist/' + dir + '/index.html', 'utf8')),
)
const entry = /src="odp-app-[A-Z0-9]{8}\.js"/
assert.match(productionHtml, entry, '生产页面应使用分包入口')
assert.equal(productionHtml.replace(entry, 'src="app.js"'), devHtml, '两份页面只应有入口差异')
for (const name of ['config.json', 'sample.docx']) {
  const [dev, production] = await Promise.all(
    variants.map(dir => readFile('dist/' + dir + '/' + name)),
  )
  assert.ok(dev.equals(production), '两份构建的 ' + name + ' 不一致')
}

// 在导航前安装观察器。默认 DOCX 的标题位于页面上部，颜色为 #172942。
function observe() {
  const tasks = []
  const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()))
  observer.observe({ type: 'longtask', buffered: true })
  function record() {
    const firstFrameMs = performance.now()
    // 当前帧的主线程任务结束后再收集记录，只统计截至首帧的部分。
    setTimeout(() => {
      tasks.push(...observer.takeRecords())
      observer.disconnect()
      const durations = tasks
        .map(task => Math.min(task.duration, firstFrameMs - task.startTime))
        .filter(ms => ms >= 50)
      window.startup = {
        firstFrameMs: Math.round(firstFrameMs * 10) / 10,
        longTasks: durations.length,
        longestTaskMs: Math.max(0, ...durations),
        blockingMs: durations.reduce((sum, ms) => sum + (ms - 50), 0),
      }
    }, 0)
  }
  function hasTitle(canvas) {
    const rect = canvas.getBoundingClientRect()
    if (
      !rect.width ||
      !rect.height ||
      rect.left < 0 ||
      rect.right > innerWidth ||
      rect.top < 0 ||
      rect.top + rect.height / 5 > innerHeight
    ) {
      return false
    }
    const pixels = canvas
      .getContext('2d')
      .getImageData(0, canvas.height / 10, canvas.width, canvas.height / 10).data
    let ink = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 64 && pixels[i + 1] < 80 && pixels[i + 2] < 100 && pixels[i + 3] === 255) {
        if (++ink === 64) {
          return true
        }
      }
    }
    return false
  }
  function detect() {
    const canvas =
      document.querySelector('#earlyPage:not([hidden]) canvas') ??
      document.querySelector('#paper:not([hidden])')
    if (
      canvas?.width &&
      canvas.height &&
      document.querySelector('#bootLoading')?.hidden &&
      hasTitle(canvas)
    ) {
      // 画布已有正文标题，下一帧估计为可阅读时刻。
      requestAnimationFrame(record)
      return
    }
    requestAnimationFrame(detect)
  }
  requestAnimationFrame(detect)
}

// 每次请求都额外等待相同时间，保留本地 HTTP/1.1 的连接复用和并发行为。
const server = createWebServer('dist')
const [serve] = server.listeners('request')
let delay = 0
server.off('request', serve)
server.on('request', (req, res) => (delay ? setTimeout(serve, delay, req, res) : serve(req, res)))
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
const report = {
  date: new Date().toISOString(),
  cpu: cpus()[0].model,
  os: [platform(), release(), arch()],
  node: process.version,
  browser: browser.version(),
  viewport,
  repeat,
  assets: {},
  cases: [],
}

async function measure(dir, warmup = false) {
  // 每轮独立浏览器上下文，隔离 HTTP 缓存、阅读记录和文档缓存。
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 })
  try {
    if (warmup) {
      assert.ok(
        await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes('longtask')),
        '浏览器不支持长任务监测',
      )
    }
    const responses = []
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('requestfailed', request => errors.push(request.url()))
    page.on('response', response => {
      if (!response.ok()) {
        errors.push(response.status() + ' ' + response.url())
      } else if (warmup && /\.(html|js|css|json|wasm)$/.test(new URL(response.url()).pathname)) {
        responses.push(response)
      }
    })
    await page.addInitScript(observe)
    await page.goto('http://127.0.0.1:' + server.address().port + '/' + dir + '/index.html')
    await page.waitForFunction(
      () => window.startup || document.querySelector('#error:not([hidden])'),
      null,
      { timeout: 10000 },
    )
    assert.equal(await page.isVisible('#error'), false, await page.textContent('#error'))
    await page.locator('#paper').waitFor({ timeout: 10000 })
    assert.match(await page.textContent('#pageText'), /清晨，沿河走进老城/)
    assert.equal(await page.textContent('#engine'), 'JavaScript')
    // 预热时单独统计响应，不在采样期间读取响应体或压缩。与官网同口径，排除文档、图标及字体。
    if (warmup) {
      await page.waitForLoadState('networkidle')
      const files = await Promise.all(
        responses.map(async response => {
          const data = await response.body()
          return {
            path: new URL(response.url()).pathname,
            bytes: data.length,
            gzipBytes: gzipSync(data).length,
          }
        }),
      )
      report.assets[dir] = {
        requests: files.length,
        bytes: files.reduce((sum, file) => sum + file.bytes, 0),
        gzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
        files: files.sort((a, b) => a.path.localeCompare(b.path)),
      }
    }
    assert.deepEqual(errors, [])
    return await page.evaluate(() => window.startup)
  } finally {
    await page.close()
  }
}

try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  for (const dir of variants) {
    await measure(dir, true)
    const { requests, gzipBytes } = report.assets[dir]
    console.log(dir, requests, '个前端请求，逐文件 gzip', (gzipBytes / 1024).toFixed(1), 'KiB')
  }
  let reversed = false
  for (delay of [0, 40]) {
    const runs = Object.fromEntries(variants.map(dir => [dir, []]))
    for (let i = 0; i < repeat; i++) {
      for (const dir of reversed ? variants.toReversed() : variants) {
        runs[dir].push(await measure(dir))
      }
      reversed = !reversed
    }
    for (const dir of variants) {
      report.cases.push({ dir, delayMs: delay, runs: runs[dir], medians: median(runs[dir]) })
    }
  }
  console.table(report.cases.map(({ dir, delayMs, medians }) => ({ dir, delayMs, ...medians })))
  await mkdir('target', { recursive: true })
  await writeFile('target/startup.json', JSON.stringify(report, null, 2) + '\n')
  console.log('冷启动原始数据和中位数已写入 target/startup.json')
} finally {
  server.close()
  server.closeAllConnections()
  await browser.close()
}
