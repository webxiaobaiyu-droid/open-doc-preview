import { useId, useState, type KeyboardEvent } from 'react'
import { formatNumber } from '../shared/format.js'
import type { OpenLogs, Summary, TrendDay } from '../shared/types.js'
import { Button, Panel } from '../shared/ui.js'

const series = [
  { key: 'errors', name: '错误', level: 'error' },
  { key: 'warnings', name: '警告', level: 'warn' },
] as const
type Series = (typeof series)[number]

// 固定四个区间，低频事件的刻度也必须为整数。
function tickSize(peak: number) {
  const min = Math.max(1, peak / 4)
  const base = 10 ** Math.floor(Math.log10(min))
  return Math.ceil(min / base) * base
}

function dateLabel(index: number, days: number) {
  if (index === days - 1) {
    return 'summary-date'
  }
  const stride = days > 7 ? 5 : 1
  if (index % stride || (index >= 5 * stride && days > 7)) {
    return ''
  }
  return index % (stride * 2) ? 'summary-date secondary' : 'summary-date'
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number, last: number) {
  const keys: Record<string, number> = {
    ArrowLeft: Math.max(0, index - 1),
    ArrowRight: Math.min(last, index + 1),
    Home: 0,
    End: last,
  }
  const next = keys[event.key]
  if (typeof next === 'number') {
    event.preventDefault()
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }
}

interface PlotProps {
  trend: TrendDay[]
  visible: Series[]
  onDate: (date: string) => void
}

function Plot({ trend, visible, onDate }: PlotProps) {
  const id = useId()
  const [hover, setHover] = useState<number | null>(null)
  const [focus, setFocus] = useState<number | null>(null)
  const index = hover ?? focus
  const day = index === null ? undefined : trend[index]
  const max = Math.max(0, ...trend.flatMap(item => visible.map(({ key }) => item[key])))
  const step = tickSize(max)
  // 日期落在各自命中区的中点，首尾两天也有完整的触控区域。
  const x = (i: number) => ((i + 0.5) / trend.length) * 100
  const y = (value: number) => 100 - (value / step) * 25
  return (
    <div className="summary-plot-frame">
      <div className="plot" role="group" aria-label="每日诊断记录，左右键切换日期，回车查看日志">
        {[0, 1, 2, 3, 4].map(tick => (
          <div
            key={tick}
            className="summary-grid-line"
            aria-hidden
            style={{ bottom: tick * 25 + '%' }}
          >
            <span>{formatNumber(tick * step)}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {visible.map(({ key }) => {
            const points = trend.map((item, i) => x(i) + ',' + y(item[key])).join(' ')
            const gradient = id + '-' + key
            return (
              <g key={key} className={key}>
                <defs>
                  <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="currentColor" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <polygon
                  points={points + ' ' + x(trend.length - 1) + ',100 ' + x(0) + ',100'}
                  fill={'url(#' + gradient + ')'}
                />
                <polyline
                  points={points}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            )
          })}
        </svg>
        {!max && index === null && (
          <span className="summary-no-events">
            {visible.length === 2 ? '暂无诊断记录' : '所选级别暂无记录'}
          </span>
        )}
        <div className="summary-days" onPointerLeave={() => setHover(null)}>
          {trend.map((item, i) => {
            const label = dateLabel(i, trend.length)
            return (
              <button
                type="button"
                key={item.date}
                className="point"
                data-active={i === index}
                aria-label={
                  item.date +
                  ' ' +
                  visible.map(({ key, name }) => name + ' ' + item[key]).join(' ') +
                  '，查看日志'
                }
                tabIndex={i === (focus ?? trend.length - 1) ? 0 : -1}
                onPointerEnter={() => setHover(i)}
                onFocus={() => setFocus(i)}
                onBlur={() => setFocus(null)}
                onKeyDown={event => {
                  setHover(null)
                  moveFocus(event, i, trend.length - 1)
                }}
                onClick={() => onDate(item.date)}
              >
                {visible.map(({ key }) => (
                  <span
                    key={key}
                    aria-hidden
                    className={'summary-dot ' + key}
                    style={{ top: y(item[key]) + '%' }}
                  />
                ))}
                {label && (
                  <span className={label} aria-hidden>
                    {item.date.slice(5).replace('-', '/')}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        {day && index !== null && (
          <div
            className="summary-tooltip"
            aria-hidden
            style={{ left: 'clamp(74px, ' + x(index) + '%, 100% - 74px)' }}
          >
            <time dateTime={day.date}>{day.date}</time>
            {visible.map(({ key, name }) => (
              <span key={key}>
                <i className={'summary-marker ' + key} />
                {name}
                <b>{formatNumber(day[key])}</b>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function Trend({ report, onLogs }: { report: Summary; onLogs: OpenLogs }) {
  const [only, setOnly] = useState<Series | null>(null)
  const visible = only ? [only] : [...series]
  const [selected, setSelected] = useState(report.to)
  const day = report.trend.find(item => item.date === selected)
  function onDate(date: string) {
    onLogs({ from: date, to: date, ...(only && { level: only.level }) })
  }
  return (
    <Panel
      title="诊断趋势"
      className="summary-trend"
      action={
        <div className="summary-series" role="group" aria-label="显示级别">
          {series.map(item => (
            <button
              type="button"
              key={item.key}
              aria-pressed={visible.includes(item)}
              onClick={() => setOnly(only ? null : (series.find(other => other !== item) ?? null))}
            >
              <i className={'summary-marker ' + item.key} aria-hidden />
              {item.name}
            </button>
          ))}
        </div>
      }
    >
      <Plot trend={report.trend} visible={visible} onDate={onDate} />
      {/* 窄屏下 30 个日期列触控范围较小，可直接选择日期并查看当日数据。 */}
      <div className="summary-date-picker">
        <select
          aria-label="查看单日数据"
          value={selected}
          onChange={event => setSelected(event.target.value)}
        >
          {report.trend.map(item => (
            <option key={item.date} value={item.date}>
              {item.date.slice(5).replace('-', '/')}
            </option>
          ))}
        </select>
        {day &&
          visible.map(({ key, name }) => (
            <span key={key}>
              {name} {formatNumber(day[key])}
            </span>
          ))}
        <Button variant="link" onClick={() => onDate(selected)}>
          查看日志
        </Button>
      </div>
    </Panel>
  )
}
