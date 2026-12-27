import type { Paragraph, Page, Section, Engine, Budget, Line } from './model.js'
import { xmlPart, type Parts } from './docx-parts.js'
import { addLine, measureParagraph } from './text.js'

type ParsePart = (bytes: Uint8Array, root: string) => Element

type ReadParagraphs = (node: Element) => Paragraph[]

const attr = (el: Element | undefined, name: string) => el?.getAttributeNS(el.namespaceURI, name)
const fieldName = (code: string | null | undefined) =>
  /^\s*(PAGE|NUMPAGES)\b/i.exec(code ?? '')?.[1].toUpperCase()

// 页码域的指令和缓存值都可能跨多个文本片段。先将识别出的域替换为占位符，分页后再填入页码或总页数。
function prepareFields(root: Element) {
  const ns = root.namespaceURI

  function token(field: string) {
    const text = root.ownerDocument.createElementNS(ns, 't')
    Object.assign(text, { pageField: field })
    return text
  }

  for (const node of Array.from(root.getElementsByTagNameNS(ns, 'fldSimple'))) {
    const field = fieldName(attr(node, 'instr'))
    if (!field) {
      continue
    }
    const run =
      node.getElementsByTagNameNS(ns, 'r')[0] || root.ownerDocument.createElementNS(ns, 'r')
    const format = run.getElementsByTagNameNS(ns, 'rPr')[0]
    run.replaceChildren(...(format ? [format] : []), token(field))
    node.replaceWith(run)
  }
  // 复杂域可以嵌套。每层在 separate 之前累积指令，在它之后跳过已识别域的旧结果。
  const stack: { code: string; field?: string }[] = []
  for (const run of root.getElementsByTagNameNS(ns, 'r')) {
    for (const node of [...run.children]) {
      const active = stack.at(-1)
      if (node.localName === 'fldChar') {
        const type = attr(node, 'fldCharType')
        if (type === 'begin') {
          stack.push({ code: '' })
        }
        if (type === 'separate' && active) {
          active.field = fieldName(active.code)
          if (active.field) {
            node.replaceWith(token(active.field))
          }
        }
        if (type === 'end' && active) {
          const field = fieldName(active.code)
          if (!active.field && field) {
            node.replaceWith(token(field))
          }
          stack.pop()
        }
      } else if (active && node.localName === 'instrText') {
        active.code += node.textContent
      } else if (active?.field && node.localName === 't') {
        node.remove()
      }
    }
  }
}

export function headerReader(
  parts: Parts,
  warnings: Set<string>,
  parsePart: ParsePart,
  readParagraph: ReadParagraphs,
) {
  const targets = new Map<string, string>()
  const cache = new Map<string, Paragraph[]>()
  const xml = new TextDecoder().decode(xmlPart(parts, 'word/_rels/document.xml.rels'))
  if (/<!DOCTYPE/i.test(xml)) {
    throw Error('不支持包含 DTD 的文档')
  }
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  for (const rel of root.children) {
    if (rel.getAttribute('TargetMode') === 'External') {
      continue
    }
    const kind = rel.getAttribute('Type')?.split('/').at(-1)
    if (!['header', 'footer'].includes(kind ?? '')) {
      continue
    }
    const path = 'word/' + (rel.getAttribute('Target') || '').replace(/^(\/word\/|\.\/)/, '')
    if (parts[path]) {
      targets.set(kind + ':' + rel.getAttribute('Id'), path)
    }
  }
  let inherited: Record<string, Paragraph[]> = {}
  return (section: Element | undefined) => {
    // 各类型分别继承前一节的引用。显式引用失效时清空对应项，以免误用上一节的内容。
    const refs = { ...inherited }
    for (const ref of section?.children || []) {
      const kind = /^(header|footer)Reference$/.exec(ref.localName)?.[1]
      if (!kind) {
        continue
      }
      const id = [...ref.attributes].find(a => a.localName === 'id')?.value
      const path = targets.get(kind + ':' + id)
      const key = kind + (attr(ref, 'type') || 'default')
      const data = path && xmlPart(parts, path)
      if (!path || !data) {
        warnings.add('部分页眉页脚缺失或为外链')
        delete refs[key]
        continue
      }
      let paragraphs = cache.get(path)
      if (!paragraphs) {
        const part = parsePart(data, kind === 'header' ? 'hdr' : 'ftr')
        prepareFields(part)
        paragraphs = readParagraph(part)
        cache.set(path, paragraphs)
      }
      refs[key] = paragraphs
    }
    inherited = refs
    return refs
  }
}

// 正文分页完成后才知道 NUMPAGES。页眉页脚限制在页边距内，避免填入页码后再次影响正文分页。
export function addHeaders(
  pages: Page[],
  owners: (Section | null)[],
  engine: Engine,
  budget: Budget,
  warnings: string[],
) {
  let previous
  let number = 0
  for (const [index, page] of pages.entries()) {
    const section = owners[index]
    // 为奇偶页分节补的空白页也计入页码，但没有所属节，不绘制页眉页脚。
    if (!section) {
      number++
      continue
    }
    const first = section !== previous
    number = first && section.startNumber != null ? section.startNumber : number + 1
    previous = section
    if (!section.refs || !section.page) {
      continue
    }
    const variant =
      first && section.titlePage
        ? 'first'
        : section.evenOdd && number % 2 === 0
          ? 'even'
          : 'default'
    const { left, right, top, bottom } = section.page
    const width = page.width - left - right
    for (const region of ['header', 'footer'] as const) {
      const paragraphs = section.refs[region + variant]
      if (!paragraphs?.length) {
        continue
      }
      const header = region === 'header'
      const space = header ? top : bottom
      const clip = { x: left, y: header ? 0 : page.height - bottom, width, height: space }
      let height = 0
      let after = 0
      const lines: [Line, number, number | undefined][] = []
      for (const p of paragraphs) {
        const runs = p.runs.map(r =>
          r.field ? { ...r, text: String(r.field === 'PAGE' ? number : pages.length) } : r,
        )
        const block = measureParagraph({ ...p, runs }, width, engine, budget)
        height += Math.max(after, p.before ?? 0)
        for (const line of block.parts.flat()) {
          lines.push([line, height, p.bottomBorder])
          height += line.height
        }
        after = p.after ?? 0
        if (height > space) {
          break
        }
      }
      if (height > space && !warnings.includes('页眉页脚超出页边距，已裁剪')) {
        warnings.push('页眉页脚超出页边距，已裁剪')
      }
      const offset = Math.max(0, Math.min(section[region] ?? 0, space - height))
      const y = header ? offset : page.height - offset - height
      for (const [line, dy, border] of lines) {
        if (!line.items.length) {
          continue
        }
        addLine(page, line, left, y + dy, clip)
        page.rows.at(-1)!.region = region
        if (border) {
          page.cells.push({
            x: left - 2,
            y: y + dy,
            width: width + 4,
            height: line.height + 2,
            borders: { bottom: { width: border, color: '#000000' } },
          })
        }
      }
    }
  }
}
