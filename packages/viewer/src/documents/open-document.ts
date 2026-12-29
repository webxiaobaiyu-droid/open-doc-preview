import { PreviewError, failure, documentIssue, abortReason } from '@open-doc-preview/core/errors'
import type { Settings } from '../config/config.js'
import type { Limits } from '@open-doc-preview/core/file-limits'
import type { Mark, Page } from '@open-doc-preview/core/model'
import type { WireSource, Notice } from '@open-doc-preview/sdk/protocol'
import type { OpenOptions } from '@open-doc-preview/sdk'
import { formatOf, readSource, sourceName } from './formats.js'
import { prepare, type Prepared } from './prepare.js'
import { createProgress } from './loading.js'
import { demos } from '../ui/demos.js'
import { byId } from '../ui/dom.js'
import { createFileTabs } from '../features/tabs/file-tabs.js'

interface OpenHost {
  close(this: void): void
  pause(paused: boolean): void
  show(
    document: Prepared,
    name: string,
    demo: string | undefined,
    publicOnly: boolean,
    documentId?: string,
    localKey?: string,
    reviewFile?: Blob,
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
    options?: OpenOptions
    layoutSliceMs?: number | undefined
    first?: (page: Page) => void
    mark?: Mark | undefined
    onRead?: () => void
  },
) {
  const { path = '', options = {}, layoutSliceMs, first = () => {}, mark, onRead } = request
  const { extension, load } = formatOf(
    name,
    !file || typeof file === 'string' ? 0 : 'size' in file ? file.size : file.byteLength,
    limits,
  )
  const [data, parse] = await Promise.all([
    readSource(file, path, signal, options, extension, limits),
    waitForModule(load(), signal),
  ])
  signal.throwIfAborted()
  onRead?.()
  mark?.('read')
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (extension.endsWith('x')) {
    await validatePackage(bytes, signal)
  }
  signal.throwIfAborted()
  // 下载和 FileReader 产生独占缓冲区。直接传入的字节归调用方所有。
  const ownsBytes = file === null || typeof file === 'string' || file instanceof Blob
  // 仅内置示例需要留一份快照。PDF 解析可能转移原缓冲区。
  const snapshot = file == null && data instanceof ArrayBuffer ? new Blob([data]) : undefined
  const doc = await parse(bytes, mark, signal, ownsBytes)
  const prepared = await prepare(doc, extension, signal, first, mark, limits, layoutSliceMs)
  return { prepared, snapshot }
}

export function createOpener(
  host: OpenHost,
  lifetime: AbortSignal,
  settings: Settings,
  standalone: boolean,
) {
  const progress = createProgress(cancel, lifetime)
  let active: AbortController | undefined
  function cancel() {
    active?.abort()
    active = undefined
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
  ) {
    if (lifetime.aborted) {
      return
    }
    active?.abort()
    const task = new AbortController()
    active = task
    const { signal } = task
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
      progress.start(name)
      const opened = await readDocument(file, name, signal, limits, {
        path,
        options,
        layoutSliceMs,
        first: progress.first,
        mark,
        onRead: () => clearTimeout(timeout),
      })
      candidate = opened.prepared
      signal.throwIfAborted()
      // 提交前候选文档归本任务所有。提交后由视图在下次切换或销毁时释放。
      const result = candidate.result
      // 独立页只在当前标签页内匹配重新选择的文件，不持久保存文件或路径。
      const local = standalone && file instanceof File && !options.documentId ? file : undefined
      host.show(
        candidate,
        name,
        file == null ? demo : undefined,
        publicOnly,
        options.documentId,
        local && tabs.key(local),
        local ?? opened.snapshot,
      )
      candidate = undefined
      tabs.select(local)
      mark?.('paint')
      if (active !== task) {
        return
      }
      host.notify({ type: 'loaded', detail: result })
      return result
    } catch (error) {
      if (active !== task) {
        return
      }
      const timedOut = signal.aborted && abortReason(signal).name === 'TimeoutError'
      task.abort()
      const issue = timedOut
        ? failure('TIMEOUT', '打开文档超时', 'TimeoutError').toIssue()
        : documentIssue(error)
      alert.textContent = issue.message
      alert.hidden = false
      host.notify({ type: 'error', detail: issue })
      return { error: issue }
    } finally {
      clearTimeout(timeout)
      candidate?.destroy()
      if (active === task) {
        active = undefined
        host.pause(false)
        progress.finish()
      }
    }
  }
  function openFiles(files: FileList) {
    if (!files.length) {
      return
    }
    if (picker.multiple && (files.length > 1 || tabs.size)) {
      tabs.add(files)
    } else {
      void openDocument(files[0]!)
    }
  }
  return { openDocument, openFiles, cancel }
}
export type Opener = ReturnType<typeof createOpener>
