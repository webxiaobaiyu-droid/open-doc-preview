import { useState, type FormEvent } from 'react'
import { useResource } from '../shared/api.js'
import { formatNumber, formatTime } from '../shared/format.js'
import { Button, Empty, Notice, PageHeader, Panel, RefreshButton } from '../shared/ui.js'
import { actionLabels, roleLabels, type AuditResult } from './model.js'

function AuditFilters({ onSearch }: { onSearch: (query: string) => void }) {
  const [invalidRange, setInvalidRange] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const params = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (typeof value === 'string' && value) {
        params.set(key, value)
      }
    }
    const from = params.get('from')
    const to = params.get('to')
    if (from && to && from > to) {
      setInvalidRange(true)
      return
    }
    setInvalidRange(false)
    onSearch(params.toString())
  }

  return (
    <Panel title="筛选条件">
      <form
        className="panel-body access-filters"
        onSubmit={submit}
        onReset={() => {
          setInvalidRange(false)
          onSearch('')
        }}
      >
        <label>
          操作角色
          <select name="role">
            <option value="">全部角色</option>
            {Object.entries(roleLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          操作类型
          <select name="action">
            <option value="">全部操作</option>
            {Object.entries(actionLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          开始日期（UTC）
          <input
            name="from"
            type="date"
            max="9999-12-31"
            aria-invalid={invalidRange}
            onChange={() => setInvalidRange(false)}
          />
        </label>
        <label>
          结束日期（UTC）
          <input
            name="to"
            type="date"
            max="9999-12-31"
            aria-invalid={invalidRange}
            onChange={() => setInvalidRange(false)}
          />
        </label>
        <div className="actions">
          <Button type="submit" variant="primary">
            查询
          </Button>
          <Button type="reset">重置</Button>
        </div>
        {invalidRange && <Notice tone="error">开始日期不能晚于结束日期。</Notice>}
      </form>
    </Panel>
  )
}

interface AuditRecordsProps {
  result: AuditResult
  loading: boolean
  filtered: boolean
  onPage: (page: number) => void
}

function AuditRecords({ result, loading, filtered, onPage }: AuditRecordsProps) {
  const { total, page, pageSize, items } = result
  const pages = Math.ceil(total / pageSize)
  if (!items.length) {
    // 保留期滚动后当前页可能已经消失，返回首页仍沿用已提交的筛选条件。
    if (page > 1) {
      return (
        <div className="panel-body access-pager">
          <span className="muted">本页已无记录</span>
          <Button onClick={() => onPage(1)}>返回首页</Button>
        </div>
      )
    }
    return filtered ? (
      <Empty title="没有符合条件的审计记录" description="请调整筛选条件或重置后再查询。" />
    ) : (
      <Empty title="暂无审计记录" />
    )
  }
  return (
    <>
      <div className="table-scroll">
        <table className="data-table access-table" aria-label="操作审计记录">
          <thead>
            <tr>
              <th scope="col">时间（UTC）</th>
              <th scope="col">操作角色</th>
              <th scope="col">操作类型</th>
            </tr>
          </thead>
          <tbody>
            {items.map(({ occurredAt, role, action }, index) => (
              <tr key={index}>
                <td>
                  <time dateTime={occurredAt}>{formatTime(occurredAt)}</time>
                </td>
                <td>{roleLabels[role]}</td>
                <td>
                  <span className={action === 'login_failed' ? 'access-failure' : undefined}>
                    {actionLabels[action]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="panel-body access-pager">
          <Button disabled={loading || page === 1} onClick={() => onPage(page - 1)}>
            上一页
          </Button>
          <span aria-live="polite">
            {page} / {pages}
          </span>
          <Button disabled={loading || page >= pages} onClick={() => onPage(page + 1)}>
            下一页
          </Button>
        </div>
      )}
    </>
  )
}

export function AuditPage() {
  // 翻页与刷新沿用上次查询，表单中未提交的修改不会影响当前结果。
  const [filters, setFilters] = useState('')
  const [page, setPage] = useState(1)
  const params = new URLSearchParams(filters)
  if (page > 1) {
    params.set('page', String(page))
  }
  const path = '/api/audit' + (params.size ? '?' + params.toString() : '')
  const { data, loading, error, refresh } = useResource<AuditResult>(path)

  function search(query: string) {
    if (page === 1 && filters === query) {
      refresh()
    } else {
      setFilters(query)
      setPage(1)
    }
  }

  return (
    <>
      <PageHeader
        title="操作审计"
        subtitle="审计只记录时间、角色和操作类型，不保存口令、IP 地址、会话标识或筛选条件。"
      >
        <RefreshButton busy={loading} onClick={refresh} />
      </PageHeader>
      <div className="stack access-layout">
        <AuditFilters onSearch={search} />
        {error && (
          <Notice tone="error">
            {error}
            {data && ' 当前显示上次查询结果。'}
          </Notice>
        )}
        {(data || loading) && (
          <Panel
            title="审计记录"
            action={data && <span className="muted">共 {formatNumber(data.total)} 条</span>}
          >
            {data ? (
              <AuditRecords result={data} loading={loading} filtered={!!filters} onPage={setPage} />
            ) : (
              <Empty title="正在加载审计记录…" />
            )}
          </Panel>
        )}
      </div>
    </>
  )
}
