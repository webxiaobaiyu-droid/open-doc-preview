import { abortReason } from './errors.js'
import type { Engine } from './model.js'
import type { Format } from './file-limits.js'
import { fallback } from './flow.js'

// 旧部署可能只有部分排版接口，不能仅凭 memory 判断版本。
function isEngine(exports: WebAssembly.Exports): exports is WebAssembly.Exports & Engine {
  return (
    exports.memory instanceof WebAssembly.Memory &&
    Object.keys(fallback()).every(key => typeof exports[key] === 'function')
  )
}

async function loadEngine(lifetime: AbortSignal): Promise<Engine> {
  // 仅实例销毁或下载超时才中断共享请求，兼容没有 AbortSignal.any 的 WebView。
  const download = new AbortController()
  const stop = () => download.abort()
  const timeout = setTimeout(stop, 15_000)
  lifetime.addEventListener('abort', stop, { once: true })
  try {
    lifetime.throwIfAborted()
    const response = await fetch('./layout.wasm', { signal: download.signal })
    if (response.ok) {
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer())
      if (isEngine(instance.exports)) {
        return instance.exports
      }
    }
  } catch {
    // 缺少 WASM、被浏览器禁用或下载失败时仍可本地排版。
  } finally {
    clearTimeout(timeout)
    lifetime.removeEventListener('abort', stop)
  }
  return fallback()
}

// 下载属于实例，等待属于本次打开。迟到的内核只供下一份文件使用。
export function createEngineLoader(lifetime: AbortSignal, waitMs = 500) {
  let shared: Promise<Engine> | undefined
  return function layoutEngine(
    format: Format,
    signal: AbortSignal,
    wait = waitMs,
  ): Engine | Promise<Engine> {
    signal.throwIfAborted()
    if (format === 'xls' || format === 'xlsx' || format === 'pdf' || format === 'md') {
      return fallback()
    }
    shared ??= loadEngine(lifetime)
    const engine = shared
    return new Promise<Engine>((resolve, reject) => {
      const timer = setTimeout(() => finish(fallback()), wait)
      function abort() {
        clearTimeout(timer)
        reject(abortReason(signal))
      }
      function finish(result: Engine) {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        resolve(result)
      }
      signal.addEventListener('abort', abort, { once: true })
      void engine.then(finish, () => finish(fallback()))
    })
  }
}
