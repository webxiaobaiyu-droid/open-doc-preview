import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium, firefox, webkit } from 'playwright-core'
import metadata from '../../package.json' with { type: 'json' }
import { startLocalAdmin } from '../../scripts/dev-admin.mjs'

const channel = process.env.BROWSER_CHANNEL || 'chrome'
const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
const errors = []
const password = randomUUID()
const viewerPassword = randomUUID()
const { admin, base, close } = await startLocalAdmin({ password, viewerPassword })
let browser

// 各角色使用独立的浏览器上下文，不共享 Cookie 或本地设置。
async function login(secret) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
  page.setDefaultTimeout(9000)
  page.on('pageerror', error => errors.push(String(error)))
  await page.goto(admin)
  await page.fill('#password', secret)
  await page.click('#loginForm button[type=submit]')
  await page.locator('#heading').filter({ hasText: '运行概览' }).waitFor()
  return page
}

async function navigate(page, id) {
  if (await page.isVisible('#menuToggle')) {
    await page.click('#menuToggle')
  }
  const link = page.locator('nav a#' + id)
  const title = await link.getAttribute('aria-label')
  await link.click()
  await page.locator('#heading').filter({ hasText: title }).waitFor()
}

async function preferences(page) {
  await navigate(page, 'settings')
  await page.selectOption('#refreshSeconds', '30')
  await page.selectOption('#overviewDays', '30')
  await page.reload()
  assert.equal(await page.inputValue('#refreshSeconds'), '30')
  assert.equal(await page.inputValue('#overviewDays'), '30')
  await navigate(page, 'overview')
  assert.equal(await page.inputValue('#days'), '30')

  // 一次上报汇总了 3 项警告，告警应按 1 条事件计算。
  const report = await fetch(base + '/_odp/diagnostics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 1,
      traceId: 'a'.repeat(24),
      stage: 'warnings',
      level: 'warn',
      format: 'pdf',
      warningCount: 3,
      elapsedMs: 8,
      durationMs: 7,
    }),
  })
  assert.equal(report.status, 204)
  await navigate(page, 'alerts')
  await page.click('#alertsEnabled')
  const rule = page.locator('.preferences-rule').filter({ has: page.locator('#warningThreshold') })
  await page.fill('#warningThreshold', '0')
  await rule.getByRole('alert').waitFor()
  await page.fill('#warningThreshold', '2')
  await rule.getByText('未触发').waitFor()
  await page.fill('#warningThreshold', '1')
  await rule.getByText('已触发').waitFor()
  await page.reload()
  await rule.getByText('已触发').waitFor()
  await rule.getByText('查看警告日志').click()
  await page.locator('#count').filter({ hasText: '共 1 条' }).waitFor()
  assert.equal(await page.inputValue('[name=level]'), 'warn')
  await page.getByLabel('今日告警已触发').waitFor()
  await navigate(page, 'settings')
  await page.getByRole('button', { name: '恢复默认设置' }).click()
  assert.equal(await page.inputValue('#refreshSeconds'), '15')
  assert.equal(await page.inputValue('#overviewDays'), '7')
  // 显示设置恢复默认后，之前保存的告警规则应继续生效。
  await page.reload()
  await page.getByLabel('今日告警已触发').waitFor()
}

async function configuration(page) {
  await navigate(page, 'config')
  const upload = data =>
    page.setInputFiles('#config-file', {
      name: 'local.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
  const source = { toolbar: false, limits: { maxPages: 55 }, parentOrigins: ['self'] }
  await upload(source)
  await page.getByText(/来源.*local[.]json/).waitFor()
  await upload({ diagnosticReport: { enabled: true, level: 'invalid' } })
  await page.getByText(/未导入/).waitFor()
  const limit = page.locator('[name="limits.maxPages"]')
  assert.equal(await limit.inputValue(), '55')
  await limit.fill('0')
  await page.locator('#config-export:disabled').waitFor()
  await limit.fill('85')
  await page.getByRole('button', { name: '编辑 JSON' }).click()
  const editor = page.getByLabel('配置 JSON')
  const edited = { ...source, limits: { maxPages: 85 }, showPrint: false }
  await editor.fill('{')
  const apply = page.getByRole('button', { name: '校验并应用' })
  await apply.click()
  await page.getByText(/JSON 格式错误/).waitFor()
  await editor.fill(JSON.stringify(edited))
  await apply.click()
  const pending = page.waitForEvent('download')
  await page.click('#config-export')
  const download = await pending
  assert.equal(download.suggestedFilename(), 'config.json')
  assert.deepEqual(JSON.parse(await readFile(await download.path(), 'utf8')), edited)
}

async function access(page) {
  const viewer = await login(viewerPassword)
  assert.equal(await viewer.locator('nav a').count(), 3)
  await viewer.goto(admin + '/#/users')
  await viewer.waitForURL(admin + '/#/overview')
  await navigate(viewer, 'logs')
  await viewer.locator('#count').filter({ hasText: '共 1 条' }).waitFor()
  assert.equal(await viewer.locator('#export').count(), 0)
  await navigate(page, 'users')
  await page.click('[data-revoke=viewer]')
  await page.getByRole('button', { name: '确认吊销' }).click()
  await page.getByText(/已吊销全部只读用户会话/).waitFor()
  await viewer.reload()
  await viewer.locator('#loginForm').waitFor()
  await viewer.close()
  await navigate(page, 'audit')
  await page.selectOption('[name=action]', 'revoke_viewer')
  await page.getByRole('button', { name: '查询' }).click()
  await page.getByText('共 1 条').waitFor()
  assert.match(await page.innerText('.access-table tbody'), /吊销只读用户会话/)
}

try {
  browser = await engine.launch(engine === chromium ? { channel } : {})
  const page = await login(password)
  await preferences(page)
  await configuration(page)
  await access(page)
  await navigate(page, 'version')
  const environment = page.locator('.preferences-environment')
  for (const version of [metadata.version, process.versions.node, process.versions.sqlite]) {
    await environment.getByText(version, { exact: true }).waitFor()
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await page.locator('#menuToggle').waitFor()
  const ready = {
    settings: '#refreshSeconds',
    alerts: '.preferences-status[data-triggered=true]',
    version: '.preferences-environment',
    users: '[data-revoke=viewer]',
    audit: '.access-table',
    config: '#config-export',
  }
  for (const [id, selector] of Object.entries(ready)) {
    await navigate(page, id)
    await page.locator(selector).waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id)
  }
  assert.deepEqual(errors, [])
  console.log(
    '[通过]',
    channel,
    '设置持久化、告警阈值、配置导入导出、会话吊销、审计、版本和窄屏导航',
  )
} finally {
  await browser?.close()
  await close()
}
