import { PreviewError } from './errors.js'
import type { ImageRun, Picture, Chart } from './model.js'
import { xmlPart, type Parts } from './docx-parts.js'
import { readChart } from './chart.js'

export { pictureStore, decodePictures } from './picture-store.js'

const emu = 9525 // 每英寸 914400 EMU，按 96 px 换算后每个 CSS 像素对应 9525 EMU。
const element = (parent: Element | undefined, name: string) =>
  Array.from(parent?.children || []).find(n => n.localName === name)

// 上下环绕的图片按锚点顺序排入正文。只支持相对段落或行向下偏移，避免回头移动已排好的文字。
function topBottom(frame: Element) {
  const wrap = element(frame, 'wrapTopAndBottom')
  if (!wrap || ['1', 'true'].includes(frame.getAttribute('simplePos') ?? '')) {
    return
  }
  const horizontal = element(frame, 'positionH')
  const vertical = element(frame, 'positionV')
  const from = horizontal?.getAttribute('relativeFrom') || 'column'
  if (
    !['column', 'margin', 'page'].includes(from) ||
    !['paragraph', 'line'].includes(vertical?.getAttribute('relativeFrom') || 'paragraph')
  ) {
    return
  }
  const align = element(horizontal, 'align')?.textContent.trim()
  const offset = (node: Element | undefined) =>
    Number(element(node, 'posOffset')?.textContent ?? 0) / emu
  const x = offset(horizontal)
  const y = offset(vertical)
  if (align && !['left', 'right', 'center'].includes(align)) {
    return
  }
  if (element(vertical, 'align') || !Number.isFinite(x + y) || y < 0) {
    return
  }
  const distance = (key: string) => Number(wrap.getAttribute(key) ?? frame.getAttribute(key)) / emu
  const above = Math.max(y, distance('distT'))
  const below = Math.max(0, distance('distB'))
  if (Number.isFinite(above + below)) {
    return { from, align, x, above, below }
  }
}

// 仅解析包内的图片和图表，忽略外部链接，避免预览本地文件时发起额外的网络请求。
export function pictureReader(parts: Parts, warnings: Set<string>) {
  const paths = new Map<string, string>()
  const images = new Map<string, Picture>()
  const charts = new Map<string, Chart | undefined>()
  const rels = xmlPart(parts, 'word/_rels/document.xml.rels')
  if (rels) {
    const xml = new TextDecoder().decode(rels)
    if (/<!DOCTYPE/i.test(xml)) {
      throw new PreviewError('不支持包含 DTD 的文档')
    }
    const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
    for (const rel of root.children) {
      const type = rel.getAttribute('Type')?.split('/').at(-1)
      if (
        !['image', 'chart'].includes(type ?? '') ||
        rel.getAttribute('TargetMode') === 'External'
      ) {
        continue
      }
      const target = rel.getAttribute('Target') || ''
      const path = target.startsWith('/')
        ? target.slice(1)
        : 'word/' + (target.startsWith('./') ? target.slice(2) : target)
      if (parts[path] && (type === 'chart' ? /^word\/charts\//i : /^word\/media\//i).test(path)) {
        paths.set(type + ':' + rel.getAttribute('Id'), path)
      }
    }
  }

  function read(node: Element) {
    const frame = node.firstElementChild
    const extent = frame?.getElementsByTagNameNS('*', 'extent')[0]
    const chart = frame?.getElementsByTagNameNS('*', 'chart')[0]
    const ref = chart || frame?.getElementsByTagNameNS('*', 'blip')[0]
    const id = Array.from(ref?.attributes || []).find(
      a => a.localName === (chart ? 'id' : 'embed'),
    )?.value
    const path = paths.get((chart ? 'chart:' : 'image:') + id)
    const width = Number(extent?.getAttribute('cx')) / emu
    const height = Number(extent?.getAttribute('cy')) / emu
    if (
      !frame ||
      !['inline', 'anchor'].includes(frame.localName) ||
      !path ||
      !(width > 0 && height > 0 && Number.isFinite(width + height))
    ) {
      warnings.add(chart ? '图表缺失、尺寸无效或为外链' : '部分图片或图形暂未显示')
      return
    }
    // 同一资源可能以不同尺寸出现。每个位置独立保存尺寸和锚点，图像数据按路径共享。
    let image: Picture
    if (chart) {
      if (!charts.has(path)) {
        const data = xmlPart(parts, path)
        charts.set(path, data && readChart(data, warnings))
      }
      const data = charts.get(path)
      if (!data) {
        return
      }
      image = { chart: data }
    } else {
      const bytes = parts[path]
      if (!bytes || typeof bytes === 'boolean') {
        return
      }
      image = images.get(path) ?? { bytes }
      images.set(path, image)
    }
    const picture: ImageRun = { width, height, image }
    if (frame.localName === 'anchor') {
      const anchor = topBottom(frame)
      if (anchor) {
        picture.anchor = anchor
      } else {
        warnings.add('部分浮动图片的环绕或定位暂不支持，已按行内图片展示')
      }
    }
    return picture
  }

  return { read, images: images.values() }
}
