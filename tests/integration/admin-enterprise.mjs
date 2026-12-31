import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium, firefox, webkit } from 'playwright-core'
import { startLocalAdmin } from '../../scripts/dev-admin.mjs'

const channel = process.env.BROWSER_CHANNEL || 'chrome'
const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
const password = randomUUID()
const errors = []
const { admin, base, close } = await startLocalAdmin({ password })
let browser

async function login() {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  page.setDefaultTimeout(9000)
  page.on('pageerror', error => errors.push(String(error)))
  await page.goto(admin)
  await page.fill('#password', password)
  await page.click('#loginForm button[type=submit]')
  await page.locator('#summary-scope').waitFor()
  return page
}
async function navigate(page, id) {
  if (await page.isVisible('#menuToggle')) {
    await page.click('#menuToggle')
  }
  await page.locator('nav a#' + id).click()
  await page.waitForURL(admin + '/#/' + id)
}
async function saved(page, version) {
  await page
    .locator('#config-server-version')
    .filter({ hasText: '当前保存版本 v' + version })
    .waitFor()
  await page.locator('#config-save:enabled').waitFor()
}
async function save(page, version) {
  await page.click('#config-save')
  await page.click('#config-confirm')
  await saved(page, version)
}
async function download(page, button) {
  const pending = page.waitForEvent('download')
  await button.click()
  const file = await pending
  return JSON.parse(await readFile(await file.path(), 'utf8'))
}
async function widths(page) {
  await page.setViewportSize({ width: 320, height: 720 })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1366, height: 860 })
}
const config = { toolbar: false, limits: { maxPages: 55 }, parentOrigins: ['self'] }

