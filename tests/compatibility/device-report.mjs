const checks = [
  '预览第 2 页',
  '读取存储配额',
  '缓存示例原件',
  '切回后仍在第 2 页',
  '重开原件后续读',
  '清理自测数据',
]
const manual = [
  '系统选文件并预览',
  '取消选择保留原文',
  '切换应用再返回',
  '横竖屏与缩放',
  '清理后重新打开',
  '进程回收后恢复或重选',
  '保存并核对导出文件',
  '大文件峰值与退出回收',
]
const platforms = [
  'Android WebView',
  'iOS WKWebView',
  'Android Chrome',
  'iOS Safari',
  'Flutter Android',
  'Flutter iOS',
  'uni-app Android',
  'uni-app iOS',
]
const states = {
  simulation: '浏览器模拟',
  pending: '待验证',
  failed: '真机失败',
  passed: '真机通过',
}

function verify(valid) {
  if (!valid) {
    throw Error('验收记录字段或取值无效')
  }
}

function fields(record, keys) {
  verify(
    record &&
      typeof record === 'object' &&
      !Array.isArray(record) &&
      Object.keys(record).length === keys.length &&
      keys.every(key => Object.hasOwn(record, key)),
  )
}

export function deviceStatus(record) {
  fields(record, [
    'schemaVersion',
    'source',
    'confirmedPhysical',
    'recordedAt',
    'platform',
    'model',
    'osVersion',
    'engineVersion',
    'peakMiB',
    'checks',
    'manual',
  ])
  verify(record.schemaVersion === 1 && ['manual', 'simulation'].includes(record.source))
  verify(typeof record.confirmedPhysical === 'boolean')
  verify(
    typeof record.recordedAt === 'string' &&
      Number.isFinite(Date.parse(record.recordedAt)) &&
      new Date(record.recordedAt).toISOString() === record.recordedAt,
  )
  verify(record.platform === '' || platforms.includes(record.platform))
  verify(
    typeof record.model === 'string' &&
      /^[\p{L}\p{N} +_-]{0,40}$/u.test(record.model) &&
      record.model.trim() === record.model,
  )
  for (const version of [record.osVersion, record.engineVersion]) {
    verify(
      typeof version === 'string' &&
        version.length <= 24 &&
        (!version || /^\d+(\.\d+)*$/.test(version)),
    )
  }
  verify(
    record.peakMiB === null ||
      (Number.isInteger(record.peakMiB) && record.peakMiB > 0 && record.peakMiB <= 999999),
  )
  fields(record.checks, checks)
  fields(record.manual, manual)
  const results = [...Object.values(record.checks), ...Object.values(record.manual)]
  verify(results.every(status => ['待测', '通过', '失败', '不可用'].includes(status)))
  // 来源优先于勾选状态。六项全绿或手填设备信息都不能把模拟升级为真机。
  if (record.source === 'simulation') {
    return 'simulation'
  }
  if (
    !record.confirmedPhysical ||
    !record.platform ||
    !record.model ||
    !record.osVersion ||
    !record.engineVersion
  ) {
    return 'pending'
  }
  if (results.includes('失败')) {
    return 'failed'
  }
  // 配额估算不可用时，以已完成的缓存写入、重开和清理检查验证降级路径。
  const automatic = Object.entries(record.checks).every(
    ([key, status]) => status === '通过' || (key === '读取存储配额' && status === '不可用'),
  )
  return record.peakMiB &&
    automatic &&
    Object.values(record.manual).every(status => status === '通过')
    ? 'passed'
    : 'pending'
}

export function deviceReport(records) {
  const summary = { simulation: 0, pending: 0, failed: 0, passed: 0 }
  const rows = records.map((record, index) => {
    const status = deviceStatus(record)
    summary[status]++
    return { id: index + 1, status, ...record }
  })
  return { schemaVersion: 1, createdAt: new Date().toISOString(), summary, rows }
}

export function renderDevices({ summary, rows }) {
  const lines = [
    '# 移动端验收记录',
    '',
    '按提交记录统计，不推断未覆盖设备。' +
      Object.entries(summary)
        .map(([key, n]) => states[key] + ' ' + n)
        .join('，') +
      '。',
    '',
  ]
  for (const row of rows) {
    lines.push(
      '## ' + row.id + ' · ' + states[row.status] + ' · ' + (row.platform || '环境待填'),
      '',
      row.recordedAt +
        ' · ' +
        (row.model || '型号待填') +
        ' · 系统 ' +
        (row.osVersion || '待填') +
        ' · 内核 ' +
        (row.engineVersion || '待填') +
        ' · 进程峰值 ' +
        (row.peakMiB ? row.peakMiB + ' MiB' : '未测'),
      '',
      row.source === 'manual' && row.confirmedPhysical
        ? '操作人已确认使用真机。'
        : '缺少真机操作确认。',
      '',
      '| 方式 | 检查项 | 结果 |',
      '| --- | --- | --- |',
    )
    for (const [label, results] of [
      ['自测', row.checks],
      ['人工', row.manual],
    ]) {
      for (const [key, status] of Object.entries(results)) {
        lines.push('| ' + label + ' | ' + key + ' | ' + status + ' |')
      }
    }
    lines.push('')
  }
  return lines.join('\n')
}
