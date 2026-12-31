import type { DiagnosticLevel } from '@open-doc-preview/sdk'
import { Panel, Toggle } from '../shared/ui.js'
import type { EditorProps } from './model.js'

const levels = {
  off: '关闭',
  error: '错误',
  warn: '警告',
  info: '信息',
  debug: '调试',
} satisfies Record<DiagnosticLevel, string>

export function DiagnosticsPanel({ config, onChange }: EditorProps) {
  const report = config.diagnosticReport ?? { enabled: false }
  return (
    <Panel
      title="诊断设置"
      action={
        <Toggle
          id="config-report"
          label="诊断上报"
          checked={report.enabled}
          onChange={enabled => onChange({ diagnosticReport: { ...report, enabled } })}
        />
      }
    >
      <div className="panel-body">
        <p className="muted config-help">
          启用后，预览页会向同源服务发送脱敏诊断。请先部署接收服务。
        </p>
        <div className="config-selects">
          <label>
            上报级别
            <select
              name="diagnosticReport.level"
              value={report.level ?? 'error'}
              disabled={!report.enabled}
              onChange={event => {
                const level = event.currentTarget.value === 'warn' ? 'warn' : 'error'
                onChange({ diagnosticReport: { ...report, level } })
              }}
            >
              <option value="error">仅错误</option>
              <option value="warn">错误和警告</option>
            </select>
          </label>
          <label>
            本地日志级别
            <select
              name="logLevel"
              value={config.logLevel ?? 'off'}
              onChange={event =>
                onChange({ logLevel: event.currentTarget.value as DiagnosticLevel })
              }
            >
              {Object.entries(levels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
    </Panel>
  )
}

// 独立页和嵌入页默认值不同的选项（如 showReview）留给 JSON 编辑，避免覆盖自动行为。
const switches = [
  ['toolbar', '工具栏'],
  ['showDemos', '示例按钮'],
  ['showOpen', '打开文件'],
  ['allowDrop', '拖放打开'],
  ['showSearch', '查找'],
  ['showPrint', 'Word 打印'],
  ['showFullscreen', '全屏'],
  ['showHistory', '最近阅读'],
  ['continuous', '连续滚动'],
  ['blank', '空白启动'],
] as const

export function DisplayPanel({ config, onChange }: EditorProps) {
  return (
    <Panel title="预览界面" className="config-display">
      <div className="panel-body config-switches">
        {switches.map(([key, label]) => (
          <Toggle
            key={key}
            id={'config-' + key}
            label={label}
            checked={config[key] ?? key !== 'blank'}
            onChange={value => onChange({ [key]: value })}
          />
        ))}
      </div>
    </Panel>
  )
}
