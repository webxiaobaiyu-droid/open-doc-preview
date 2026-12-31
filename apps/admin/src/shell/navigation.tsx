import { useEffect, useState, useSyncExternalStore } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  ActivityLogIcon,
  BarChartIcon,
  BellIcon,
  ChevronRightIcon,
  Cross2Icon,
  CubeIcon,
  DashboardIcon,
  DoubleArrowLeftIcon,
  DoubleArrowRightIcon,
  ExitIcon,
  FileTextIcon,
  GearIcon,
  HamburgerMenuIcon,
  MagnifyingGlassIcon,
  MixerHorizontalIcon,
  PersonIcon,
  GroupIcon,
} from '@radix-ui/react-icons'
import { Button, Modal } from '../shared/ui.js'
import type { Role } from '../shared/types.js'
import { roleLabels } from '../access/model.js'
import { AlertBell } from '../preferences/alerts.js'
import type { Preferences } from '../preferences/settings.js'

export const pages = [
  { id: 'overview', title: '运行概览', group: '监控分析', icon: DashboardIcon },
  { id: 'analysis', title: '异常分析', group: '监控分析', icon: BarChartIcon },
  { id: 'logs', title: '日志中心', group: '监控分析', icon: FileTextIcon },
  { id: 'alerts', title: '告警管理', group: '监控分析', icon: BellIcon },
  { id: 'config', title: '预览配置', group: '应用管理', icon: MixerHorizontalIcon },
  { id: 'version', title: '版本管理', group: '应用管理', icon: CubeIcon },
  { id: 'users', title: '用户与权限', group: '系统管理', icon: GroupIcon },
  { id: 'audit', title: '操作审计', group: '系统管理', icon: ActivityLogIcon },
  { id: 'settings', title: '系统设置', group: '系统管理', icon: GearIcon },
] as const
export type Page = (typeof pages)[number]
const mobile = window.matchMedia('(max-width: 800px)')
function subscribe(fn: () => void) {
  mobile.addEventListener('change', fn)
  return () => mobile.removeEventListener('change', fn)
}

export function visiblePages(role: Role) {
  return pages.filter(p => role === 'admin' || ['overview', 'analysis', 'logs'].includes(p.id))
}

interface NavigationProps {
  role: Role
  page: Page
  preferences: Preferences
  collapsed: boolean
  onCollapse: () => void
  loggingOut: boolean
  onLogout: () => void
}

export function Brand() {
  return (
    <a className="brand" href="#/overview" aria-label="Open Doc Preview 首页">
      <img src="/mark.svg" alt="" width="32" height="32" />
      <strong>Open Doc Preview</strong>
    </a>
  )
}

function Jump({ items, close }: { items: Page[]; close: () => void }) {
  const [search, setSearch] = useState('')
  const [cursor, setCursor] = useState(0)
  const choices = items.filter(p =>
    (p.title + p.group + p.id).includes(search.trim().toLowerCase()),
  )
  return (
    <Modal title="跳转页面" open onClose={close} id="jumpDialog">
      <input
        aria-label="搜索页面"
        type="search"
        value={search}
        autoComplete="off"
        placeholder="输入页面名称，如日志中心"
        onChange={event => {
          setSearch(event.target.value)
          setCursor(0)
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || !choices.length) {
            return
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const index =
              (cursor + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
            setCursor(index)
            document.getElementById('choice-' + index)?.scrollIntoView({ block: 'nearest' })
          }
          if (event.key === 'Enter' && choices[cursor]) {
            location.hash = '/' + choices[cursor].id
            close()
          }
        }}
      />
      <div className="jump-items">
        {choices.map(({ id, icon: Icon, title, group }, i) => (
          <a
            id={'choice-' + i}
            key={id}
            className={cursor === i ? 'highlight' : ''}
            onClick={close}
            href={'#/' + id}
          >
            <Icon aria-hidden />
            {title}
            <small>{group}</small>
          </a>
        ))}
        {!choices.length && <p className="muted">没有匹配的页面</p>}
      </div>
    </Modal>
  )
}

export function Navigation({
  page,
  role,
  preferences,
  collapsed,
  onCollapse,
  loggingOut,
  onLogout,
}: NavigationProps) {
  const compact = useSyncExternalStore(subscribe, () => mobile.matches)
  const [drawer, setDrawer] = useState(false)
  const [jump, setJump] = useState(false)
  const items = visiblePages(role)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('[role=dialog]')
      ) {
        e.preventDefault()
        setJump(true)
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useEffect(() => {
    setDrawer(false)
    setJump(false)
  }, [page, compact])
  const sidebar = (
    <>
      <div className="brand-row" onClick={() => setDrawer(false)}>
        <Brand />
        {compact && (
          <Dialog.Close className="btn btn-icon" aria-label="关闭菜单">
            <Cross2Icon />
          </Dialog.Close>
        )}
      </div>
      <nav aria-label="主导航">
        {Array.from(new Set(items.map(item => item.group))).map(group => (
          <div key={group} className="nav-group">
            <div className="nav-caption">{group}</div>
            {items
              .filter(p => p.group === group)
              .map(({ id, title, icon: Icon }) => (
                <a
                  href={'#/' + id}
                  id={id}
                  key={id}
                  onClick={() => setDrawer(false)}
                  title={collapsed ? title : undefined}
                  aria-label={title}
                  aria-current={page.id === id ? 'page' : undefined}
                >
                  <Icon aria-hidden />
                  <span>{title}</span>
                </a>
              ))}
          </div>
        ))}
      </nav>
      {!compact && (
        <button
          className="collapse"
          onClick={onCollapse}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
        >
          {collapsed ? (
            <DoubleArrowRightIcon />
          ) : (
            <>
              <DoubleArrowLeftIcon />
              <span>收起侧栏</span>
            </>
          )}
        </button>
      )}
    </>
  )
  return (
    <>
      {!compact && <aside className="sidebar">{sidebar}</aside>}
      <header className="topbar">
        {compact ? (
          <Dialog.Root open={drawer} onOpenChange={setDrawer}>
            <Dialog.Trigger id="menuToggle" className="btn btn-icon" aria-label="打开菜单">
              <HamburgerMenuIcon />
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="overlay" />
              <Dialog.Content className="sidebar drawer" aria-describedby={undefined}>
                <Dialog.Title className="sr-only">导航菜单</Dialog.Title>
                {sidebar}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        ) : null}
        {compact ? (
          <div className="compact-brand">
            <img src="/mark.svg" alt="" width="26" height="26" />
            管理控制台
          </div>
        ) : (
          <div className="breadcrumbs">
            <span>{page.group}</span>
            <ChevronRightIcon aria-hidden />
            {page.title}
          </div>
        )}
        <div className="bar-actions">
          <button
            className="jump-open"
            aria-label="搜索页面"
            title="搜索页面"
            onClick={() => setJump(true)}
          >
            <MagnifyingGlassIcon />
            <span>搜索页面</span>
            <kbd>{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          {role === 'admin' && (
            <AlertBell preferences={preferences} active={page.id === 'alerts'} />
          )}
          <span className="user-label">
            <span className="avatar">
              <PersonIcon />
            </span>
            <span>{roleLabels[role]}</span>
          </span>
          <Button
            id="logout"
            variant="icon"
            title="退出登录"
            aria-label="退出登录"
            onClick={onLogout}
            disabled={loggingOut}
          >
            <ExitIcon />
          </Button>
        </div>
      </header>
      {jump && <Jump items={items} close={() => setJump(false)} />}
    </>
  )
}
