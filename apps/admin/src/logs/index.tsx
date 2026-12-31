import { DownloadIcon } from '@radix-ui/react-icons'
import { useEffect, useRef, useState } from 'react'
import { post, useResource } from '../shared/api.js'
import { downloadJson, formatNumber } from '../shared/format.js'
import type { LogEntry, LogFilters, LogPage, Role } from '../shared/types.js'
import { Button, Empty, Notice, PageHeader, Panel, RefreshButton, Toggle } from '../shared/ui.js'
import { Filters } from './filters.js'
import { LogDetail, LogTable } from './records.js'

export { LogDetail, LogTable }

interface LogsProps {
  filters: LogFilters
  refreshSeconds: number
  role: Role
}

interface PagerProps {
  data: LogPage
  disabled: boolean
  onChange: (page: number, size: number) => void
}

function Pager({ data, disabled, onChange }: PagerProps) {
  const { total, page, pageSize } = data
  const pages = Math.ceil(total / pageSize)
  if (total <= 20 && pageSize === 20) {
    return null
  }
  return (
    <div id="pages" className="logs-pager panel-body">
      <select
        aria-label="每页条数"
        value={pageSize}
        disabled={disabled}
        onChange={event => onChange(1, Number(event.currentTarget.value))}
      >
        {[20, 50, 100].map(size => (
          <option value={size} key={size}>
            {size} 条 / 页
          </option>
        ))}
      </select>
      {pages > 1 && (
        <div className="actions">
          <Button
            id="prev"
            disabled={disabled || page <= 1}
            onClick={() => onChange(page - 1, pageSize)}
          >
            上一页
          </Button>
          <span id="position" aria-live="polite">
            {page} / {pages}
          </span>
          <Button
            id="next"
            disabled={disabled || page >= pages}
            onClick={() => onChange(page + 1, pageSize)}
          >
            下一页
          </Button>
        </div>
      )}
    </div>
  )
}

export function LogsPage({ filters, refreshSeconds, role }: LogsProps) {
  const [query, setQuery] = useState(() => new URLSearchParams(filters).toString())
  const [pending, setPending] = useState(false)
  const [automatic, setAutomatic] = useState(false)
  const [detail, setDetail] = useState<LogEntry | null>(null)
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(20)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const params = new URLSearchParams(query)
  params.set('page', String(page))
  params.set('pageSize', String(size))
  // 编辑筛选期间保留上次提交的结果。详情打开或正在导出时也不自动替换表格。
  const poll = automatic && !pending && !detail && !exporting
  const { data, error, loading, refresh } = useResource<LogPage>(
    '/api/logs?' + params.toString(),
    poll ? refreshSeconds * 1000 : undefined,
  )

  useEffect(() => {
    // 保留期滚动后，最后一页可能已不存在。
    if (data && !data.items.length && data.page > 1) {
      setPage(Math.max(1, Math.ceil(data.total / data.pageSize)))
    }
  }, [data])

  function search(next: LogFilters) {
    const value = new URLSearchParams(next).toString()
    setPending(false)
    setExportError('')
    if (query === value && page === 1) {
      refresh()
    } else {
      setPage(1)
      setQuery(value)
    }
  }

  async function exportPage() {
    if (role !== 'admin' || !data?.items.length || exporting || pending) {
      return
    }
    const scope = results.current
    setExporting(true)
    setExportError('')
    try {
      // 仅上报导出动作，不发送排障编号、筛选条件或日志内容。退出后不再触发下载。
      await post<void>('/api/export', {})
      if (scope?.isConnected) {
        downloadJson(data.items, 'diagnostics-page-' + data.page + '.json')
      }
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : '导出失败，请稍后重试。')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <PageHeader
        title="日志中心"
        subtitle={pending ? '筛选条件已修改，点击查询以更新结果。' : '日期和接收时间均为 UTC'}
      >
        <Toggle
          id="autoRefresh"
          label={'每 ' + refreshSeconds + ' 秒自动刷新'}
          checked={automatic}
          onChange={setAutomatic}
        />
        <RefreshButton
          busy={loading}
          onClick={() => (pending ? form.current?.requestSubmit() : refresh())}
        />
      </PageHeader>
      <div className="logs-layout stack">
        <Filters initial={filters} formRef={form} onSearch={search} onPending={setPending} />
        {error && (
          <Notice>
            {error}
            {data && ' 当前仍显示上次查询结果。'}
          </Notice>
        )}
        {exportError && <Notice>{exportError}</Notice>}
        <div id="logPanel" ref={results} aria-busy={loading}>
          <Panel
            title={
              <>
                诊断日志{' '}
                <small id="count" className="muted" aria-live="polite">
                  {data && '共 ' + formatNumber(data.total) + ' 条'}
                </small>
              </>
            }
            action={
              role === 'admin' && (
                <Button
                  id="export"
                  disabled={!data?.items.length || exporting || pending || loading}
                  onClick={() => void exportPage()}
                >
                  <DownloadIcon aria-hidden />
                  {exporting ? '正在导出…' : '导出本页 JSON'}
                </Button>
              )
            }
          >
            <div id="logRows">
              {data ? (
                <LogTable items={data.items} onDetail={setDetail} />
              ) : (
                <Empty title={loading ? '正在加载日志…' : '无法获取日志，请刷新重试。'} />
              )}
            </div>
            {data && (
              <Pager
                data={data}
                disabled={loading || pending || exporting}
                onChange={(next, pageSize) => {
                  setPage(next)
                  setSize(pageSize)
                  setExportError('')
                  results.current?.scrollIntoView({ block: 'start' })
                }}
              />
            )}
          </Panel>
        </div>
        <LogDetail entry={detail} onClose={() => setDetail(null)} />
      </div>
    </>
  )
}
