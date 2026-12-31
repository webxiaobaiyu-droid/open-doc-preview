import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function checkFileCache(page) {
  const name = 'file-cache-test-' + randomUUID()
  const keys = ['v1', 'v2', 'v3'].map(version => JSON.stringify(['txt', version]))
  const [a, b, c] = keys
  const start = 1_700_000_000_000
  try {
    const saved = await page.evaluate(
      async ({ name, keys: [a, b], start }) => {
        const { createFileCache } = await import('/file-cache.js')
        const cache = createFileCache(name)
        const reopened = createFileCache(name)
        const file = text =>
          new File([text], '同名.txt', { type: 'text/plain', lastModified: start - 1 })
        const now = Date.now
        Date.now = () => start
        try {
          const writes = await Promise.all([
            cache.put(a, file('a\0b')),
            reopened.put(b, file('新版')),
          ])
          // 列表只读目录，禁止访问原件的值。
          const store = IDBObjectStore.prototype
          const methods = ['get', 'getAll', 'openCursor'].map(method => [method, store[method]])
          let list
          try {
            for (const [method, original] of methods) {
              store[method] = function (...args) {
                if (this.name === 'files') {
                  throw Error('列出目录时读取了原件')
                }
                return original.apply(this, args)
              }
            }
            list = await reopened.list()
          } finally {
            for (const [method, original] of methods) {
              store[method] = original
            }
          }
          const restored = await reopened.get(a)
          await reopened.clear(a)
          return {
            writes,
            list,
            file: [
              restored instanceof File,
              restored.name,
              restored.type,
              restored.lastModified,
              await restored.text(),
            ],
            removed: (await cache.get(a)) === undefined,
            kept: await (await cache.get(b)).text(),
          }
        } finally {
          Date.now = now
        }
      },
      { name, keys, start },
    )
    assert.deepEqual(saved, {
      writes: [true, true],
      list: [
        { key: b, name: '同名.txt', size: 6, updated: start },
        { key: a, name: '同名.txt', size: 3, updated: start },
      ],
      file: [true, '同名.txt', 'text/plain', start - 1, 'a\0b'],
      removed: true,
      kept: '新版',
    })

    const limits = await page.evaluate(
      async ({ name, keys: [a, b, c], start }) => {
        const { createFileCache } = await import('/file-cache.js')
        const file = text => new File([text], 'sample.txt')
        const cache = createFileCache(name, { maxBytes: 5, maxAgeMs: 100 })
        const list = async () => (await cache.list()).map(entry => entry.key)
        await cache.clear()
        const now = Date.now
        let clock = start
        Date.now = () => clock
        try {
          await cache.put(a, file('1'))
          await cache.put(b, file('2345'))
          const exact = await list()
          await cache.put(c, file('67'))
          const bySize = await list()
          const oversized = await cache.put(c, file('123456'))
          const unchanged = await (await cache.get(c)).text()
          await cache.put(a, file('123'))
          await cache.put(c, file('8'))
          const replaced = await list()
          const small = createFileCache(name, { maxCount: 2, maxAgeMs: 100 })
          clock += 1
          await small.put(b, file('2'))
          const byCount = await list()
          clock += 99
          const expired = (await small.get(c)) === undefined
          const remaining = await list()
          clock += 1
          const empty = await list()
          clock = start
          return {
            exact,
            bySize,
            oversized,
            unchanged,
            replaced,
            byCount,
            expired,
            remaining,
            empty,
            pruned: await list(),
          }
        } finally {
          Date.now = now
        }
      },
      { name, keys, start },
    )
    assert.deepEqual(limits, {
      exact: [b, a],
      bySize: [c],
      oversized: false,
      unchanged: '67',
      replaced: [c, a],
      byCount: [b, c],
      expired: true,
      remaining: [b],
      empty: [],
      pruned: [],
    })

    const concurrency = await page.evaluate(
      async ({ name, keys: [a, b, c] }) => {
        const { createFileCache } = await import('/file-cache.js')
        const cache = createFileCache(name)
        // 独立模块没有共享的 JS 队列，只有 IndexedDB 事务能保证两个写入都保留。
        const other = (await import('/file-cache.js?other')).createFileCache(name)
        const file = new File(['abc'], 'sample.txt')
        await Promise.all([cache.put(a, file), other.put(b, file)])
        const both = (await cache.list()).map(entry => entry.key).sort()
        await Promise.all([cache.put(c, file), createFileCache(name).clear()])
        return { both, cleared: await other.list() }
      },
      { name, keys },
    )
    assert.deepEqual(concurrency, { both: [a, b], cleared: [] })

    const defaults = await page.evaluate(async name => {
      const { createFileCache } = await import('/file-cache.js')
      const cache = createFileCache(name)
      const file = new File(['x'], 'default.txt')
      const now = Date.now
      let clock = now()
      Date.now = () => clock
      try {
        for (let i = 0; i <= 20; i++) {
          await cache.put(JSON.stringify(['txt', String(i)]), file)
        }
        clock += 7 * 24 * 60 * 60 * 1000 - 1
        const before = (await cache.list()).map(entry => JSON.parse(entry.key)[1])
        clock++
        return { before, after: await cache.list() }
      } finally {
        Date.now = now
      }
    }, name)
    assert.deepEqual(defaults, {
      before: Array.from({ length: 20 }, (_, i) => String(20 - i)),
      after: [],
    })

    const failures = await page.evaluate(
      async ({ name, keys: [a, b] }) => {
        const { createFileCache } = await import('/file-cache.js')
        const cache = createFileCache(name, { maxCount: 1 })
        const file = new File(['kept'], 'sample.txt')
        await cache.put(a, file)
        const failure = promise =>
          promise.then(
            () => 'unexpected success',
            error => error.name,
          )
        // 在文件写入及淘汰请求发出后，模拟目录写入遇到配额错误，验证整个事务回滚。
        const put = IDBObjectStore.prototype.put
        let quota
        try {
          IDBObjectStore.prototype.put = function (...args) {
            if (this.name === 'metadata') {
              throw new DOMException('quota', 'QuotaExceededError')
            }
            return put.apply(this, args)
          }
          quota = await failure(cache.put(b, file))
        } finally {
          IDBObjectStore.prototype.put = put
        }
        const open = IDBFactory.prototype.open
        const held = await new Promise((resolve, reject) => {
          const request = indexedDB.open(name)
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        let blocked
        let denied
        try {
          // 真实触发 blocked，释放连接后迟到的升级请求不能写入或占用数据库。
          IDBFactory.prototype.open = function (db) {
            return open.call(this, db, held.version + 1)
          }
          blocked = await failure(cache.put(b, file))
          IDBFactory.prototype.open = () => {
            throw new DOMException('disabled', 'SecurityError')
          }
          denied = await Promise.all(
            [cache.list(), cache.get(a), cache.put(b, file), cache.clear()].map(failure),
          )
        } finally {
          held.close()
          IDBFactory.prototype.open = open
        }
        return {
          quota,
          blocked,
          denied,
          kept: await (await cache.get(a)).text(),
          keys: (await cache.list()).map(entry => entry.key),
        }
      },
      { name, keys },
    )
    assert.deepEqual(failures, {
      quota: 'QuotaExceededError',
      blocked: 'InvalidStateError',
      denied: Array(4).fill('SecurityError'),
      kept: 'kept',
      keys: [a],
    })
  } finally {
    await page.evaluate(
      name =>
        new Promise((resolve, reject) => {
          const request = indexedDB.deleteDatabase(name)
          request.onsuccess = () => resolve()
          request.onerror = () => reject(request.error)
          request.onblocked = () => reject(Error('文件缓存连接未关闭'))
        }),
      name,
    )
  }
}
