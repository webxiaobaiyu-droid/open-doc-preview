import { ChevronDownIcon, ChevronUpIcon, MagnifyingGlassIcon } from '@radix-ui/react-icons'
import { useState, type Ref } from 'react'
import type { LogFilters } from '../shared/types.js'
import { Button, Notice, Panel } from '../shared/ui.js'
import { advice, formats, formatLabel, phases } from './labels.js'

const codes = Object.keys(advice).sort()
const advancedCount = (filters: LogFilters) =>
  Object.entries(filters).filter(([key, value]) => key !== 'traceId' && value).length

interface FilterProps {
  initial: LogFilters
  formRef: Ref<HTMLFormElement>
  onSearch: (filters: LogFilters) => void
  onPending: (pending: boolean) => void
}

export function Filters({ initial, formRef, onSearch, onPending }: FilterProps) {
  const [draft, setDraft] = useState(initial)
  const [expanded, setExpanded] = useState(advancedCount(initial) > 0)
  const [invalid, setInvalid] = useState<'traceId' | 'from' | null>(null)
  const count = advancedCount(draft)
  const warningsOnly = draft.level === 'warn'

  function field(name: keyof LogFilters) {
    return {
      name,
      value: draft[name] ?? '',
      onChange: ({ currentTarget }: { currentTarget: HTMLInputElement | HTMLSelectElement }) => {
        const value = currentTarget.value
        const next = { ...draft, [name]: value }
        if (!value) {
          delete next[name]
        }
        // 从错误排行跳转后可能带有错误码或阶段，警告记录没有这些字段。
        if (name === 'level' && value === 'warn') {
          delete next.code
          delete next.phase
          if (next.format === 'unknown') {
            delete next.format
          }
        }
        setDraft(next)
        setInvalid(null)
        onPending(true)
      },
    }
  }

  function submit(form: HTMLFormElement) {
    const next = { ...draft }
    if (next.traceId !== undefined) {
      next.traceId = next.traceId.trim()
      if (!next.traceId) {
        delete next.traceId
      } else if (!/^[0-9a-f]{24}$/.test(next.traceId)) {
        setInvalid('traceId')
        form.querySelector<HTMLInputElement>('[name=traceId]')?.focus()
        return
      }
    }
    if (next.from && next.to && next.from > next.to) {
      setInvalid('from')
      setExpanded(true)
      requestAnimationFrame(() => form.querySelector<HTMLInputElement>('[name=from]')?.focus())
      return
    }
    setInvalid(null)
    setDraft(next)
    onSearch(next)
  }

  return (
    <Panel title="筛选条件">
      <form
        id="filters"
        ref={formRef}
        autoComplete="off"
        className="panel-body logs-filters"
        data-expanded={expanded}
        onSubmit={event => {
          event.preventDefault()
          submit(event.currentTarget)
        }}
      >
        <label className="logs-trace-input">
          排障编号
          <input
            {...field('traceId')}
            type="search"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="输入完整的 24 位排障编号"
            aria-invalid={invalid === 'traceId'}
          />
        </label>
        <label>
          日志级别
          <select {...field('level')}>
            <option value="">全部级别</option>
            <option value="error">错误</option>
            <option value="warn">警告</option>
          </select>
        </label>
        <label>
          文件格式
          <select {...field('format')}>
            <option value="">全部格式</option>
            {formats.map(name => (
              <option key={name} value={name} disabled={warningsOnly && name === 'unknown'}>
                {formatLabel(name)}
              </option>
            ))}
          </select>
        </label>
        <label>
          失败阶段
          <select {...field('phase')} disabled={warningsOnly}>
            <option value="">{warningsOnly ? '警告无失败阶段' : '全部阶段'}</option>
            {Object.entries(phases).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          错误码
          <select {...field('code')} disabled={warningsOnly}>
            <option value="">{warningsOnly ? '警告无错误码' : '全部错误码'}</option>
            {codes.map(code => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
        </label>
        <label>
          起始日期 (UTC)
          <input
            {...field('from')}
            type="date"
            max="9999-12-31"
            aria-invalid={invalid === 'from'}
          />
        </label>
        <label>
          结束日期 (UTC)
          <input {...field('to')} type="date" max="9999-12-31" aria-invalid={invalid === 'from'} />
        </label>
        <div className="actions logs-filter-actions">
          <Button
            id="filterToggle"
            variant="link"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? '收起筛选' : count ? '筛选 (' + count + ')' : '更多筛选'}
            {expanded ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          </Button>
          <Button id="search" type="submit" variant="primary">
            <MagnifyingGlassIcon aria-hidden />
            查询
          </Button>
          <Button
            id="reset"
            onClick={() => {
              setDraft({})
              setInvalid(null)
              setExpanded(false)
              onSearch({})
            }}
          >
            重置
          </Button>
        </div>
        {invalid && (
          <Notice id="notice">
            {invalid === 'traceId'
              ? '排障编号应为 24 位小写十六进制字符。'
              : '起始日期不能晚于结束日期。'}
          </Notice>
        )}
      </form>
    </Panel>
  )
}
