import { useEffect, useRef, useState, type FormEvent } from 'react'
import { EyeClosedIcon, EyeOpenIcon, LockClosedIcon } from '@radix-ui/react-icons'
import { Button, Notice } from '../shared/ui.js'
import { Brand } from './navigation.js'
import { Illustration } from './illustration.js'

export function Login({
  message,
  onLogin,
}: {
  message: string
  onLogin: (password: string) => Promise<void>
}) {
  const password = useRef<HTMLInputElement>(null)
  const [visible, setVisible] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(message)
  useEffect(() => {
    document.title = '登录管理控制台 · Open Doc Preview'
  }, [])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!password.current || submitting) {
      return
    }
    setSubmitting(true)
    setError('')
    setVisible(false)
    try {
      await onLogin(password.current.value)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '登录失败，请稍后重试。')
      setSubmitting(false)
      password.current?.select()
    }
  }
  return (
    <main className="login">
      <div className="login-logo">
        <Brand />
      </div>
      <div className="login-wrap">
        <div className="illustration">
          <Illustration />
        </div>
        <form id="loginForm" onSubmit={e => void submit(e)}>
          <h1>登录管理控制台</h1>
          <p className="muted">查看文档预览状态，排查异常与警告</p>
          <label htmlFor="password">登录口令</label>
          <div className="login-field">
            <LockClosedIcon aria-hidden />
            <input
              ref={password}
              type={visible ? 'text' : 'password'}
              id="password"
              name="password"
              placeholder="请输入登录口令"
              autoComplete="current-password"
              required
              maxLength={256}
              autoFocus
            />
            <Button
              variant="icon"
              id="showPassword"
              aria-label={visible ? '隐藏口令' : '显示口令'}
              onClick={() => setVisible(!visible)}
            >
              {visible ? <EyeOpenIcon /> : <EyeClosedIcon />}
            </Button>
          </div>
          {error && <Notice id="loginError">{error}</Notice>}
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? '正在登录…' : '登录'}
          </Button>
          <p className="login-info">口令由部署管理员设置，登录后 8 小时内有效。</p>
        </form>
      </div>
    </main>
  )
}
