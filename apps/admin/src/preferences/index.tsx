import { useSyncExternalStore } from 'react'
import type { OpenLogs } from '../shared/types.js'
import { Button, Notice, PageHeader, Panel } from '../shared/ui.js'
import { AlertsPage } from './alerts.js'
import {
  defaultPreferences,
  getStorageWarning,
  refreshOptions,
  subscribeStorageWarning,
  type Preferences,
} from './settings.js'
import { VersionPage } from './version.js'

interface PreferencesPageProps {
  mode: 'alerts' | 'settings' | 'version'
  preferences: Preferences
  onChange: (value: Preferences) => void
  onLogs: OpenLogs
}

export function PreferencesPage({ mode, preferences, onChange, onLogs }: PreferencesPageProps) {
  const warning = useSyncExternalStore(
    subscribeStorageWarning,
    getStorageWarning,
    getStorageWarning,
  )
  if (mode === 'version') {
    return <VersionPage />
  }
  if (mode === 'alerts') {
    return (
      <AlertsPage preferences={preferences} onChange={onChange} onLogs={onLogs} warning={warning} />
    )
  }

  // 只重置本页的选项，保留启用状态及已配置的告警阈值。
  function reset() {
    onChange({
      ...preferences,
      refreshSeconds: defaultPreferences.refreshSeconds,
      days: defaultPreferences.days,
    })
  }

  return (
    <>
      <PageHeader title="系统设置" subtitle="更改即时生效，设置仅保存在当前浏览器。" />
      <div className="stack">
        {warning && <Notice tone="error">{warning}</Notice>}
        <Panel title="刷新与显示" action={<Button onClick={reset}>恢复默认设置</Button>}>
          <div className="panel-body">
            <div className="preferences-option">
              <div>
                <label htmlFor="refreshSeconds">刷新间隔</label>
                <p className="muted">用于日志自动刷新和告警检查。</p>
              </div>
              <select
                id="refreshSeconds"
                value={preferences.refreshSeconds}
                onChange={event =>
                  onChange({ ...preferences, refreshSeconds: Number(event.currentTarget.value) })
                }
              >
                {refreshOptions.map(seconds => (
                  <option key={seconds} value={seconds}>
                    {seconds} 秒
                  </option>
                ))}
              </select>
            </div>
            <div className="preferences-option">
              <div>
                <label htmlFor="overviewDays">默认概览天数</label>
                <p className="muted">运行概览默认显示的统计范围。</p>
              </div>
              <select
                id="overviewDays"
                value={preferences.days}
                onChange={event =>
                  onChange({ ...preferences, days: event.currentTarget.value === '30' ? 30 : 7 })
                }
              >
                <option value="7">近 7 天</option>
                <option value="30">近 30 天</option>
              </select>
            </div>
          </div>
        </Panel>
      </div>
    </>
  )
}
