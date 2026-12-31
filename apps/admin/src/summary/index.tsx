import { ArrowRightIcon, CalendarIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { LogDetail, LogTable } from '../logs/index.js'
import { useResource } from '../shared/api.js'
import type { LogEntry, OpenLogs, Summary } from '../shared/types.js'
import { Button, Empty, Notice, PageHeader, Panel, RefreshButton } from '../shared/ui.js'
import { Analysis } from './analysis.js'
import { FormatDistribution } from './distribution.js'
import { Metrics } from './metrics.js'
import { Trend } from './trend.js'
import { Samples } from './samples.js'

interface SummaryPageProps {
  mode: 'overview' | 'analysis'
  days: number
  onDaysChange: (days: number) => void
  onLogs: OpenLogs
}

function Overview({ report, onLogs }: { report: Summary; onLogs: OpenLogs }) {
  const [detail, setDetail] = useState<LogEntry | null>(null)
  return (
    <>
      <Metrics report={report} onLogs={onLogs} />
      <div className="summary-charts">
        <Trend report={report} onLogs={onLogs} />
        <Panel title="异常格式分布">
          <FormatDistribution formats={report.formats} total={report.errors} onLogs={onLogs} />
        </Panel>
      </div>
      <Panel
        title="最近异常"
        action={
          <Button variant="link" onClick={() => onLogs({ level: 'error' })}>
            查看全部 <ArrowRightIcon aria-hidden />
          </Button>
        }
      >
        <LogTable recent items={report.recent} onDetail={setDetail} />
      </Panel>
      <LogDetail entry={detail} onClose={() => setDetail(null)} />
    </>
  )
}

/** 两个视图共用统计口径。跳到日志时沿用服务端给出的 UTC 边界，单日查询可覆盖起止日。 */
export function SummaryPage({ mode, days, onDaysChange, onLogs }: SummaryPageProps) {
  const { data, loading, error, refresh } = useResource<Summary>('/api/summary?days=' + days)
  const isOverview = mode === 'overview'
  const Report = isOverview ? Overview : Analysis
  return (
    <>
      <PageHeader
        title={isOverview ? '运行概览' : '异常分析'}
        subtitle={data ? data.from + ' 至 ' + data.to + ' · UTC' : '按 UTC 自然日统计'}
      >
        <label className="summary-range">
          <CalendarIcon aria-hidden />
          <select
            id="days"
            aria-label="统计时间范围"
            value={days}
            onChange={event => onDaysChange(Number(event.target.value))}
          >
            <option value={7}>近 7 天</option>
            <option value={30}>近 30 天</option>
          </select>
        </label>
        <RefreshButton onClick={refresh} busy={loading} />
      </PageHeader>
      <div id="summary" className="stack" aria-busy={loading}>
        {error && (
          <Notice>
            {error}
            {data && ' 当前仍显示上次查询结果。'}
          </Notice>
        )}
        {data ? (
          <>
            <Report
              key={data.from}
              report={data}
              onLogs={filters => onLogs({ from: data.from, to: data.to, ...filters })}
            />
            <Samples report={data} />
            <p className="summary-note muted">
              {isOverview
                ? '仅统计已收到的诊断记录。每次警告汇总计为一条记录。'
                : '各项占比按时段内收到的错误记录计算。选择排行中的任意一项可查看对应日志。'}
            </p>
          </>
        ) : loading ? (
          <Empty title="正在加载统计数据…" />
        ) : null}
      </div>
    </>
  )
}
