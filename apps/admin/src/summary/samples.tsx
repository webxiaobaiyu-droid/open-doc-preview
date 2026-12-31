import { formatNumber, formatTime } from '../shared/format.js'
import type { Summary } from '../shared/types.js'
import { Panel } from '../shared/ui.js'

const milliseconds = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const timing = (value: number | null) => (value === null ? '—' : milliseconds.format(value) + ' ms')

export function Samples({ report }: { report: Summary }) {
  return (
    <Panel title="数据范围与耗时样本">
      <div className="panel-body stack summary-samples">
        <p className="muted" id="summary-scope">
          接收时间范围为 {formatTime(report.rangeStart)} 至 {formatTime(report.rangeEnd)} UTC。
          仅覆盖当前保留期内已收到的记录，首尾两日可能不足一天。
          未采集完整的成功次数、用户数或打开总量，失败率不可用。
        </p>
        <div className="table-scroll">
          <table className="data-table" aria-label="诊断耗时样本">
            <thead>
              <tr>
                <th>样本范围</th>
                <th>分母（记录数）</th>
                <th>平均累计耗时</th>
                <th>平均距上一计时点</th>
              </tr>
            </thead>
            <tbody>
              {(['error', 'warn'] as const).map(level => {
                const sample = report.timings[level]
                return (
                  <tr key={level}>
                    <td>{level === 'error' ? '已收到的错误记录' : '已收到的警告记录'}</td>
                    <td>{formatNumber(sample.samples)}</td>
                    <td>{timing(sample.averageElapsedMs)}</td>
                    <td>{timing(sample.averageDurationMs)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="muted">
          平均值分别以表中对应级别的记录数为分母，不代表全部预览的性能。没有样本时显示 —。
          警告项数合计{' '}
          {report.warningItems === null ? '—（暂无警告样本）' : formatNumber(report.warningItems)}
          ，来自 {formatNumber(report.warnings)} 条警告汇总记录。 错误排行中的占比以当前范围的{' '}
          {formatNumber(report.errors)} 条错误记录为分母。
        </p>
      </div>
    </Panel>
  )
}
