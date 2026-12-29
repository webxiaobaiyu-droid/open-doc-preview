type Issue = { name: string; code: string; message: string }

// 只用本地可公开的文案构造 PreviewError。第三方库或浏览器抛出的异常可保留在 cause 中。
export class PreviewError extends Error {
  readonly code: string

  constructor(message: string, options?: ErrorOptions & { code?: string; name?: string }) {
    super(message, options)
    this.code = options?.code ?? 'INVALID_DOCUMENT'
    this.name = options?.name ?? 'Error'
  }

  // 必须发普通对象。结构化克隆 Error 可能丢失自定义 code，也不应向宿主发送堆栈或 cause。
  toIssue(): Issue {
    return { code: this.code, message: this.message, name: this.name }
  }
}

export function failure(code: string, message: string, name = 'Error') {
  return new PreviewError(message, { code, name })
}

export function documentIssue(error: unknown): Issue {
  return error instanceof PreviewError
    ? error.toIssue()
    : { name: 'Error', code: 'INVALID_DOCUMENT', message: '无法读取文档，请检查文件是否损坏或加密' }
}

export function abortReason(signal: { readonly reason: unknown }): Error {
  const reason: unknown = signal.reason
  return reason instanceof Error || reason instanceof DOMException
    ? reason
    : new DOMException('打开任务已取消', 'AbortError')
}
