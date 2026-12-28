import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const webRoot = fileURLToPath(new URL('../web/', import.meta.url))
export const hasWasm =
  process.env.ODP_JS_ONLY !== '1' && existsSync(resolve(webRoot, 'layout.wasm'))
export const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.doc': 'application/msword',
  '.xls': 'application/vnd.ms-excel',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.md': 'text/markdown; charset=utf-8',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

// 各测试监听端口 0，由操作系统分配空闲端口，避免并行测试与开发服务器冲突。
export const createWebServer = (root = webRoot, handleRequest) =>
  createServer(async (request, response) => {
    try {
      if (handleRequest?.(request, response)) {
        return
      }
      const { pathname } = new URL(request.url, 'http://localhost')
      const path = resolve(
        root,
        pathname === '/' ? 'index.html' : '.' + decodeURIComponent(pathname),
      )
      if (!path.startsWith(resolve(root) + sep)) {
        throw Error('Invalid path')
      }
      if (!hasWasm && path === resolve(root, 'layout.wasm')) {
        return response.writeHead(404).end()
      }
      const data = await readFile(path)
      response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' })
      response.end(data)
    } catch {
      response.writeHead(404).end()
    }
  })