try {
  browser = await engine.launch(engine === chromium ? { channel } : {})
  const first = await login()
  const samples = first.getByRole('table', { name: '诊断耗时样本' })
  assert.deepEqual(await samples.locator('tbody tr').first().locator('td').allTextContents(), [
    '已收到的错误记录',
    '0',
    '—',
    '—',
  ])
  await navigate(first, 'config')
  await first.getByText('尚未保存配置', { exact: true }).waitFor()
  let writes = 0
  first.on('request', request => {
    if (request.method() === 'POST' && request.url().startsWith(admin + '/api/config')) {
      writes++
    }
  })
  await first.setInputFiles('#config-file', {
    name: 'draft.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(config)),
  })
  await first.getByText(/来源.*draft[.]json/).waitFor()
  assert.equal(writes, 0)
  await first.click('#config-save')
  assert.equal(writes, 0)
  await first.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  assert.deepEqual(await download(first, first.locator('#config-export')), config)
  assert.equal(writes, 0)
  await save(first, 1)
  assert.equal(writes, 1)

  const second = await login()
  await navigate(second, 'config')
  await saved(second, 1)
  await second.getByRole('button', { name: '载入已保存配置', exact: true }).click()
  const limit = page => page.locator('[name="limits.maxPages"]')
  assert.equal(await limit(second).inputValue(), '55')
  await limit(first).fill('42')
  await save(first, 2)
  await limit(second).fill('99')
  await second.click('#config-save')
  await second.click('#config-confirm')
  await second
    .getByRole('dialog')
    .getByText(/其他管理员已更新内容/)
    .waitFor()
  assert.equal(await limit(second).inputValue(), '99')
  await second.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await second.click('#config-history-refresh')
  await saved(second, 2)
  assert.equal(await limit(second).inputValue(), '99')

  await second
    .locator('[data-config-version="1"]')
    .getByRole('button', { name: '查看版本' })
    .click()
  const detail = second.getByRole('dialog')
  await detail.getByLabel('历史配置 JSON').waitFor()
  assert.deepEqual(JSON.parse(await detail.getByLabel('历史配置 JSON').inputValue()), config)
  assert.deepEqual(
    await download(second, detail.getByRole('button', { name: '下载此版本' })),
    config,
  )
  await detail.getByRole('button', { name: '载入草稿' }).click()
  assert.equal(await limit(second).inputValue(), '55')

  await first
    .locator('[data-config-version="1"]')
    .getByRole('button', { name: '回滚', exact: true })
    .click()
  await first.getByRole('button', { name: '确认回滚', exact: true }).click()
  await saved(first, 3)
  assert.equal(await limit(first).inputValue(), '55')
  await first.locator('[data-config-version="3"]').getByText('回滚自 v1').waitFor()
  await widths(first)
  await second.reload()
  await saved(second, 3)
  await second.getByRole('button', { name: '载入已保存配置', exact: true }).click()
  assert.deepEqual(await download(second, second.locator('#config-export')), config)

  await navigate(first, 'alerts')
  await first.locator('#server-alerts-enabled').waitFor()
  assert.equal(await first.locator('#server-alerts-enabled').getAttribute('aria-checked'), 'false')
  const server = first.locator('#server-alerts')
  await server.getByLabel('服务端错误阈值').fill('0')
  assert.ok(await first.locator('#server-alerts-save').isDisabled())
  await server.getByLabel('服务端错误阈值').fill('1')
  await server.getByLabel('服务端警告阈值').fill('2')
  await first.click('#server-alerts-enabled')
  await first.click('#server-alerts-save')
  await server.getByText('已保存第 1 版服务端告警规则。').waitFor()
  // 发起配置的页面已经关闭，接收器仍应按服务端规则触发。
  await first.close()
  for (const level of ['warn', 'warn', 'warn', 'error']) {
    const response = await fetch(base + '/_odp/diagnostics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 1,
        traceId: 'b'.repeat(24),
        format: 'pdf',
        level,
        elapsedMs: 8,
        durationMs: 7,
        ...(level === 'warn'
          ? { stage: 'warnings', warningCount: 3 }
          : { stage: 'error', phase: 'read', code: 'TIMEOUT' }),
      }),
    })
    assert.equal(response.status, 204)
  }
  await second.reload()
  await second.getByLabel('服务端告警已触发', { exact: true }).waitFor()
  await navigate(second, 'alerts')
  await second.locator('.server-alert-history tbody tr').nth(1).waitFor()
  assert.equal(await second.locator('.server-alert-history tbody tr').count(), 2)
  assert.match(await second.locator('[data-server-level=warn]').innerText(), /3/)
  assert.ok((await second.locator('.server-alert-history').innerText()).includes('2 / 2'))
  await widths(second)

  const third = await login()
  await navigate(third, 'alerts')
  await third.locator('#server-alerts-enabled[aria-checked=true]').waitFor()
  await second.getByLabel('服务端警告阈值').fill('5')
  await second.click('#server-alerts-save')
  await second.getByText('已保存第 2 版服务端告警规则。').waitFor()
  await third.click('#server-alerts-enabled')
  await third.click('#server-alerts-save')
  await third
    .locator('#server-alerts')
    .getByText(/其他管理员已更新内容/)
    .waitFor()
  assert.equal(await third.locator('#server-alerts-enabled').getAttribute('aria-checked'), 'false')

  await second.route('**/api/alerts', route => route.abort())
  await second.click('#server-alerts-refresh')
  await second
    .locator('#server-alerts')
    .getByText(/当前状态待判定/)
    .waitFor()
  assert.equal(
    await second
      .locator('#server-alerts .preferences-status')
      .getByText('待判定', { exact: true })
      .count(),
    2,
  )
  await second.unroute('**/api/alerts')
  await second.click('#server-alerts-refresh')
  await second.locator('[data-server-level=warn]').getByText('未达阈值').waitFor()
  await navigate(second, 'overview')
  const warningSample = second
    .getByRole('table', { name: '诊断耗时样本' })
    .locator('tbody tr')
    .nth(1)
  await warningSample.waitFor()
  assert.deepEqual(await warningSample.locator('td').allTextContents(), [
    '已收到的警告记录',
    '3',
    '8 ms',
    '7 ms',
  ])
  await second.getByText(/警告项数合计 9/).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    '[通过]',
    channel,
    '共享告警、后台触发、并发冲突、配置保存、版本查看下载与回滚、统计分母及窄屏布局',
  )
} finally {
  await browser?.close()
  await close()
}
