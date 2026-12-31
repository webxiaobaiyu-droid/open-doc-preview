import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { request } from 'node:http'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { createWebServer } from '../tests/helpers/server.mjs'

const host = '127.0.0.1'
const endpoint = '/_odp/diagnostics'
export const missingFile = '/?url=%2Fodp-admin-missing.pdf'

async function listen(server, port) {
  server.listen(port, host)
  await once(server, 'listening')
  return 'http://' + host + ':' + server.address().port
}

// 本机开发和浏览器回归共用同一条上报路径。仅将诊断 JSON 转给临时接收端。
export async function startLocalAdmin({
  password,
  viewerPassword,
  adminPort = 0,
  previewPort = 0,
}) {
  const { createAdminService } = await import('../services/admin/server.mjs')
  const config = await readFile(new URL('../examples/diagnostics.config.json', import.meta.url))
  const service = createAdminService({ password, viewerPassword, database: ':memory:' })
  const preview = createWebServer(undefined, (req, res) => {
    if (req.url === endpoint && req.method === 'POST') {
      const upstream = request(
        {
          host,
          port: service.receiver.address().port,
          method: 'POST',
          path: endpoint,
          headers: {
            'Content-Type': req.headers['content-type'] || '',
            ...(req.headers['content-encoding'] && {
              'Content-Encoding': req.headers['content-encoding'],
            }),
          },
        },
        response => {
          response.resume()
          res.writeHead(response.statusCode).end()
        },
      )
      upstream.on('error', () => res.writeHead(502).end())
      req.on('error', () => upstream.destroy())
      req.pipe(upstream)
      return true
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end()
      return true
    }
    if (req.url === '/config.json') {
      res
        .writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(config)
      return true
    }
  })
  async function close() {
    preview.close()
    preview.closeAllConnections()
    await service.close()
  }
  try {
    await listen(service.receiver, 0)
    const admin = await listen(service.admin, adminPort)
    const base = await listen(preview, previewPort)
    return { admin, base, close }
  } catch (error) {
    await close()
    throw error
  }
}

async function promptPassword() {
  if (!process.stdin.isTTY) {
    throw new Error('请在交互终端中运行或设置 ODP_ADMIN_PASSWORD')
  }
  const output = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  try {
    process.stderr.write('为本次联调设置管理员口令（12 至 256 个字符，输入时隐藏） ')
    return await terminal.question('')
  } finally {
    terminal.close()
    process.stderr.write('\n')
  }
}

async function main() {
  const password = process.env.ODP_ADMIN_PASSWORD ?? (await promptPassword())
  const { admin, base, close } = await startLocalAdmin({
    password,
    viewerPassword: process.env.ODP_VIEWER_PASSWORD || undefined,
    adminPort: 8091,
    previewPort: 4176,
  })
  console.log('管理控制台', admin)
  console.log('本地预览页', base)
  console.log('打开此链接生成一条测试错误', base + missingFile)
  console.log('仅本次联调启用失败上报。按 Ctrl+C 停止服务并清空临时日志。')
  const stop = () => {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    void close()
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error('本地联调启动失败，' + error.message)
    process.exitCode = 1
  })
}
