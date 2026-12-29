import { PreviewError } from '../../shared/errors.js'
import type {
  WordDocument,
  Block,
  Paragraph,
  ParagraphStyle,
  Run,
  TextStyle,
} from '../../model/model.js'
import type { SourceRow } from './doc-tables.js'
import type { DocSection } from './doc-sections.js'
import { openCfb } from '../../shared/cfb.js'
import { defaults, checkFileSize } from '../../shared/file-limits.js'
import { check, empty, propertyReader, readText, u16, u32 } from './doc-binary.js'
import { styleReader, docLists } from './doc-styles.js'
import { sectionsOf, readHeaders, lineShapes } from './doc-sections.js'
import { pictureReader } from './doc-pictures.js'
import { makeTable } from './doc-tables.js'
import { readBookmarks } from './doc-bookmarks.js'
import { fieldLink } from '../../shared/word/word-links.js'

type Story = ReturnType<typeof readText> & {
  pap: ReturnType<typeof propertyReader>
  chp: ReturnType<typeof propertyReader>
  styles: ReturnType<typeof styleReader>
  numbering: ReturnType<typeof docLists>
  pictures: ReturnType<typeof pictureReader>
  data: Uint8Array
  warnings: Set<string>
  lines: ReturnType<typeof lineShapes>
  bookmarks: ReturnType<typeof readBookmarks>
}

// 先定位段尾，再将段落样式应用到本段的所有 CHPX 范围。域可跨段、嵌套，
// 只呈现分隔符之后的结果，不访问外链或执行嵌入对象。
function storyReader({
  text,
  offsets,
  pap,
  chp,
  styles,
  numbering,
  pictures,
  data,
  warnings,
  lines,
  bookmarks,
}: Story) {
  function fileOffset(cp: number) {
    const offset = offsets[cp]
    check(offset !== undefined)
    return offset
  }
  let paragraphs = 0
  let fragments = 0
  let nextBookmark = 0
  let pending: string[] = []
  return (start: number, end: number, section?: DocSection) => {
    const blocks: Block[] = []
    const fields: {
      parent: boolean
      code: string
      link?: string | null | undefined
      toc: boolean
      truncated?: boolean
    }[] = []
    let hidden = false
    let link: string | null | undefined
    let toc = false
    let rows: SourceRow[] = []
    let cells: Paragraph[][] = []
    let cell: Paragraph[] = []
    type AddRun = (run: Run) => void

    function flush() {
      if (rows.length) {
        blocks.push(makeTable(rows, data, warnings))
        rows = []
      }
      for (const c of cells) {
        blocks.push(...c)
      }
      blocks.push(...cell)
      cells = []
      cell = []
    }

    function addRun(runs: Run[], tocText: Run[], run: Run) {
      if (++fragments > 100000) {
        throw new PreviewError('DOC 正文片段过多')
      }
      if (section && (run.text || run.image)) {
        if (pending.length && (run.image || run.text !== '\t')) {
          run.bookmarks = pending
          pending = []
        }
        if (link) {
          run.link = link
        } else if (toc && link !== null) {
          tocText.push(run)
        }
      }
      runs.push(run)
    }

    // 处理域开始、分隔、结束和隐藏的域代码；返回 true 表示该字符已被消费。
    function fieldChar(i: number, c: number, r: TextStyle, tocText: Run[], add: AddRun) {
      const field = fields.at(-1)
      if (c === 19) {
        check(fields.length < 64)
        fields.push({ parent: hidden, code: '', link, toc })
        hidden = true
        return true
      }
      if (c === 20 && field) {
        hidden = field.parent
        if (section && !hidden) {
          // Word 和 Writer 写出的内部链接可能带有不可见的嵌入对象标记。
          const code = field.code.replaceAll('\x01', ' ')
          const target = field.link === null || field.truncated ? null : fieldLink(code)
          if (target !== undefined) {
            link = target
          }
          if (/^\s*TOC\b/i.test(code)) {
            toc = true
          } else if (toc && target && /^\s*PAGEREF\b/i.test(code)) {
            // 旧目录常只给页码加 PAGEREF，同一段的目录文字也指向该页。
            for (const run of tocText) {
              run.link = target
            }
            tocText.length = 0
          }
        } else if (!section && !hidden) {
          const name = /^\s*(PAGE|NUMPAGES)\b/i.exec(field.code)?.[1]
          if (name) {
            add({ ...styles.run(r, chp(fileOffset(i))), field: name.toUpperCase() })
            hidden = true
          }
        }
        return true
      }
      if (c === 21 && field) {
        fields.pop()
        hidden = field.parent
        link = field.link
        toc = field.toc
        return true
      }
      if (!hidden) {
        return false
      }
      if (field) {
        if (field.code.length < 2048) {
          field.code += text.charAt(i)
        } else {
          field.truncated = true
        }
      }
      return true
    }

    // 同一字符属性的连续可见文本合成一个片段。遇到书签或属性变化即停止。
    function textRun(i: number, b: number, r: TextStyle, add: AddRun) {
      const props = chp(fileOffset(i))
      const begin = i++
      const stop = section ? Math.min(b, bookmarks[nextBookmark]?.cp ?? b) : b
      while (i < stop && text.charCodeAt(i) >= 32 && chp(fileOffset(i)) === props) {
        i++
      }
      const run = styles.run(r, props)
      if (!run.hidden) {
        add({ ...run, text: text.slice(begin, i) })
      }
      return i
    }

    function finishParagraph(block: Paragraph, p: ParagraphStyle, code: number, raw: Uint8Array) {
      if (section?.pitch) {
        block.gridUnit = styles.gridUnit
        if (p.snap !== false) {
          block.pitch = section.pitch
        }
      }
      if (section && (p.inTable || code === 7 || p.rowEnd)) {
        if (p.rowEnd) {
          if (cell.length) {
            cells.push(cell)
            cell = []
          }
          if (cells.length) {
            rows.push({ cells, props: raw.subarray(2) })
            cells = []
          }
        } else {
          cell.push(block)
          if (code === 7) {
            cells.push(cell)
            cell = []
          }
        }
      } else {
        flush()
        blocks.push(block)
      }
    }

    function paragraph(a: number, b: number, code: number) {
      if (++paragraphs > 20000) {
        throw new PreviewError('DOC 段落过多')
      }
      const mark = fileOffset(code ? b : b - 1)
      const raw = pap(mark)
      const { p, r } = styles.paragraph(raw)
      const runs: Run[] = []
      const tocText: Run[] = []
      function add(run: Run) {
        addRun(runs, tocText, run)
      }
      for (let i = a; i < b;) {
        // 空段、隐藏域代码或分页符处的书签落到下一可见字素，不能进入页眉页脚。
        while (section) {
          const bookmark = bookmarks[nextBookmark]
          if (!bookmark || bookmark.cp > i) {
            break
          }
          pending.push(bookmark.name)
          nextBookmark++
        }
        const c = text.charCodeAt(i)
        if (fieldChar(i, c, r, tocText, add)) {
          i++
          continue
        }
        if (c >= 32) {
          i = textRun(i, b, r, add)
          continue
        }
        if (c === 1) {
          const image = pictures.read(styles.run(r, chp(fileOffset(i))).picture)
          if (image) {
            add(image)
          }
        } else if (c === 8 && section && lines.has(i)) {
          p.rule = lines.get(i)
        } else if (c === 12) {
          add({ break: 'page' })
        } else if (c === 11 || c === 10 || c === 14) {
          add({ break: 'line' })
        } else if (c === 9) {
          add({ ...styles.run(r, chp(fileOffset(i))), text: '\t' })
        } else if (c === 30) {
          add({ ...r, text: '‑' })
        }
        i++
      }
      const markStyle = styles.run(r, chp(mark))
      const list = section && numbering(p, runs)
      if (list?.marker) {
        runs.unshift({ ...markStyle, ...list.marker })
      }
      const block: Paragraph = {
        type: 'paragraph',
        ...list?.paragraph,
        ...p,
        runs,
        markStyle,
        docFormat: true,
      }
      finishParagraph(block, p, code, raw)
    }
    for (let i = start; i < end; i++) {
      const c = text.charCodeAt(i)
      const boundary = c === 12 && i + 1 === end && section
      if (c === 13 || c === 7 || boundary) {
        if (!boundary || i > start) {
          paragraph(start, i, c)
        }
        start = i + 1
      }
    }
    if (start < end) {
      paragraph(start, end, 0)
    }
    flush()
    return blocks
  }
}

