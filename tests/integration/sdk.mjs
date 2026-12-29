import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { createWebServer } from '../helpers/server.mjs'
import { fixtures as officeFiles } from '../browser/formats.mjs'

const fixtures = {
  ...officeFiles,
  pdf: ['report.pdf', 'Open Doc Preview', 3],
  md: ['guide.md', '给网页加上文档预览'],
  txt: ['walk.txt', '清晨巡查手记'],
  csv: ['traffic.csv', 'CSV', 1],
  png: ['route.png', '', 1],
}

// 独立目录不继承仓库的 node_modules。浏览器只能访问消费方部署的 dist。
const root = mkdtempSync(join(tmpdir(), 'odp-sdk-'))
const examples = 'examples'
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })
const typecheck = [
  '--noEmit',
  '--strict',
  '--exactOptionalPropertyTypes',
  '--module',
  'nodenext',
  '--target',
  'es2022',
]
let browser
let server
let standalone
try {
  execFileSync('npm', ['pack', '--silent', '--pack-destination', root], { stdio: 'inherit' })
  const archive = readdirSync(root).find(name => name.endsWith('.tgz'))
  writeFileSync(join(root, 'package.json'), '{"private":true,"type":"module"}')
  const install = [
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--no-save',
    '--offline',
    './' + archive,
  ]
  run('npm', ...install)
  run(
    process.execPath,
    '--input-type=module',
    '-e',
    "import {createViewer} from 'open-doc-preview'; if (typeof createViewer !== 'function') throw Error()",
  )
  assert.ok(
    !existsSync(join(root, 'node_modules/react')) && !existsSync(join(root, 'node_modules/vue')),
  )
  // 在框架尚未安装时从压缩包内编译 SDK 用例，确保根入口没有隐式框架类型依赖。
  const installed = join(root, 'node_modules/open-doc-preview')
  const consumer = join(installed, 'examples/integration/consumer.ts')
  run(
    process.execPath,
    fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    ...typecheck,
    consumer,
  )
  assert.ok(!existsSync(join(installed, 'src')))
  copyFileSync(join(examples, 'package-lock.json'), join(root, 'package-lock.json'))
  const source = join(installed, 'examples/integration')
  for (const file of readdirSync(source).filter(path => /\.(html|js|mjs|ts|json)$/.test(path))) {
    copyFileSync(join(source, file), join(root, file))
  }
  run('npm', 'ci', '--prefer-offline', '--ignore-scripts', '--no-audit', '--no-fund')
  run('npm', ...install)
  run(
    process.execPath,
    'node_modules/typescript/bin/tsc',
    ...typecheck,
    'consumer.ts',
    'consumer-react.ts',
    'consumer-vue.ts',
  )
  run('npm', 'run', 'build')
  console.log('[通过] 本地安装、无 DOM 导入、可选依赖、严格类型检查和示例构建')
  if (process.argv.includes('--serve')) {
    run('python3', '-m', 'http.server', '4174', '--bind', '127.0.0.1', '--directory', 'dist')
  } else {
    const dist = join(root, 'dist')
    server = createWebServer(dist)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
    console.log('Chrome', browser.version())
    const errors = []
    const page = await browser.newPage()
    page.on('pageerror', error => errors.push(error.message))
    for (const mode of ['basic', 'react', 'vue']) {
      await page.goto(origin + '/?mode=' + mode)
      await page.locator('output').filter({ hasText: 'DOCX' }).waitFor()
      await checkConfiguration(page)
      await page.click('#switch')
      await page.locator('output').filter({ hasText: 'DOC ·' }).waitFor()
      for (const [file, status] of [
        ['report.pdf', 'PDF · 3 页'],
        ['guide.md', 'Markdown · 连续阅读'],
        ['walk.txt', 'TXT · 连续阅读'],
        ['traffic.csv', 'CSV · 1 张工作表'],
        ['route.png', 'PNG · 1 页'],
      ]) {
        await page.setInputFiles('#file', join(dist, 'preview', file))
        await page.locator('output').filter({ hasText: status }).waitFor()
      }
    }
    await page.goto(origin + '/iframe.html')
    await page.click('#next')
    await page.waitForFunction(() => document.querySelector('output').textContent === '2 / 3')
    const iframeFile = page.frameLocator('iframe').locator('#file')
    await iframeFile.setInputFiles(join(dist, 'preview', 'guide.md'))
    await page.locator('output').filter({ hasText: 'Markdown · 连续阅读' }).waitFor()
    assert.ok(await page.isDisabled('#next'))
    for (const [file, status] of [
      ['walk.txt', 'TXT · 连续阅读'],
      ['traffic.csv', '1 张工作表'],
      ['route.png', '1 / 1'],
    ]) {
      await iframeFile.setInputFiles(join(dist, 'preview', file))
      await page.locator('output').filter({ hasText: status }).waitFor()
      assert.ok(await page.isDisabled('#next'))
    }
    await iframeFile.setInputFiles(join(dist, 'preview', 'report.pdf'))
    await page.click('#next')
    await page.waitForFunction(() => document.querySelector('output').textContent === '2 / 3')
    await checkRetry(page, origin)
    await page.goto(origin + '/basic.html')
    standalone = createWebServer(join(dist, 'preview'))
    standalone.listen(0, '127.0.0.1')
    await once(standalone, 'listening')
    assert.ok(!existsSync(join(dist, 'preview/layout.wasm')))
    assert.ok(existsSync(join(dist, 'preview/pdf-assets/wasm/openjpeg.wasm')))
    await page.goto('http://127.0.0.1:' + standalone.address().port + '/')
    await page.locator('#paper').waitFor()
    assert.equal(await page.textContent('#engine'), 'JavaScript')
    await checkDemos(page, origin)
    for (const mode of ['basic', 'react', 'vue', 'iframe', 'android', 'ios']) {
      const native = mode === 'android' || mode === 'ios'
      if (native) {
        const mobile = await browser.newPage({
          viewport: { width: 390, height: 800 },
          hasTouch: true,
        })
        mobile.on('pageerror', error => errors.push(error.message))
        await mobile.addInitScript(channel => {
          window.messages = []
          const host = { postMessage: data => window.messages.push(JSON.parse(data)) }
          if (channel === 'android') {
            window.OdpHost = host
          } else {
            window.webkit = { messageHandlers: { OdpHost: host } }
          }
        }, mode)
        await mobile.goto(origin + '/preview/index.html?native=true&blank=true')
        await mobile.evaluate(testConsumer, { mode, fixtures })
        await mobile.close()
      } else {
        await page.goto(origin + '/iframe.html')
        await page.evaluate(testConsumer, { mode, fixtures })
      }
      console.log(
        '[通过]',
        native ? mode + ' 模拟通道' : mode,
        '十一种格式的内容、绘制、导航及异常恢复',
      )
    }
    assert.deepEqual(errors, [])
  }
} finally {
  await browser?.close()
  standalone?.close()
  standalone?.closeAllConnections()
  server?.close()
  server?.closeAllConnections()
  rmSync(root, { recursive: true, force: true })
}

