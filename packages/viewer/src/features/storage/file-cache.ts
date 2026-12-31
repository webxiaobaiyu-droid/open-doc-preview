import { MiB } from '@open-doc-preview/core/file-limits'

interface CacheOptions {
  maxBytes?: number
  maxAgeMs?: number
  maxCount?: number
}

export interface Entry {
  key: string
  name: string
  size: number
  updated: number
}

interface StoredBytes {
  bytes: ArrayBuffer
  name: string
  type: string
  lastModified: number
}

// 同一页面按库排队，读取文件字节期间发起的清除也要等当前操作完成。
const pending = new Map<string, Promise<unknown>>()

function enqueue<T>(name: string, run: () => Promise<T>) {
  const previous = pending.get(name) ?? Promise.resolve()
  const current = previous.then(run, run)
  pending.set(name, current)
  return current.finally(() => {
    if (pending.get(name) === current) {
      pending.delete(name)
    }
  })
}

function openDatabase(name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    let cancelled = false
    // 排在其他页面的升级或删除请求之后时，浏览器可能连 blocked 事件也不派发。
    const timer = setTimeout(() => fail(new DOMException('打开文件缓存超时', 'TimeoutError')), 2000)
    function fail(error: DOMException | null) {
      cancelled = true
      clearTimeout(timer)
      reject(error ?? Error('无法打开文件缓存'))
    }
    request.onblocked = () => fail(new DOMException('文件缓存被占用', 'InvalidStateError'))
    request.onerror = () => fail(request.error)
    request.onupgradeneeded = () => {
      if (cancelled) {
        request.transaction?.abort()
        return
      }
      request.result.createObjectStore('metadata')
      request.result.createObjectStore('files')
    }
    request.onsuccess = () => {
      clearTimeout(timer)
      const db = request.result
      if (cancelled) {
        db.close()
        return
      }
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

interface Stores {
  metadata: IDBObjectStore
  files: IDBObjectStore
  entries: Entry[]
}

// 用同一个读写事务读取目录、淘汰旧记录和写入原件，跨标签页也不会丢更新。
// 请求成功后仍可能因配额不足回滚，只有事务提交后才能返回结果。
async function access<T>(name: string, change: (stores: Stores) => T) {
  const db = await openDatabase(name)
  try {
    const tx = db.transaction(['metadata', 'files'], 'readwrite')
    return await new Promise<T>((resolve, reject) => {
      let result: T
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(tx.error ?? Error('文件缓存事务中止'))
      const metadata = tx.objectStore('metadata')
      const files = tx.objectStore('files')
      const request = metadata.get('recent') as IDBRequest<Entry[] | undefined>
      request.onsuccess = () => {
        try {
          result = change({ metadata, files, entries: request.result ?? [] })
        } catch (error) {
          tx.abort()
          reject(error instanceof Error ? error : Error('无法更新文件缓存', { cause: error }))
        }
      }
    })
  } finally {
    db.close()
  }
}

export function createFileCache(name: string, options: CacheOptions = {}) {
  const { maxBytes = 200 * MiB, maxAgeMs = 7 * 24 * 60 * 60 * 1000, maxCount = 20 } = options

  function run<T>(change: (stores: Stores) => T) {
    return enqueue(name, () => access(name, change))
  }

  // 单独保存按写入顺序排列的小目录。同一毫秒的多次写入也能确定淘汰顺序。
  function prune({ metadata, files, entries }: Stores, added?: Entry) {
    const cutoff = Date.now() - maxAgeMs
    const kept = added ? [added] : []
    let bytes = added?.size ?? 0
    for (const entry of entries) {
      if (entry.key === added?.key) {
        continue
      }
      if (entry.updated <= cutoff) {
        files.delete(entry.key)
        continue
      }
      bytes += entry.size
      if (kept.length >= maxCount || bytes > maxBytes) {
        files.delete(entry.key)
      } else {
        kept.push(entry)
      }
    }
    if (added || kept.length !== entries.length) {
      metadata.put(kept, 'recent')
    }
    return kept
  }

  return {
    async put(key: string, file: File) {
      if (file.size > maxBytes || maxCount < 1 || maxAgeMs <= 0) {
        return false
      }
      return enqueue(name, async () => {
        let fileWriteFailed = false
        const save = (data: File | StoredBytes) =>
          access(name, stores => {
            // WebKit 拒绝 File 时可能只报告 UnknownError。仅原件请求失败时回退，
            // 打开数据库、提交事务和其他请求失败都不重复读取大文件。
            const request = stores.files.put(data, key)
            request.onerror = () => {
              fileWriteFailed = request.error?.name === 'UnknownError'
            }
            prune(stores, { key, name: file.name, size: file.size, updated: Date.now() })
            return true
          })
        try {
          return await save(file)
        } catch (error) {
          if (
            !fileWriteFailed &&
            !(error instanceof DOMException && error.name === 'DataCloneError')
          ) {
            throw error
          }
          return save({
            bytes: await file.arrayBuffer(),
            name: file.name,
            type: file.type,
            lastModified: file.lastModified,
          })
        }
      })
    },
    get(key: string) {
      return enqueue(name, async () => {
        const request = await access(name, stores => {
          if (prune(stores).some(entry => entry.key === key)) {
            return stores.files.get(key) as IDBRequest<File | StoredBytes | undefined>
          }
        })
        const data = request?.result
        if (data) {
          // Firefox 删除记录时会使其关联的 File 失效，已打开的文档需要独立副本。
          const bytes = data instanceof File ? await data.arrayBuffer() : data.bytes
          return new File([bytes], data.name, data)
        }
      })
    },
    list: () => run(prune),
    clear(key?: string) {
      return run(({ metadata, files, entries }) => {
        if (key === undefined) {
          metadata.clear()
          files.clear()
        } else {
          metadata.put(
            entries.filter(entry => entry.key !== key),
            'recent',
          )
          files.delete(key)
        }
      })
    },
  }
}
