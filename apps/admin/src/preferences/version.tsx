import { CopyIcon, ExternalLinkIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { useResource } from '../shared/api.js'
import { formatTime } from '../shared/format.js'
import { Button, Empty, Notice, PageHeader, Panel, RefreshButton } from '../shared/ui.js'

interface VersionInfo {
  version: string
  node: string
  sqlite: string
  startedAt: string
  temporary: boolean
}

function isVersionInfo(value: unknown): value is VersionInfo {
  if (!value || typeof value !== 'object') {
    return false
  }
  const { version, node, sqlite, startedAt, temporary } = value as Partial<VersionInfo>
  return (
    [version, node, sqlite].every(field => typeof field === 'string' && field.trim() !== '') &&
    typeof startedAt === 'string' &&
    Number.isFinite(Date.parse(startedAt)) &&
    typeof temporary === 'boolean'
  )
}

function Environment({ info }: { info: VersionInfo }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')
  // 摘要与页面共用同一组字段，不复制原始响应或当前页面地址。
  const fields = [
    ['Open Doc Preview', info.version],
    ['Node.js', info.node],
    ['SQLite', info.sqlite],
    ['服务启动时间', formatTime(info.startedAt) + ' UTC'],
    ['日志存储', info.temporary ? '内存临时存储，停服后清空' : '持久化存储'],
  ] as const
  const summary = fields.map(([name, value]) => name + ' ' + value).join('\n')

  async function copy() {
    try {
      await navigator.clipboard.writeText(summary)
      setCopyState('copied')
    } catch {
      setCopyState('manual')
    }
  }

  return (
    <Panel
      title="运行环境"
      action={
        <Button onClick={() => void copy()}>
          <CopyIcon aria-hidden />
          复制环境摘要
        </Button>
      }
    >
      <div className="panel-body">
        <dl className="preferences-environment">
          {fields.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {copyState === 'copied' && <Notice tone="success">已复制环境摘要。</Notice>}
        {copyState === 'manual' && (
          <>
            <Notice>浏览器无法自动复制，请选中下方摘要手动复制。</Notice>
            <textarea
              className="preferences-summary"
              aria-label="环境摘要"
              readOnly
              rows={fields.length}
              value={summary}
              onFocus={event => event.currentTarget.select()}
            />
          </>
        )}
      </div>
    </Panel>
  )
}

function UpgradeGuide() {
  return (
    <Panel
      title="升级说明"
      action={
        <a
          className="preferences-releases"
          href="https://github.com/webxiaobaiyu-droid/open-doc-preview/releases"
          target="_blank"
          rel="noopener noreferrer"
        >
          项目发布页 <ExternalLinkIcon aria-hidden />
        </a>
      }
    >
      <div className="panel-body">
        <ol className="preferences-steps">
          <li>
            在项目发布页核对目标版本与变更。保留原版本，备份部署配置和 SQLite
            数据库。临时日志请在停服前按需导出。
          </li>
          <li>
            更新至目标版本，保留原环境变量，在仓库根目录按当前部署方式操作。
            <p>
              <strong>源码部署</strong> 停止旧管理进程，运行{' '}
              <code>pnpm install --frozen-lockfile</code> 安装依赖，再用 <code>pnpm run admin</code>{' '}
              启动服务。
            </p>
            <p>
              <strong>Compose 部署</strong> 沿用原项目名和 <code>admin-data</code>{' '}
              卷，执行以下命令重建预览和管理容器。
            </p>
            <code className="preferences-command">
              docker compose -f compose.yaml -f compose.admin.yaml up -d --build --force-recreate
            </code>
          </li>
          <li>重新登录，核对本页的版本与启动时间，并在日志中心确认能接收新记录。</li>
        </ol>
      </div>
    </Panel>
  )
}

export function VersionPage() {
  const { data, error, loading, refresh } = useResource<VersionInfo>('/api/version')
  return (
    <>
      <PageHeader title="版本管理" subtitle="仅显示当前部署的运行信息，不自动检查更新。">
        <RefreshButton onClick={refresh} busy={loading} />
      </PageHeader>
      <div className="stack">
        {error ? (
          <Notice tone="error">{error}</Notice>
        ) : isVersionInfo(data) ? (
          <Environment key={data.startedAt} info={data} />
        ) : (
          <Panel title="运行环境">
            <Empty title={loading ? '正在读取版本信息…' : '未获取完整的版本信息，请刷新重试。'} />
          </Panel>
        )}
        <UpgradeGuide />
      </div>
    </>
  )
}
