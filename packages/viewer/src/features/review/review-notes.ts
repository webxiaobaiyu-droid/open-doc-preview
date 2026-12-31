import { notesCleared } from '../storage/stored-notes.js'
import type { ReadingPosition } from '@open-doc-preview/sdk'
import type { Quote } from '../search/search.js'
import { validPosition } from '../../bridge/bridge.js'
import { byId } from '../../ui/dom.js'
import {
  transientId,
  fileVersion,
  localSettings,
  storageKey,
  onLocalSettings,
} from '../storage/local-settings.js'
import { MiB } from '@open-doc-preview/core/file-limits'

interface Note {
  position: ReadingPosition
  body: string
  quote?: Quote | undefined
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// 忽略附加字段，只保留可用于定位的数据。整份文件通过校验后再合并。
function readNote(value: unknown, current: ReadingPosition): Note {
  if (
    !record(value) ||
    typeof value.body !== 'string' ||
    !value.body.trim() ||
    value.body.length > 1000
  ) {
    throw Error()
  }
  const { position: p, quote } = value
  if (
    !validPosition(p) ||
    p.documentId !== current.documentId ||
    p.format !== current.format ||
    p.kind !== current.kind
  ) {
    throw Error()
  }
  const common = { format: p.format, documentId: p.documentId }
  let position: ReadingPosition
  if (p.kind === 'pages') {
    position = { ...common, kind: p.kind, page: p.page, x: p.x, y: p.y, zoom: p.zoom }
  } else if (p.kind === 'sheets') {
    if (p.sheet.length > 255 || !/^[A-Z]{1,3}[1-9][0-9]{0,6}$/.test(p.address)) {
      throw Error()
    }
    position = {
      ...common,
      kind: p.kind,
      sheet: p.sheet,
      address: p.address,
      x: p.x,
      y: p.y,
      zoom: p.zoom,
    }
  } else {
    position = { ...common, kind: p.kind, progress: p.progress, zoom: p.zoom }
    if (position.kind === 'json' && p.kind === 'json' && p.formatted !== undefined) {
      position.formatted = p.formatted
    }
  }
  const note: Note = { position, body: value.body }
  if (quote !== undefined) {
    if (
      !record(quote) ||
      p.kind === 'sheets' ||
      typeof quote.text !== 'string' ||
      !quote.text.trim() ||
      quote.text.length > 512 ||
      typeof quote.offset !== 'number' ||
      !Number.isSafeInteger(quote.offset) ||
      quote.offset < 0
    ) {
      throw Error()
    }
    note.quote = { offset: quote.offset, text: quote.text }
  }
  return note
}

export function importNotes(data: unknown, current: ReadingPosition) {
  if (
    !record(data) ||
    data.version !== 1 ||
    !Array.isArray(data.notes) ||
    data.notes.length > 100
  ) {
    throw Error()
  }
  return data.notes.map((note: unknown) => readNote(note, current))
}

function label(p: ReadingPosition) {
  if (p.kind === 'pages') {
    return '第 ' + p.page + ' 页'
  }
  if (p.kind === 'sheets') {
    return p.sheet + '!' + p.address
  }
  return '阅读进度 ' + Math.round(p.progress * 100) + '%'
}

export function createNotes(
  signal: AbortSignal,
  standalone: boolean,
  position: () => ReadingPosition,
  capture: () => Quote | undefined,
  jump: (position: ReadingPosition, quote?: Quote) => void,
) {
  const status = byId('noteStatus')
  const list = byId('noteList')
  const input = byId('noteText', 'textarea')
  const add = byId('addNote', 'button')
  const download = byId('exportNotes', 'button')
  const upload = byId('importNotes', 'button')
  const entries = new Map<string, Note[]>()
  let anchor: ReadingPosition
  let quote: Quote | undefined
  let key = ''
  let versionId = ''
  let revision = 0
  let transient = false
  let local = false
  const hint = byId('noteStorage')
  // 比较上次读取的快照，避免用旧页面覆盖其他标签页刚更新的批注。
  const snapshots = new Map<string, string | null>()
  const maySave = () => local && localSettings().annotations
  function restoreStored() {
    hint.textContent = maySave() ? '批注保存在此浏览器' : '刷新前请导出批注'
    if (!maySave() || snapshots.has(key)) {
      return
    }
    try {
      const snapshot = localStorage.getItem(storageKey('notes:' + key))
      if (snapshot) {
        const loaded = importNotes(JSON.parse(snapshot), anchor)
        if (!merge(loaded)) {
          throw Error()
        }
      }
      snapshots.set(key, snapshot)
    } catch {
      hint.textContent = '本地批注未载入，请先导出'
    }
  }
  function persist() {
    if (!maySave()) {
      return
    }
    try {
      const name = storageKey('notes:' + key)
      if (localStorage.getItem(name) !== snapshots.get(key)) {
        throw Error()
      }
      const notes = entries.get(key)
      const snapshot = notes?.length ? JSON.stringify({ version: 1, notes }) : null
      if (snapshot) {
        localStorage.setItem(name, snapshot)
      } else {
        localStorage.removeItem(name)
      }
      snapshots.set(key, snapshot)
      hint.textContent = '已保存到此浏览器'
    } catch {
      hint.textContent = '未保存，请导出批注'
      status.textContent = '存储空间不足或本地批注已变化，请先导出当前批注。'
    }
  }
  onLocalSettings(() => {
    if (local) {
      restoreStored()
      render()
    }
  }, signal)
  notesCleared.addEventListener(
    'clear',
    () => {
      for (const [id, snapshot] of snapshots) {
        if (snapshot) {
          entries.delete(id)
        }
      }
      snapshots.clear()
      if (local) {
        restoreStored()
        render()
        status.textContent = '已清除本地保存的批注。'
      }
    },
    { signal },
  )

  function updateAnchor() {
    anchor = position()
    anchor.documentId = versionId || anchor.documentId
    quote = capture()
    byId('noteAnchor').textContent = label(anchor)
    byId('noteQuote').textContent = quote?.text ?? ''
    byId('noteQuote').hidden = !quote
  }
  byId('refreshAnchor').onmousedown = event => event.preventDefault()
  byId('refreshAnchor').onclick = updateAnchor

  function render() {
    const notes = entries.get(key) ?? []
    list.replaceChildren()
    download.disabled = !notes.length
    byId('noteCount').textContent = String(notes.length)
    for (const note of notes) {
      const row = document.createElement('div')
      const go = document.createElement('button')
      const title = document.createElement('b')
      title.textContent = label(note.position)
      go.append(title)
      if (note.quote) {
        const excerpt = document.createElement('blockquote')
        excerpt.textContent = note.quote.text
        go.append(excerpt)
      }
      go.append(note.body)
      go.onclick = () => {
        try {
          jump({ ...note.position, documentId: position().documentId }, note.quote)
        } catch {
          status.textContent = '原文或位置不匹配，无法定位此批注。'
        }
      }
      const remove = document.createElement('button')
      remove.textContent = '删除'
      remove.onclick = () => {
        notes.splice(notes.indexOf(note), 1)
        if (!notes.length) {
          entries.delete(key)
        }
        render()
        status.textContent = '已删除批注。'
        persist()
      }
      row.append(go, remove)
      list.append(row)
    }
  }

  function merge(newNotes: Note[]) {
    const notes = entries.get(key) ?? []
    const unique = new Map([...notes, ...newNotes].map(note => [JSON.stringify(note), note]))
    const count = [...entries.values()].reduce((n, group) => n + group.length, 0)
    if (unique.size > 100 || count + unique.size - notes.length > 500) {
      status.textContent = '每份文档最多 100 条，本次会话最多 500 条。请先导出并清理部分批注。'
      return false
    }
    if (unique.size) {
      entries.set(key, [...unique.values()])
    }
    status.textContent =
      '新增 ' + (unique.size - notes.length) + ' 条批注。' + (transient ? '仅限本次打开。' : '')
    return true
  }
  function save(newNotes: Note[]) {
    if (!merge(newNotes)) {
      return false
    }
    render()
    persist()
    return true
  }
  byId('noteForm', 'form').onsubmit = event => {
    event.preventDefault()
    if (!key || !input.value.trim()) {
      return
    }
    const note = readNote({ position: anchor, body: input.value.trim(), quote }, anchor)
    if (save([note])) {
      input.value = ''
      updateAnchor()
    }
  }
  download.onclick = () => {
    const link = document.createElement('a')
    const json = JSON.stringify({ version: 1, notes: entries.get(key) })
    link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    link.download = 'odp-notes.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  upload.onclick = () => byId('noteFile', 'input').click()
  byId('noteFile', 'input').onchange = async () => {
    const picker = byId('noteFile', 'input')
    const file = picker.files?.[0]
    picker.value = ''
    if (!file || !key) {
      return
    }
    const request = revision
    try {
      if (file.size > 2 * MiB) {
        throw Error()
      }
      const data: unknown = JSON.parse(await file.text())
      if (request === revision) {
        save(importNotes(data, anchor))
      }
    } catch {
      if (request === revision) {
        status.textContent = '导入失败。请使用同一文档版本导出的批注文件，最大 2 MiB。'
      }
    }
  }

  function reset() {
    revision++
    local = false
    key = versionId = input.value = status.textContent = ''
    quote = undefined
    hint.textContent = ''
    byId('noteQuote').textContent = ''
    byId('noteAnchor').textContent = ''
    add.disabled = upload.disabled = true
    render()
  }
  return {
    clearSession() {
      entries.clear()
      snapshots.clear()
      reset()
    },
    reset,
    async open(file: Blob | undefined, id: string | undefined) {
      const request = ++revision
      updateAnchor()
      add.disabled = upload.disabled = true
      status.textContent = '正在核对文档版本…'
      const current = position()
      let version = id
      if (!version && file && crypto.subtle) {
        try {
          version = await fileVersion(file)
        } catch {
          // 本地文件可能在打开后被替换，不能再按原文件跨次恢复。
        }
      }
      if (request !== revision) {
        return
      }
      transient = !version
      versionId = version ?? (versionId || transientId('session-'))
      key = JSON.stringify([current.format, versionId])
      anchor.documentId = versionId
      local =
        !transient && (standalone ? !id && file instanceof File : !!id || file instanceof File)
      restoreStored()
      add.disabled = upload.disabled = false
      status.textContent = transient
        ? '未提供稳定版本，批注只适用于本次打开。'
        : ['doc', 'docx', 'md', 'txt', 'json'].includes(current.format)
          ? '选中文字后点击「更新位置」，可引用原文。'
          : current.kind === 'sheets'
            ? '在表格中选中单元格，再点击「更新位置」。'
            : '批注将记录当前页和阅读位置。'
      render()
    },
  }
}
