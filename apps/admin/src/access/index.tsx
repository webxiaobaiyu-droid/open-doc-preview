import { AuditPage } from './audit.js'
import { UsersPage } from './users.js'

export function AccessPage({ mode }: { mode: 'users' | 'audit' }) {
  return mode === 'users' ? <UsersPage /> : <AuditPage />
}
