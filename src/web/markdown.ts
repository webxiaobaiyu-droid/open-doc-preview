import { PreviewError, abortReason } from './errors.js'
import type { MarkdownDocument, MarkdownHost } from './extra.js'
import type { Part, Content } from './markdown-worker.js'
import { articleSearch } from './markdown-search.js'
import { defaults, checkFileSize } from './file-limits.js'

async function readMarkdown(bytes: Uint8Array, signal: AbortSignal, limits = defaults) {
  signal.throwIfAborted()
  checkFileSize('md', bytes.byteLength, limits)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new PreviewError('Markdown 需要使用 UTF-8 编码')
  }
  if (!text.trim()) {
    throw new PreviewError('Markdown 文档为空')
  }
  if (
    text.startsWith('%PDF-') ||
    bytes.some(byte => byte < 32 && byte !== 9 && byte !== 10 && byte !== 13)
  ) {
    throw new PreviewError('无法识别 Markdown 文本，请检查文件格式')
  }
  const worker = new Worker(new URL('./markdown-worker.js', import.meta.url), { type: 'module' })
  const lifetime = new AbortController()
  try {
    return await new Promise<Content>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<Content | string>) =>
        typeof data === 'string' ? reject(new PreviewError(data)) : resolve(data)
      worker.onerror = () => reject(new PreviewError('无法加载 Markdown 解析器'))
      const timeout = setTimeout(
        () => reject(new PreviewError('Markdown 解析超时，请减少内容或嵌套层数')),
        limits.markdownTimeoutMs,
      )
      lifetime.signal.onabort = () => clearTimeout(timeout)
      signal.addEventListener('abort', () => reject(abortReason(signal)), {
        signal: lifetime.signal,
      })
      worker.postMessage({
        text,
        maxNodes: limits.maxMarkdownNodes,
        maxDepth: limits.maxMarkdownDepth,
      })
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
    if (!parent) {
      throw new PreviewError('Markdown 内容层级无效')
    }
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
  const targets = new Map<string, { heading: HTMLElement; button: HTMLButtonElement }>()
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
    heading.id = 'md-heading-' + i
    heading.tabIndex = -1
    const button = document.createElement('button')
    button.textContent = button.title = label
    button.style.paddingInlineStart = 8 + (Number(heading.tagName[1]) - 1) * 10 + 'px'
    button.onclick = () => {
      jump(heading)
      select(button)
    }
    targets.set(id, { heading, button })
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
    const target = targets.get(id)
    if (target) {
      link.href = '#' + target.heading.id
      link.onclick = event => {
        event.preventDefault()
        jump(target.heading)
        select(target.button)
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
      const heading = headings[middle]
      if (heading && heading.getBoundingClientRect().top <= top) {
        low = middle + 1
      } else {
        high = middle
      }
    }
    select(buttons[Math.max(0, low - 1)])
  }
  return { outline, update, reveal }
}

export async function parseMarkdown(
  bytes: Uint8Array,
  signal: AbortSignal,
  limits = defaults,
): Promise<MarkdownDocument> {
  const { parts, warnings } = await readMarkdown(bytes, signal, limits)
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
