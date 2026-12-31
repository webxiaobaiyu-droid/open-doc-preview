const validThreshold = value => Number.isSafeInteger(value) && value > 0
const levels = ['error', 'warn']
function evaluate(rules, level, count) {
  const threshold = level === 'error' ? rules.errorThreshold : rules.warningThreshold
  // 未收到某级别的记录时无法确认该级别是否开启上报。
  const status = !rules.enabled
    ? 'disabled'
    : count == null
      ? 'pending'
      : count >= threshold
        ? 'triggered'
        : 'below'
  return { count: count ?? null, threshold, status }
}

export function createAlerts({ db, now, cutoff, transaction, audit }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS alert_rules (
      id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL,
      enabled INTEGER NOT NULL, errorThreshold INTEGER NOT NULL, warningThreshold INTEGER NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO alert_rules VALUES (1, 0, 0, 10, 20);
    CREATE TABLE IF NOT EXISTS alert_events (
      triggeredAt TEXT NOT NULL, date TEXT NOT NULL, level TEXT NOT NULL,
      revision INTEGER NOT NULL, threshold INTEGER NOT NULL, count INTEGER NOT NULL,
      PRIMARY KEY (date, level, revision)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS alert_time ON alert_events(triggeredAt);
  `)
  const rulesQuery = db.prepare(
    'SELECT revision, enabled, errorThreshold, warningThreshold FROM alert_rules WHERE id = 1',
  )
  const update = db.prepare(`UPDATE alert_rules SET revision = revision + 1,
      enabled = ?, errorThreshold = ?, warningThreshold = ? WHERE id = 1 AND revision = ?`)
  const daily = db.prepare(`SELECT level, count(*) AS count FROM reports
    WHERE receivedAt BETWEEN ? AND ? GROUP BY level`)
  const insert =
    db.prepare(`INSERT INTO alert_events (triggeredAt, date, level, revision, threshold, count)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (date, level, revision) DO NOTHING`)
  const history =
    db.prepare(`SELECT triggeredAt, date, level, revision, threshold, count FROM alert_events
    WHERE triggeredAt BETWEEN ? AND ? ORDER BY triggeredAt DESC, rowid DESC LIMIT 20`)
  const remove = db.prepare('DELETE FROM alert_events WHERE triggeredAt < ?')
  const dataVersion = db.prepare('PRAGMA data_version')

  function rules() {
    const row = rulesQuery.get()
    return { ...row, enabled: Boolean(row.enabled) }
  }
  function counts(at) {
    const rows = daily.all(at.slice(0, 10) + 'T00:00:00.000Z', at)
    return Object.fromEntries(rows.map(row => [row.level, row.count]))
  }
  function trigger(rule, at, level, count) {
    const { threshold, status } = evaluate(rule, level, count)
    if (status === 'triggered') {
      insert.run(at, at.slice(0, 10), level, rule.revision, threshold, count)
    }
  }
  function read() {
    const time = now()
    const checkedAt = new Date(time).toISOString()
    const rule = rules()
    const today = counts(checkedAt)
    return {
      rules: rule,
      checkedAt,
      date: checkedAt.slice(0, 10),
      error: evaluate(rule, 'error', today.error),
      warn: evaluate(rule, 'warn', today.warn),
      recent: history.all(cutoff(time), checkedAt).map(row => ({ ...row })),
    }
  }
  function save(payload) {
    const { enabled, revision, errorThreshold, warningThreshold } = payload
    if (
      Object.keys(payload).length !== 4 ||
      typeof enabled !== 'boolean' ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !validThreshold(errorThreshold) ||
      !validThreshold(warningThreshold)
    ) {
      throw new RangeError('无效的服务端告警规则')
    }
    return transaction(() => {
      if (!update.run(Number(enabled), errorThreshold, warningThreshold, revision).changes) {
        return null
      }
      const rule = rules()
      if (enabled) {
        const at = new Date(now()).toISOString()
        const today = counts(at)
        for (const level of levels) {
          trigger(rule, at, level, today[level])
        }
      }
      audit.record('admin', 'alerts_save')
      return read()
    })
  }

  // 每个 UTC 日或规则版本首次写入时从索引恢复计数。其他连接写入后也需恢复，
  // 只在事务提交后推进计数，避免逐条重扫全天记录。页面查询始终直接读库。
  let progress
  function record(row, write) {
    progress = transaction(() => {
      const rule = rules()
      const version = dataVersion.get().data_version
      const at = new Date(now()).toISOString()
      const date = at.slice(0, 10)
      const { level, receivedAt } = row
      write()
      if (!rule.enabled || !receivedAt.startsWith(date) || receivedAt > at) {
        return undefined
      }
      const previous =
        progress?.date === date &&
        progress.revision === rule.revision &&
        progress.dataVersion === version &&
        progress.at <= at
          ? progress
          : null
      const today = previous
        ? { ...previous.today, [level]: (previous.today[level] ?? 0) + 1 }
        : counts(at)
      trigger(rule, at, level, today[level])
      return { date, at, revision: rule.revision, today, dataVersion: version }
    })
  }
  return { read, save, record, purge: () => remove.run(cutoff(now())) }
}
