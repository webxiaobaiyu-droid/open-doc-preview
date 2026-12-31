import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { chromium, firefox, webkit } from 'playwright-core'
import { startLocalAdmin, missingFile } from '../../scripts/dev-admin.mjs'

const channel = process.env.BROWSER_CHANNEL || 'chrome'
const engine = channel === 'firefox' ? firefox : channel === 'webkit' ? webkit : chromium
const password = randomUUID()
const endpoint = '/_odp/diagnostics'

async function reportMissingFile(page, base) {
  const report = page.waitForResponse(base + endpoint)
  await page.goto(base + missingFile)
  const response = await report
  assert.equal(response.status(), 204)
  const item = response.request().postDataJSON()
  assert.equal(item.code, 'HTTP_ERROR')
  assert.equal(item.phase, 'read')
  await page.locator('#copyDiagnosticId').waitFor()
  assert.equal(await page.getAttribute('#copyDiagnosticId', 'data-trace'), item.traceId)
  return item
}

async function addWarnings(base) {
  for (let i = 1; i <= 20; i++) {
    const response = await fetch(base + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: i,
        traceId: i.toString(16).padStart(24, '0'),
        format: 'txt',
        level: 'warn',
        stage: 'warnings',
        warningCount: 3,
        elapsedMs: 9,
        durationMs: 1,
      }),
    })
    assert.equal(response.status, 204)
  }
}

async function checkWidth(page) {
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    '管理端不应出现页面横向溢出',
  )
}

const { admin, base, close } = await startLocalAdmin({ password })
let browser
try {
  browser = await engine.launch(engine === chromium ? { channel } : {})
  const context = await browser.newContext({ viewport: { width: 1366, height: 860 } })
  const page = await context.newPage()
  const errors = []
  context.setDefaultTimeout(9000)
  await page.clock.install()
  page.on('pageerror', error => errors.push(String(error)))
  await page.goto(admin)
  await page.fill('#password', password)
  await page.click('#loginForm button[type=submit]')
  await page.getByText('暂无诊断记录').waitFor()
  assert.match(await page.innerText('.service'), /接收端监听中/)
  assert.match(await page.innerText('.service'), /临时日志/)
  const second = await context.newPage()
  const reported = await reportMissingFile(second, base)
  await second.close()
  await addWarnings(base)
  await page.reload()
  await page.locator('#summary [data-detail]').waitFor()
  assert.equal(await page.innerText('.metric.errors strong'), '1')
  assert.equal(await page.innerText('.metric.warnings strong'), '20')
  assert.equal(await page.locator('#summary .trace').textContent(), reported.traceId)
  await checkWidth(page)
  await page.selectOption('#days', '30')
  await page.locator('.plot .point').nth(29).waitFor({ state: 'attached' })
  await page.click('#analysis')
  await page.locator('.rank').filter({ hasText: 'HTTP_ERROR' }).click()
  await page.locator('#logRows [data-detail]').waitFor()
  assert.equal(await page.inputValue('[name=code]'), 'HTTP_ERROR')
  assert.equal(await page.inputValue('[name=level]'), 'error')
  await page.click('#reset')
  await page.click('#next')
  await page.locator('#position').filter({ hasText: '2 / 2' }).waitFor()
  assert.equal(await page.locator('#logRows .trace').textContent(), reported.traceId)
  await page.fill('[name=traceId]', 'invalid')
  await page.click('#search')
  await page.locator('#notice').waitFor()
  await page.fill('[name=traceId]', reported.traceId)
  await page.click('#search')
  await page.locator('#count').filter({ hasText: '共 1 条' }).waitFor()
  await page.click('#logRows [data-detail]')
  const detail = await page.innerText('#entry')
  assert.ok(detail.includes(reported.traceId))
  assert.match(detail, /HTTP_ERROR/)
  assert.match(detail, /排查建议/)
  await page.click('#closeDetail')
  const pending = page.waitForEvent('download')
  await page.click('#export')
  const download = await pending
  const contents = await readFile(await download.path(), 'utf8')
  assert.doesNotMatch(contents, /odp-admin-missing/)
  const exported = JSON.parse(contents)
  assert.equal(exported.length, 1)
  const { receivedAt, ...actual } = exported[0]
  assert.ok(receivedAt)
  assert.deepEqual(actual, reported)
  await checkWidth(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await checkWidth(page)
  await page.click('#reset')
  await page.click('#filterToggle')
  await page.selectOption('[name=level]', 'warn')
  await page.click('#search')
  await page.locator('#count').filter({ hasText: '共 20 条' }).waitFor()
  await page.check('#autoRefresh')
  await addWarnings(base)
  await page.clock.fastForward(15000)
  await page.locator('#count').filter({ hasText: '共 40 条' }).waitFor()
  await page.locator('#logRows [data-detail]').first().click()
  assert.match(await page.innerText('#entry'), /警告数量/)
  await page.click('#closeDetail')
  await page.click('#menuToggle')
  await page.click('#overview')
  await page.locator('#summary [data-detail]').waitFor()
  await checkWidth(page)
  await page.click('#logout')
  await page.locator('#loginForm').waitFor()
  await page.reload()
  await page.locator('#loginForm').waitFor()
  assert.deepEqual(errors, [])
  console.log('[通过]', channel, '预览错误、排障编号、统计、分页、明细、导出、窄屏与退出')
} finally {
  await browser?.close()
  await close()
}
