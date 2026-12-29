import { xmlRoot } from '../../shared/xml.js'
import { PreviewError } from '../../shared/errors.js'
import { strFromU8 } from 'fflate/browser'

// 兼容过渡版和严格版。包内的 XML 前缀可任取，必须用命名空间判断节点和属性。
export const namespaces = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
])
export const attr = (el: Element | undefined, name = 'val') =>
  el?.getAttributeNS(el.namespaceURI, name)
export const enabled = (value: string | null | undefined) =>
  !['0', 'false', 'off'].includes(value ?? '')

// 仅查看直接子元素，避免从嵌套表格或段落中继承同名属性。
export function child(parent: Element | undefined, name: string) {
  for (const node of parent?.children ?? []) {
    if (node.localName === name && node.namespaceURI === parent?.namespaceURI) {
      return node
    }
  }
}

export function parsePart(bytes: Uint8Array, rootName: string) {
  const xml = strFromU8(bytes)
  if (/<!DOCTYPE/i.test(xml)) {
    throw new PreviewError('不支持包含 DTD 的文档')
  }
  const root = xmlRoot(xml)
  if (root.localName !== rootName || !namespaces.has(root.namespaceURI ?? '')) {
    throw new PreviewError('无法识别 DOCX 文档结构')
  }
  return root
}

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))
export const hex = (value: string | null | undefined) =>
  /^[0-9a-f]{6}$/i.test(value ?? '') ? '#' + value : undefined
export const on = (node: Element | undefined) => !!node && enabled(attr(node))

// 按 100% 缩放换算为 CSS 像素。无单位时 1440 twip 对应 96 px，严格版也允许显式单位。
export function pixels(value: string | null | undefined, fallback = 0) {
  const parts = /^(-?\d+(?:\.\d+)?)(mm|cm|in|pt|pc|pi)?$/.exec(value ?? '')
  if (!parts) {
    return fallback
  }
  const factors: Record<string, number> = {
    mm: 96 / 25.4,
    cm: 96 / 2.54,
    in: 96,
    pt: 4 / 3,
    pc: 16,
    pi: 16,
  }
  const [, amount, unit = ''] = parts
  return clamp(Number(amount) * (factors[unit] ?? 1 / 15), -4096, 4096)
}
