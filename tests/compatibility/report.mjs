import { mkdir, writeFile } from 'node:fs/promises'

const knownCodes = new Set([
  'ASSET_ERROR',
  'BLOCKED_REQUEST',
  'BROWSER_ERROR',
  'FILE_TOO_LARGE',
  'INVALID_CONFIG',
  'INVALID_DOCUMENT',
  'OPEN_ERROR',
  'PAGE_ERROR',
  'PASSWORD_REQUIRED',
  'POSITION_MISMATCH',
  'READ_ERROR',
  'READY_TIMEOUT',
  'RESULT_MISMATCH',
  'TIMEOUT',
  'UNSUPPORTED_FORMAT',
  'VIEW_MISSING',
])
const sources = {
  export: '软件导出',
  generated: '生成',
  attachment: '附件',
  negative: '拒绝用例',
  local: '自选',
}
const states = { opened: '已打开', rejected: '按预期拒绝', failed: '失败' }

// 只投影允许公开的字段。不要序列化样本对象、SDK 回执、异常或请求详情。
export function recordSample(sample, index, result) {
  const { source, format, count } = sample
  const row = { id: index + 1, source, format, status: 'failed' }
  if (result.code !== undefined) {
    row.code = knownCodes.has(result.code) ? result.code : 'OPEN_ERROR'
    if (source === 'negative' && row.code === 'PASSWORD_REQUIRED') {
      row.status = 'rejected'
    }
    return row
  }
  for (const key of ['pages', 'sheets', 'warnings', 'openMs']) {
    if (Number.isSafeInteger(result[key]) && result[key] >= 0) {
      row[key] = result[key]
    }
  }
  if (source === 'negative') {
    row.code = 'UNEXPECTED_OPEN'
  } else if (count !== undefined && count !== (row.pages ?? row.sheets)) {
    row.code = 'COUNT_MISMATCH'
    row.expectedCount = count
  } else if (sample.maxWarnings !== undefined && row.warnings > sample.maxWarnings) {
    row.code = 'MORE_WARNINGS'
    row.maxWarnings = sample.maxWarnings
  } else if (row.warnings === undefined || row.openMs === undefined) {
    row.code = 'RESULT_MISMATCH'
  } else {
    row.status = 'opened'
  }
  return row
}

export function totals(rows) {
  const counts = { opened: 0, rejected: 0, failed: 0, withWarnings: 0 }
  for (const row of rows) {
    counts[row.status]++
    if (row.status === 'opened' && row.warnings) {
      counts.withWarnings++
    }
  }
  return counts
}

export function renderSamples(report) {
  const { browser, version, createdAt, rows, skipped, summary } = report
  const lines = [
    '# 文档兼容性回归',
    '',
    [createdAt, browser, version, report.suite === 'local' ? '自选目录' : '仓库样本'].join(' · '),
    '',
    '已打开 ' +
      summary.opened +
      ' 份，其中 ' +
      summary.withWarnings +
      ' 份有警告。按预期拒绝 ' +
      summary.rejected +
      ' 份，失败 ' +
      summary.failed +
      ' 份，跳过 ' +
      skipped +
      ' 个条目。',
    '',
    '浏览器自动检查覆盖打开、视图和阅读位置。排版保真度与真机体验需要另行核对。',
    '',
    '| 编号 | 来源 | 格式 | 结果 | 页 | 表 | 警告 | 打开耗时 ms | 错误码 |',
    '| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | --- |',
  ]
  for (const row of rows) {
    lines.push(
      '| ' +
        [
          row.id,
          sources[row.source],
          row.format,
          states[row.status],
          row.pages,
          row.sheets,
          row.warnings,
          row.openMs,
          row.code,
        ]
          .map(value => value ?? '—')
          .join(' | ') +
        ' |',
    )
  }
  return lines.join('\n') + '\n'
}

export async function saveReport(name, report, markdown) {
  const directory = 'target/compatibility'
  await mkdir(directory, { recursive: true })
  const path = directory + '/' + name
  await writeFile(path + '.json', JSON.stringify(report, null, 2) + '\n')
  await writeFile(path + '.md', markdown)
  console.log(path + '.json · ' + path + '.md')
}
