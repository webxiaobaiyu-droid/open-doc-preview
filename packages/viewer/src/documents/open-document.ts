import { PreviewError, failure, documentIssue, abortReason } from '@open-doc-preview/core/errors'
import type { Settings } from '../config/config.js'
import type { Format, Limits } from '@open-doc-preview/core/file-limits'
import type { Mark } from '@open-doc-preview/core/model'
import type { WireSource, Notice } from '@open-doc-preview/sdk/protocol'
import type { OpenOptions } from '@open-doc-preview/sdk'
import { formatOf, readSource, sourceName } from './formats.js'
import type { Prepared } from './prepare.js'
import { createParsedCache } from './parsed-cache.js'
import { createProgress, type FirstPage } from './loading.js'
import { demos } from '../ui/demos.js'
import { byId } from '../ui/dom.js'
import { createFileTabs } from '../features/tabs/file-tabs.js'
import { startDiagnostics } from '../features/diagnostics/diagnostics.js'
import {
  beginLocalFile,
  prepareLocalFile,
  cachedFile,
  localSettings,
  hasStorageScope,
  fileGeneration,
} from '../features/storage/local-settings.js'

import { resetDiagnosticId, showDiagnosticButton } from '../features/diagnostics/report.js'
import { parseKey, readingKey } from '../features/storage/reading-history.js'

interface OpenHost {
  close(this: void): void
  pause(paused: boolean): void
  preload(extension: Format): Promise<void>
  show(
    document: Prepared,
    name: string,
    demo: string | undefined,
    publicOnly: boolean,
    documentId?: string,
    localKey?: string,
    reviewFile?: Blob,
    localVersion?: string,
    historyName?: string,
  ): void
  notify(event: Notice): void
}

// 动态 import 无法撤销。只中止对该模块的等待，让 Promise.all 及时释放已读入的文件。
async function waitForModule<T extends Promise<unknown>>(work: T, signal: AbortSignal) {
  let abort: () => void
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(abortReason(signal))
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([work, cancelled])
  } finally {
    signal.removeEventListener('abort', abort!)
  }
}

async function validatePackage(bytes: Uint8Array, signal: AbortSignal) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return
  }
  // 设置打开密码的 OOXML 文件可能包装在 OLE 容器中。
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    signal.throwIfAborted()
    const { openCfb } = await waitForModule(import('@open-doc-preview/core/cfb'), signal)
    openCfb(bytes)
  }
  throw new PreviewError('文件内容与扩展名不符，或文件已损坏')
}

