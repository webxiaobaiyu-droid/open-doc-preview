import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { chromium, firefox, webkit } from 'playwright-core'
import { builtInSamples, localSamples } from './samples.mjs'
import { checkSample, startServer } from './browser.mjs'
import { recordSample, renderSamples, saveReport, totals } from './report.mjs'

const usage =
  'node tests/compatibility/run.mjs [--dir <本地样本目录>] [--browser chrome|chromium|firefox|webkit|all]'
const engines = { chrome: chromium, chromium, firefox, webkit }

async function run(channel, suite, corpus, origin, limits) {
  const browser = await engines[channel].launch(channel === 'chrome' ? { channel } : {})
  try {
    const rows = []
    for (const sample of corpus.samples) {
      const result = await checkSample(browser, sample, origin, limits[sample.format] * 1024 * 1024)
      const row = recordSample(sample, rows.length, result)
      rows.push(row)
      if (row.status === 'failed') {
        console.error(channel, row.id, row.format, row.code)
      }
    }
    const summary = totals(rows)
    const report = {
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      suite,
      browser: channel,
      version: browser.version(),
      skipped: corpus.skipped,
      summary,
      rows,
    }
    console.log(channel, report.version, summary)
    await saveReport(suite + '-' + channel, report, renderSamples(report))
    if (summary.failed && !process.exitCode) {
      process.exitCode = 1
    }
  } finally {
    await browser.close()
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      browser: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(usage)
    return
  }
  const choice = values.browser ?? process.env.BROWSER_CHANNEL ?? 'chrome'
  const channels = choice === 'all' ? ['chromium', 'firefox', 'webkit'] : [choice]
  if (!channels.every(name => Object.hasOwn(engines, name))) {
    throw Error()
  }
  const formats = await import('../../dist/web/file-limits.js')
  const config = JSON.parse(await readFile('dist/web/config.json', 'utf8'))
  const limits = { ...formats.fileLimitsMiB, ...config.limits?.fileLimitsMiB }
  const local = values.dir !== undefined
  const corpus = local ? await localSamples(values.dir, formats) : builtInSamples()
  if (!corpus.samples.length) {
    console.error('目录中没有可回归的支持格式文件。')
    process.exitCode = 2
    return
  }
  const server = await startServer(config)
  try {
    for (const channel of channels) {
      try {
        await run(channel, local ? 'local' : 'fixtures', corpus, server.origin, limits)
      } catch {
        console.error(channel, '回归未完成，请检查浏览器、构建和报告目录权限。')
        process.exitCode = 2
      }
    }
  } finally {
    server.close()
  }
}

// 参数、目录和浏览器异常可能携带本地路径或正文，不直接打印。
main().catch(() => {
  console.error('无法开始回归，请检查参数、本地目录及 pnpm run build 产物。\n' + usage)
  process.exitCode = 2
})