async function checkConfiguration(page) {
  const frame = page.frameLocator('#host iframe')
  assert.ok(await frame.locator('.demos').isHidden())
  await frame.locator('#next').click()
  await page.selectOption('select[name=zoom]', '125')
  await frame.locator('#zoom').filter({ hasText: '125%' }).waitFor()
  await page.uncheck('[name=continuous]')
  await page.check('[name=sidebar]')
  await frame.locator('aside').waitFor()
  assert.equal(await frame.locator('#page').inputValue(), '2')
  await page.uncheck('[name=toolbar]')
  await frame.locator('nav').waitFor({ state: 'hidden' })
  await page.check('[name=limits]')
  await page.click('summary')
  const options = JSON.parse(await page.textContent('pre'))
  assert.deepEqual(options, {
    baseUrl: './preview/index.html',
    zoom: 125,
    toolbar: false,
    sidebar: true,
    continuous: false,
    limits: { allowedFormats: ['docx'] },
  })
  await page.setInputFiles('#file', 'dist/web/guide.md')
  await page.locator('output').filter({ hasText: 'UNSUPPORTED_FORMAT' }).waitFor()
  assert.equal(await frame.locator('#page').inputValue(), '2')
  await page.click('#resetOptions')
  await frame.locator('nav').waitFor()
  await frame.locator('aside').waitFor({ state: 'hidden' })
  assert.equal(JSON.parse(await page.textContent('pre')).limits, undefined)
  await page.click('#bytes')
  await frame
    .locator('#filename')
    .filter({ hasText: '宿主下载.docx' })
    .waitFor({ state: 'attached' })
  await page.setViewportSize({ width: 360, height: 780 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1280, height: 720 })
}

