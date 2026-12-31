import { BellIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { useResource } from '../shared/api.js'
import { formatNumber } from '../shared/format.js'
import type { OpenLogs, Summary } from '../shared/types.js'
import { Button, Notice, PageHeader, Panel, RefreshButton, Toggle } from '../shared/ui.js'
import { validThreshold, type Preferences } from './settings.js'
import { ServerAlertsPanel, type ServerAlerts } from './server-alerts.js'

interface AlertControls {
  preferences: Preferences
  onChange: (value: Preferences) => void
  onLogs: OpenLogs
}

// 以服务端 UTC 统计日为准。缺失或无效的数据不能当作零事件解除告警。
function currentDay(summary: Summary | null) {
  if (!summary?.to || !Array.isArray(summary.trend)) {
    return
  }
  const day = summary.trend.find(item => item?.date === summary.to)
  if (day && [day.errors, day.warnings].every(n => Number.isSafeInteger(n) && n >= 0)) {
    return day
  }
}

interface RuleProps extends AlertControls {
  level: 'error' | 'warn'
  day: Summary['trend'][number] | undefined
}

function AlertRule({ level, day, preferences, onChange, onLogs }: RuleProps) {
  const [invalidInput, setInvalidInput] = useState<string | null>(null)
  const title = level === 'error' ? '错误' : '警告'
  const field = level === 'error' ? 'errorThreshold' : 'warningThreshold'
  const count = level === 'error' ? day?.errors : day?.warnings
  const threshold = preferences[field]
  const triggered = preferences.alertsEnabled && count !== undefined && count >= threshold
  const status = !preferences.alertsEnabled
    ? '未启用'
    : count === undefined
      ? '待判定'
      : triggered
        ? '已触发'
        : '未触发'

  return (
    <div className="preferences-rule">
      <div className="preferences-count" aria-live="polite" aria-atomic="true">
        <span>{title}事件</span>
        <strong>{count === undefined ? '—' : formatNumber(count)}</strong>
        <span className="preferences-status" data-triggered={triggered}>
          {status}
        </span>
      </div>
      <div>
        <div className="preferences-threshold">
          <label htmlFor={field}>阈值</label>
          <input
            id={field}
            aria-label={title + '阈值'}
            aria-invalid={invalidInput !== null}
            aria-describedby={invalidInput !== null ? field + '-hint' : undefined}
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            required
            value={invalidInput ?? threshold}
            onChange={({ currentTarget: input }) => {
              // 编辑中允许临时清空，只有有效整数会替换正在使用的阈值。
              if (!validThreshold(input.valueAsNumber)) {
                setInvalidInput(input.value)
                return
              }
              setInvalidInput(null)
              onChange({ ...preferences, [field]: input.valueAsNumber })
            }}
          />
          <span>条</span>
        </div>
        {invalidInput !== null && (
          <p id={field + '-hint'} className="preferences-invalid" role="alert">
            请输入正整数，当前阈值仍为 {formatNumber(threshold)} 条。
          </p>
        )}
      </div>
      <Button
        variant="link"
        disabled={!day}
        onClick={() => day && onLogs({ level, from: day.date, to: day.date })}
      >
        查看{title}日志
      </Button>
    </div>
  )
}

export function AlertsPage({ warning, ...controls }: AlertControls & { warning: string }) {
  const { preferences, onChange } = controls
  const { alertsEnabled, refreshSeconds } = preferences
  const { data, error, loading, refresh } = useResource<Summary>(
    '/api/summary?days=7',
    alertsEnabled ? refreshSeconds * 1000 : undefined,
  )
  const day = error ? undefined : currentDay(data)

  return (
    <>
      <PageHeader title="告警管理" subtitle="可分别设置当前浏览器提醒和管理员共享的服务端阈值。">
        <RefreshButton onClick={refresh} busy={loading} />
      </PageHeader>
      <div className="stack">
        {warning && <Notice tone="error">{warning}</Notice>}
        {error ? (
          <Notice tone="error">{error}</Notice>
        ) : !day && !loading ? (
          <Notice>暂无当日统计数据，请刷新重试。</Notice>
        ) : null}
        <Panel
          title="当前浏览器告警"
          action={
            <Toggle
              id="alertsEnabled"
              checked={alertsEnabled}
              onChange={enabled => onChange({ ...preferences, alertsEnabled: enabled })}
              label="启用告警"
            />
          }
        >
          <div className="panel-body">
            <div className="preferences-period muted">
              <span>
                {day ? day.date + '（UTC）' : loading ? '正在读取当日数据…' : '当日（UTC）'}
              </span>
              <span>
                {alertsEnabled ? `控制台可见时每 ${refreshSeconds} 秒检查一次` : '自动检查已关闭'}
              </span>
            </div>
            <AlertRule level="error" day={day} {...controls} />
            <AlertRule level="warn" day={day} {...controls} />
            <p className="preferences-note muted">
              当日上报事件数达到阈值时触发。一次上报包含多项警告也只计一条。更改自动保存在本地。
            </p>
          </div>
        </Panel>
        <ServerAlertsPanel onLogs={controls.onLogs} />
      </div>
    </>
  )
}

function BellLink({
  triggered = false,
  label = '查看告警',
}: {
  triggered?: boolean
  label?: string
}) {
  return (
    <a
      className="btn btn-icon bell"
      href="#/alerts"
      aria-label={label}
      title={label}
      data-alert={triggered}
    >
      <BellIcon />
    </a>
  )
}

function ActiveBell({
  preferences,
  serverTriggered,
  serverError,
}: {
  preferences: Preferences
  serverTriggered: boolean
  serverError: boolean
}) {
  const { data, error } = useResource<Summary>(
    '/api/summary?days=1',
    preferences.refreshSeconds * 1000,
  )
  const day = error ? undefined : currentDay(data)
  const triggered =
    day &&
    (day.errors >= preferences.errorThreshold || day.warnings >= preferences.warningThreshold)
  const label = serverTriggered
    ? '服务端告警已触发'
    : triggered
      ? '今日告警已触发'
      : error || serverError
        ? '告警检查失败'
        : '查看告警'
  return <BellLink triggered={serverTriggered || !!triggered} label={label} />
}
function SharedBell({ preferences }: { preferences: Preferences }) {
  const { data, error } = useResource<ServerAlerts>(
    '/api/alerts',
    preferences.refreshSeconds * 1000,
  )
  const triggered =
    !error && (data?.error.status === 'triggered' || data?.warn.status === 'triggered')
  return preferences.alertsEnabled ? (
    <ActiveBell preferences={preferences} serverTriggered={triggered} serverError={!!error} />
  ) : (
    <BellLink
      triggered={triggered}
      label={triggered ? '服务端告警已触发' : error ? '告警检查失败' : '查看告警'}
    />
  )
}
export function AlertBell({ preferences, active }: { preferences: Preferences; active: boolean }) {
  // 告警页已有相同的检查，切换到该页时避免重复轮询。
  return active ? <BellLink /> : <SharedBell preferences={preferences} />
}
