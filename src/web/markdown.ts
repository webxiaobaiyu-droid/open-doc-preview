import type { MarkdownDocument, MarkdownHost } from './extra.js'
import type { MarkedToken, Token } from './marked.js'
import { checkFileSize } from './file-limits.js'

// Worker 只交回排好顺序的节点，避免复制多层引用或列表中重复的原始 Markdown。
interface Part {
  depth: number
  tag: keyof HTMLElementTagNameMap | '#text'
  value?: string
}

interface Content {
  parts: Part[]
  warnings: string[]
}

const tooComplex = 'Markdown 内容过于复杂，最多支持 5 万个节点和 64 层嵌套'

function structure(tokens: Token[]): Content {
  const parts: Part[] = []
  const warnings = new Set<string>()
  function add(depth: number, tag: Part['tag'], value?: string) {
    if (parts.length >= 50_000 || depth > 64) {
      throw Error(tooComplex)
    }
    parts.push({ depth, tag, value })
  }

  function walk(list: Token[], depth: number) {
    // 未启用自定义扩展，lexer 只会产生内置节点。标签名和属性均由本地代码选择。
    for (const token of list as MarkedToken[]) {
      switch (token.type) {
        case 'heading':
          add(depth, (['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[token.depth - 1])
          walk(token.tokens, depth + 1)
          break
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

// 同一 ESM 作为模块 Worker 入口。词法分析是同步操作，取消时可直接终止解析。
if (typeof document === 'undefined') {
  self.onmessage = async ({ data }: MessageEvent<string>) => {
    try {
      const { Lexer, Tokenizer } = await import('./marked.js')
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
          if (this.inlineQueue.length >= 50_000) {
            throw Error(tooComplex)
          }
          return super.inline(source, tokens)
        }
      }
      self.postMessage(
        structure(new LimitedLexer({ gfm: true, tokenizer: new LineTokenizer() }).lex(data)),
      )
    } catch (error) {
      self.postMessage(
        error instanceof Error && error.message === tooComplex
          ? error.message
          : '无法解析 Markdown，请检查文件内容和嵌套层数',
      )
    }
  }
}

async function readMarkdown(bytes: Uint8Array, signal: AbortSignal) {
  signal.throwIfAborted()
  checkFileSize('md', bytes.byteLength)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error('Markdown 需要使用 UTF-8 编码')
  }
  if (!text.trim()) {
    throw Error('Markdown 文档为空')
  }
  if (
    text.startsWith('%PDF-') ||
    bytes.some(byte => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)
  ) {
    throw Error('无法识别 Markdown 文本，请检查文件格式')
  }
  const worker = new Worker(new URL('./markdown.js', import.meta.url), { type: 'module' })
  const lifetime = new AbortController()
  try {
    return await new Promise<Content>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<Content | string>) =>
        typeof data === 'string' ? reject(Error(data)) : resolve(data)
      worker.onerror = () => reject(Error('无法加载 Markdown 解析器'))
      const timeout = setTimeout(
        () => reject(Error('Markdown 解析超时，请减少内容或嵌套层数')),
        15000,
      )
      lifetime.signal.onabort = () => clearTimeout(timeout)
      signal.addEventListener('abort', () => reject(signal.reason), { signal: lifetime.signal })
      worker.postMessage(text)
    })
  } finally {
    lifetime.abort()
    worker.terminate()
  }
}

function slug(label: string) {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '')
    .replace(/\s+/g, '-')
}

async function build(parts: Part[], signal: AbortSignal) {
  const article = document.createElement('article')
  article.id = 'markdown'
  const stack: HTMLElement[] = [article]
  const links = new Map<HTMLAnchorElement, string>()
  for (const [i, { tag, depth, value }] of parts.entries()) {
    if (i && i % 1500 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
    }
    const parent = stack[depth]
    if (tag === '#text') {
      parent.append(value || '')
      continue
    }
    const node = document.createElement(tag)
    if (node instanceof HTMLInputElement) {
      node.type = 'checkbox'
      node.checked = value === 'true'
      node.disabled = true
    } else if (node instanceof HTMLAnchorElement) {
      links.set(node, value || '')
    } else if (node instanceof HTMLOListElement) {
      node.start = Number(value)
    } else if (node instanceof HTMLTableCellElement && value) {
      node.style.textAlign = value
    } else if (tag === 'pre' && value) {
      node.dataset.language = value
    } else if (tag === 'span' || tag === 'div') {
      node.className = value || ''
    }
    parent.append(node)
    stack[depth + 1] = node
  }
  return { article, links }
}

