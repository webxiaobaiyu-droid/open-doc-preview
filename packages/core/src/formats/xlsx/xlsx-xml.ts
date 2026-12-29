type NodeRef = Element | null | undefined

const maxRows = 100000
const maxCols = 16384
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const attr = (node: NodeRef, name: string) => node?.getAttribute(name)
const flag = (value: string | null | undefined) => value === '1' || value === 'true'

function number(node: NodeRef, name: string, fallback = 0) {
  const raw = attr(node, name)
  return raw && Number.isFinite(+raw) ? +raw : fallback
}

function list(node: NodeRef, name: string) {
  return Array.from(node?.children ?? []).filter(child => child.localName === name)
}

function child(node: NodeRef, name: string) {
  for (const item of node?.children ?? []) {
    if (item.localName === name) {
      return item
    }
  }
}

function refId(node: NodeRef, name = 'id') {
  return Array.from(node?.attributes || []).find(a => a.localName === name)?.value
}

function relationships(root: NodeRef, dir: string) {
  const byId = new Map<string, { type: string; path: string }>()
  const byType = new Map<string, string>()
  for (const rel of list(root, 'Relationship')) {
    const id = attr(rel, 'Id')
    const type = attr(rel, 'Type')?.split('/').at(-1)
    const target = attr(rel, 'Target')
    if (!id || !target || !type || attr(rel, 'TargetMode') === 'External') {
      continue
    }
    if (/[:?#\\]/.test(target) || target.length > 512) {
      continue
    }
    if (target.startsWith('//')) {
      continue
    }
    // 用 URL 处理相对路径中的 ../，仅用 pathname 在压缩包内查找资源。
    const path = new URL(target, 'https://local.invalid/' + dir).pathname.slice(1)
    if (
      !path.includes('/') ||
      !(type === 'image' ? /[.](?:png|jpe?g)$/i.test(path) : path.endsWith('.xml'))
    ) {
      continue
    }
    byId.set(id, { type, path })
    byType.set(type, path)
  }
  return { byId, byType }
}

export { cellAddress } from '../../model/sheet.js'

export { attr, child, clamp, flag, list, maxCols, maxRows, number, refId, relationships }