// 从本地安装包复制的子路径直接打开，避免在开发服务器上遗漏相对引用或样例文件。
async function checkDemos(page, origin) {
  const base = origin + '/preview/'
  const unexpected = []
  const inspect = request => {
    if (!request.url().startsWith(base) && request.method() === 'GET') {
      unexpected.push(request.url())
    }
  }
  page.on('request', inspect)
  const demos = [
    'text',
    'table',
    'illustrated',
    'doc',
    'pptx',
    'ppt',
    'objects',
    'xls',
    'sheet',
    'curve',
    'pdf',
    'md',
    'txt',
    'csv',
    'image',
  ]
  for (const name of demos) {
    await page.goto(base + 'index.html?demo=' + name)
    await page
      .locator('#' + name + 'Demo[aria-pressed=true]')
      .waitFor({ state: 'attached', timeout: 5000 })
    await page.waitForFunction(
      demo => {
        if (demo === 'txt') {
          return !!document.querySelector('#plainText')?.clientHeight
        }
        if (demo === 'md') {
          return !!document.querySelector('#markdown h1')?.clientHeight
        }
        const canvas = document.querySelector('#grid canvas') || document.querySelector('#paper')
        if (!canvas?.width || !canvas.height) {
          return false
        }
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        return pixels.some((value, i) => i % 4 === 0 && value < 180 && pixels[i + 3] > 0)
      },
      name,
      { timeout: 5000 },
    )
    assert.equal(await page.isVisible('#error'), false)
    if (name === 'doc') {
      assert.equal(await page.textContent('#engine'), 'JavaScript')
    }
  }
  page.off('request', inspect)
  assert.deepEqual(unexpected, [])
  console.log('[通过] 子路径内置样例 ' + demos.length + ' 份')
}