function createOutline(
  { article, links }: Awaited<ReturnType<typeof build>>,
  jump: (heading: HTMLElement) => void,
) {
  const outline = document.createElement('div')
  outline.id = 'markdownOutline'
  const title = document.createElement('p')
  const headings = Array.from(article.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'))
  title.textContent = headings.length ? '文档目录' : '文档中没有标题'
  outline.append(title)
  const targets = new Map<string, number>()
  const counters = new Map<string, number>()
  let current: HTMLButtonElement | undefined
  // 只滚动预览器的侧栏，避免嵌入官网时连宿主页也跟着移动。
  function reveal() {
    const sidebar = outline.closest('aside')
    if (!current || !sidebar || sidebar.hidden) {
      return
    }
    const box = current.getBoundingClientRect()
    const viewport = sidebar.getBoundingClientRect()
    if (box.top < viewport.top || box.bottom > viewport.bottom) {
      sidebar.scrollTop +=
        box.top < viewport.top ? box.top - viewport.top : box.bottom - viewport.bottom
    }
  }
  function select(next?: HTMLButtonElement) {
    if (current !== next) {
      current?.removeAttribute('aria-current')
      current = next
      current?.setAttribute('aria-current', 'location')
      reveal()
    }
  }
  const buttons = headings.map((heading, i) => {
    const label = heading.textContent.trim() || '未命名章节'
    const base = slug(label) || 'section'
    let id = base
    let n = counters.get(base) ?? 0
    while (targets.has(id)) {
      id = base + '-' + ++n
    }
    counters.set(base, n)
    targets.set(id, i)
    heading.id = 'md-heading-' + i
    heading.tabIndex = -1
    const button = document.createElement('button')
    button.textContent = button.title = label
    button.style.paddingInlineStart = 8 + (Number(heading.tagName[1]) - 1) * 10 + 'px'
    button.onclick = () => {
      jump(heading)
      select(button)
    }
    outline.append(button)
    return button
  })
  for (const [link, fragment] of links) {
    let id
    try {
      id = slug(decodeURIComponent(fragment))
    } catch {
      id = ''
    }
    const index = targets.get(id)
    if (index !== undefined) {
      link.href = '#' + headings[index].id
      link.onclick = event => {
        event.preventDefault()
        jump(headings[index])
        select(buttons[index])
      }
    } else {
      link.replaceWith(...link.childNodes)
    }
  }
  function update(workspace: HTMLElement) {
    // 文末标题无法滚到视口顶部，保留键盘或目录刚定位的标题。
    if (
      workspace.scrollTop > 0 &&
      workspace.scrollTop + workspace.clientHeight >= workspace.scrollHeight - 1
    ) {
      const focus = document.activeElement
      if (
        focus instanceof HTMLElement &&
        article.contains(focus) &&
        focus.id.startsWith('md-heading-') &&
        focus.getBoundingClientRect().top >= workspace.getBoundingClientRect().top
      ) {
        select(buttons[headings.indexOf(focus)])
      } else {
        select(buttons.at(-1))
      }
      return
    }
    const top = workspace.getBoundingClientRect().top + 40
    let low = 0
    let high = headings.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (headings[middle].getBoundingClientRect().top <= top) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    select(buttons[Math.max(0, low - 1)])
  }
  return { outline, update, reveal }
}

// 按相同的 UTF-16 偏移记录跨样式短语。分段或单元格之间用换行分隔。
function indexArticle(article: HTMLElement) {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT)
  let text = ''
  let block: Element | null | undefined
  const runs: { offset: number; node: Text }[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.length) {
      continue
    }
    const parent = node.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,pre,div')
    if (block !== parent) {
      text += '\n'
      block = parent
    }
    runs.push({ offset: text.length, node })
    text += node.data
  }

  function locate(position: number) {
    let low = 0
    let high = runs.length
    while (low + 1 < high) {
      const mid = (low + high) >> 1
      if (runs[mid].offset <= position) {
        low = mid
      } else {
        high = mid
      }
    }
    return runs[low]
  }
  function range(start: number, end: number) {
    const first = locate(start)
    const last = locate(end - 1)
    const match = document.createRange()
    match.setStart(first.node, start - first.offset)
    match.setEnd(last.node, end - last.offset)
    return match
  }
  return { text, range }
}

