import { PreviewError } from './errors.js'
import type { Run } from './model.js'

type Attr = (node: Element, name: string) => string | null | undefined

interface Frame {
  code: string
  result?: boolean | undefined
  link?: string | null | undefined
  toc?: boolean | undefined
  reference?: boolean | undefined
  complex?: boolean | undefined
}

// 只识别文档内的书签名。URL、路径、带目标文档的 HYPERLINK 均不参与定位。
function bookmark(name: string | null | undefined) {
  return name && /^[\p{L}\p{M}\p{N}_.-]{1,255}$/u.test(name) ? name : undefined
}

// DOC 和 DOCX 共用。null 表示外链或无效引用，不可继承外层目录链接。
export function fieldLink(code: string) {
  const field = /^\s*(PAGEREF|REF|HYPERLINK)\s+([\s\S]*)$/i.exec(code)
  if (!field?.[1] || field[2] === undefined) {
    return
  }
  let args = field[2]
  if (field[1].toUpperCase() === 'HYPERLINK') {
    const match = /^(?:""\s+)?\\l\s+([\s\S]*)$/i.exec(args)
    if (match?.[1] === undefined) {
      return null
    }
    args = match[1]
  }
  const match = /^(?:"([^"]+)"|([^\s"]+))(?:\s+\\[\s\S]*)?\s*$/.exec(args)
  return bookmark(match?.[1] ?? match?.[2]) ?? null
}

// 每个正文故事持有独立状态。目录域可以跨多个段落，页码引用与超链接可嵌套。
// 不执行域指令，只给已有结果附加文档内目标。
export function wordLinks(attr: Attr) {
  const stack: Frame[] = []
  const pending = new Set<string>()
  const tocRuns: Run[] = []
  let tocTarget: string | undefined

  function push(frame: Frame) {
    if (stack.length >= 64) {
      throw new PreviewError('文档域嵌套过深')
    }
    stack.push(frame)
  }

  function result(frame: Frame) {
    frame.result = true
    frame.link = fieldLink(frame.code)
    frame.toc = /^\s*TOC\b/i.test(frame.code)
    frame.reference = /^\s*PAGEREF\b/i.test(frame.code)
  }

  return {
    mark(node: Element) {
      const name = bookmark(attr(node, 'name'))
      if (name) {
        pending.add(name)
      }
    },
    // 按 XML 容器界定简单域与普通超链接，退出时同时清除内部未闭合的域。
    enter(node: Element) {
      const depth = stack.length
      if (node.localName === 'hyperlink') {
        const external = Array.from(node.attributes).some(a => a.localName === 'id' && a.value)
        push({ code: '', link: external ? null : (bookmark(attr(node, 'anchor')) ?? null) })
      } else {
        const frame = { code: attr(node, 'instr') || '' }
        result(frame)
        push(frame)
      }
      return () => {
        stack.length = depth
      }
    },
    field(node: Element) {
      const frame = stack.at(-1)
      if (node.localName === 'instrText') {
        if (frame?.complex && !frame.result && frame.code.length < 2048) {
          frame.code += node.textContent.slice(0, 2048 - frame.code.length)
        }
        return
      }
      const type = attr(node, 'fldCharType')
      if (type === 'begin') {
        push({ complex: true, code: '' })
      } else if (type === 'separate' && frame?.complex && !frame.result) {
        result(frame)
      } else if (type === 'end' && frame?.complex) {
        stack.pop()
      }
    },
    attach(run: Run) {
      if (!run.image && !run.text) {
        return
      }
      if (pending.size) {
        run.bookmarks = [...pending]
        pending.clear()
      }
      if (!stack.length) {
        return
      }
      let toc = false
      let link
      let reference
      for (const frame of stack) {
        if (frame.link === null) {
          return
        }
        link = frame.link || link
        toc ||= !!frame.toc
        if (frame.reference) {
          reference = frame.link
        }
      }
      if (link) {
        run.link = link
      }
      if (toc) {
        if (reference) {
          tocTarget = reference
        } else if (!link) {
          tocRuns.push(run)
        }
      }
    },
    finish() {
      if (tocTarget) {
        // 目录中只有页码带 PAGEREF 时，标题及点引导线也应能跳转。
        for (const run of tocRuns) {
          run.link = tocTarget
        }
        tocTarget = undefined
      }
      tocRuns.length = 0
    },
  }
}
