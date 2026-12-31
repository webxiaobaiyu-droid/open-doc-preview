import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { deviceStatus } from '../../../tests/compatibility/device-report.mjs'
import { createWebServer } from '../../../tests/helpers/server.mjs'

async function smoke(url) {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
  try {
    const page = await browser.newPage({
      viewport: { width: 320, height: 640 },
      isMobile: true,
      hasTouch: true,
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', e => errors.push(e))
    await page.goto(url + '?simulation')
    // 在另一个空间放入测试文件，确认自测清理只影响自己的缓存。
    await page.evaluate(async () => {
      const { createViewer } = await import('./sdk/index.js')
      const parent = globalThis.document.body.appendChild(globalThis.document.createElement('div'))
      const other = (globalThis.window.other = createViewer(parent, {
        cache: { namespace: 'other', files: true, history: true },
      }))
      await other.open(new File(['另一空间'], 'other.txt'), { documentId: 'sample-other' })
      parent.hidden = true
    })
    const done = async id => {
      await page.tap('#' + id)
      await page.waitForFunction(() => !globalThis.document.querySelector('#start').disabled)
    }
    const states = () => page.locator('li span').allTextContents()
    await done('start')
    assert.deepEqual(await states(), ['通过', '通过', '通过', '待测', '待测', '待测'])
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    // 只模拟页面可见性事件，原生容器和进程回收必须另行真机验证。
    await page.evaluate(() => {
      for (const hidden of [true, false]) {
        Object.defineProperty(globalThis.document, 'hidden', { configurable: true, value: hidden })
        globalThis.document.dispatchEvent(new Event('visibilitychange'))
      }
      delete globalThis.document.hidden
    })
    await page.waitForFunction(() => !globalThis.document.querySelector('#start').disabled)
    await done('reopen')
    await done('clear')
    assert.deepEqual(await states(), Array(6).fill('通过'))
    const waiting = page.waitForEvent('download')
    await page.tap('#save')
    const report = JSON.parse(await readFile(await (await waiting).path(), 'utf8'))
    assert.deepEqual(report, {
      '预览第 2 页': '通过',
      读取存储配额: '通过',
      缓存示例原件: '通过',
      '切回后仍在第 2 页': '通过',
      重开原件后续读: '通过',
      清理自测数据: '通过',
    })
    assert.equal((await page.evaluate(() => globalThis.window.other.getCacheInfo())).fileCount, 1)
    await page.tap('#device summary')
    assert.equal(await page.locator('#physical').isDisabled(), true)
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    const saving = page.waitForEvent('download')
    await page.tap('#saveRecord')
    const record = JSON.parse(await readFile(await (await saving).path(), 'utf8'))
    assert.deepEqual(record.checks, report)
    assert.equal(record.confirmedPhysical, false)
    assert.equal(deviceStatus(record), 'simulation')
    assert.ok(Object.values(record.manual).every(state => state === '待测'))
    assert.deepEqual(JSON.parse(await page.textContent('#output pre')), record)
    await mkdir('target/compatibility', { recursive: true })
    await writeFile(
      'target/compatibility/device-simulation.json',
      JSON.stringify(record, null, 2) + '\n',
    )
    await page.locator('#manual select').first().selectOption('通过')
    assert.equal(await page.isHidden('#output'), true)
    // 设备若不提供容量估算，仍可通过写入和读取检查实际可用性。
    await page.evaluate(() =>
      Object.defineProperty(globalThis.navigator, 'storage', { value: undefined }),
    )
    await done('start')
    assert.equal(await page.locator('#manual select').first().inputValue(), '待测')
    assert.deepEqual(await states(), ['通过', '不可用', '通过', '待测', '待测', '待测'])
    await done('reopen')
    assert.equal((await states())[4], '通过')
    await page.reload()
    await done('reopen')
    await done('clear')
    assert.deepEqual((await states()).slice(4), ['通过', '通过'])
    assert.deepEqual(errors, [])
    console.log('320 px 浏览器模拟通过，仍需在真机上切换应用并检查导出。')
  } finally {
    await browser.close()
  }
}

const serve = process.argv.includes('--serve')
const root = await mkdtemp(join(tmpdir(), 'odp-device-check-'))
const server = createWebServer(root)
try {
  for (const folder of ['web', 'sdk']) {
    await cp(new URL('../../../dist/' + folder, import.meta.url), join(root, folder), {
      recursive: true,
    })
  }
  await cp(new URL('index.html', import.meta.url), join(root, 'index.html'))
  server.listen(serve ? 4180 : 0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  if (serve) {
    console.log(url)
    await new Promise(resolve => {
      process.once('SIGINT', resolve)
      process.once('SIGTERM', resolve)
    })
  } else {
    await smoke(url)
  }
} finally {
  server.close()
  server.closeAllConnections()
  await rm(root, { recursive: true, force: true })
}
