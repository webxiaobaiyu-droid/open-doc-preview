import assert from 'node:assert/strict'

// 可对同一配置启动的本地 Nginx 和 Compose 实例运行，检查构建、挂载和静态服务。
const endpoint = 'http://127.0.0.1:' + (process.env.ODP_PORT || '8080')
for (const [route, type] of [
  ['/', 'text/html'],
  ['/app.js', 'javascript'],
  ['/review.css', 'text/css'],
  ['/review.js', 'javascript'],
  ['/config.json', 'application/json'],
  ['/markdown-worker.js', 'javascript'],
  ['/pdf-assets/wasm/openjpeg.wasm', 'application/wasm'],
  ['/sample.docx', ''],
]) {
  const response = await fetch(endpoint + route)
  assert.equal(response.status, 200, route)
  assert.ok(response.headers.get('content-type')?.includes(type), route)
  assert.equal(response.headers.get('cache-control'), 'no-cache')
  const body = await response.arrayBuffer()
  assert.ok(body.byteLength > 0)
  if (route === '/config.json') {
    const config = JSON.parse(new TextDecoder().decode(body))
    assert.ok(config && typeof config === 'object')
  }
}
assert.equal((await fetch(endpoint + '/package.json')).status, 404)
assert.equal((await fetch(endpoint + '/config.json', { method: 'POST' })).status, 403)
console.log('[通过] 静态预览服务和只读配置', endpoint)
