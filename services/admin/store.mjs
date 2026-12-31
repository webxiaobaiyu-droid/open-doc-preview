import { DatabaseSync } from 'node:sqlite'
import {
  parseReport,
  validCode,
  validFormat,
  validPhase,
  validTraceId,
} from '../../scripts/diagnostic-receiver.mjs'
import { createAudit } from './audit.mjs'
import { createAlerts } from './alerts.mjs'
import { createConfigs } from './configs.mjs'

const dayMs = 86400000
const isoDate = time => new Date(time).toISOString().slice(0, 10)
const validDate = value =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  isoDate(value) === value
const positive = max => value => /^[1-9]\d*$/.test(value) && Number(value) <= max
const filters = {
  traceId: validTraceId,
  format: value => value === 'unknown' || validFormat(value),
  level: value => value === 'warn' || value === 'error',
  phase: validPhase,
  code: validCode,
}
const logParams = {
  ...filters,
  from: validDate,
  to: validDate,
  page: positive(2147483647),
  pageSize: positive(100),
}

function validate(params, rules) {
  const query = Object.create(null)
  for (const [key, value] of params) {
    if (!Object.hasOwn(rules, key) || key in query || !rules[key](value)) {
      throw new RangeError('无效或重复的查询参数')
    }
    query[key] = value
  }
  if (query.from && query.to && query.from > query.to) {
    throw new RangeError('开始日期不能晚于结束日期')
  }
  return query
}

// 任务 id 可能在多个页面中重复。相同时刻到达的消息按入库顺序倒排。
const columns = [
  'receivedAt',
  'id',
  'traceId',
  'stage',
  'level',
  'format',
  'phase',
  'code',
  'elapsedMs',
  'durationMs',
  'warningCount',
]
const latest = 'ORDER BY receivedAt DESC, rowid DESC'
const report = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null))
const lowerBound = (from, cutoff) => (from && from > cutoff ? from + 'T00:00:00.000Z' : cutoff)
const upperBound = to => to + 'T23:59:59.999Z'

function readLogs(db, cutoff, params) {
  const query = validate(params, logParams)
  const page = Number(query.page ?? 1)
  const pageSize = Number(query.pageSize ?? 20)
  const conditions = ['receivedAt >= ?']
  const values = [lowerBound(query.from, cutoff)]
  if (query.to) {
    conditions.push('receivedAt <= ?')
    values.push(upperBound(query.to))
  }
  for (const key of Object.keys(filters)) {
    if (key === 'format' && query.format === 'unknown') {
      conditions.push('format IS NULL')
    } else if (query[key]) {
      conditions.push(key + ' = ?')
      values.push(query[key])
    }
  }
  const where = 'FROM reports WHERE ' + conditions.join(' AND ')
  const { total } = db.prepare('SELECT count(*) AS total ' + where).get(...values)
  const items = db
    .prepare(`SELECT ${columns} ${where} ${latest} LIMIT ? OFFSET ?`)
    .all(...values, pageSize, (page - 1) * pageSize)
    .map(report)
  return { total, page, pageSize, items }
}

function ranking(counts) {
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'en'))
}

