import assert from 'node:assert/strict'

// 可对同一配置启动的本地 Nginx 和 Compose 实例运行，检查构建、挂载和静态服务。
const endpoint = 'http://127.0.0.1:' + (process.env.ODP_PORT || '8080')
const immutable = 'public, max-age=31536000, immutable'
async function request(route, status, policy, options) {
  const response = await fetch(endpoint + route, options)
  assert.equal(response.status, status, route)
  assert.equal(response.headers.get('cache-control'), policy, route)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff', route)
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer', route)
  return response
}

async function asset(route, type, policy = 'no-cache') {
  const response = await request(route, 200, policy, { headers: { 'Accept-Encoding': 'gzip' } })
  assert.ok(response.headers.get('content-type')?.includes(type), route)
  const body = await response.arrayBuffer()
  assert.ok(body.byteLength > 0, route)
  // fetch 自动解压，按原文件大小检查静态目录的 gzip 阈值。
  if (type && body.byteLength >= 256) {
    assert.equal(response.headers.get('content-encoding'), 'gzip', route)
    assert.match(response.headers.get('vary') ?? '', /accept-encoding/i, route)
  } else if (!type) {
    assert.equal(response.headers.get('content-encoding'), null, route)
  }
  return body
}

const html = new TextDecoder().decode(await asset('/', 'text/html'))
const entry = /<script\b[^>]*\bsrc=["'](?:\.?\/)?(odp-[\w.-]+-[A-Z0-9]{8}\.js)["']/.exec(html)
assert.ok(entry, '生产页应引用带内容哈希的脚本')
const script = '/' + entry[1]
const body = await asset(script, 'javascript', immutable)
const identity = await request(script, 200, immutable, {
  headers: { 'Accept-Encoding': 'identity' },
})
assert.equal(identity.headers.get('content-encoding'), null)
assert.deepEqual(await identity.arrayBuffer(), body)
const etag = identity.headers.get('etag')
assert.ok(etag)
await request(script, 304, immutable, { headers: { 'If-None-Match': etag } })
const partial = await request(script + '?v=1', 206, immutable, { headers: { Range: 'bytes=0-15' } })
assert.deepEqual(await partial.arrayBuffer(), body.slice(0, 16))
await request('/app.js?file=odp-test-ABCDEFGH.js', 200, 'no-cache', { method: 'HEAD' })

for (const [route, type] of [
  ['/app.js', 'javascript'],
  ['/review.css', 'text/css'],
  ['/review.js', 'javascript'],
  ['/config.json', 'application/json'],
  ['/markdown-worker.js', 'javascript'],
  ['/pdf-assets/wasm/openjpeg.wasm', 'application/wasm'],
  ['/sample.docx', ''],
]) {
  const data = await asset(route, type)
  if (route === '/config.json') {
    const config = JSON.parse(new TextDecoder().decode(data))
    assert.ok(config && typeof config === 'object')
  }
}
await request('/package.json', 404, 'no-store')
await request('/odp-missing-ABCDEFGH.js', 404, 'no-store')
await request('/config.json', 403, 'no-store', { method: 'POST' })
await request(script, 403, 'no-store', { method: 'POST' })
console.log('[通过] 静态预览服务、只读配置、gzip 与哈希脚本缓存', endpoint)