async function testConsumer({ mode, fixtures }) {
  const check = (condition, reason) => {
    if (!condition) {
      throw Error(mode + ' ' + reason)
    }
  }
  const wait = async (predicate, label) => {
    const start = performance.now()
    while (!predicate()) {
      check(performance.now() - start < 5000, '等待超时 ' + label)
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
  }
  const native = !!window.odpDispatch
  const framework = ['vue', 'react'].includes(mode)
  const direct = native || mode === 'iframe'
  const events = window.messages || []
  let frame
  let app
  let id = 0
  if (!native) {
    document.body.replaceChildren()
    const host = document.createElement('div')
    host.style.height = '75vh'
    document.body.append(host)
    if (direct) {
      frame = document.createElement('iframe')
      frame.style.cssText = 'height:100%;width:100%'
      window.addEventListener('message', event => {
        if (event.origin === location.origin && event.source === frame.contentWindow) {
          events.push(event.data)
        }
      })
      frame.src = '/preview/index.html?blank=true'
      host.append(frame)
    } else {
      const { mount } = await import('/' + mode + '.js')
      const props = {
        baseUrl: '/preview/index.html',
        src: '/preview/sample.docx',
        onLoaded: detail => events.push({ type: 'loaded', detail }),
        onError: detail => events.push({ type: 'error', detail }),
      }
      app = mount(host, props)
      await wait(() => events.length, '首次加载')
      frame = app.viewer.element
      if (framework) {
        app.update({ customToolbar: true, zoom: 125, sidebar: false })
        await wait(
          () =>
            document.querySelector('[data-next]') &&
            frame.contentDocument.querySelector('#zoom')?.textContent === '125%',
          '工具栏',
        )
        document.querySelector('[data-next]').click()
        await wait(() => frame.contentDocument.querySelector('#page').value === '2', '自定义翻页')
        check(frame.contentDocument.querySelector('main').clientHeight > 300, '隐藏工具栏后的高度')
        app.update({ customToolbar: false })
        app.update({ src: '/preview/sample.doc' })
        app.update({ src: '/preview/slides.pptx' })
        await wait(() => events.at(-1)?.detail?.format === 'pptx', '最后一次更新')
        check(events.length === 2, '重复加载')
        app.unmount()
        check(!frame.isConnected, '卸载')
        events.length = 0
        app = mount(host, props)
        await wait(() => events.length, '重新挂载')
        frame = app.viewer.element
      }
    }
  }
  if (direct) {
    await wait(() => events.some(e => e.type === 'ready'), 'ready')
  }
  const query = selector => (native ? document : frame.contentDocument).querySelector(selector)
  async function command(type, source) {
    const msg = { protocol: 1, requestId: ++id, type, source, sheet: 2 }
    if (native) {
      window.odpDispatch(msg)
    } else {
      frame.contentWindow.postMessage(msg, location.origin)
    }
    const result = () =>
      events.find(e => e.requestId === msg.requestId && e.type === type + ':result')
    await wait(result, type)
    return result()
  }
  async function open(name, expected = 'loaded') {
    const count = () => events.filter(e => e.type === expected).length
    const before = count()
    const src = '/preview/' + name
    if (direct) {
      const result = await command('open', src)
      check(!!result.error === (expected === 'error'), '回执 ' + name)
    } else {
      app.update({ src })
    }
    await wait(() => count() > before, name)
    check(count() === before + 1, '重复回调 ' + name)
    return events.filter(e => e.type === expected).at(-1).detail
  }
  const previous = await open('missing.odt', 'error')
  check(previous.code === 'UNSUPPORTED_FORMAT', '错误码')
  for (const [format, [name, title, count]] of Object.entries(fixtures)) {
    const result = await open(name)
    const sheet = format.startsWith('xls') || format === 'csv'
    check(result.format === format && result.engine === 'js', '内核 ' + format)
    if (format === 'txt') {
      check(
        !result.pages && !result.sheets && query('#plainText')?.textContent.includes(title),
        'TXT 正文',
      )
      continue
    }
    if (format === 'md') {
      check(result.pages === undefined && result.sheets === undefined, 'Markdown 不分页')
      check(query('#markdown h1')?.textContent === title, 'Markdown 标题')
      check(query('#markdown pre')?.clientHeight && query('#markdown pre code'), '代码块')
      const code = direct
        ? (await command('nextPage')).error?.code
        : await app.viewer.nextPage().then(
            () => undefined,
            error => error.code,
          )
      check(code === 'INVALID_ARGUMENT', 'Markdown 拒绝翻页')
      continue
    }
    check(
      sheet
        ? result.sheets.length === count && result.sheets[0] === title
        : result.pages === count && query('#pageText').textContent.includes(title),
      '内容 ' + format,
    )
    const canvas = query(sheet ? '#grid canvas' : '#paper')
    await wait(() => {
      if (!canvas?.width || !canvas.height) {
        return false
      }
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some((v, i) => i % 4 === 0 && v < 180 && pixels[i + 3] > 0)
    }, '画布 ' + format)
    if (count === 1) {
      check(
        sheet
          ? query('#sheetTabs button').textContent === 'CSV'
          : query('#find').hidden && query('#total').textContent === '1',
        '单表或单张图片',
      )
      continue
    }
    const type = sheet ? 'selectSheet' : 'nextPage'
    if (direct) {
      check(!(await command(type)).error, '导航')
    } else {
      if (sheet) {
        await app.viewer.selectSheet(2)
      } else {
        await app.viewer.nextPage()
      }
    }
    check(
      sheet
        ? query('#sheetTabs [aria-selected=true]').textContent === result.sheets[1]
        : query('#page').value === '2',
      '导航 ' + format,
    )
  }
  if (direct) {
    await command('destroy')
    check(!query('canvas'), '销毁')
  } else {
    app.unmount()
    check(!frame.isConnected, '销毁')
  }
}

// 两种真实框架的默认 15 秒握手并行等待。普通重绘不能触发重试。
async function checkRetry(page, origin) {
  await page.goto(origin + '/basic.html')
  const path = '**/preview/retry.html*'
  let attempts = 0
  await page.route(path, route =>
    ++attempts <= 2
      ? route.fulfill({ contentType: 'text/html', body: '<body></body>' })
      : route.continue({ url: route.request().url().replace('retry.html', 'index.html') }),
  )
  await page.evaluate(async () => {
    window.retries = await Promise.all(
      ['react', 'vue'].map(async mode => {
        const { mount } = await import('/' + mode + '.js')
        const host = document.createElement('div')
        document.body.append(host)
        const events = []
        const app = mount(host, {
          baseUrl: '/preview/retry.html',
          src: '/preview/sample.docx',
          onReady: () => events.push('ready'),
          onError: e => events.push(e.code),
          onLoaded: r => events.push(r.format),
        })
        return { app, events, host }
      }),
    )
  })
  await page.waitForFunction(() => window.retries.every(r => r.events.length))
  const failed = await page.evaluate(() =>
    window.retries.map(({ app, events, host }) => {
      app.update({ zoom: 120 })
      return [app.viewer === null, events, host.querySelectorAll('iframe').length]
    }),
  )
  assert.deepEqual(failed, Array(2).fill([true, ['READY_TIMEOUT'], 0]))
  await page.evaluate(() =>
    window.retries.forEach(({ app }) => app.update({ src: '/preview/sheet.xlsx' })),
  )
  await page.waitForFunction(() => window.retries.every(r => r.events.includes('xlsx')))
  const loaded = await page.evaluate(() =>
    window.retries.map(({ app, events, host }) => {
      const state = [!!app.viewer, events, host.querySelectorAll('iframe').length]
      app.unmount()
      return state
    }),
  )
  assert.deepEqual(loaded, Array(2).fill([true, ['READY_TIMEOUT', 'ready', 'xlsx'], 1]))
  assert.equal(attempts, 4)
  await page.unroute(path)
  console.log('[通过] React、Vue 初始化超时后换文件恢复')
}
