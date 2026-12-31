import type { Role } from '../shared/types.js'

export const roleLabels: Record<Role | 'anonymous', string> = {
  admin: '管理员',
  viewer: '只读用户',
  anonymous: '未登录',
}

export interface RoleOverview {
  role: Role
  enabled: boolean
  sessions: number
}

export interface UserOverview {
  expiresAt: string
  roles: RoleOverview[]
}

export const actionLabels = {
  login: '登录成功',
  logout: '退出登录',
  login_failed: '登录失败',
  export: '导出日志',
  revoke_admin: '吊销其他管理员会话',
  revoke_viewer: '吊销只读用户会话',
  alerts_save: '保存服务端告警规则',
  config_save: '保存预览配置',
  config_rollback: '回滚预览配置',
}

export interface AuditResult {
  total: number
  page: number
  pageSize: number
  items: {
    occurredAt: string
    role: keyof typeof roleLabels
    action: keyof typeof actionLabels
  }[]
}
