import { useState } from 'react'
import { post, useResource } from '../shared/api.js'
import { downloadJson, formatNumber, formatTime } from '../shared/format.js'
import { Button, Empty, Modal, Notice, Panel } from '../shared/ui.js'
import { isConfig, type Config } from './model.js'

interface Version {
  version: number
  createdAt: string
  restoredFrom: number | null
}
interface Snapshot extends Version {
  config: Config
}
interface SavedConfig {
  version: number
  config: Config | null
  history: Version[]
  capacity: number
  temporary: boolean
}
type Dialog = { mode: 'save' } | { mode: 'view' | 'rollback'; version: number }

function VersionDetail({
  version,
  onLoad,
  onRollback,
  canRollback,
}: {
  version: number
  canRollback: boolean
  onLoad: (config: Config, name: string) => void
  onRollback: () => void
}) {
  const { data, loading, error } = useResource<Snapshot>('/api/config?version=' + version)
  const [downloadError, setDownloadError] = useState('')
  const valid = data && isConfig(data.config)
  return (
    <div className="config-dialog">
      {error && <Notice>{error}</Notice>}
      {downloadError && <Notice>{downloadError}</Notice>}
      {data ? (
        <>
          <p className="muted">
            保存于 {formatTime(data.createdAt)} UTC
            {data.restoredFrom !== null && '，回滚自 v' + data.restoredFrom}。
          </p>
          {!valid && <Notice>此版本不符合当前预览器规则，请检查后再编辑。</Notice>}
          <textarea
            readOnly
            aria-label="历史配置 JSON"
            value={JSON.stringify(data.config, null, 2)}
            spellCheck={false}
          />
          <div className="actions">
            <Button disabled={!valid} onClick={() => onLoad(data.config, '服务端 v' + version)}>
              载入草稿
            </Button>
            <Button
              onClick={() => {
                try {
                  downloadJson(data.config, 'config-v' + version + '.json')
                } catch {
                  setDownloadError('无法下载此版本，请检查浏览器下载权限。')
                }
              }}
            >
              下载此版本
            </Button>
            <Button disabled={!valid || !canRollback} onClick={onRollback}>
              回滚到此版本
            </Button>
          </div>
        </>
      ) : loading ? (
        <Empty title="正在读取历史版本…" />
      ) : null}
    </div>
  )
}

