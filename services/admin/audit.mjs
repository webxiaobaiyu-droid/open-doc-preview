const roles = new Set(['admin', 'viewer', 'anonymous'])
const actions = new Set([
  'login',
  'logout',
  'login_failed',
  'export',
  'revoke_admin',
  'revoke_viewer',
  'alerts_save',
  'config_save',
  'config_rollback',
])
const validDate = value =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value
const positive = max => value => /^[1-9]\d*$/.test(value) && Number(value) <= max
const rules = {
  role: value => roles.has(value),
  action: value => actions.has(value),
  from: validDate,
  to: validDate,
  page: positive(2147483647),
  pageSize: positive(100),
}

function validate(params) {
  if (!(params instanceof URLSearchParams)) {
    throw new RangeError('无效的审计查询')
  }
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

// 复用 store 的连接和清理定时器。仅允许写入时间和两项枚举，不接收请求上下文。
export function createAudit({ db, now = Date.now, retentionDays = 30 }) {
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 1) {
    throw new RangeError('审计保留天数必须为正整数')
  }
  const cutoff = () => new Date(now() - retentionDays * 86400000).toISOString()
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit (
      occurredAt TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS audit_time ON audit(occurredAt);
  `)
  const insert = db.prepare('INSERT INTO audit (occurredAt, role, action) VALUES (?, ?, ?)')
  const remove = db.prepare('DELETE FROM audit WHERE occurredAt < ?')

  function record(role, action) {
    if (!roles.has(role) || !actions.has(action)) {
      throw new RangeError('无效的审计角色或操作')
    }
    insert.run(new Date(now()).toISOString(), role, action)
  }

  function purge() {
    remove.run(cutoff())
  }

  function list(params = new URLSearchParams()) {
    const query = validate(params)
    const page = Number(query.page ?? 1)
    const pageSize = Number(query.pageSize ?? 20)
    // 精确到毫秒的滚动下限始终有效，筛选 UTC 自然日不能读到尚未清理的过期行。
    const minimum = cutoff()
    const conditions = ['occurredAt >= ?']
    const values = [query.from && query.from > minimum ? query.from + 'T00:00:00.000Z' : minimum]
    if (query.to) {
      conditions.push('occurredAt <= ?')
      values.push(query.to + 'T23:59:59.999Z')
    }
    for (const key of ['role', 'action']) {
      if (query[key]) {
        conditions.push(key + ' = ?')
        values.push(query[key])
      }
    }
    const where = 'FROM audit WHERE ' + conditions.join(' AND ')
    const { total } = db.prepare('SELECT count(*) AS total ' + where).get(...values)
    const items = db
      .prepare(
        `SELECT occurredAt, role, action ${where}
        ORDER BY occurredAt DESC, rowid DESC LIMIT ? OFFSET ?`,
      )
      .all(...values, pageSize, (page - 1) * pageSize)
      .map(row => ({ ...row }))
    return { total, page, pageSize, items }
  }

  purge()
  return { record, list, purge }
}
