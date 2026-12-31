import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startServer } from '../compatibility/browser.mjs'
import { builtInSamples, localSamples } from '../compatibility/samples.mjs'
import { recordSample, renderSamples, totals } from '../compatibility/report.mjs'
import { deviceReport, deviceStatus, renderDevices } from '../compatibility/device-report.mjs'

test('自选目录按固定顺序递归，跳过隐藏、锁定、不支持的文件及符号链接', async t => {
  const root = await mkdtemp(join(tmpdir(), 'odp-compat-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const formats = {
    formats: ['md', 'txt', 'jpg'],
    aliases: new Map([
      ['markdown', 'md'],
      ['jpeg', 'jpg'],
    ]),
  }
  assert.deepEqual(await localSamples(root, formats), { samples: [], skipped: 0 })
  await mkdir(join(root, 'B'))
  for (const name of [
    'c.JPEG',
    'B/private.Markdown',
    'A.TXT',
    '.hidden.txt',
    '~$lock.txt',
    'extra.rtf',
  ]) {
    await writeFile(join(root, name), 'private')
  }
  await symlink('B', join(root, 'link'), 'dir')
  await symlink('A.TXT', join(root, 'link.txt'))
  const { samples, skipped } = await localSamples(root, formats)
  assert.equal(skipped, 5)
  assert.deepEqual(
    samples.map(s => [s.extension, s.format]),
    [
      ['txt', 'txt'],
      ['markdown', 'md'],
      ['jpeg', 'jpg'],
    ],
  )
  await assert.rejects(localSamples(join(root, 'link'), formats))
  await assert.rejects(localSamples('', formats))
})

test('临时服务拒绝原件、带查询的静态路径和非 GET，强制关闭诊断上报', async t => {
  const server = await startServer({ diagnosticReport: { enabled: true } })
  t.after(() => server.close())
  const config = await (await fetch(server.origin + '/web/config.json')).json()
  assert.deepEqual(config.diagnosticReport, { enabled: false })
  for (const path of [
    '/web/sample.docx',
    '/web/records.json',
    '/sdk/index.js?private',
    '/web/report.pdf',
  ]) {
    assert.equal((await fetch(server.origin + path)).status, 403)
  }
  assert.equal((await fetch(server.origin + '/web/config.json', { method: 'POST' })).status, 403)
})

test('报告只包含匿名统计值，未知错误、工作表名、正文、路径和回执原文均不输出', () => {
  const sample = { source: 'local', format: 'xls', path: 'private/path.xls', name: 'private' }
  const rows = [
    recordSample(sample, 0, {
      sheets: 2,
      warnings: 1,
      openMs: 4,
      names: ['private'],
      text: 'private',
    }),
    recordSample(sample, 1, { code: 'private', message: 'private' }),
    recordSample(sample, 2, { code: 'PASSWORD_REQUIRED' }),
  ]
  assert.deepEqual(rows[0], {
    id: 1,
    source: 'local',
    format: 'xls',
    status: 'opened',
    sheets: 2,
    warnings: 1,
    openMs: 4,
  })
  assert.equal(rows[1].code, 'OPEN_ERROR')
  const summary = totals(rows)
  assert.deepEqual(summary, { opened: 1, withWarnings: 1, failed: 2, rejected: 0 })
  const report = { rows, summary, suite: 'local', browser: 'chrome', skipped: 0 }
  assert.doesNotMatch(JSON.stringify(report) + renderSamples(report), /private/)
})

test('样本页数和警告有基线，只有拒绝用例的指定错误码满足预期', () => {
  const { samples } = builtInSamples()
  const negative = samples.find(s => s.source === 'negative')
  const doc = samples.find(s => s.format === 'doc')
  const opened = { pages: 2, openMs: 10, warnings: 0 }
  assert.equal(recordSample(doc, 0, opened).status, 'opened')
  assert.equal(recordSample(doc, 0, { ...opened, pages: 3 }).code, 'COUNT_MISMATCH')
  assert.equal(recordSample(doc, 0, { ...opened, warnings: 1 }).code, 'MORE_WARNINGS')
  assert.equal(recordSample(negative, 0, opened).code, 'UNEXPECTED_OPEN')
  assert.equal(recordSample(negative, 0, { code: 'INVALID_DOCUMENT' }).status, 'failed')
  assert.equal(recordSample(negative, 0, { code: 'PASSWORD_REQUIRED' }).status, 'rejected')
})

// 仅测试判定规则。构造的数据不写入验收报告。
function complete() {
  const checked = keys => Object.fromEntries(keys.map(k => [k, '通过']))
  return {
    schemaVersion: 1,
    source: 'manual',
    confirmedPhysical: true,
    recordedAt: '2026-12-31T00:00:00.000Z',
    platform: 'iOS WKWebView',
    model: 'Test Model',
    osVersion: '1',
    engineVersion: '2.1',
    peakMiB: 123,
    checks: checked([
      '预览第 2 页',
      '读取存储配额',
      '缓存示例原件',
      '切回后仍在第 2 页',
      '重开原件后续读',
      '清理自测数据',
    ]),
    manual: checked([
      '系统选文件并预览',
      '取消选择保留原文',
      '切换应用再返回',
      '横竖屏与缩放',
      '清理后重新打开',
      '进程回收后恢复或重选',
      '保存并核对导出文件',
      '大文件峰值与退出回收',
    ]),
  }
}

test('模拟即便勾选确认并填满所有项目也只计入模拟，旧六项记录无法直接作为真机证据', () => {
  const simulated = { ...complete(), source: 'simulation' }
  const report = deviceReport([simulated])
  assert.deepEqual(report.summary, { simulation: 1, passed: 0, pending: 0, failed: 0 })
  assert.match(renderDevices(report), /浏览器模拟 1/)
  assert.throws(() => deviceStatus(simulated.checks))
  assert.throws(() => deviceStatus({ ...simulated, file: 'private' }))
  assert.throws(() => deviceStatus({ ...simulated, model: 'private.txt' }))
  assert.throws(() => deviceStatus({ ...simulated, engineVersion: '1\n# secret' }))
  assert.throws(() => deviceStatus({ ...simulated, manual: {} }))
})

test('真机结论要求明确确认、环境、自动和人工结果以及峰值，缺项保持待验证', () => {
  const record = complete()
  assert.equal(deviceStatus(record), 'passed')
  for (const patch of [
    { confirmedPhysical: false },
    { model: '' },
    { platform: '' },
    { engineVersion: '' },
    { osVersion: '' },
    { peakMiB: null },
  ]) {
    assert.equal(deviceStatus({ ...record, ...patch }), 'pending')
  }
  record.checks.读取存储配额 = '不可用'
  assert.equal(deviceStatus(record), 'passed')
  record.checks.读取存储配额 = '通过'
  record.manual.切换应用再返回 = '待测'
  assert.equal(deviceStatus(record), 'pending')
  record.manual.切换应用再返回 = '失败'
  assert.equal(deviceStatus(record), 'failed')
  record.manual.切换应用再返回 = 'private'
  assert.throws(() => deviceStatus(record))
})
