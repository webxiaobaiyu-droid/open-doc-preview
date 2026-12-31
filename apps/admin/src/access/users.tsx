import { EyeOpenIcon, PersonIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { post, useResource } from '../shared/api.js'
import { formatNumber, formatTime } from '../shared/format.js'
import type { Role } from '../shared/types.js'
import { Button, Empty, Modal, Notice, PageHeader, Panel, RefreshButton } from '../shared/ui.js'
import { roleLabels, type RoleOverview, type UserOverview } from './model.js'

const revokeScope = { admin: '其他管理员会话', viewer: '全部只读用户会话' }

interface RoleRowProps {
  entry: RoleOverview
  disabled: boolean
  onRevoke: () => void
}

function RoleRow({ entry, disabled, onRevoke }: RoleRowProps) {
  const { role, enabled, sessions } = entry
  const admin = role === 'admin'
  const Icon = admin ? PersonIcon : EyeOpenIcon
  const revocable = admin ? sessions - 1 : sessions
  return (
    <div className="access-role" role="group" aria-label={roleLabels[role]}>
      <div className="access-identity">
        <span className="access-icon">
          <Icon aria-hidden />
        </span>
        <div>
          <div className="access-name">
            <strong>{roleLabels[role]}</strong>
            <span className="access-status" data-enabled={enabled}>
              {enabled ? '已启用' : '未配置'}
            </span>
          </div>
          <p className="muted">
            {admin
              ? '查看和导出诊断日志，管理会话，查看操作审计。'
              : '查看运行概览、异常分析和诊断日志。'}
          </p>
        </div>
      </div>
      <div className="access-session-count">
        <strong>{formatNumber(sessions)}</strong> 个有效会话
      </div>
      <Button
        data-revoke={role}
        aria-haspopup="dialog"
        disabled={disabled || !enabled || revocable <= 0}
        onClick={onRevoke}
      >
        {admin ? '吊销其他会话' : '吊销全部会话'}
      </Button>
    </div>
  )
}

interface RevokeDialogProps {
  role: Role
  onClose: () => void
  onSuccess: () => void
}

function RevokeDialog({ role, onClose, onSuccess }: RevokeDialogProps) {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function confirm() {
    setSubmitting(true)
    setError('')
    try {
      await post<void>('/api/revoke', { role })
      onSuccess()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '吊销失败，请稍后重试。')
      setSubmitting(false)
    }
  }

  return (
    <Modal
      id="revokeDialog"
      title={'吊销' + revokeScope[role] + '？'}
      open
      onClose={() => {
        if (!submitting) {
          onClose()
        }
      }}
    >
      <div className="stack access-confirm">
        <p>受影响的会话将立即失效，需要重新登录。当前管理员会话将保留，登录口令不会改变。</p>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="actions">
          <Button disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={submitting} onClick={() => void confirm()}>
            {submitting ? '正在吊销…' : '确认吊销'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function UsersPage() {
  const { data, loading, error, refresh } = useResource<UserOverview>('/api/users')
  const [target, setTarget] = useState<Role | null>(null)
  const [success, setSuccess] = useState('')

  return (
    <>
      <PageHeader
        title="用户与权限"
        subtitle="管理员和只读用户使用独立口令。登录时，系统根据口令识别角色。"
      >
        <RefreshButton
          busy={loading}
          onClick={() => {
            setSuccess('')
            refresh()
          }}
        />
      </PageHeader>
      <div className="stack access-layout" aria-busy={loading}>
        {success && <Notice tone="success">{success}</Notice>}
        {error && (
          <Notice tone="error">
            {error}
            {data && ' 当前显示上次获取的会话信息。'}
          </Notice>
        )}
        {!data && loading && <Empty title="正在加载会话…" />}
        {data && (
          <Panel title="角色与权限">
            {data.roles.length === 0 ? (
              <Empty title="暂无角色" />
            ) : (
              <div className="panel-body">
                {data.roles.map(entry => (
                  <RoleRow
                    key={entry.role}
                    entry={entry}
                    disabled={loading || !!error}
                    onRevoke={() => {
                      setSuccess('')
                      setTarget(entry.role)
                    }}
                  />
                ))}
              </div>
            )}
          </Panel>
        )}
        <Panel title="登录与会话">
          <dl className="panel-body access-details">
            {data && (
              <div>
                <dt>当前会话</dt>
                <dd>
                  管理员，<time dateTime={data.expiresAt}>{formatTime(data.expiresAt)} UTC</time>{' '}
                  到期。
                </dd>
              </div>
            )}
            <div>
              <dt>登录凭据</dt>
              <dd>口令在部署时配置。管理员口令必填，设置独立的只读口令后即可启用只读用户。</dd>
            </div>
            <div>
              <dt>会话期限</dt>
              <dd>登录后 8 小时到期，刷新页面不会续期。重启管理服务后，所有会话都会失效。</dd>
            </div>
          </dl>
        </Panel>
      </div>
      {target && (
        <RevokeDialog
          role={target}
          onClose={() => setTarget(null)}
          onSuccess={() => {
            setSuccess('已吊销' + revokeScope[target] + '。')
            setTarget(null)
            refresh()
          }}
        />
      )}
    </>
  )
}