function articleSearch(article: HTMLElement) {
  let index: ReturnType<typeof indexArticle> | undefined
  let hits: number[] = []
  let size = 0
  let current = 0
  let selected: Range | undefined

  function reset() {
    if (selected) {
      CSS.highlights?.delete('md-selected')
      CSS.highlights?.delete('md-matches')
      const selection = window.getSelection()
      if (selection?.rangeCount && selection.getRangeAt(0) === selected) {
        selection.removeAllRanges()
      }
      selected = undefined
    }
    hits = []
    current = 0
  }

  function reveal(workspace: HTMLElement) {
    if (!selected) {
      return
    }
    const rect = selected.getBoundingClientRect()
    const area = workspace.getBoundingClientRect()
    workspace.scrollBy(0, rect.top - area.top + (rect.height - area.height) / 2)
    const overflow = selected.startContainer.parentElement?.closest('pre,.md-table')
    if (overflow && overflow.scrollWidth > overflow.clientWidth) {
      const left = overflow.getBoundingClientRect().left
      overflow.scrollBy(rect.left - left + (rect.width - overflow.clientWidth) / 2, 0)
    }
  }

  function find(query: string, step: number, host: MarkdownHost) {
    if (!step || !query) {
      reset()
      if (query) {
        index ??= indexArticle(article)
        // 使用转义后的字面量匹配，避免大小写转换改变原文偏移。
        const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const pattern = new RegExp(literal, 'giu')
        size = query.length
        for (const hit of index.text.matchAll(pattern)) {
          hits.push(hit.index)
        }
        // 高频单字仍按全部命中循环，但只绘制至多 1000 个次要高亮。
        if (hits.length && CSS.highlights) {
          const matches = new Highlight()
          for (const start of hits.slice(0, 1000)) {
            matches.add(index.range(start, start + size))
          }
          CSS.highlights.set('md-matches', matches)
        }
      }
    }
    if (hits.length && index) {
      current = (current + step + hits.length) % hits.length
      const start = hits[current]
      selected = index.range(start, start + size)
      if (CSS.highlights) {
        CSS.highlights.set('md-selected', new Highlight(selected))
      } else {
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(selected)
      }
      host.compact()
      reveal(host.workspace)
    }
    return { current: hits.length ? current + 1 : 0, total: hits.length }
  }
  return { find, reveal, reset }
}

export async function parseMarkdown(
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<MarkdownDocument> {
  const { parts, warnings } = await readMarkdown(bytes, signal)
  signal.throwIfAborted()
  const content = await build(parts, signal)
  const { article } = content
  const search = articleSearch(article)
  let host: MarkdownHost
  const { outline, update, reveal } = createOutline(content, heading => {
    host.compact()
    heading.focus({ preventScroll: true })
    host.workspace.scrollBy(
      0,
      heading.getBoundingClientRect().top - host.workspace.getBoundingClientRect().top - 20,
    )
  })
  // 窄屏查找时目录会先收起，再打开时同一个选中项不会再次触发 select。
  const sidebarResize = new ResizeObserver(reveal)
  const onScroll = () => update(host.workspace)
  return {
    format: 'md',
    warnings,
    mount(target) {
      host = target
      host.workspace.append(article)
      host.thumbs.append(outline)
      sidebarResize.observe(host.thumbs.closest('aside') ?? host.thumbs)
      host.workspace.scrollTo(0, 0)
      host.workspace.addEventListener('scroll', onScroll)
      onScroll()
    },
    find(query, step) {
      return search.find(query, step, host)
    },
    zoom(percent, mode) {
      const scale = mode === 'manual' ? Math.max(10, Math.min(200, Math.round(percent))) : 100
      article.style.fontSize = (16 * scale) / 100 + 'px'
      article.style.maxWidth = mode === 'fit' ? 'none' : ''
      host.setScale(scale)
      search.reveal(host.workspace)
      onScroll()
    },
    destroy() {
      sidebarResize.disconnect()
      host?.workspace.removeEventListener('scroll', onScroll)
      search.reset()
      article.remove()
      outline.remove()
    },
  }
}
