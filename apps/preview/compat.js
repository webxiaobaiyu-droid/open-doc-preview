// 兼容较旧 Android WebView（如 Chromium 114）：
// 补齐较新的 Web API，避免旧内核在打开、绘制文档时因缺少接口直接抛错。
;(function () {
  if (typeof globalThis === 'undefined') {
    return
  }

  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function () {
      let resolve
      let reject
      const promise = new Promise((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }
  }

  if (typeof Promise.try !== 'function') {
    Promise.try = function (callback, ...args) {
      return new Promise(resolve => resolve(callback(...args)))
    }
  }

  if (typeof URL.parse !== 'function') {
    URL.parse = function (url, base) {
      try {
        return base === undefined ? new URL(url) : new URL(url, base)
      } catch {
        return null
      }
    }
  }

  if (typeof globalThis.Iterator === 'undefined') {
    const iteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
    if (iteratorPrototype && typeof iteratorPrototype.join !== 'function') {
      Object.defineProperty(iteratorPrototype, 'join', {
        configurable: true,
        writable: true,
        value: function (separator) {
          return Array.from(this).join(separator)
        },
      })
    }
    globalThis.Iterator = { prototype: iteratorPrototype }
  }

  if (typeof Math.sumPrecise !== 'function') {
    Math.sumPrecise = function (values) {
      let sum = 0
      for (const value of values) {
        sum += value
      }
      return sum
    }
  }

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any !== 'function') {
    AbortSignal.any = function (signals) {
      const controller = new AbortController()
      const list = Array.from(signals)
      for (const signal of list) {
        if (signal && signal.aborted) {
          controller.abort(signal.reason)
          return controller.signal
        }
      }
      const listeners = []
      const cleanup = () => {
        for (const [signal, listener] of listeners) {
          signal.removeEventListener('abort', listener)
        }
        listeners.length = 0
      }
      for (const signal of list) {
        if (!signal) {
          continue
        }
        const listener = () => {
          cleanup()
          controller.abort(signal.reason)
        }
        signal.addEventListener('abort', listener, { once: true })
        listeners.push([signal, listener])
      }
      return controller.signal
    }
  }

  const setMethods = {
    intersection(other) {
      const result = new Set()
      for (const value of this) {
        if (other.has(value)) {
          result.add(value)
        }
      }
      return result
    },
    union(other) {
      const result = new Set(this)
      for (const value of other) {
        result.add(value)
      }
      return result
    },
    difference(other) {
      const result = new Set()
      for (const value of this) {
        if (!other.has(value)) {
          result.add(value)
        }
      }
      return result
    },
    symmetricDifference(other) {
      const result = new Set()
      for (const value of this) {
        if (!other.has(value)) {
          result.add(value)
        }
      }
      for (const value of other) {
        if (!this.has(value)) {
          result.add(value)
        }
      }
      return result
    },
    isSubsetOf(other) {
      for (const value of this) {
        if (!other.has(value)) {
          return false
        }
      }
      return true
    },
    isSupersetOf(other) {
      for (const value of other) {
        if (!this.has(value)) {
          return false
        }
      }
      return true
    },
    isDisjointFrom(other) {
      for (const value of this) {
        if (other.has(value)) {
          return false
        }
      }
      return true
    },
  }
  for (const [name, method] of Object.entries(setMethods)) {
    if (typeof Set.prototype[name] !== 'function') {
      Object.defineProperty(Set.prototype, name, {
        configurable: true,
        writable: true,
        value: method,
      })
    }
  }

  const mapMethods = {
    getOrInsert(key, value) {
      if (this.has(key)) {
        return this.get(key)
      }
      this.set(key, value)
      return value
    },
    getOrInsertComputed(key, callback) {
      if (this.has(key)) {
        return this.get(key)
      }
      const value = callback(key)
      this.set(key, value)
      return value
    },
  }
  for (const Ctor of [Map, WeakMap]) {
    for (const [name, method] of Object.entries(mapMethods)) {
      if (typeof Ctor.prototype[name] !== 'function') {
        Object.defineProperty(Ctor.prototype, name, {
          configurable: true,
          writable: true,
          value: method,
        })
      }
    }
  }

  const bytesFromBase64 = text => {
    const binary = atob(String(text))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
  }
  const bytesToBase64 = bytes => {
    let binary = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
    }
    return btoa(binary)
  }
  if (typeof Uint8Array.fromBase64 !== 'function') {
    Uint8Array.fromBase64 = bytesFromBase64
  }
  if (typeof Uint8Array.prototype.toBase64 !== 'function') {
    Object.defineProperty(Uint8Array.prototype, 'toBase64', {
      configurable: true,
      writable: true,
      value: function () {
        return bytesToBase64(this)
      },
    })
  }
  if (typeof Uint8Array.prototype.toHex !== 'function') {
    Object.defineProperty(Uint8Array.prototype, 'toHex', {
      configurable: true,
      writable: true,
      value: function () {
        let hex = ''
        for (let i = 0; i < this.length; i++) {
          hex += this[i].toString(16).padStart(2, '0')
        }
        return hex
      },
    })
  }
})()
