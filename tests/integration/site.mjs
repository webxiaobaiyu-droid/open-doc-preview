import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, stat } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { chromium, webkit } from 'playwright-core'
import { createWebServer } from '../helpers/server.mjs'

const server = createWebServer('dist/website')
// 模拟静态站点挂载在二级目录。不向浏览器暴露构建目录中的其他文件。
server.prependListener('request', request => {
  request.url = request.url.replace(/^\/site\//, '/')
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const channel = process.env.BROWSER_CHANNEL || 'chrome'
  browser = await (channel === 'webkit' ? webkit.launch() : chromium.launch({ channel }))
  for (const [width, height, path] of [
    [1366, 900, '/'],
    [360, 780, '/site/'],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height },
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const request = route.request()
      if (request.method() !== 'GET' || !request.url().startsWith(origin + path)) {
        errors.push(request.method() + ' ' + request.url())
        return route.abort()
      }
      return route.continue()
    })
    await page.goto(origin + path + 'index.html')
    const report = await page.evaluate(async () => (await fetch('benchmark.json')).json())
    const sdk = await Promise.all(
      ['index.js', 'style.css'].map(name => readFile('dist/sdk/' + name)),
    )
    assert.equal(
      report.assets.sdk.gzip,
      sdk.reduce((n, data) => n + gzipSync(data).length, 0),
    )
    assert.equal(
      report.assets.archive,
      (await stat('dist/website/open-doc-preview-' + report.version + '.tgz')).size,
    )
    assert.equal(await page.locator('#advantages h3').count(), 4)
    assert.equal(await page.locator('#large .sample').count(), 4)
    for (const [format, row] of Object.entries(report.large)) {
      assert.equal(row.runs.length, report.repeat)
      const median = row.runs.toSorted((a, b) => a - b)[Math.floor(report.repeat / 2)]
      const sample = page
        .locator('.sample')
        .filter({ has: page.getByText(format.toUpperCase(), { exact: true }) })
      assert.equal(await sample.locator('.result').textContent(), median.toFixed(1) + ' ms')
    }
    for (const name of ['layout', 'memory', 'large']) {
      await page.click('[data-panel=' + name + ']')
      assert.equal(await page.locator('.measure:visible').count(), 1)
      assert.ok(await page.isVisible('#' + name))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await page.click('a[href="#method"]')
    assert.ok(await page.isVisible('#method code'))
    await page.click('#method summary')
    assert.ok(
      await page.evaluate(() =>
        Array.from(document.querySelectorAll('#advantages h3')).every(
          heading => heading.clientHeight < 36,
        ),
      ),
    )
    const frame = page.frameLocator('#demo iframe')
    const name = frame.locator('#filename')
    const paper = frame.locator('#paper')
    await paper.waitFor()
    assert.equal(await page.locator('.drop').isVisible(), false)
    assert.ok(await frame.locator('header').isHidden())
    assert.equal(await frame.locator('nav').isVisible(), width >= 500)
    assert.equal(await frame.locator('#total').textContent(), '3')
    assert.match(await frame.locator('#pageText').textContent(), /阿尔卑斯山/)
    if (width < 500) {
      await page.click('#toggle')
      assert.ok(await page.isVisible('#menu'))
      await page.keyboard.press('Escape')
      assert.ok(await page.isHidden('#menu'))
      await page.click('#toggle')
    }
    await page.click('#menu a[href="#demo"]')
    if (width < 500) {
      await frame.locator('#toolsToggle').click()
      assert.ok(await frame.locator('#open').isHidden())
    }
    await frame.locator('#next').click()
    await frame
      .locator('#pageText')
      .filter({ hasText: '从山谷到高山湖泊' })
      .waitFor({ state: 'attached' })
    await frame.locator('#find').click()
    await frame.locator('#query').fill('雪峰')
    await frame.locator('#matchCount').filter({ hasText: '1 / 5' }).waitFor()
    await frame.locator('#query').press('Escape')
    for (const [key, term, number] of [
      ['peak', '126 人次', '2'],
      ['ferry', '72 人次走向轮渡站', '3'],
    ]) {
      await page.click('[data-cite=' + key + ']')
      await frame.locator('#matchCount').filter({ hasText: '1 / 1' }).waitFor()
      await frame.locator('#paper[data-index="' + (Number(number) - 1) + '"]').waitFor()
      assert.equal(await frame.locator('#query').inputValue(), term)
      assert.equal(await frame.locator('#page').inputValue(), number)
      assert.equal(await page.getAttribute('[data-cite=' + key + ']', 'aria-pressed'), 'true')
    }
    await page.click('[data-cite=sum]')
    await frame.locator('#grid canvas[aria-label*="E11 8,482"]').waitFor()
    assert.ok(await page.isHidden('#status'))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.match(await frame.locator('#help').textContent(), /上次保存/)
    // 快速点击不同来源后，旧任务不能在新文档上继续定位。
    await page.evaluate(() => {
      document.querySelector('[data-cite=peak]').click()
      document.querySelector('[data-cite=ferry]').click()
    })
    await name.filter({ hasText: '滨河步道观察报告' }).waitFor({ state: 'attached' })
    await frame.locator('#matchCount').filter({ hasText: '1 / 1' }).waitFor()
    assert.equal(await frame.locator('#query').inputValue(), '72 人次走向轮渡站')
    assert.deepEqual(await page.locator('#formats article div > span').allTextContents(), [
      '≤ 50 MiB',
      '≤ 16 MiB',
      '≤ 100 MiB',
      '≤ 100 MiB',
      '≤ 2 MiB',
      '≤ 2 MiB',
      '≤ 2 MiB',
      '≤ 16 MiB',
      '≤ 16 MiB',
    ])
    assert.match(await page.innerText('#formats'), /PDF/)
    assert.match(await page.innerText('#formats'), /Markdown/)
    assert.match(
      await page.getAttribute('#file', 'accept'),
      /\.pdf,\.md,\.markdown,\.txt,\.json,\.csv,\.png,\.jpg,\.jpeg,\.gif,\.webp,\.bmp/,
    )
    await page.click('[data-demo=pdf]')
    await name.filter({ hasText: '技术概览.pdf' }).waitFor({ state: 'attached' })
    await page.click('[data-demo=md]')
    await frame.locator('#markdown h1').first().waitFor()
    await page.click('[data-demo=pdf]')
    await frame.locator('#paper').waitFor()
    assert.equal(await frame.locator('#total').textContent(), '3')
    await page.locator('#runtime').filter({ hasText: '自研 PDF' }).waitFor({ state: 'attached' })
    await page.click('[data-demo=excel]')
    await frame.locator('#grid').waitFor()
    await page.evaluate(() => window.scrollTo(0, 0))
    await frame
      .locator('#sheetTabs button')
      .nth(1)
      .evaluate(tab => tab.click())
    assert.equal(await page.evaluate(() => window.scrollY), 0)
    await page.click('[data-demo=ppt]')
    await paper.waitFor()
    assert.match(await name.textContent(), /\.pptx?$/i)
    await page.click('[data-demo=word]')
    await frame.locator('#wordPages canvas').first().waitFor()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#open')])
    await chooser.setFiles('dist/web/walk.txt')
    await frame.locator('#plainText').filter({ hasText: '清晨巡查手记' }).waitFor()
    for (const id of ['txt', 'json', 'csv', 'image']) {
      assert.equal(
        await page.locator('#formats [href="preview/index.html?demo=' + id + '"]').count(),
        1,
      )
    }
    await page.setInputFiles('#file', 'dist/web/records.json')
    await frame.locator('#workspace article').filter({ hasText: '轮渡站' }).waitFor()
    await page.setInputFiles('#file', 'dist/web/traffic.csv')
    await frame.locator('#grid canvas[aria-label*="CSV A1 点位编号"]').waitFor()
    await page.setInputFiles('#file', 'dist/web/route.png')
    await name.filter({ hasText: 'route.png' }).waitFor({ state: 'attached' })
    assert.ok(await frame.locator('#find').isHidden())
    assert.equal(await frame.locator('#total').textContent(), '1')
    await page.setInputFiles('#file', 'dist/web/sample.docx')
    await name.filter({ hasText: 'sample.docx' }).waitFor({ state: 'attached' })
    assert.match(await frame.locator('#pageText').textContent(), /清晨，沿河走进老城/)
    await page.setInputFiles('#file', {
      name: '损坏.docx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('invalid'),
    })
    const error = frame.locator('#error')
    await error.filter({ hasText: /损坏|格式/ }).waitFor({ state: 'attached' })
    assert.equal(await name.textContent(), 'sample.docx')
    await page.click('[data-demo=excel]')
    await frame.locator('#grid').waitFor()
    assert.equal(await error.isVisible(), false)

    // 站点和内嵌预览器都能直接接收文件，拖放完成后还要恢复页面交互。
    await page.evaluate(async () => {
      const dataTransfer = new DataTransfer()
      const data = await (await fetch('preview/walk.ppt')).blob()
      dataTransfer.items.add(new File([data], '拖入示例.ppt'))
      window.dispatchEvent(new DragEvent('dragover', { dataTransfer }))
      if (document.querySelector('.drop').hidden) {
        throw Error('缺少拖放提示')
      }
      window.dispatchEvent(new DragEvent('drop', { dataTransfer }))
    })
    await page.locator('#current').filter({ hasText: '拖入示例.ppt' }).waitFor()
    assert.equal(await page.locator('.drop').isVisible(), false)
    assert.equal(await page.locator('.demos [aria-pressed=true]').count(), 0)

    // 记录交给浏览器的文本，另在剪贴板不可用时检查真实选区。
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(text) {
            window.copiedCode = text
          },
        },
        configurable: true,
      })
    })
    for (const [type, code] of [
      ['react', 'open-doc-preview/react'],
      ['vue', 'open-doc-preview/vue'],
      ['iframe', '/preview/index.html?url=sample.docx'],
      ['js', 'createViewer'],
    ]) {
      await page.click('[data-code=' + type + ']')
      await page.locator('#integration pre').filter({ hasText: code }).waitFor()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.focus('#copy-code')
      await page.keyboard.press('Enter')
      assert.equal(
        await page.evaluate(() => window.copiedCode),
        await page.textContent('#integration pre code'),
      )
      assert.equal(await page.textContent('#copied'), '已复制')
    }
    await page.evaluate(
      () => Object.defineProperty(navigator, 'clipboard', { value: undefined }) && true,
    )
    await page.focus('#copy-code')
    await page.keyboard.press('Enter')
    await page
      .locator('#copied')
      .filter({ hasText: /已选中/ })
      .waitFor()
    assert.equal(
      await page.evaluate(() => window.getSelection().toString()),
      await page.textContent('#integration pre code'),
    )
    await page.click('.faq details:nth-child(2) summary')
    assert.ok(await page.isVisible('.faq details:nth-child(2) p'))
    assert.match(await page.innerText('#integration'), /odp-deploy dist\/preview/)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('a[download][href$=".tgz"]:visible').first().click(),
    ])
    const archive = gunzipSync(await readFile(await download.path()))
    assert.ok(
      [
        'sdk/index.js',
        'deploy.mjs',
        'api/' + report.version + '.md',
        'examples/integration/preview.config.json',
        'web/index.html',
        'web/config.json',
        'web/app.js',
        'web/flow.js',
        'web/pdf-assets/wasm/openjpeg.wasm',
        'web/pdf-openjpeg.js',
        'web/marked.js',
        'web/plain-text.js',
        'web/csv.js',
        'web/image.js',
        'web/walk.txt',
        'web/records.json',
        'web/traffic.csv',
        'web/route.png',
        'web/markdown.js',
        'web/markdown-worker.js',
        'web/markdown-search.js',
        'web/fonts/LiberationSans-Regular.ttf',
      ].every(name => archive.includes('package/' + name)),
    )
    assert.deepEqual(errors, [])
    // WebKit 从桌面切到窄屏时可能保留原来的列宽，直接以手机宽度打开无法复现。
    if (width > 700) {
      for (const narrow of [320, 360]) {
        await page.setViewportSize({ width: narrow, height: 780 })
        const table = page.locator('.assetgrid table')
        assert.ok(
          await table.evaluate(
            el =>
              document.documentElement.scrollWidth <= innerWidth &&
              el.scrollWidth <= el.clientWidth &&
              [...el.querySelectorAll('th, td')].every(
                cell => cell.scrollWidth <= cell.clientWidth,
              ),
          ),
          channel + ' 资源体积表溢出 ' + narrow + 'px',
        )
      }
    }
    console.log('[通过] 官网', width, path, '示例切换、本地文件、失败恢复、接入示例与 SDK 下载')
    await page.close()
  }
} finally {
  await browser?.close()
  server.close()
}
