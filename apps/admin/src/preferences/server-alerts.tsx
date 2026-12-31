import { useState, type FormEvent } from 'react'
import { post, useResource } from '../shared/api.js'
import { formatNumber, formatTime } from '../shared/format.js'
import type { OpenLogs } from '../shared/types.js'
import { Button, Empty, Notice, Panel, Toggle } from '../shared/ui.js'
import { validThreshold } from './settings.js'

interface Rules {
  revision: number
  enabled: boolean
  errorThreshold: number
  warningThreshold: number
}
interface Evaluation {
  count: number | null
  threshold: number
  status: 'disabled' | 'pending' | 'triggered' | 'below'
}
export interface ServerAlerts {
  rules: Rules
  checkedAt: string
  date: string
  error: Evaluation
  warn: Evaluation
  recent: {
    triggeredAt: string
    date: string
    level: 'error' | 'warn'
    revision: number
    threshold: number
    count: number
  }[]
  temporary: boolean
}
const statuses = {
  disabled: '未启用',
  pending: '待判定',
  triggered: '已触发',
  below: '未达阈值',
}
const levels = ['error', 'warn'] as const

function RuleEditor({
  data,
  disabled,
  onSaved,
}: {
  data: ServerAlerts
  disabled: boolean
  onSaved: (revision: number) => void
}) {
  const [enabled, setEnabled] = useState(data.rules.enabled)
  const [errorThreshold, setErrorThreshold] = useState(String(data.rules.errorThreshold))
  const [warningThreshold, setWarningThreshold] = useState(String(data.rules.warningThreshold))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const valid = validThreshold(Number(errorThreshold)) && validThreshold(Number(warningThreshold))
  const changed =
    enabled !== data.rules.enabled ||
    Number(errorThreshold) !== data.rules.errorThreshold ||
    Number(warningThreshold) !== data.rules.warningThreshold

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid || disabled || saving) {
      return
    }
    setSaving(true)
    setError('')
    try {
      const result = await post<ServerAlerts>('/api/alerts', {
        revision: data.rules.revision,
        enabled,
        errorThreshold: Number(errorThreshold),
        warningThreshold: Number(warningThreshold),
      })
      onSaved(result.rules.revision)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法保存服务端告警规则。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <form onSubmit={event => void save(event)}>
      <fieldset className="server-alert-editor" disabled={disabled || saving}>
        <Toggle
          id="server-alerts-enabled"
          checked={enabled}
          onChange={setEnabled}
          label="启用服务端告警"
        />
        <div className="server-alert-fields">
          {levels.map(level => {
            const value = level === 'error' ? errorThreshold : warningThreshold
            const setValue = level === 'error' ? setErrorThreshold : setWarningThreshold
            return (
              <label key={level}>
                {level === 'error' ? '服务端错误阈值' : '服务端警告阈值'}
                <input
                  type="number"
                  min="1"
                  max={Number.MAX_SAFE_INTEGER}
                  step="1"
                  required
                  value={value}
                  aria-invalid={!validThreshold(Number(value))}
                  onChange={event => setValue(event.currentTarget.value)}
                />
              </label>
            )
          })}
          <Button
            id="server-alerts-save"
            variant="primary"
            type="submit"
            disabled={!valid || !changed}
          >
            {saving ? '保存中…' : '保存服务端规则'}
          </Button>
        </div>
        {!valid && (
          <p className="preferences-invalid" role="alert">
            阈值须为正整数。
          </p>
        )}
        <p className="preferences-note muted">
          当前生效规则为第 {data.rules.revision} 版。{changed ? '有未保存的更改。' : ''}
          启用或调整规则后，将立即按当日已收到的记录判定。
        </p>
      </fieldset>
      {error && <Notice>{error}</Notice>}
    </form>
  )
}

export function ServerAlertsPanel({ onLogs }: { onLogs: OpenLogs }) {
  const { data, error, loading, refresh } = useResource<ServerAlerts>('/api/alerts')
  const [message, setMessage] = useState('')
  return (
    <Panel
      title="服务端告警"
      action={
        <Button
          id="server-alerts-refresh"
          disabled={loading}
          onClick={() => {
            setMessage('')
            refresh()
          }}
        >
          刷新服务端
        </Button>
      }
    >
      <div className="panel-body stack" id="server-alerts" aria-busy={loading}>
        <p className="muted preferences-note">
          规则由管理员共享。服务端在接收记录时检查，关闭浏览器后仍会保存触发记录。 每个 UTC
          日、规则版本和级别最多记录一次触发，仅在控制台查看。
        </p>
        {error && (
          <Notice>
            {error}
            {data && ' 下方保留上次读取结果，当前状态待判定。'}
          </Notice>
        )}
        {message && <Notice tone="success">{message}</Notice>}
        {data ? (
          <>
            {data.temporary && (
              <Notice tone="info">当前使用临时数据库，规则和触发记录会在停服后清空。</Notice>
            )}
            <div className="preferences-period muted">
              <span>{data.date}（UTC）</span>
              <span>读取于 {formatTime(data.checkedAt)} UTC</span>
            </div>
            <div className="server-alert-statuses">
              {levels.map(level => {
                const result = data[level]
                const status = error ? 'pending' : result.status
                return (
                  <div key={level} data-server-level={level} className="preferences-count">
                    <span>已收到的{level === 'error' ? '错误' : '警告'}记录</span>
                    <strong>{result.count === null ? '—' : formatNumber(result.count)}</strong>
                    <span className="preferences-status" data-triggered={status === 'triggered'}>
                      {statuses[status]}
                    </span>
                  </div>
                )
              })}
            </div>
            <p className="muted preferences-note">
              未收到某级别的记录时显示待判定。一次警告汇总计一条记录。阈值按收到的记录数比较，无法判断全部预览的失败率或上报是否完整。
            </p>
            <RuleEditor
              key={data.rules.revision}
              data={data}
              disabled={loading || !!error}
              onSaved={revision => {
                setMessage('已保存第 ' + revision + ' 版服务端告警规则。')
                refresh()
              }}
            />
            <div>
              <h3>最近触发记录</h3>
              <p className="muted preferences-note">
                展示保留期内最近 20 条，计数为触发时的当日累计记录数。
              </p>
              {data.recent.length ? (
                <div className="table-scroll">
                  <table
                    className="data-table server-alert-history"
                    aria-label="服务端告警触发记录"
                  >
                    <thead>
                      <tr>
                        <th>触发时间（UTC）</th>
                        <th>级别</th>
                        <th>记录数 / 阈值</th>
                        <th>规则版本</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recent.map(event => (
                        <tr key={event.date + event.level + event.revision}>
                          <td>{formatTime(event.triggeredAt)}</td>
                          <td>{event.level === 'error' ? '错误' : '警告'}</td>
                          <td>
                            {formatNumber(event.count)} / {formatNumber(event.threshold)}
                          </td>
                          <td>{event.revision}</td>
                          <td>
                            <Button
                              variant="link"
                              onClick={() =>
                                onLogs({ level: event.level, from: event.date, to: event.date })
                              }
                            >
                              查看日志
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty title="暂无服务端触发记录" />
              )}
            </div>
          </>
        ) : loading ? (
          <Empty title="正在读取服务端规则…" />
        ) : null}
      </div>
    </Panel>
  )
}
