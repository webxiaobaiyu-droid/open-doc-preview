import { createViewer } from '@open-doc-preview/sdk'

const menu = document.querySelector('nav')!
const toggle = document.getElementById('toggle')!
function showMenu(open: boolean) {
  toggle.setAttribute('aria-expanded', String(open))
  menu.classList.toggle('visible', open)
}
toggle.onclick = () => showMenu(!menu.classList.contains('visible'))
document.addEventListener('click', event => {
  if (event.target instanceof Node && !toggle.contains(event.target)) {
    showMenu(false)
  }
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.classList.contains('visible')) {
    showMenu(false)
    toggle.focus()
  }
})

const panels = document.querySelectorAll<HTMLButtonElement>('[data-panel]')
function selectPanel(id: string) {
  for (const button of panels) {
    const selected = button.dataset.panel === id
    button.setAttribute('aria-pressed', String(selected))
    document.getElementById(button.dataset.panel!)!.hidden = !selected
  }
}
for (const button of panels) {
  button.onclick = () => selectPanel(button.dataset.panel!)
}
document.querySelector<HTMLAnchorElement>('.metrics a[href="#bench"]')!.onclick = () =>
  selectPanel('large')
document.querySelector<HTMLAnchorElement>('a[href="#method"]')!.onclick = () => {
  document.querySelector<HTMLDetailsElement>('#method')!.open = true
}

const demo = document.getElementById('demo')!
const current = document.getElementById('current')!
const notice = document.getElementById('status')!
const file = document.querySelector<HTMLInputElement>('#file')!
const samples: Record<string, [string, string]> = {
  word: ['alpine.docx', '阿尔卑斯山徒步指南.docx'],
  excel: ['preview/sheet.xlsx', '城市漫步点位表.xlsx'],
  ppt: ['preview/objects.pptx', '步道流量与图表.pptx'],
  pdf: ['preview/report.pdf', 'Open Doc Preview 技术概览.pdf'],
  md: ['preview/guide.md', '给网页加上文档预览.md'],
  peak: ['preview/illustrated.docx', '滨河步道客流观察.docx'],
  ferry: ['preview/slides.pptx', '滨河步道观察报告.pptx'],
  sum: ['preview/sheet.xls', '滨河步道客流表.xls'],
}
const demos = document.querySelectorAll<HTMLButtonElement>('[data-demo], [data-cite]')
const viewer = createViewer('#viewer', { baseUrl: 'preview/embed.html', title: 'ODP 文档预览' })
let request = 0

// 拖入 iframe 和在全屏工具栏打开文件也会触发 loaded。只在成功后更新选中状态。
viewer.on('loaded', result => {
  const name = viewer.element.contentDocument?.getElementById('filename')?.textContent
  current.textContent = name || result.format.toUpperCase()
  const engine =
    result.format === 'pdf' ? '自研 PDF' : result.format === 'md' ? 'Markdown' : 'JavaScript'
  document.getElementById('runtime')!.textContent = engine + ' · 本地渲染'
  for (const button of demos) {
    const sample = samples[button.dataset.demo ?? button.dataset.cite ?? '']
    const selected = !!sample && sample[1] === name
    button.setAttribute('aria-pressed', String(selected))
  }
})
async function openFile(source: File | string) {
  const task = ++request
  notice.hidden = true
  let locating = false
  try {
    if (typeof source === 'string') {
      const sample = Object.hasOwn(samples, source) && samples[source]
      if (!sample) {
        return
      }
      const [url, fileName] = sample
      await viewer.open(url, { fileName })
      if (task !== request) {
        return
      }
      locating = true
      if (source === 'sum') {
        await viewer.goToCell('客流记录', 'E11')
        if (task === request) {
          current.textContent = fileName + ' · 客流记录!E11'
        }
      } else if (source === 'peak' || source === 'ferry') {
        const match = await viewer.search(source === 'peak' ? '126 人次' : '72 人次走向轮渡站')
        if (match.total !== 1) {
          throw Error('未找到唯一出处')
        }
      }
    } else {
      demo.scrollIntoView({ block: 'start' })
      await viewer.open(source)
    }
  } catch (error) {
    // 文件错误由预览器原位显示，握手失败时才需要宿主提示。
    if (task !== request || (error instanceof Error && error.name === 'AbortError')) {
      return
    }
    if (!viewer.element.isConnected) {
      notice.hidden = false
      notice.textContent = '预览器未能启动，请刷新页面重试。'
    } else if (locating) {
      notice.hidden = false
      notice.textContent = '示例已打开，未能准确定位引用，请在文档内查找。'
    }
  }
}
for (const button of demos) {
  button.onclick = () => openFile(button.dataset.demo ?? button.dataset.cite!)
}
for (const id of ['open', 'choose']) {
  document.getElementById(id)!.onclick = () => file.click()
}
file.onchange = () => {
  const selected = file.files?.[0]
  if (selected) {
    void openFile(selected)
  }
  file.value = ''
}
const drop = document.querySelector<HTMLElement>('.drop')!
window.addEventListener('dragover', event => {
  if (event.dataTransfer?.types.includes('Files')) {
    event.preventDefault()
    drop.hidden = false
  }
})
window.addEventListener('dragleave', event => {
  if (!event.relatedTarget) {
    drop.hidden = true
  }
})
window.addEventListener('drop', event => {
  event.preventDefault()
  drop.hidden = true
  const chosen = event.dataTransfer?.files[0]
  if (chosen) {
    void openFile(chosen)
  }
})
void openFile('word')

