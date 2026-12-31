import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildSync } from 'esbuild'
import { validConfig } from '../../services/admin/config-schema.mjs'

test('服务端共享配置校验与实际预览器保持一致，明确排除用户水印字段', async t => {
  const path = mkdtempSync(join(tmpdir(), 'odp-admin-schema-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const outfile = join(path, 'deployment.mjs')
  buildSync({
    entryPoints: [
      fileURLToPath(new URL('../../packages/viewer/src/config/config.ts', import.meta.url)),
    ],
    bundle: true,
    conditions: ['odp-source'],
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile,
  })
  const { deployment } = await import(pathToFileURL(outfile).href)
  function check(config) {
    let runtime = false
    try {
      deployment(config)
      runtime = true
    } catch {
      /* 无效配置由两个实现分别拒绝。 */
    }
    assert.equal(validConfig(config), runtime, JSON.stringify(config))
  }
  check({})
  for (const key of [
    'toolbar',
    'sidebar',
    'continuous',
    'showDemos',
    'showOpen',
    'allowDrop',
    'showSearch',
    'showPrint',
    'showFullscreen',
    'showReview',
    'showSettings',
    'showHistory',
    'blank',
  ]) {
    for (const value of [true, false, null, 0, 'true']) {
      check({ [key]: value })
    }
  }
  for (const [key, min, max] of [
    ['pageGap', 0, 512],
    ['preloadPx', 0, 2048],
    ['timeout', 0, 2147483647],
    ['engineWaitMs', 0, 15000],
    ['layoutSliceMs', 1, 1000],
  ]) {
    for (const value of [min, max, min - 1, max + 1, 1.5, null, '1']) {
      check({ [key]: value })
    }
  }
  for (const value of [false, 'fit', 1, 1.5, 0, -1, null, '1']) {
    check({ zoom: value })
  }
  for (const demo of ['text', 'txt', 'json', 'sheet', 'objects', 'pdf', 'missing']) {
    check({ demo })
  }
  for (const enabled of [true, false, 1, null]) {
    for (const level of ['error', 'warn', 'info', null]) {
      check({ diagnosticReport: { enabled, level } })
    }
  }
  const limits = deployment({}).limits
  for (const key of Object.keys(limits).filter(
    key => !['fileLimitsMiB', 'allowedFormats'].includes(key),
  )) {
    for (const value of [1, 2147483647, 0, -1, 0.5, '1']) {
      check({ limits: { [key]: value } })
    }
  }
  for (const format of [...limits.allowedFormats, 'unknown']) {
    check({ limits: { allowedFormats: [format] } })
    for (const value of [1 / 1048576, 0.5, 2047, 2048, 0, '1']) {
      check({ limits: { fileLimitsMiB: { [format]: value } } })
    }
  }
  for (const key of [
    'enabled',
    'files',
    'history',
    'annotations',
    'preferences',
    'readingPosition',
    'maxSizeMB',
    'maxAgeDays',
    'maxCount',
    'unknown',
  ]) {
    for (const value of [true, false, null, 1, 500, 2048, 2049]) {
      check({ cache: { [key]: value } })
    }
  }
  for (const value of [
    false,
    {},
    { text: ' ' },
    { text: '公开' },
    { text: '公开', time: true, angle: -90, opacity: 1 },
    { text: '公开', angle: -91 },
    { text: '公开', opacity: 0 },
    { text: '公开', extra: true },
  ]) {
    check({ watermark: value })
  }
  for (const key of ['parentOrigins', 'publicFileOrigins']) {
    for (const value of [
      [],
      ['self'],
      ['https://example.test'],
      ['http://localhost:1234'],
      ['*'],
      ['https://example.test/'],
      ['https://user:password@example.test'],
      null,
    ]) {
      check({ [key]: value })
    }
  }
  const personal = { watermark: { text: '公开', user: '用户标识' } }
  assert.doesNotThrow(() => deployment(personal))
  assert.equal(validConfig(personal), false)
})
