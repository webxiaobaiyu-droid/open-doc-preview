import type { Format, Limits } from '@open-doc-preview/core/file-limits'
import type { Mark } from '@open-doc-preview/core/model'
import type { PreviewResult } from '@open-doc-preview/sdk'
import {
  fileGeneration,
  fileVersion,
  canCacheFile,
  onFileInvalidated,
} from '../features/storage/local-settings.js'
import type { Content, Prepared } from './prepare.js'

// 只保留纯数据模型的弱引用。重新打开仍从原件读取字节，不能以文件名或宿主版本号代替内容核对。
interface Entry {
  content: WeakRef<Content>
  result: PreviewResult
}

function copyResult(result: PreviewResult): PreviewResult {
  const warnings = [...result.warnings]
  return result.sheets
    ? { ...result, warnings, sheets: [...result.sheets] }
    : { ...result, warnings }
}

export function createParsedCache(lifetime: AbortSignal) {
  const entries = new Map<string, Entry>()
  let fontRevision = 0
  document.fonts.addEventListener('loadingdone', () => fontRevision++, { signal: lifetime })
  const fonts = new WeakMap<FontFace, number>()
  let nextFont = 0
  function fontState() {
    // 动态增删已加载字体不触发 loadingdone，也可能改变分页。
    return [
      fontRevision,
      ...Array.from(document.fonts, font => {
        if (!fonts.has(font)) {
          fonts.set(font, ++nextFont)
        }
        return [fonts.get(font), font.status, font.family, font.style, font.weight, font.stretch]
      }),
    ]
  }
  onFileInvalidated(() => entries.clear(), lifetime)
  lifetime.addEventListener('abort', () => entries.clear(), { once: true })

  return async function prepareReuse(
    file: File,
    bytes: Uint8Array,
    version: string | undefined,
    format: Format,
    limits: Limits,
  ) {
    if (
      typeof WeakRef === 'undefined' ||
      !['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'csv'].includes(format) ||
      !canCacheFile(file)
    ) {
      return
    }
    const generation = fileGeneration()
    const digest = version ?? (await fileVersion(file, bytes).catch(() => undefined))
    if (!digest || lifetime.aborted || generation !== fileGeneration()) {
      return
    }
    const paged = format !== 'csv' && format !== 'xls' && format !== 'xlsx'
    const key = JSON.stringify([generation, format, digest, limits, paged && fontState()])
    return {
      get(mark: Mark): Prepared | undefined {
        const entry = entries.get(key)
        const content = entry?.content.deref()
        if (!entry || !content) {
          return
        }
        mark('parse')
        mark('layout')
        mark('decode')
        return { content, result: copyResult(entry.result), destroy() {} }
      },
      save({ content, pictures, result }: Prepared) {
        // 有图片的文档在关闭时会释放位图，PDF 和文章也各有生命周期，不能跨视图共享。
        if (
          pictures ||
          content.kind === 'article' ||
          generation !== fileGeneration() ||
          lifetime.aborted
        ) {
          return
        }
        entries.delete(key)
        entries.set(key, { content: new WeakRef(content), result: copyResult(result) })
        if (entries.size > 2) {
          entries.delete(entries.keys().next().value!)
        }
      },
    }
  }
}