const snippets: Record<string, string> = {
  js: `import { createViewer } from 'open-doc-preview'
import 'open-doc-preview/style.css'

const viewer = createViewer('#preview', {
  baseUrl: '/preview/index.html',
})
await viewer.open('/preview/illustrated.docx')
await viewer.search('126 人次')

// 页面卸载时调用 viewer.destroy()`,
  react: `import { DocPreview } from 'open-doc-preview/react'

export default function Reader() {
  return (
    <DocPreview style={{ height: '80vh' }}
      baseUrl="/preview/index.html"
      src="/preview/sample.docx" />
  )
}`,
  vue: `<script setup>
import { DocPreview } from 'open-doc-preview/vue'
</script>

<template>
  <DocPreview style="height: 80vh"
    base-url="/preview/index.html"
    src="/preview/sample.docx" />
</template>`,
  iframe: `<iframe
  title="文档预览"
  src="/preview/index.html?url=sample.docx"
  style="width: 100%; height: 80vh; border: 0"
  allowfullscreen
></iframe>`,
}
const code = document.querySelector('pre code')!
const tabs = document.querySelectorAll<HTMLButtonElement>('[data-code]')
const copied = document.getElementById('copied')!
function showExample(type: string) {
  const snippet = Object.hasOwn(snippets, type) && snippets[type]
  if (!snippet) {
    return
  }
  for (const button of tabs) {
    button.setAttribute('aria-pressed', String(button.dataset.code === type))
  }
  copied.textContent = ''
  code.replaceChildren()
  const tokens =
    /(\/\/[^\n]*|'[^']*'|"[^"]*"|\b(?:const|import|from|await|return|export|function|default)\b)/g
  for (const part of snippet.split(tokens)) {
    if (!part) {
      continue
    }
    const token = document.createElement('span')
    token.className = part.startsWith('//')
      ? 'comment'
      : /^['"]/.test(part)
        ? 'string'
        : /^[a-z]+$/.test(part)
          ? 'keyword'
          : ''
    token.textContent = part
    code.append(token)
  }
}
for (const button of tabs) {
  button.onclick = () => showExample(button.dataset.code!)
}
showExample('js')
let reset: number
document.getElementById('copy-code')!.onclick = async () => {
  try {
    await navigator.clipboard.writeText(code.textContent)
    copied.textContent = '已复制'
  } catch {
    window.getSelection()?.selectAllChildren(code)
    copied.textContent = '已选中，请手动复制'
  }
  clearTimeout(reset)
  reset = window.setTimeout(() => {
    copied.textContent = ''
  }, 2200)
}
