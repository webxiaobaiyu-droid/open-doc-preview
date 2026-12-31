import { validConfig } from './config-schema.mjs'

const capacity = 50
const metadata = 'version, createdAt, restoredFrom'
const validVersion = value => Number.isSafeInteger(value) && value > 0

export function createConfigs({ db, now, transaction, audit }) {
  db.exec(`CREATE TABLE IF NOT EXISTS config_versions (
      version INTEGER PRIMARY KEY, createdAt TEXT NOT NULL,
      restoredFrom INTEGER, content TEXT NOT NULL
    ) STRICT;`)
  const latest = db.prepare('SELECT version FROM config_versions ORDER BY version DESC LIMIT 1')
  const byVersion = db.prepare(`SELECT ${metadata}, content FROM config_versions WHERE version = ?`)
  const history = db.prepare(`SELECT ${metadata} FROM config_versions ORDER BY version DESC`)
  const insert = db.prepare(
    'INSERT INTO config_versions (createdAt, restoredFrom, content) VALUES (?,?,?)',
  )
  const prune = db.prepare('DELETE FROM config_versions WHERE version <= ?')

  function detail(version) {
    const row = byVersion.get(version)
    if (row) {
      const { content, ...info } = row
      return { ...info, config: JSON.parse(content) }
    }
  }

  function read(params = new URLSearchParams()) {
    if (params.size) {
      const raw = params.get('version')
      if (params.size !== 1 || !/^[1-9]\d*$/.test(raw) || !validVersion(Number(raw))) {
        throw new RangeError('无效的版本号')
      }
      return detail(Number(raw))
    }
    const items = history.all().map(row => ({ ...row }))
    const version = items[0]?.version ?? 0
    return { version, config: version ? detail(version).config : null, history: items, capacity }
  }

  // 仅追加版本。写锁内比较基准版本，避免并发提交无声覆盖其他管理员的更新。
  function save(payload, rollback = false) {
    const { baseVersion, version } = payload
    if (
      Object.keys(payload).length !== 2 ||
      !Number.isSafeInteger(baseVersion) ||
      baseVersion < 0 ||
      (rollback ? !validVersion(version) || version >= baseVersion : !validConfig(payload.config))
    ) {
      throw new RangeError('无效的预览配置或版本号')
    }
    return transaction(() => {
      if ((latest.get()?.version ?? 0) !== baseVersion) {
        return null
      }
      const config = rollback ? detail(version)?.config : payload.config
      if (!config) {
        return undefined
      }
      if (rollback && !validConfig(config)) {
        throw new RangeError('历史版本不符合当前部署规则')
      }
      const row = insert.run(
        new Date(now()).toISOString(),
        rollback ? version : null,
        JSON.stringify(config),
      )
      prune.run(row.lastInsertRowid - capacity)
      audit.record('admin', rollback ? 'config_rollback' : 'config_save')
      return read()
    })
  }
  return { read, save }
}
