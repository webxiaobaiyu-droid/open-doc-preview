import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { chromium, firefox, webkit } from 'playwright-core'
import { createWebServer, mime } from '../helpers/server.mjs'

// 同一站点的不同端口共享预览来源和浏览器存储，隔离不能依赖浏览器的跨站分区。
export async function checkHostCache(browser) {
  const hosts = [0, 1].map(() =>
    createWebServer('dist', (request, response) => {
      if (request.url === '/') {
        return response
          .writeHead(200, { 'Content-Type': mime['.html'] })
          .end(
            '<script type="importmap">{"imports":{"vue":"/vue.js"}}</script><main style="height:640px"></main>',
          )
      }
      if (request.url === '/vue.js') {
        return response
          .writeHead(200, { 'Content-Type': mime['.js'] })
          .end(readFileSync('node_modules/vue/dist/vue.runtime.esm-browser.prod.js'))
      }
    }),
  )
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    for (const server of hosts) {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
    }
    const origins = hosts.map(server => 'http://127.0.0.1:' + server.address().port)
    const preview = origins[0] + '/web/index.html'
    await page.route('**/web/config.json', route =>
      route.fulfill({ json: { parentOrigins: origins } }),
    )
    async function mount(origin) {
      await page.goto(origin)
      await page.evaluate(async baseUrl => {
        const { createViewer } = await import('/sdk/index.js')
        const cache = Object.assign(Object.create(null), {
          namespace: 'shared-user',
          files: true,
          history: true,
        })
        const viewer = (window.reader = createViewer('main', { baseUrl, toolbar: false, cache }))
        // 在 ready 之前调用和修改配置对象。修改后的值不能泄漏到待发的命令。
        cache.namespace = 'unused'
        const patch = Object.assign(Object.create(null), {
          cache: Object.assign(Object.create(null), { maxCount: 3 }),
        })
        const update = viewer.setOptions(patch)
        patch.cache.maxCount = 1
        await update
      }, preview)
      assert.doesNotMatch(await page.getAttribute('iframe', 'src'), /shared-user|unused|cache=/)
      assert.ok(await page.frameLocator('iframe').locator('nav').isHidden())
      const info = await page.evaluate(() => window.reader.getCacheInfo())
      assert.equal(info.options.maxCount, 3)
      return info
    }
    assert.equal((await mount(origins[0])).fileCount, 0)
    const key = await page.evaluate(async () => {
      const v = window.reader
      await v.open(new File(['one'], 'one.txt'), { documentId: 'v1' })
      return (await v.getCacheInfo()).files[0].key
    })
    const other = await mount(origins[1])
    assert.equal(other.fileCount + other.historyCount, 0)
    assert.equal(
      await page.evaluate(key => window.reader.openCachedFile(key).catch(e => e.code), key),
      'CACHE_MISS',
    )
    await page.evaluate(() => window.reader.clearCache())
    const first = await mount(origins[0])
    assert.equal(first.historyCount, 1)
    assert.equal(first.files[0].key, key)
    const retained = await page.evaluate(async key => {
      const v = window.reader
      await v.setOptions({ cache: { namespace: 'shared-user' } })
      const reopened = await v.openCachedFile(key)
      const reset = { cache: undefined }
      const pending = v.setOptions(reset)
      reset.cache = { namespace: 'unused' }
      await pending
      return [reopened.format, (await v.getCacheInfo()).options.enabled, await v.getHistory()]
    }, key)
    assert.deepEqual(retained, ['txt', false, []])
    // 非默认 toStringTag 也不能影响配置快照。清理时只处理调用当刻的空间。
    const preserved = await page.evaluate(async () => {
      const viewer = window.reader
      class Settings {
        namespace = 'cleanup'
        get [Symbol.toStringTag]() {
          return 'CacheOptions'
        }
      }
      const cache = new Settings()
      await viewer.setOptions({ cache: { ...cache, history: true } })
      await viewer.open(new File(['cleanup'], 'old.txt'), { documentId: 'old' })
      const first = viewer.setOptions({ cache })
      const clearing = viewer.clearCache()
      cache.namespace = 'shared-user'
      await Promise.all([first, clearing, viewer.setOptions({ cache })])
      const remaining = await viewer.getHistory()
      await viewer.setOptions({ cache: { namespace: 'cleanup' } })
      return [remaining[0]?.name, (await viewer.getHistory()).length]
    })
    assert.deepEqual(preserved, ['one.txt', 0])
    await page.evaluate(() => window.reader.destroy())
    await checkReactiveCache(page, false)
    await checkReactiveCache(page, true)
    assert.deepEqual(errors, [])
    console.log('[通过] 预览同源、父窗口跨源时的缓存隔离，配置快照和 Vue 响应式切换')
  } finally {
    await page.close()
    for (const server of hosts) {
      server.close()
      server.closeAllConnections()
    }
  }
}

async function checkReactiveCache(page, noPrototype) {
  await page.evaluate(async noPrototype => {
    const { createApp, h, reactive } = await import('vue')
    const { DocPreview } = await import('/packages/vue/index.js')
    const cache = (window.cache = reactive(
      Object.assign(noPrototype ? Object.create(null) : {}, {
        namespace: 'shared-user',
        history: true,
        files: true,
      }),
    ))
    window.activated = []
    window.vueApp = createApp({
      render: () =>
        h(DocPreview, {
          baseUrl: '/web/index.html',
          cache,
          toolbar: false,
          onReady: viewer => window.activated.push(viewer),
        }),
    })
    window.vueApp.mount('main')
  }, noPrototype)
  await page.waitForFunction(() => window.activated.length === 1)
  assert.equal(
    await page.evaluate(async () => (await window.activated[0].getCacheInfo()).fileCount),
    1,
  )
  await page.evaluate(() => {
    window.cache.files = false
  })
  await page.waitForFunction(async () => !(await window.activated[0].getCacheInfo()).options.files)
  await page.evaluate(() => {
    window.cache.namespace = 'other-user'
  })
  await page.waitForFunction(() => window.activated.length === 2)
  assert.deepEqual(
    await page.evaluate(async () => {
      const [old, current] = window.activated
      const state = [old.element.isConnected, await current.getHistory()]
      window.vueApp.unmount()
      return state
    }),
    [false, []],
  )
}

if (import.meta.main) {
  const channel = process.env.BROWSER_CHANNEL || 'chrome'
  const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
  const browser = await engine.launch(engine === chromium ? { channel } : {})
  try {
    console.log(channel, browser.version())
    await checkHostCache(browser)
  } finally {
    await browser.close()
  }
}
