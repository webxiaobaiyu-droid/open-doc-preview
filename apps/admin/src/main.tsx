import { createRoot } from 'react-dom/client'
import { useState, useEffect } from 'react'
import { ApiError, expiredEvent, get, post } from './shared/api.js'
import type { Role, LogFilters } from './shared/types.js'
import { Navigation, pages, visiblePages } from './shell/navigation.js'
import { Login } from './shell/login.js'
import { Notice } from './shared/ui.js'
import { SummaryPage } from './summary/index.js'
import { LogsPage } from './logs/index.js'
import { ConfigPage } from './config/index.js'
import { AccessPage } from './access/index.js'
import { PreferencesPage } from './preferences/index.js'
import { loadPreferences, savePreferences, type Preferences } from './preferences/settings.js'

async function session(signal?: AbortSignal) {
  const result = await get<{ authenticated: boolean; role: Role }>('/api/session', signal)
  if (!result.authenticated || !['admin', 'viewer'].includes(result.role)) {
    throw new Error('无法识别当前会话，请刷新后重试。')
  }
  return result.role
}

function Console({ role, onExit }: { role: Role; onExit: () => void }) {
  const [hash, setHash] = useState(location.hash)
  const [collapsed, setCollapsed] = useState(false)
  const [preferences, setPreferences] = useState(loadPreferences)
  const [days, setDays] = useState<number>(preferences.days)
  const [filters, setFilters] = useState<LogFilters>({})
  const [loggingOut, setLoggingOut] = useState(false)
  const [error, setError] = useState('')
  const page = visiblePages(role).find(p => '#/' + p.id === hash) ?? pages[0]
  const mode = page.id
  useEffect(() => {
    // 排障编号和筛选条件只在内存传递，不进入浏览历史或地址栏。
    function route() {
      setHash(location.hash)
      if (location.hash !== '#/logs') {
        setFilters({})
      }
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', route)
    return () => window.removeEventListener('hashchange', route)
  }, [])
  useEffect(() => {
    document.title = page.title + ' · Open Doc Preview'
    if (hash && hash !== '#/' + page.id) {
      history.replaceState(null, '', '#/' + page.id)
    }
  }, [page, hash])
  function onLogs(next: LogFilters) {
    setFilters(next)
    location.hash = '/logs'
  }
  function onChange(next: Preferences) {
    if (next.days !== preferences.days) {
      setDays(next.days)
    }
    setPreferences(next)
    savePreferences(next)
  }
  async function logout() {
    setLoggingOut(true)
    try {
      await post<void>('/api/logout', {})
      history.replaceState(null, '', location.pathname)
      onExit()
    } catch {
      setError('退出失败，请检查管理服务并重新退出。')
      setLoggingOut(false)
    }
  }
  function content() {
    switch (mode) {
      case 'overview':
      case 'analysis':
        return <SummaryPage mode={mode} days={days} onDaysChange={setDays} onLogs={onLogs} />
      case 'logs':
        return (
          <LogsPage filters={filters} refreshSeconds={preferences.refreshSeconds} role={role} />
        )
      case 'config':
        return <ConfigPage />
      case 'users':
      case 'audit':
        return <AccessPage mode={mode} />
      case 'alerts':
      case 'version':
      case 'settings':
        return (
          <PreferencesPage
            mode={mode}
            preferences={preferences}
            onChange={onChange}
            onLogs={onLogs}
          />
        )
    }
  }
  return (
    <div id="console" className={collapsed ? 'layout collapsed' : 'layout'}>
      <Navigation
        page={page}
        role={role}
        preferences={preferences}
        loggingOut={loggingOut}
        onLogout={() => void logout()}
        collapsed={collapsed}
        onCollapse={() => setCollapsed(v => !v)}
      />
      <main className="workspace" key={mode}>
        {error && <Notice>{error}</Notice>}
        {content()}
      </main>
    </div>
  )
}

function App() {
  const [role, setRole] = useState<Role | null>()
  const [message, setMessage] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    function expired() {
      setMessage('会话已失效，请重新登录。')
      setRole(null)
    }
    window.addEventListener(expiredEvent, expired)
    void session(controller.signal).then(setRole, (error: unknown) => {
      if (!controller.signal.aborted) {
        if (!(error instanceof ApiError && error.status === 401)) {
          setMessage('无法读取会话，请检查管理服务。')
        }
        setRole(null)
      }
    })
    return () => {
      controller.abort()
      window.removeEventListener(expiredEvent, expired)
    }
  }, [])
  if (role === undefined) {
    return (
      <div className="loading" role="status">
        正在加载管理控制台…
      </div>
    )
  }
  if (!role) {
    return (
      <Login
        message={message}
        onLogin={async password => {
          await post<void>('/api/login', { password })
          const next = await session()
          setMessage('')
          setRole(next)
        }}
      />
    )
  }
  return <Console role={role} onExit={() => setRole(null)} />
}

const root = document.getElementById('root')
if (root) {
  createRoot(root).render(<App />)
}
