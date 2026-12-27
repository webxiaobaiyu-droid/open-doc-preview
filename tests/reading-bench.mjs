import { median } from './bench-stats.mjs'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createWebServer, hasWasm } from './server.mjs'

// 模块下载停滞时，旧任务的 Promise.all 可能一直持有已读取的文件。
// 在响应放行前检查输入对象，避免用整个浏览器的堆大小推断它们是否仍被引用。
async function checkCancelledBuffers(browser, url) {
  const page = await browser.newPage()
  const gate = Promise.withResolvers()
  let waiting = false
  await page.route('**/docx.js', async route => {
    waiting = true
    await gate.promise
    waiting = false
    await route.continue()
  })
  const timeout = setTimeout(gate.resolve, 8000)
  try {
    await page.goto(url)
    const inputs = await page.evaluateHandle(async () => {
      const { openDocument } = await import('/app.js')
      await openDocument(null, 'pptx')
      const refs = []
      for (let i = 0; i < 5; i++) {
        const bytes = new ArrayBuffer(10 * 1024 * 1024)
        refs.push(new WeakRef(bytes))
        const pending = openDocument(bytes, 'text', undefined, { fileName: '取消.docx' })
        await new Promise(requestAnimationFrame)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        if ((await pending) !== undefined) {
          throw Error('取消未生效')
        }
      }
      return refs
    })
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('HeapProfiler.collectGarbage')
    const retained = await inputs.evaluate(refs => refs.filter(ref => ref.deref()).length)
    await inputs.dispose()
    assert.ok(waiting, '应在 DOCX 模块返回之前完成测量')
    assert.equal(retained, 0, '已取消任务仍持有输入缓冲区')
    console.log('DOCX 模块下载期间连续取消 5 次，回收后 5 个 10 MiB 缓冲区均已释放')
  } finally {
    clearTimeout(timeout)
    gate.resolve()
    await page.close()
  }
}

// 默认对照内存 File，--large 从临时文件读取。主线程堆采样不包含画布与 Worker。
const server = createWebServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  args: ['--enable-precise-memory-info'],
})
const folder = process.argv.includes('--large') ? await mkdtemp(join(tmpdir(), 'odp-bench-')) : null
try {
  const url = 'http://127.0.0.1:' + server.address().port + '/?blank=true'
  const files = folder ? ['100.ppt', '100.pptx', '100.pdf'] : ['report.pdf', 'guide.md']
  for (const file of files) {
    const samples = []
    for (let i = 0; i < 3; i++) {
      const page = await browser.newPage()
      await page.goto(url)
      if (folder) {
        const path = join(folder, file)
        if (!i) {
          const { largeSample } = await import('./large-samples.mjs')
          const sample = await largeSample(page, file.split('.')[1])
          await writeFile(path, sample())
        }
        await page.evaluate(() => {
          const input = document.createElement('input')
          input.type = 'file'
          input.id = 'bench'
          input.hidden = true
          document.body.append(input)
        })
        await page.setInputFiles('#bench', path)
      }
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('HeapProfiler.collectGarbage')
      const result = await page.evaluate(async name => {
        const { openDocument } = await import('/app.js')
        const input =
          document.querySelector('#bench')?.files[0] ??
          new File([await (await fetch(name)).blob()], name)
        const heap = () => performance.memory.usedJSHeapSize
        const baseline = heap()
        let peak = baseline
        const sample = () => {
          peak = Math.max(peak, heap())
        }
        const timer = setInterval(sample, 4)
        const start = performance.now()
        const result = await openDocument(input, undefined, sample)
        if (result?.error) {
          throw Error(result.error.message)
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const first = performance.now() - start
        clearInterval(timer)
        sample()
        const cancelled = await openDocument(input, undefined, stage => {
          if (stage === 'read') {
            queueMicrotask(() =>
              window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
            )
          }
        })
        const kept = !cancelled && document.querySelector('#filename').textContent === name
        window.dispatchEvent(new PageTransitionEvent('pagehide'))
        return { first, peak: (peak - baseline) / 1048576, kept, engine: result.engine }
      }, file)
      assert.equal(result.engine, hasWasm && file.includes('.ppt') ? 'wasm' : 'js')
      assert.ok(result.kept)
      await page.waitForFunction(() => !document.body.childElementCount)
      await page.waitForTimeout(150)
      assert.equal(page.workers().length, 0)
      samples.push(result)
      await page.close()
    }
    const times = median(samples.map(({ first, peak }) => ({ first, peak })))
    console.log(
      file,
      samples[0].engine,
      '三轮中位数',
      times.first.toFixed(2),
      'ms',
      '主线程 JS 堆采样峰值增量',
      times.peak.toFixed(2),
      'MiB，取消保留旧文档，销毁后 Worker 归零',
    )
  }
  await checkCancelledBuffers(browser, url)
} finally {
  await browser.close()
  server.close()
  if (folder) {
    await rm(folder, { recursive: true, force: true })
  }
}
