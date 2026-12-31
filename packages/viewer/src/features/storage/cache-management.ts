import type { CacheInfo, CacheTarget } from '@open-doc-preview/sdk'
import { failure, PreviewError } from '@open-doc-preview/core/errors'
import {
  cachedFiles,
  fileGeneration,
  clearCachedFiles,
  effectiveCache,
  hasStorageScope,
} from './local-settings.js'
import { clearReadingHistory, clearPositions, parseKey, publicHistory } from './reading-history.js'
import { clearStoredNotes } from './stored-notes.js'

export function cacheFailure(error: unknown): never {
  if (error instanceof PreviewError) {
    throw error
  }
  throw failure('STORAGE_ERROR', '无法访问预览存储，请检查存储权限和剩余空间')
}

export async function getCacheInfo(): Promise<CacheInfo> {
  const options = effectiveCache()
  const request = fileGeneration()
  const historyCount = publicHistory().length
  const files = options.files ? await cachedFiles().catch(cacheFailure) : []
  if (
    request !== fileGeneration() ||
    (options.files && !effectiveCache().files) ||
    (options.history && !effectiveCache().history)
  ) {
    throw failure('ABORTED', '缓存配置已变更', 'AbortError')
  }
  return {
    options,
    historyCount,
    fileCount: files.length,
    fileBytes: files.reduce((sum, item) => sum + item.size, 0),
    files,
  }
}

function checkScope() {
  if (!hasStorageScope()) {
    throw failure('INVALID_ARGUMENT', '请先配置用户缓存空间')
  }
}
export function clearHistory(key?: string) {
  checkScope()
  if (key !== undefined && !parseKey(key)) {
    throw failure('INVALID_ARGUMENT', '无效的阅读记录标识')
  }
  if (!clearReadingHistory(key)) {
    throw failure('STORAGE_ERROR', '无法清除阅读记录')
  }
}
export async function clearCache(target: CacheTarget, clearPreferences: () => void) {
  checkScope()
  // 同步发起所有操作，异步等待期间切换用户不会改变清理目标。
  const tasks: Promise<unknown>[] = []
  function attempt(action: () => unknown) {
    try {
      tasks.push(Promise.resolve(action()))
    } catch (error) {
      tasks.push(Promise.reject(error instanceof Error ? error : Error()))
    }
  }
  if (target === 'readingPosition') {
    attempt(() => {
      if (!clearPositions()) {
        throw failure('STORAGE_ERROR', '无法清除阅读进度')
      }
    })
  }
  if (target === 'all' || target === 'history') {
    attempt(() => clearHistory())
  }
  if (target === 'all' || target === 'preferences') {
    attempt(clearPreferences)
  }
  if (target === 'all' || target === 'annotations') {
    attempt(clearStoredNotes)
  }
  if (target === 'all' || target === 'files') {
    attempt(() => clearCachedFiles())
  }
  if ((await Promise.allSettled(tasks)).some(result => result.status === 'rejected')) {
    throw failure('STORAGE_ERROR', '部分本地数据未能清除')
  }
}
