import { CheckIcon, CopyIcon, InfoCircledIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { formatNumber, formatTime } from '../shared/format.js'
import type { LogEntry } from '../shared/types.js'
import { Button, Empty, Modal } from '../shared/ui.js'
import { advice, formatLabel, phaseLabel } from './labels.js'

function Level({ level }: { level: LogEntry['level'] }) {
  return (
    <span className="logs-level" data-level={level}>
      {level === 'error' ? '错误' : '警告'}
    </span>
  )
}

function timing(ms: number) {
  return formatNumber(ms) + ' ms'
}

interface TableProps {
  items: LogEntry[]
  recent?: boolean
  onDetail: (entry: LogEntry) => void
}

export function LogTable({ items, recent = false, onDetail }: TableProps) {
  if (!items.length) {
    return recent ? (
      <Empty
        title="这段时间没有异常记录"
        description="可切换时间范围或检查预览页的诊断上报配置。"
      />
    ) : (
      <Empty title="未找到日志" description="请检查筛选条件、排障编号或诊断上报配置。" />
    )
  }
  const message = recent ? '错误码' : '错误码 / 警告'
  return (
    <div className="table-scroll logs-table-wrap">
      <table
        className="data-table logs-table"
        aria-label={recent ? '最近异常记录' : '诊断日志记录'}
      >
        <thead>
          <tr>
            <th scope="col">接收时间 (UTC)</th>
            {!recent && <th scope="col">级别</th>}
            <th scope="col">格式</th>
            <th scope="col">{message}</th>
            <th scope="col">失败阶段</th>
            <th scope="col">累计耗时</th>
            <th scope="col">排障编号</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          {items.map((entry, index) => (
            <tr key={index}>
              <td data-label="接收时间 (UTC)">
                <time dateTime={entry.receivedAt}>{formatTime(entry.receivedAt)}</time>
              </td>
              {!recent && (
                <td data-label="级别">
                  <Level level={entry.level} />
                </td>
              )}
              <td data-label="格式">{formatLabel(entry.format ?? '')}</td>
              <td data-label={message}>
                {entry.level === 'error' ? (
                  <code>{entry.code}</code>
                ) : (
                  formatNumber(entry.warningCount) + ' 项警告'
                )}
              </td>
              <td data-label="失败阶段">
                {entry.level === 'error' ? phaseLabel(entry.phase) : '—'}
              </td>
              <td data-label="累计耗时">{timing(entry.elapsedMs)}</td>
              <td data-label="排障编号">
                <code className="trace" title={entry.traceId}>
                  {entry.traceId}
                </code>
              </td>
              <td data-label="操作">
                <Button
                  variant="link"
                  data-detail={index}
                  aria-haspopup="dialog"
                  onClick={() => onDetail(entry)}
                >
                  详情
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function DetailContent({ entry }: { entry: LogEntry }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(entry.traceId)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div id="entry" className="stack">
      <dl className="logs-detail">
        <dt>日志级别</dt>
        <dd>
          <Level level={entry.level} />
        </dd>
        <dt>排障编号</dt>
        <dd>
          <code>{entry.traceId}</code>
        </dd>
        <dt>接收时间</dt>
        <dd>
          <time dateTime={entry.receivedAt}>{formatTime(entry.receivedAt)} UTC</time>
        </dd>
        <dt>文件格式</dt>
        <dd>{formatLabel(entry.format ?? '')}</dd>
        {entry.level === 'error' ? (
          <>
            <dt>错误码</dt>
            <dd>
              <code>{entry.code}</code>
            </dd>
            <dt>失败阶段</dt>
            <dd>{phaseLabel(entry.phase)}</dd>
          </>
        ) : (
          <>
            <dt>警告数量</dt>
            <dd>{formatNumber(entry.warningCount)}</dd>
          </>
        )}
        <dt>累计耗时</dt>
        <dd>{timing(entry.elapsedMs)}</dd>
        <dt>距上一计时点</dt>
        <dd>{timing(entry.durationMs)}</dd>
      </dl>
      <div className="logs-advice">
        <strong>
          <InfoCircledIcon aria-hidden /> 排查建议
        </strong>
        <p>
          {entry.level === 'error'
            ? (advice[entry.code] ?? '请结合失败阶段和排障编号检查预览环境。')
            : '文档已打开。接收器只记录警告总数，如需查看具体警告，请在原设备上查看预览提示。'}
        </p>
      </div>
      <div className="actions logs-copy">
        <span role="status" className="muted" id="copyStatus">
          {copied === null
            ? ''
            : copied
              ? '已复制排障编号'
              : '无法访问剪贴板，请手动复制上方排障编号。'}
        </span>
        <Button id="copy" variant="primary" onClick={() => void copy()}>
          {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}复制排障编号
        </Button>
      </div>
    </div>
  )
}

export function LogDetail({ entry, onClose }: { entry: LogEntry | null; onClose: () => void }) {
  return (
    <Modal id="detail" title="日志详情" open={entry !== null} onClose={onClose}>
      {entry && <DetailContent key={entry.traceId} entry={entry} />}
    </Modal>
  )
}