function readSummary(db, time, cutoff, params) {
  const days = Number(validate(params, { days: positive(90) }).days ?? 7)
  const to = isoDate(time)
  const requested = Date.parse(to) - (days - 1) * dayMs
  const rangeStart = new Date(Math.max(requested, Date.parse(cutoff))).toISOString()
  const rangeEnd = new Date(time).toISOString()
  const from = rangeStart.slice(0, 10)
  const start = Date.parse(from)
  const range = [rangeStart, rangeEnd]
  // 不给保留期外的日期补零。首尾两日可能只覆盖一部分时间。
  const trend = Array.from({ length: (Date.parse(to) - start) / dayMs + 1 }, (_, i) => ({
    date: isoDate(start + i * dayMs),
    errors: 0,
    warnings: 0,
  }))
  const formats = new Map()
  const codes = new Map()
  const phases = new Map()
  const totals = {
    warn: { samples: 0, elapsed: 0, duration: 0 },
    error: { samples: 0, elapsed: 0, duration: 0 },
  }
  let warningItems = null
  // 一次分组查询同时计算每日趋势和三个错误排行，警告按上报事件数计数。
  const groups = db.prepare(`
    SELECT substr(receivedAt, 1, 10) AS date, level, format, phase, code, count(*) AS count,
      sum(elapsedMs) AS elapsed, sum(durationMs) AS duration, sum(warningCount) AS items
    FROM reports WHERE receivedAt BETWEEN ? AND ?
    GROUP BY date, level, format, phase, code
  `)
  for (const row of groups.iterate(...range)) {
    const day = trend[(Date.parse(row.date) - start) / dayMs]
    const total = totals[row.level]
    total.samples += row.count
    total.elapsed += row.elapsed
    total.duration += row.duration
    if (row.level === 'warn') {
      day.warnings += row.count
      warningItems = (warningItems ?? 0) + row.items
    } else {
      day.errors += row.count
      const add = (map, key) => map.set(key, (map.get(key) ?? 0) + row.count)
      add(formats, row.format ?? 'unknown')
      add(codes, row.code)
      add(phases, row.phase)
    }
  }
  function timing({ samples, elapsed, duration }) {
    return {
      samples,
      averageElapsedMs: samples ? elapsed / samples : null,
      averageDurationMs: samples ? duration / samples : null,
    }
  }
  const recent = db
    .prepare(
      `SELECT ${columns} FROM reports WHERE level = 'error' AND receivedAt BETWEEN ? AND ? ${latest} LIMIT 6`,
    )
    .all(...range)
    .map(report)
  return {
    from,
    to,
    rangeStart,
    rangeEnd,
    errors: totals.error.samples,
    warnings: totals.warn.samples,
    warningItems,
    timings: { error: timing(totals.error), warn: timing(totals.warn) },
    trend,
    formats: ranking(formats),
    codes: ranking(codes),
    phases: ranking(phases),
    recent,
  }
}

export function createStore({ database, retentionDays = 30, now = Date.now }) {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) {
    throw new RangeError('日志保留天数必须为正整数')
  }
  const db = new DatabaseSync(database)
  const cutoff = time => new Date(time - retentionDays * dayMs).toISOString()
  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = operation()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS reports (
        receivedAt TEXT NOT NULL, id INTEGER NOT NULL, traceId TEXT NOT NULL,
        stage TEXT NOT NULL, level TEXT NOT NULL, format TEXT, phase TEXT, code TEXT,
        elapsedMs INTEGER NOT NULL, durationMs INTEGER NOT NULL, warningCount INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS reports_time ON reports(receivedAt);
      CREATE INDEX IF NOT EXISTS reports_trace ON reports(traceId, receivedAt);
      CREATE INDEX IF NOT EXISTS reports_level ON reports(level, receivedAt);
    `)
    const audit = createAudit({ db, retentionDays, now })
    const alerts = createAlerts({ db, now, cutoff, transaction, audit })
    const configs = createConfigs({ db, now, transaction, audit })
    const insert = db.prepare(`INSERT INTO reports (${columns}) VALUES (${columns.map(() => '?')})`)
    const purge = db.prepare('DELETE FROM reports WHERE receivedAt < ?')
    purge.run(cutoff(now()))
    alerts.purge()
    // 每小时清理一次，读取时同步应用保留期，避免等待下一轮清理才隐藏过期日志。
    const timer = setInterval(() => {
      try {
        purge.run(cutoff(now()))
        audit.purge()
        alerts.purge()
      } catch {
        console.error('诊断日志、告警或操作审计清理失败，将在下一轮重试')
      }
    }, 3600000).unref()
    return {
      audit,
      alerts,
      configs,
      write(line) {
        const row = typeof line === 'string' && parseReport(line, true)
        if (!row) {
          return false
        }
        alerts.record(row, () => insert.run(...columns.map(key => row[key] ?? null)))
        return true
      },
      logs(params = new URLSearchParams()) {
        return readLogs(db, cutoff(now()), params)
      },
      summary(params = new URLSearchParams()) {
        const time = now()
        return readSummary(db, time, cutoff(time), params)
      },
      close() {
        clearInterval(timer)
        if (db.isOpen) {
          db.close()
        }
      },
    }
  } catch (error) {
    db.close()
    throw error
  }
}
