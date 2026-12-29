import type { MarkedToken, Token } from 'marked'
import { PreviewError } from '../../shared/errors.js'

// Worker 只交回排好顺序的节点，避免复制多层引用或列表中重复的原始 Markdown。
export interface Part {
  depth: number
  tag:
    | 'h1'
    | 'h2'
    | 'h3'
    | 'h4'
    | 'h5'
    | 'h6'
    | 'blockquote'
    | 'p'
    | 'li'
    | 'strong'
    | 'em'
    | 'del'
    | 'ol'
    | 'ul'
    | 'input'
    | 'hr'
    | 'br'
    | 'div'
    | 'table'
    | 'thead'
    | 'tbody'
    | 'tr'
    | 'td'
    | 'th'
    | 'pre'
    | 'code'
    | 'span'
    | 'a'
    | '#text'
  value?: string | undefined
}

export interface Content {
  parts: Part[]
  warnings: string[]
}

export interface MarkdownRequest {
  text: string
  maxNodes: number
  maxDepth: number
}
const tooComplex = new Error()

function structure(tokens: Token[], { maxNodes, maxDepth }: MarkdownRequest): Content {
  const parts: Part[] = []
  const warnings = new Set<string>()
  function add(depth: number, tag: Part['tag'], value?: string) {
    if (parts.length >= maxNodes || depth > maxDepth) {
      throw tooComplex
    }
    parts.push({ depth, tag, value })
  }

  function walk(list: Token[], depth: number) {
    // 未启用自定义扩展，lexer 只会产生内置节点。标签名和属性均由本地代码选择。
    for (const token of list as MarkedToken[]) {
      switch (token.type) {
        case 'heading': {
          const tag = (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[token.depth - 1]
          if (!tag) {
            throw Error('无效的 Markdown 标题级别')
          }
          add(depth, tag)
          walk(token.tokens, depth + 1)
          break
        }
        case 'blockquote':
        case 'paragraph':
        case 'list_item':
        case 'strong':
        case 'em':
        case 'del':
          add(
            depth,
            token.type === 'paragraph' ? 'p' : token.type === 'list_item' ? 'li' : token.type,
          )
          walk(token.tokens, depth + 1)
          break
        case 'list':
          add(depth, token.ordered ? 'ol' : 'ul', String(token.start))
          walk(token.items, depth + 1)
          break
        case 'checkbox':
          add(depth, 'input', String(token.checked))
          break
        case 'hr':
        case 'br':
          add(depth, token.type)
          break
        case 'table':
          add(depth, 'div', 'md-table')
          add(depth + 1, 'table')
          for (const [i, row] of [token.header, ...token.rows].entries()) {
            if (i <= 1) {
              add(depth + 2, i ? 'tbody' : 'thead')
            }
            add(depth + 3, 'tr')
            for (const cell of row) {
              add(depth + 4, i ? 'td' : 'th', cell.align ?? undefined)
              walk(cell.tokens, depth + 5)
            }
          }
          break
        case 'code':
          add(depth, 'pre', token.lang?.match(/^[a-z0-9_+#.-]{1,24}/i)?.[0])
          add(depth + 1, 'code')
          add(depth + 2, '#text', token.text)
          break
        case 'codespan':
          add(depth, 'code')
          add(depth + 1, '#text', token.text)
          break
        case 'html':
          add(depth, token.block ? 'div' : 'span', 'md-html')
          add(depth + 1, '#text', token.text)
          warnings.add('HTML 已按文本显示')
          break
        case 'link':
          if (token.href.startsWith('#')) {
            add(depth, 'a', token.href.slice(1))
            walk(token.tokens, depth + 1)
          } else {
            walk(token.tokens, depth)
            warnings.add('外部链接已停用')
          }
          break
        case 'image':
          add(depth, 'span', 'md-image')
          add(depth + 1, '#text', token.text || '未提供替代文字')
          warnings.add('图片仅显示替代文字')
          break
        case 'text':
        case 'escape':
          if (token.type === 'text' && token.tokens) {
            walk(token.tokens, depth)
          } else {
            add(depth, '#text', token.text)
          }
          break
      }
    }
  }
  walk(tokens, 0)
  return { parts, warnings: [...warnings] }
}

export async function parseMarkdownTokens(data: MarkdownRequest): Promise<Content> {
  try {
    const { Lexer, Tokenizer } = await import('marked')
    // 连续空行很长时，重复匹配整行的正则会耗尽栈。只消费完整空行和文件末尾的空白。
    class LineTokenizer extends Tokenizer {
      override space(source: string) {
        const prefix = /^[ \t\n]+/.exec(source)?.[0]
        if (!prefix) {
          return
        }
        const end = prefix.length === source.length ? prefix.length : prefix.lastIndexOf('\n') + 1
        if (end) {
          return { type: 'space' as const, raw: prefix.slice(0, end) }
        }
      }
    }
    // GFM 表格会按表头补齐每一行，在生成大量空单元格之前检查队列。
    class LimitedLexer extends Lexer {
      override inline(source: string, tokens?: Token[]) {
        if (this.inlineQueue.length >= data.maxNodes) {
          throw tooComplex
        }
        return super.inline(source, tokens)
      }
    }
    return structure(
      new LimitedLexer({ gfm: true, tokenizer: new LineTokenizer() }).lex(data.text),
      data,
    )
  } catch (error) {
    throw new PreviewError(
      error === tooComplex
        ? 'Markdown 内容过于复杂，最多支持 ' +
            data.maxNodes +
            ' 个节点和 ' +
            data.maxDepth +
            ' 层嵌套'
        : '无法解析 Markdown，请检查文件内容和嵌套层数',
    )
  }
}