export function ConfigHistory({
  config,
  valid,
  onLoad,
}: {
  config: Config
  valid: boolean
  onLoad: (config: Config, source: string) => void
}) {
  const { data, error, loading, refresh } = useResource<SavedConfig>('/api/config')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const hasUser = !!config.watermark && config.watermark.user !== undefined
  const content = JSON.stringify(config, null, 2)
  const tooLarge =
    new TextEncoder().encode(JSON.stringify({ baseVersion: data?.version ?? 0, config }))
      .byteLength > 65536
  const unavailable = loading || !!error || saving
  function open(next: Dialog) {
    setFailure('')
    setDialog(next)
  }
  function load(value: Config, source: string) {
    onLoad(value, source)
    setDialog(null)
  }
  async function persist() {
    if (!data || !dialog || dialog.mode === 'view' || unavailable) {
      return
    }
    const rollback = dialog.mode === 'rollback'
    setSaving(true)
    setFailure('')
    setMessage('')
    try {
      const result = await post<SavedConfig>(rollback ? '/api/config/rollback' : '/api/config', {
        baseVersion: data.version,
        ...(rollback ? { version: dialog.version } : { config }),
      })
      if (result.config) {
        load(result.config, '服务端 v' + result.version)
      }
      setMessage(
        (rollback ? '已回滚并保存为 v' : '已保存为 v') +
          result.version +
          '。可导出后按原部署流程上线。',
      )
      refresh()
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : '无法保存配置，当前草稿已保留。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <Panel
        title="服务端配置与版本历史"
        action={
          <Button
            id="config-history-refresh"
            disabled={loading || saving}
            onClick={() => {
              setMessage('')
              refresh()
            }}
          >
            刷新历史
          </Button>
        }
      >
        <div className="panel-body stack config-history" aria-busy={loading}>
          <p className="muted">
            导入和编辑在当前页面内完成。点击保存并确认后，配置才会写入管理服务的数据库。保存与回滚均生成新版本，部署配置需自行导出上线。
          </p>
          {error && (
            <Notice>
              {error}
              {data && ' 当前仍显示上次读取的版本。'}
            </Notice>
          )}
          {message && <Notice tone="success">{message}</Notice>}
          {data ? (
            <>
              {data.temporary && (
                <Notice tone="info">当前使用临时数据库，保存的配置和历史会在停服后清空。</Notice>
              )}
              <div className="config-status">
                <span id="config-server-version">
                  {data.version ? '当前保存版本 v' + data.version : '尚未保存配置'}
                </span>
                <div className="actions">
                  <Button
                    disabled={unavailable || !data.config || !isConfig(data.config)}
                    onClick={() => data.config && load(data.config, '服务端 v' + data.version)}
                  >
                    载入已保存配置
                  </Button>
                  <Button
                    id="config-save"
                    variant="primary"
                    disabled={unavailable || !valid || hasUser || tooLarge}
                    onClick={() => open({ mode: 'save' })}
                  >
                    保存当前草稿
                  </Button>
                </div>
              </div>
              {hasUser && (
                <Notice tone="info">
                  含 watermark.user 的配置可继续离线导出。请移除用户标识后再保存到共享历史。
                </Notice>
              )}
              {tooLarge && <Notice>配置超过 64 KiB，无法保存到服务端，可继续离线导出。</Notice>}
              <p className="muted config-help">
                保留最近 {formatNumber(data.capacity)} 个版本。列表时间为
                UTC，版本号仅表示管理端保存顺序。
              </p>
              {data.history.length ? (
                <div className="table-scroll">
                  <table className="data-table config-history-table" aria-label="预览配置版本历史">
                    <thead>
                      <tr>
                        <th>版本</th>
                        <th>保存时间（UTC）</th>
                        <th>来源</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.history.map(item => (
                        <tr key={item.version} data-config-version={item.version}>
                          <td>
                            v{item.version}
                            {item.version === data.version ? ' · 当前' : ''}
                          </td>
                          <td>{formatTime(item.createdAt)}</td>
                          <td>
                            {item.restoredFrom !== null
                              ? '回滚自 v' + item.restoredFrom
                              : '保存草稿'}
                          </td>
                          <td>
                            <div className="actions">
                              <Button
                                variant="link"
                                disabled={unavailable}
                                onClick={() => open({ mode: 'view', version: item.version })}
                              >
                                查看版本
                              </Button>
                              {item.version !== data.version && (
                                <Button
                                  variant="link"
                                  disabled={unavailable}
                                  onClick={() => open({ mode: 'rollback', version: item.version })}
                                >
                                  回滚
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty
                  title="暂无已保存版本"
                  description="可以继续离线编辑，也可手动保存当前草稿。"
                />
              )}
            </>
          ) : loading ? (
            <Empty title="正在读取配置历史…" />
          ) : null}
        </div>
      </Panel>
      <Modal
        title={
          dialog?.mode === 'save'
            ? '保存预览配置到服务端'
            : dialog?.mode === 'rollback'
              ? '确认回滚预览配置'
              : '查看配置版本 v' + (dialog?.version ?? '')
        }
        open={dialog !== null}
        onClose={() => {
          if (!saving) {
            setDialog(null)
          }
        }}
      >
        {dialog?.mode === 'view' ? (
          <VersionDetail
            key={dialog.version}
            version={dialog.version}
            canRollback={dialog.version !== data?.version}
            onLoad={load}
            onRollback={() => {
              open({ mode: 'rollback', version: dialog.version })
            }}
          />
        ) : dialog ? (
          <div className="config-dialog">
            <p>
              {dialog.mode === 'save'
                ? '确认后将把下方公开预览配置保存到管理服务，共享给其他管理员。请检查来源、水印等字段，移除密钥和个人信息。'
                : '将以 v' +
                  dialog.version +
                  ' 的内容创建新版本，并替换当前编辑草稿。现有线上配置需按部署流程更新。'}
            </p>
            {dialog.mode === 'save' && (
              <textarea readOnly aria-label="待保存配置 JSON" value={content} spellCheck={false} />
            )}
            <p className="muted">
              基于当前保存版本 {data?.version ? 'v' + data.version : '0（尚无配置）'}{' '}
              提交。已有版本会按保留数量保存。
            </p>
            <div className="actions">
              <Button disabled={saving} onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button
                id="config-confirm"
                variant="primary"
                disabled={unavailable}
                onClick={() => void persist()}
              >
                {saving ? '保存中…' : dialog.mode === 'save' ? '确认保存到服务端' : '确认回滚'}
              </Button>
            </div>
          </div>
        ) : null}
        {failure && <Notice>{failure}</Notice>}
      </Modal>
    </>
  )
}
