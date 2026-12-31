import type { ButtonHTMLAttributes, ReactNode } from 'react'
import * as Switch from '@radix-ui/react-switch'
import * as Dialog from '@radix-ui/react-dialog'
import {
  CheckCircledIcon,
  Cross2Icon,
  ExclamationTriangleIcon,
  InfoCircledIcon,
  ReloadIcon,
} from '@radix-ui/react-icons'

interface PanelProps {
  title: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}
export function Panel({ title, action, children, className = '' }: PanelProps) {
  return (
    <section className={'panel ' + className}>
      <div className="panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
export function PageHeader({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="page-head">
      <div>
        <h1 id="heading">{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  )
}
export function Empty({ title, description }: { title: string; description?: string }) {
  return (
    <div className="empty" role="status">
      <svg viewBox="0 0 94 66" width="86" height="60" fill="none" aria-hidden>
        <ellipse cx="46" cy="57" rx="43" ry="7" fill="#f3f6fa" />
        <path d="M14 37 24 21h45l11 16v18H14z" fill="#e7edf5" stroke="#c2cedd" />
        <rect x="27" y="8" width="39" height="40" rx="3" fill="#fff" stroke="#c2cedd" />
        <path d="M35 17h21m-21 6h15" stroke="#d3deeb" strokeWidth="3" strokeLinecap="round" />
        <path d="M14 37h20l5 7h16l5-7h20v16q0 3-3 3H17q-3 0-3-3z" fill="#f6f9ff" stroke="#c2cedd" />
        <path
          d="m76 16 6-3m-9-4 3-6m2 20 7 2"
          stroke="#a1caff"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <div>{title}</div>
      {description && <p>{description}</p>}
    </div>
  )
}
interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'link' | 'icon' | 'default'
}
export function Button({
  variant = 'default',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return <button className={'btn btn-' + variant + ' ' + className} type={type} {...props} />
}
export function RefreshButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button id="refresh" onClick={onClick} disabled={busy} aria-busy={busy}>
      <ReloadIcon aria-hidden />
      刷新
    </Button>
  )
}
interface ToggleProps {
  id?: string
  checked: boolean
  onChange: (value: boolean) => void
  label: string
  disabled?: boolean
}
export function Toggle({ id, checked, onChange, label, disabled = false }: ToggleProps) {
  return (
    <label className="toggle">
      <Switch.Root
        id={id}
        className="switch"
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={label}
      >
        <Switch.Thumb className="thumb" />
      </Switch.Root>
      {label}
    </label>
  )
}
interface ModalProps {
  id?: string
  title: string
  open: boolean
  onClose: () => void
  children: ReactNode
}
export function Modal({ id, title, open, onClose, children }: ModalProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={next => {
        if (!next) {
          onClose()
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="overlay" />
        <Dialog.Content className="modal" id={id} aria-describedby={undefined}>
          <div className="modal-head">
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="btn btn-icon" id="closeDetail" aria-label="关闭">
              <Cross2Icon />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
const icons = { error: ExclamationTriangleIcon, success: CheckCircledIcon, info: InfoCircledIcon }
export function Notice({
  children,
  tone = 'error',
  id,
}: {
  children: ReactNode
  tone?: keyof typeof icons
  id?: string
}) {
  const Icon = icons[tone]
  return (
    <div id={id} role={tone === 'error' ? 'alert' : 'status'} className={'notice notice-' + tone}>
      <Icon aria-hidden />
      <div>{children}</div>
    </div>
  )
}
