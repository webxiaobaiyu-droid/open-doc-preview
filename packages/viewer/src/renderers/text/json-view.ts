import { parseJson } from '@open-doc-preview/core/json'
import { defaults } from '@open-doc-preview/core/file-limits'
import { articleSearch } from '../markdown/markdown-search.js'
import { createArticle, type ArticleDocument, type ArticleHost } from './extra.js'

export function readJson(bytes: Uint8Array, limits = defaults): ArticleDocument {
  const data = parseJson(bytes, limits)
  const article = document.createElement('article')
  article.id = 'plainText'
  const body = document.createElement('div')
  body.id = 'jsonText'
  const controls = document.createElement('div')
  // 控件文案不进入正文索引，空白变动后丢弃旧 Range 和旧偏移。
  const search = articleSearch(body, controls)
  const view = createArticle('json', article, data.warnings, undefined, search)
  let host: ArticleHost
  let formatted = data.formatted !== undefined
  const text = (pretty = true) => (pretty ? (data.formatted ?? data.text) : data.text)
  body.textContent = text()

  function show(pretty: boolean) {
    if (pretty === formatted || data.formatted === undefined) {
      return
    }
    const { workspace } = host
    const extent = workspace.scrollHeight - workspace.clientHeight
    const progress = extent > 0 ? workspace.scrollTop / extent : 0
    search.invalidate()
    formatted = pretty
    body.textContent = text(pretty)
    sync()
    workspace.scrollTop = progress * (workspace.scrollHeight - workspace.clientHeight)
    host.textChanged()
  }
  function button(label: string, pretty: boolean) {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = label
    control.setAttribute('aria-controls', body.id)
    control.onclick = () => show(pretty)
    return control
  }
  const pretty = button('格式化', true)
  const original = button('原文', false)
  function sync() {
    pretty.setAttribute('aria-pressed', String(formatted))
    original.setAttribute('aria-pressed', String(!formatted))
  }
  if (data.formatted !== undefined) {
    controls.id = 'jsonView'
    controls.setAttribute('role', 'group')
    controls.setAttribute('aria-label', 'JSON 视图')
    sync()
    controls.append(pretty, original)
    article.append(controls)
  }
  article.append(body)
  return {
    ...view,
    mount(target) {
      host = target
      view.mount(target)
    },
    json: {
      get formatted() {
        return formatted
      },
      show,
      text,
    },
  }
}
