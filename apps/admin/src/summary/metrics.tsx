import {
  ActivityLogIcon,
  ChevronRightIcon,
  CrossCircledIcon,
  ExclamationTriangleIcon,
  FileTextIcon,
} from '@radix-ui/react-icons'
import { formatNumber, formatTime } from '../shared/format.js'
import type { OpenLogs, Summary } from '../shared/types.js'

export function Metrics({ report, onLogs }: { report: Summary; onLogs: OpenLogs }) {
  const { errors, warnings, service, trend } = report
  const today = trend.find(day => day.date === report.to)
  const cards = [
    {
      key: 'total',
      title: '诊断总量',
      Icon: FileTextIcon,
      count: errors + warnings,
      added: today && today.errors + today.warnings,
      filters: {},
    },
    {
      key: 'errors',
      title: '错误记录',
      Icon: CrossCircledIcon,
      count: errors,
      added: today?.errors,
      filters: { level: 'error' },
    },
    {
      key: 'warnings',
      title: '警告记录',
      Icon: ExclamationTriangleIcon,
      count: warnings,
      added: today?.warnings,
      filters: { level: 'warn' },
    },
  ]
  return (
    <div className="summary-metrics">
      {cards.map(({ key, title, Icon, count, added, filters }) => (
        <button key={key} className={'metric ' + key} type="button" onClick={() => onLogs(filters)}>
          <span className="metric-heading">
            {title}
            <span className="metric-icon">
              <Icon aria-hidden />
            </span>
          </span>
          <strong>{formatNumber(count)}</strong>
          <span className="metric-caption">
            今日新增 <b>{added === undefined ? '—' : formatNumber(added)}</b>
            <ChevronRightIcon aria-hidden />
          </span>
        </button>
      ))}
      <div className="metric service" data-listening={service.listening}>
        <span className="metric-heading">
          诊断服务
          <span className="metric-icon">
            <ActivityLogIcon aria-hidden />
          </span>
        </span>
        <strong title={'服务启动于 ' + formatTime(service.startedAt) + ' UTC'}>
          {service.listening ? '接收端监听中' : '接收端未监听'}
        </strong>
        <span className="metric-caption">
          {service.temporary ? '临时日志，停服后清空' : '日志保留 ' + service.retentionDays + ' 天'}
        </span>
      </div>
    </div>
  )
}
