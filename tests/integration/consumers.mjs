import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createWebServer } from '../helpers/server.mjs'

const examples = 'examples'
const release = process.argv.includes('--release')
const out = release ? 'dist/release' : 'dist/npm'
const { filename, integrity, version, files } = JSON.parse(readFileSync(join(out, 'manifest.json')))
const candidate = resolve(out, filename)
assert.equal(
  'sha512-' + createHash('sha512').update(readFileSync(candidate)).digest('base64'),
  integrity,
)
const chunks = JSON.parse(readFileSync('dist/preview-assets.json')).scripts
const baseline = process.env.ODP_BASELINE && resolve(process.env.ODP_BASELINE)
if (baseline) {
  const previous = 'sha512-' + createHash('sha512').update(readFileSync(baseline)).digest('base64')
  assert.notEqual(previous, integrity, '升级测试需要另一份旧安装包')
  console.log('旧包', previous, '本次构建', integrity)
}
const sample = readFileSync('dist/web/sample.docx')
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
try {
  for (const mode of ['basic', 'react', 'vue']) {
    const root = mkdtempSync(join(tmpdir(), 'odp-' + mode + '-'))
    try {
      await checkProject(root, mode)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
} finally {
  await browser.close()
}

async function checkProject(root, mode) {
  const file = path => join(root, path)
  const pnpm = (...args) => execFileSync('pnpm', args, { cwd: root, stdio: 'inherit' })
  const { devDependencies } = JSON.parse(readFileSync(join(examples, 'package.json')))
  const dependencies = ['typescript', 'esbuild']
  if (mode === 'vue') {
    dependencies.push('vue')
  } else if (mode === 'react') {
    dependencies.push('react', 'react-dom', '@types/react')
  }
  const scripts = {
    bundle: 'esbuild main.js --bundle --format=esm --minify --outdir=dist',
    build: 'pnpm run bundle && odp-deploy dist/preview',
    check:
      'tsc --noEmit --strict --exactOptionalPropertyTypes --module nodenext --target es2022 consumer.ts',
  }
  writeFileSync(
    file('package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      scripts,
      devDependencies: Object.fromEntries(dependencies.map(name => [name, devDependencies[name]])),
    }),
  )
  // 复用示例锁定的版本，按每个独立工程的清单裁去无关框架。
  copyFileSync(join(examples, 'pnpm-lock.yaml'), file('pnpm-lock.yaml'))
  copyFileSync(join(examples, 'pnpm-workspace.yaml'), file('pnpm-workspace.yaml'))
  function install(archive, cache) {
    pnpm('add', cache, '--ignore-scripts', archive)
    if (archive === candidate) {
      const pkg = JSON.parse(readFileSync(join(installed, 'package.json')))
      assert.equal(pkg.version, version)
      assert.equal(pkg.private, release ? undefined : true)
      assert.equal(pkg.scripts, undefined)
      assert.equal(pkg.workspaces, undefined)
      assert.equal(pkg.devDependencies, undefined)
      const expected = JSON.parse(readFileSync('dist/package.json'))
      if (release) {
        delete expected.private
      }
      assert.deepEqual(pkg, expected)
      for (const { path } of files) {
        if (path === 'package.json') {
          continue
        }
        assert.ok(
          readFileSync(join(installed, path)).equals(readFileSync(join('dist', path))),
          path,
        )
      }
    }
    for (const peer of ['react', 'vue']) {
      assert.equal(existsSync(file('node_modules/' + peer)), mode === peer, mode + ' 依赖 ' + peer)
    }
  }
  pnpm('install', '--lockfile-only', '--no-frozen-lockfile', '--ignore-scripts', '--prefer-offline')
  const installed = file('node_modules/open-doc-preview')
  install(baseline || candidate, '--prefer-offline')
  const types = mode === 'basic' ? 'consumer.ts' : 'consumer-' + mode + '.ts'
  copyFileSync(join(installed, 'examples/integration', types), file('consumer.ts'))
  copyFileSync(join(installed, 'examples/integration', mode + '.js'), file('main.js'))
  pnpm('run', 'check')
  if (baseline && mode === 'basic') {
    // 旧示例的兜底分支假定剩余格式都有页码。先在旧包编译带页数判断的示例，升级时原样复用。
    const previous = readFileSync(file('consumer.ts'), 'utf8')
    const migrated = previous.replace(
      '} else {\n    result.pages.toFixed()',
      '} else if (result.pages !== undefined) {\n    result.pages.toFixed()',
    )
    if (migrated !== previous) {
      writeFileSync(file('consumer.ts'), migrated)
      pnpm('run', 'check')
      console.log('[迁移] 已用旧包编译兼容新增格式的页数判断')
    }
  }
  pnpm('run', 'bundle')
  writeFileSync(
    file('dist/index.html'),
    '<!doctype html><meta charset="utf-8"><main style="height:640px"></main>',
  )
  const preview = file('dist/preview')
  cpSync(join(installed, 'web'), preview, { recursive: true })
  const config =
    '{"showDemos":false,"showPrint":false,"parentOrigins":["self"],"limits":{"maxPages":6}}'
  writeFileSync(join(preview, 'config.json'), config)
  const positions = new Map()
  for (const prefix of ['/', '/portal/docs/']) {
    positions.set(prefix, await exercise(file('dist'), prefix))
  }
  // 同一个消费工程保留入口、类型用例和站点配置，只替换安装包并重新构建。
  writeFileSync(join(preview, 'markdown-worker.js'), 'old worker')
  if (baseline) {
    install(candidate, '--offline')
  }
  pnpm('run', 'check')
  pnpm('run', 'build')
  assert.equal(readFileSync(join(preview, 'config.json'), 'utf8'), config)
  assert.ok(!existsSync(join(preview, 'layout.wasm')))
  assert.ok(!existsSync(join(preview, 'engine.js')))
  for (const path of [
    ...chunks,
    'index.html',
    'flow.js',
    'pdf-assets/wasm/openjpeg.wasm',
    'app.js',
    'config.js',
    'csv.js',
    'plain-text.js',
    'image.js',
    'traffic.csv',
    'walk.txt',
    'records.json',
    'route.png',
    'markdown-worker.js',
    'pdf-openjpeg.js',
  ]) {
    assert.deepEqual(readFileSync(join(preview, path)), readFileSync(join('dist/web', path)))
  }
  for (const [prefix, position] of positions) {
    await exercise(file('dist'), prefix, position)
    console.log(
      '[通过]',
      mode,
      prefix,
      '独立安装、私有文件、恢复阅读、本地文件',
      baseline ? '旧包升级' : '手动复制迁移到自动部署',
    )
  }
}

async function exercise(dist, prefix, saved) {
  const authorizations = []
  const server = createWebServer(dist, (request, response) => {
    if (!request.url.startsWith(prefix)) {
      return response.writeHead(404).end()
    }
    request.url = request.url.slice(prefix.length - 1)
    if (request.url === '/files/42') {
      const allowed = request.headers.authorization === 'Bearer local-test'
      authorizations.push(allowed)
      return response
        .writeHead(allowed ? 200 : 401, { 'Cache-Control': 'no-store' })
        .end(allowed ? sample : undefined)
    }
  })
  const page = await browser.newPage()
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port + prefix
    const unexpected = []
    page.setDefaultTimeout(10000)
    page.on('pageerror', error => unexpected.push(error.message))
    await page.route('**/*', route => {
      const req = route.request()
      if (
        req.method() !== 'GET' ||
        !req.url().startsWith(base) ||
        /local-test|private-v1|local-only/.test(req.url()) ||
        (req.headers().authorization && req.url() !== base + 'files/42')
      ) {
        unexpected.push(req.method() + ' ' + req.url())
        return route.abort()
      }
      return route.continue()
    })
    await page.goto(base)
    await page.evaluate(async () => {
      const { mount } = await import('./main.js')
      window.events = []
      window.app = mount(document.querySelector('main'), {
        baseUrl: './preview/index.html',
        src: './preview/sample.docx',
        onLoaded: detail => window.events.push(detail.format),
        onError: error => window.events.push(error.code),
      })
    })
    const frame = page.frameLocator('iframe')
    await page.waitForFunction(() => window.events.length === 1)
    assert.ok(await frame.locator('.demos').isHidden())
    await page.evaluate(async () => {
      await window.app.viewer.goToPage(2)
      window.app.update({ src: './files/42', openOptions: { fileName: 'private.docx' } })
    })
    await page.waitForFunction(() => window.events.length === 2)
    assert.equal(await frame.locator('#page').inputValue(), '2')
    await page.evaluate(() => {
      window.app.update({
        src: new URL('./files/42', document.baseURI),
        openOptions: {
          fileName: 'private.docx',
          documentId: 'private-v1',
          headers: { Authorization: 'Bearer local-test' },
        },
      })
    })
    await page.waitForFunction(() => window.events.length === 3)
    assert.deepEqual(authorizations, [false, true])
    assert.deepEqual(await page.evaluate(() => window.events), ['docx', 'AUTH_FAILED', 'docx'])
    assert.doesNotMatch(await page.getAttribute('iframe', 'src'), /files\/42|private|local-test/)
    const position = await page.evaluate(async saved => {
      const { viewer } = window.app
      if (saved) {
        await viewer.restorePosition(saved)
      } else {
        await viewer.goToPage(3)
      }
      return viewer.getPosition()
    }, saved)
    assert.equal(position.documentId, 'private-v1')
    assert.equal(position.page, 3)
    assert.equal(await frame.locator('#page').inputValue(), '3')
    await page.evaluate(() =>
      window.app.update({
        src: new File(['# local-only'], 'local-only.md'),
        openOptions: undefined,
      }),
    )
    await frame.locator('#markdown h1').filter({ hasText: 'local-only' }).waitFor()
    await page.evaluate(() => window.app.update({ src: './preview/report.pdf' }))
    await page.waitForFunction(() => window.events.at(-1) === 'pdf')
    assert.equal(await frame.locator('#total').textContent(), '3')
    if (saved) {
      await page.evaluate(() =>
        window.app.update({ src: new File(['local-only'], 'local-only.txt') }),
      )
      await frame.locator('#plainText').filter({ hasText: 'local-only' }).waitFor()
      await page.evaluate(() => window.app.update({ src: './preview/traffic.csv' }))
      await frame.locator('#grid canvas').waitFor()
      await page.evaluate(() => window.app.viewer.goToCell('CSV', 'A2'))
      assert.match(await frame.locator('#grid canvas').getAttribute('aria-label'), /A2 001/)
      await page.evaluate(() => window.app.update({ src: './preview/route.png' }))
      await page.waitForFunction(() => window.events.at(-1) === 'png')
      assert.deepEqual(await page.evaluate(() => window.events.slice(-3)), ['txt', 'csv', 'png'])
      assert.equal(await frame.locator('#total').textContent(), '1')
    }
    await page.evaluate(() => window.app.unmount())
    assert.equal(await page.locator('iframe').count(), 0)
    assert.deepEqual(unexpected, [])
    return position
  } finally {
    await page.close()
    server.close()
    server.closeAllConnections()
  }
}
