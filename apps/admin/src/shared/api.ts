import { useEffect, useRef, useState } from 'react'

export const expiredEvent = 'odp-session-expired'
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

function message(path: string, status: number) {
  if (status === 401) {
    return path === '/api/login' ? '口令不正确，请重新输入。' : '会话已失效，请重新登录。'
  }
  if (status === 429) {
    return '登录尝试过于频繁，请稍后再试。'
  }
  if (status === 403) {
    return '当前会话无权执行此操作，请重新登录或联系管理员。'
  }
  if (status === 400) {
    return '参数无效，请检查输入内容。'
  }
  if (status === 409) {
    return '其他管理员已更新内容。请刷新服务端数据，核对后再保存，当前草稿已保留。'
  }
  if (status === 404) {
    return '记录不存在或已超出保留范围，请刷新后重试。'
  }
  if (status === 413) {
    return '内容超过服务端大小限制，请精简后重试。'
  }
  return '请求失败，请稍后重试。'
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store', mode: 'same-origin' }).catch(
    (cause: unknown) => {
      if (init.signal?.aborted) {
        throw cause
      }
      throw new Error('无法连接管理服务，请检查网络后重试。')
    },
  )
  if (!response.ok) {
    if (
      response.status === 401 &&
      path !== '/api/login' &&
      path !== '/api/session' &&
      !init.signal?.aborted
    ) {
      window.dispatchEvent(new Event(expiredEvent))
    }
    throw new ApiError(response.status, message(path, response.status))
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T)
}

export function get<T>(path: string, signal?: AbortSignal) {
  return request<T>(path, { signal: signal ?? null })
}
export function post<T>(path: string, value: unknown) {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
}

interface Resource<T> {
  path: string
  loading: boolean
  error: string
  data: T | null
}

function pending<T>(path: string): Resource<T> {
  return { path, loading: true, error: '', data: null }
}

// 换筛选条件立即隐藏旧结果，同一路径手动刷新时保留数据。调整轮询间隔不会额外发起请求。
export function useResource<T>(path: string, intervalMs?: number) {
  const [state, setState] = useState(() => pending<T>(path))
  const [revision, setRevision] = useState(0)
  const busy = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    busy.current = true
    setState(prev => (prev.path === path ? { ...prev, loading: true } : pending<T>(path)))
    void get<T>(path, signal)
      .then(
        data => {
          if (!signal.aborted) {
            setState({ path, data, loading: false, error: '' })
          }
        },
        (cause: unknown) => {
          if (!signal.aborted) {
            const error =
              cause instanceof ApiError ? cause.message : '无法加载数据，请检查网络后重试。'
            setState(prev => ({ ...prev, loading: false, error }))
          }
        },
      )
      .finally(() => {
        if (!signal.aborted) {
          busy.current = false
        }
      })
    return () => controller.abort()
  }, [path, revision])
  useEffect(() => {
    if (!intervalMs) {
      return
    }
    function tick() {
      if (!document.hidden && !busy.current) {
        setRevision(n => n + 1)
      }
    }
    const timer = window.setInterval(tick, intervalMs)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [path, intervalMs])
  return {
    ...(state.path === path ? state : pending<T>(path)),
    refresh: () => setRevision(n => n + 1),
  }
}
