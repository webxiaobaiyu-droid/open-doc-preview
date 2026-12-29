import type { Archive } from './pptx-parts.js'
import { attr, child, clamp, flag, list, number, type relationships } from '../xlsx/xlsx-xml.js'

export type Color = ReturnType<typeof colors>

interface Placeholder {
  type: string
  transform?: Element | undefined
}

export interface Template {
  root?: Element | undefined
  content?: Element | undefined
  byIndex: Map<number, Placeholder>
  byType: Map<string, Placeholder>
  links: ReturnType<typeof relationships>
}

export const simplified = '部分幻灯片样式已简化'

const defaultColors = {
  dk1: '000000',
  lt1: 'FFFFFF',
  dk2: '44546A',
  lt2: 'E7E6E6',
  accent1: '4472C4',
  accent2: 'ED7D31',
  accent3: 'A5A5A5',
  accent4: 'FFC000',
  accent5: '5B9BD5',
  accent6: '70AD47',
}

// PowerPoint 渐变可用同一主题色的不同亮度作色标。按文档次序应用变换，保留色相和饱和度。
function transformColor(hex: string, node: Element | undefined) {
  if (!node?.childElementCount) {
    return '#' + hex
  }
  let rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  let alpha = 1
  for (const part of node.children) {
    const op = part.localName
    const n = number(part, 'val', 100000) / 100000
    if (op === 'lumMod' || op === 'lumOff') {
      const light = (Math.max(...rgb) + Math.min(...rgb)) / 2
      const next = clamp(op === 'lumMod' ? light * n : light + n, 0, 1)
      const base = Math.min(light, 1 - light)
      const scale = base > 0 ? Math.min(next, 1 - next) / base : 0
      rgb = rgb.map(channel => next + (channel - light) * scale)
    } else if (op === 'shade' || op === 'tint') {
      const ratio = clamp(n, 0, 1)
      rgb = rgb.map(channel => channel * ratio + (op === 'tint' ? 1 - ratio : 0))
    } else if (op === 'alpha') {
      alpha = clamp(n, 0, 1)
    }
  }
  const byte = (n: number) =>
    Math.round(clamp(n, 0, 1) * 255)
      .toString(16)
      .padStart(2, '0')
  return '#' + rgb.map(byte).join('') + (alpha < 1 ? byte(alpha) : '')
}

export function colors(theme: Element | undefined, master: Element | undefined) {
  const scheme = child(child(theme, 'themeElements'), 'clrScheme')
  const palette = new Map<string, string>()
  for (const [key, fallback] of Object.entries(defaultColors)) {
    const node = child(scheme, key)?.firstElementChild
    const hex = attr(node, 'lastClr') || attr(node, 'val')
    palette.set(key, /^[0-9a-f]{6}$/i.test(hex ?? '') && hex ? hex : fallback)
  }
  const map = child(master, 'clrMap')
  for (const [slot, key] of Object.entries({ tx1: 'dk1', tx2: 'dk2', bg1: 'lt1', bg2: 'lt2' })) {
    palette.set(slot, palette.get(attr(map, slot) ?? '') || palette.get(key)!)
  }
  return (parent: Element | null | undefined, fallback?: string) => {
    const hex =
      attr(child(parent, 'srgbClr'), 'val') ||
      attr(child(parent, 'sysClr'), 'lastClr') ||
      palette.get(attr(child(parent, 'schemeClr'), 'val') || fallback || '')
    if (hex && /^[0-9a-f]{6}$/i.test(hex)) {
      const node = child(parent, 'srgbClr') || child(parent, 'sysClr') || child(parent, 'schemeClr')
      return transformColor(hex, node)
    }
  }
}

export function fillStyle(props: Element | undefined, color: Color, warnings: Set<string>) {
  const gradient = child(props, 'gradFill')
  if (!gradient) {
    return color(child(props, 'solidFill'))
  }
  const line = child(gradient, 'lin')
  const nodes = list(child(gradient, 'gsLst'), 'gs')
  if (nodes.length > 256) {
    warnings.add(simplified)
    return color(nodes[0])
  }
  const stops = nodes
    .map(stop => ({
      position: clamp(number(stop, 'pos') / 100000, 0, 1),
      color: color(stop),
    }))
    .filter((stop): stop is { position: number; color: string } => !!stop.color)
    .sort((a, b) => a.position - b.position)
  if (!line || stops.length < 2) {
    warnings.add(simplified)
    return stops[0]?.color
  }
  return { angle: (number(line, 'ang') / 60000) % 360, scaled: flag(attr(line, 'scaled')), stops }
}

export function placeholder(shape: Element) {
  return child(child(child(shape, 'nvSpPr'), 'nvPr'), 'ph')
}

// 常用标题和正文占位符往往只保存 idx；位置依次从版式与母版映射，避免把占位文字当作幻灯片正文。
export function templates(pkg: Archive) {
  const cache = new Map<string, Template>()
  return (path: string | undefined, name: string) => {
    if (!path) {
      return
    }
    if (cache.has(path)) {
      return cache.get(path)
    }
    const root = pkg.xml(path, name)
    const content = child(root, 'cSld')
    const byIndex = new Map<number, Placeholder>()
    const byType = new Map<string, Placeholder>()
    for (const shape of list(child(content, 'spTree'), 'sp')) {
      const ph = placeholder(shape)
      if (ph) {
        const type = attr(ph, 'type') || 'obj'
        const record = { type, transform: child(child(shape, 'spPr'), 'xfrm') }
        byIndex.set(number(ph, 'idx'), record)
        byType.set(type, record)
      }
    }
    const result = { root, content, byIndex, byType, links: pkg.links(path) }
    cache.set(path, result)
    return result
  }
}