// 对比与正常打开共用格式校验、读取和排版。只由正常打开提交视图和宿主事件。
export async function readDocument(
  file: WireSource | null,
  name: string,
  signal: AbortSignal,
  limits: Limits,
  request: {
    path?: string
    local?: File | undefined
    options?: OpenOptions
    layoutSliceMs?: number | undefined
    first?: FirstPage | undefined
    mark?: Mark | undefined
    progress?: ReturnType<typeof createProgress>
    onRead?: () => void
    reuse?: ReturnType<typeof createParsedCache>
    preload?: ((extension: Format) => Promise<void>) | undefined
  },
) {
  const { path = '', options = {}, layoutSliceMs, mark: notify, onRead, progress } = request
  const mark: Mark = stage => {
    if (!signal.aborted) {
      progress?.stage(stage)
    }
    notify?.(stage)
  }
  const first: FirstPage = request.first ?? (() => {})
  const { extension, load } = formatOf(
    name,
    !file || typeof file === 'string' ? 0 : 'size' in file ? file.size : file.byteLength,
    limits,
  )
  const modules = request.preload ? request.preload(extension) : Promise.resolve()
  const [data, parse, prepareModule] = await Promise.all([
    readSource(file, path, signal, options, extension, limits, (loaded, total) => {
      if (!signal.aborted) {
        progress?.bytes(loaded, total)
      }
    }).then(data => {
      if (!signal.aborted) {
        progress?.readDone()
      }
      return data
    }),
    waitForModule(load(), signal),
    waitForModule(import('./prepare.js'), signal),
    waitForModule(modules, signal),
  ])
  signal.throwIfAborted()
  onRead?.()
  mark('read')
  signal.throwIfAborted()
  // 同步解析会占用主线程，先让浏览器绘制阶段切换。
  if (progress && (progress.visible() || data.byteLength >= 1024 * 1024) && !document.hidden) {
    progress.show()
    await new Promise<void>(resolve => {
      const fallback = setTimeout(resolve, 80)
      requestAnimationFrame(() => {
        clearTimeout(fallback)
        setTimeout(resolve, 0)
      })
    })
    signal.throwIfAborted()
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (extension.endsWith('x')) {
    await validatePackage(bytes, signal)
  }
  signal.throwIfAborted()
  // PDF 解析可能转移缓冲区，先用本次读取的字节核对独立页本地文件版本。
  const { local } = request
  const localVersion =
    local && !options.documentId ? await prepareLocalFile(local, bytes) : undefined
  signal.throwIfAborted()
  // 下载和 FileReader 产生独占缓冲区。直接传入的字节归调用方所有。
  const ownsBytes = file === null || typeof file === 'string' || file instanceof Blob
  // 仅内置示例需要留一份快照。PDF 解析可能转移原缓冲区。
  const snapshot = file == null && data instanceof ArrayBuffer ? new Blob([data]) : undefined
  const reuse =
    local && request.reuse
      ? await request.reuse(local, bytes, localVersion, extension, limits)
      : undefined
  signal.throwIfAborted()
  const cached = reuse?.get(mark)
  if (cached) {
    return { prepared: cached, snapshot, localVersion, reuse }
  }
  const doc = await parse(bytes, mark, signal, ownsBytes, {
    layoutSliceMs,
    first: request.first,
    onPage: (count, total) => {
      if (!signal.aborted) {
        progress?.page(count, total)
      }
    },
  })
  const prepared = await prepareModule.prepare(
    doc,
    extension,
    signal,
    first,
    mark,
    limits,
    layoutSliceMs,
    fraction => {
      if (!signal.aborted) {
        progress?.layout(fraction)
      }
    },
  )
  return { prepared, snapshot, localVersion, reuse }
}

export function createOpener(
  host: OpenHost,
  lifetime: AbortSignal,
  settings: Settings,
  standalone: boolean,
) {
  const progress = createProgress(cancel, lifetime)
  const reuse = createParsedCache(lifetime)
  let abortActive: (() => void) | undefined
  let sequence = 0
  function cancel() {
    sequence++
    abortActive?.()
    abortActive = undefined
    host.pause(false)
    progress.finish()
  }
  lifetime.addEventListener('abort', cancel, { once: true })
  const tabs = createFileTabs(settings, lifetime, openDocument, cancel, host.close)
  const picker = byId('file', 'input')
  picker.multiple = standalone && settings.display.toolbar !== false
  if (picker.multiple) {
    byId('open').title = '可同时选择多个文件，分标签阅读'
  }

  async function openDocument(
    file: WireSource | null,
    demo = 'text',
    mark?: Mark,
    options: OpenOptions = {},
    publicOnly = false,
    cachedGeneration?: number,
  ) {
    if (lifetime.aborted) {
      return
    }
    sequence++
    abortActive?.()
    const task = new AbortController()
    const { signal } = task
    const diagnostics = startDiagnostics(detail => host.notify({ type: 'log', detail }))
    // 用户取消与替换文档共用此入口。超时和读取异常走下方失败流程。
    function abort() {
      task.abort()
      diagnostics?.cancel()
    }
    abortActive = abort
    const { layoutSliceMs } = settings.display
    const duration = options.timeout ?? settings.display.timeout ?? 0
    const timeout =
      duration > 0
        ? setTimeout(() => task.abort(new DOMException('打开文档超时', 'TimeoutError')), duration)
        : undefined
    host.pause(true)
    const alert = byId('error')
    alert.hidden = true
    let candidate: Prepared | undefined
    try {
      const limits = settings.limits(options.limits)
      const source =
        file == null
          ? Object.hasOwn(demos, demo) && demos[demo]
          : { name: sourceName(file, options, publicOnly, settings.files), path: '' }
      if (!source) {
        throw failure('INVALID_ARGUMENT', '未找到示例文档')
      }
      const { name, path } = source
      let local: File | undefined
      if (hasStorageScope() && file instanceof File) {
        local =
          file.name === name
            ? file
            : new File([file], name, { type: file.type, lastModified: file.lastModified })
      } else if (file && typeof file !== 'string' && options.documentId && localSettings().files) {
        // 仅为明确请求缓存、有版本的本地二进制输入构造文件，远程响应不走此路径。
        const size = 'size' in file ? file.size : file.byteLength
        formatOf(name, size, limits)
        const part = ArrayBuffer.isView(file)
          ? new Uint8Array(file.buffer, file.byteOffset, file.byteLength).slice()
          : file
        local = new File([part], name)
      }
      if (local) {
        beginLocalFile(local)
      }
      progress.start(name, file == null || typeof file === 'string')
      const opened = await readDocument(file, name, signal, limits, {
        path,
        local,
        options,
        layoutSliceMs,
        progress,
        first: progress.first,
        mark(stage) {
          if (!signal.aborted) {
            diagnostics?.mark(stage)
          }
          mark?.(stage)
        },
        onRead: () => clearTimeout(timeout),
        reuse,
        preload(extension) {
          diagnostics?.setFormat(extension)
          return host.preload(extension)
        },
      })
      candidate = opened.prepared
      signal.throwIfAborted()
      if (
        cachedGeneration !== undefined &&
        (cachedGeneration !== fileGeneration() || !localSettings().files)
      ) {
        abort()
        return
      }
      // 提交前候选文档归本任务所有。提交后由视图在下次切换或销毁时释放。
      const result = candidate.result
      host.show(
        candidate,
        name,
        file == null ? demo : undefined,
        publicOnly,
        options.documentId,
        standalone && local && !options.documentId
          ? opened.localVersion
            ? readingKey(result.format, opened.localVersion)
            : tabs.key(local)
          : undefined,
        local ?? opened.snapshot,
        opened.localVersion,
        typeof file === 'string' && !options.fileName ? '文档.' + result.format : name,
      )
      candidate = undefined
      opened.reuse?.save(opened.prepared)
      tabs.select(local)
      if (abortActive === abort) {
        progress.stage('paint')
      }
      mark?.('paint')
      if (abortActive !== abort) {
        return
      }
      diagnostics?.mark('paint')
      diagnostics?.warnings(result.warnings.length)
      host.notify({ type: 'loaded', detail: result })
      return result
    } catch (error) {
      if (abortActive !== abort) {
        return
      }
      const timedOut = signal.aborted && abortReason(signal).name === 'TimeoutError'
      task.abort()
      const issue = timedOut
        ? failure('TIMEOUT', '打开文档超时', 'TimeoutError').toIssue()
        : documentIssue(error)
      diagnostics?.fail(issue.code)
      showDiagnosticButton(diagnostics?.traceId)
      byId('errorTitle').textContent = progress.failureTitle()
      alert.textContent = issue.message
      alert.hidden = false
      host.notify({ type: 'error', detail: issue })
      return { error: issue }
    } finally {
      clearTimeout(timeout)
      candidate?.destroy()
      if (abortActive === abort) {
        abortActive = undefined
        host.pause(false)
        progress.finish()
      }
    }
  }
  function openFiles(files: FileList | readonly File[]) {
    if (!files.length) {
      return
    }
    if (picker.multiple && (files.length > 1 || tabs.size)) {
      tabs.add(files)
    } else {
      void openDocument(files[0]!)
    }
  }
  async function openCachedFile(key: string) {
    resetDiagnosticId()
    byId('error').hidden = true
    const version = parseKey(key)
    if (!localSettings().files || !version) {
      throw failure('INVALID_ARGUMENT', '无效的缓存记录或未启用原件缓存')
    }
    cancel()
    const request = sequence
    const generation = fileGeneration()
    const stale = () =>
      request !== sequence ||
      generation !== fileGeneration() ||
      !localSettings().files ||
      lifetime.aborted
    const file = await cachedFile(key).catch(() => {
      if (!stale()) {
        throw failure('STORAGE_ERROR', '无法读取原件缓存')
      }
      return undefined
    })
    if (stale()) {
      return
    }
    if (!file || formatOf(file.name, file.size, settings.limits()).extension !== version.format) {
      throw failure('CACHE_MISS', '缓存原件已过期或不存在')
    }
    return openDocument(
      file,
      'text',
      undefined,
      { documentId: version.documentId },
      false,
      generation,
    )
  }
  return { openDocument, openFiles, openCachedFile, cancel, ready: () => progress.ready() }
}
export type Opener = ReturnType<typeof createOpener>
