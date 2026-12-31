import { ChevronRightIcon } from '@radix-ui/react-icons'
import { formatLabel, phaseLabel } from '../logs/labels.js'
import { formatNumber } from '../shared/format.js'
import type { OpenLogs, Ranking } from '../shared/types.js'
import { Empty } from '../shared/ui.js'

interface DistributionProps {
  total: number
  onLogs: OpenLogs
}

type Dimension = 'code' | 'phase' | 'format'
const colors = ['#1677ff', '#13b9ae', '#8662e3', '#f5ab32', '#e86d90', '#9eacc4']

export function share(count: number, total: number) {
  const percent = (count / total) * 100
  return percent < 0.1 ? '<0.1%' : Number(percent.toFixed(1)) + '%'
}

// 各扇区使用原始计数累加，避免把显示时四舍五入的百分比重新相加造成缺口。
function ringStops(items: Ranking[], total: number) {
  let end = 0
  return items
    .map(({ count }, index) => {
      const start = end
      const size = (count / total) * 100
      end += size
      const gap = items.length > 1 ? Math.min(0.5, size / 5) : 0
      return (
        colors[index] +
        ' ' +
        start +
        '% ' +
        (end - gap) +
        '%, white ' +
        (end - gap) +
        '% ' +
        end +
        '%'
      )
    })
    .join(', ')
}

export function FormatDistribution({
  formats,
  total,
  onLogs,
}: DistributionProps & { formats: Ranking[] }) {
  const slices = formats.slice(0, colors.length)
  if (formats.length > colors.length) {
    const count = formats.slice(colors.length - 1).reduce((sum, item) => sum + item.count, 0)
    slices[colors.length - 1] = { name: 'other', count }
  }
  return (
    <div className="summary-distribution" data-empty={!total}>
      <div
        className="summary-ring"
        style={
          total ? { background: 'conic-gradient(' + ringStops(slices, total) + ')' } : undefined
        }
      >
        <div>
          <strong>{formatNumber(total)}</strong>错误记录
        </div>
      </div>
      {!total && <span className="muted">暂无异常格式</span>}
      <div className="summary-legend">
        {slices.map(({ name, count }, index) => {
          const other = name === 'other'
          const contents = (
            <>
              <span className="summary-marker" style={{ backgroundColor: colors[index] }} />
              <span>{other ? '其他' : formatLabel(name)}</span>
              <strong>{formatNumber(count)}</strong>
              <small>{share(count, total)}</small>
            </>
          )
          // “其他”是图表汇总值，不是可提交给日志接口的格式枚举。
          return other ? (
            <div key={name}>{contents}</div>
          ) : (
            <button
              key={name}
              type="button"
              onClick={() => onLogs({ level: 'error', format: name })}
            >
              {contents}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function RankingList({
  items,
  field,
  total,
  onLogs,
}: DistributionProps & { items: Ranking[]; field: Dimension }) {
  if (!items.length || !total) {
    return <Empty title="暂无异常记录" description="请尝试切换统计时间范围。" />
  }
  return (
    <div className="summary-ranking" data-field={field}>
      {items.map(({ name, count }, index) => (
        <button
          type="button"
          className="rank"
          key={name}
          onClick={() => onLogs({ level: 'error', [field]: name })}
        >
          <span className="summary-rank-index">{index + 1}</span>
          {field === 'code' ? (
            <code>{name}</code>
          ) : (
            <span>{field === 'phase' ? phaseLabel(name) : formatLabel(name)}</span>
          )}
          <strong>{formatNumber(count)}</strong>
          <small>{share(count, total)}</small>
          <ChevronRightIcon aria-hidden />
          <span className="summary-track" aria-hidden>
            <span style={{ width: (count / total) * 100 + '%' }} />
          </span>
        </button>
      ))}
    </div>
  )
}
