import { ArrowRightIcon, InfoCircledIcon } from '@radix-ui/react-icons'
import { advice } from '../logs/labels.js'
import { formatNumber } from '../shared/format.js'
import type { OpenLogs, Summary } from '../shared/types.js'
import { Button, Empty, Panel } from '../shared/ui.js'
import { RankingList, share } from './distribution.js'

export function Analysis({ report, onLogs }: { report: Summary; onLogs: OpenLogs }) {
  const { errors, codes, phases, formats, trend } = report
  const shared = { total: errors, onLogs }
  const primary = codes[0]
  const peak = Math.max(...trend.map(day => day.errors), 0)
  const counts = [
    ['错误记录', errors],
    ['错误码种类', codes.length],
    ['失败阶段数', phases.length],
    ['单日最高错误数', peak],
  ] as const
  return (
    <>
      <Panel
        title="异常概况"
        action={
          <Button variant="link" onClick={() => onLogs({ level: 'error' })}>
            查看错误日志 <ArrowRightIcon aria-hidden />
          </Button>
        }
      >
        <div className="summary-breakdown">
          {counts.map(([title, value]) => (
            <div key={title}>
              <span>{title}</span>
              <strong>{formatNumber(value)}</strong>
            </div>
          ))}
        </div>
        {primary && (
          <div className="summary-suggestion">
            <InfoCircledIcon aria-hidden />
            <div>
              <strong>
                高频错误 <code>{primary.name}</code>
              </strong>{' '}
              · 占错误记录的 {share(primary.count, errors)}
              <p>{advice[primary.name] ?? '结合失败阶段和排障编号检查预览环境。'}</p>
            </div>
            <Button variant="link" onClick={() => onLogs({ level: 'error', code: primary.name })}>
              查看相关日志
            </Button>
          </div>
        )}
      </Panel>
      {errors ? (
        <div className="summary-analysis">
          <Panel title="错误码排行">
            <RankingList {...shared} field="code" items={codes} />
          </Panel>
          <div className="stack">
            <Panel title="失败阶段">
              <RankingList {...shared} field="phase" items={phases} />
            </Panel>
            <Panel title="异常格式">
              <RankingList {...shared} field="format" items={formats} />
            </Panel>
          </div>
        </div>
      ) : (
        <Panel title="异常分布">
          <Empty
            title="暂无异常记录"
            description="当前时段未收到错误上报。可以切换时间范围或检查预览页的诊断配置。"
          />
        </Panel>
      )}
    </>
  )
}