export function parseDoc(bytes: Uint8Array, limits = defaults): WordDocument {
  checkFileSize('doc', bytes.byteLength, limits)
  const file = openCfb(bytes, limits.fileLimitsMiB.doc)
  const word = file.get('WordDocument')
  if (!word || word.length < 32 || u16(word) !== 0xa5ec) {
    throw new PreviewError('无法识别 DOC 格式，请检查扩展名')
  }
  const flags = u16(word, 10)
  if (flags & 0x8100) {
    throw new PreviewError('暂不支持加密的 DOC 文档')
  }
  if (u16(word, 2) < 0xc1) {
    throw new PreviewError('仅支持 Word 97 及以后的二进制 DOC')
  }
  const table = file.get(flags & 0x200 ? '1Table' : '0Table')
  check(table && word.length >= 426 && u16(word, 32) === 14 && u16(word, 62) === 22)
  const count = u16(word, 152)
  check(count >= 34)
  const part = (index: number, tail = false) => {
    if (index >= count || 162 + index * 8 > word.length) {
      return empty
    }
    const offset = u32(word, 154 + index * 8)
    const length = u32(word, 158 + index * 8)
    if (!length) {
      return empty
    }
    check(offset + length <= table.length)
    return table.subarray(offset, tail ? table.length : offset + length)
  }
  const warnings = new Set<string>()
  const data = file.get('Data') ?? empty
  const body = u32(word, 76)
  const header = body + u32(word, 80)
  const headerEnd = header + u32(word, 84)
  const box = headerEnd + u32(word, 88) + u32(word, 92) + u32(word, 96) + u32(word, 100)
  const headers = u32(word, 84) > 0 && part(11).length > 0
  const limit = headers && u32(word, 104) ? box + u32(word, 104) : headers ? headerEnd : body
  const sections = sectionsOf(word, part, body)
  const first = sections[0]
  check(first)
  const pictures = pictureReader(data, warnings)
  const read = storyReader({
    ...readText(word, part(33), limit),
    bookmarks: readBookmarks(part, body, warnings),
    pap: propertyReader(word, part(13), true),
    chp: propertyReader(word, part(12)),
    styles: styleReader(part(1), part(15), data),
    lines: lineShapes(part(40), part(50)),
    numbering: docLists(part(73, true), part(74), warnings),
    pictures,
    data,
    warnings,
  })
  const blocks: Block[] = []
  let cp = 0
  for (const section of sections) {
    section.start = blocks.length
    blocks.push(...read(cp, section.limit, section))
    section.end = blocks.length
    cp = section.limit
  }
  if (headers) {
    readHeaders(sections, part, { header, headerEnd, box, limit }, read)
  }
  if (!blocks.some(b => b.type === 'table' || b.runs.some(r => r.text?.trim() || r.image))) {
    throw new PreviewError('DOC 中未找到可预览的正文')
  }
  return {
    blocks,
    sections,
    page: first.page,
    images: pictures.images,
    warnings: [...warnings],
  }
}
