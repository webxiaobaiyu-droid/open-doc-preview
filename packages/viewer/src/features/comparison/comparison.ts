import type { Settings } from '../../config/config.js'
import type { Prepared } from '../../documents/prepare.js'
import { byId } from '../../ui/dom.js'
import { acceptFormats } from '@open-doc-preview/core/file-limits'
import { PreviewError, documentIssue } from '@open-doc-preview/core/errors'
import { formatOf } from '../../documents/formats.js'
import { readDocument } from '../../documents/open-document.js'
import { linesOf, compareCells, compareLines, type Line, type Difference } from './review-diff.js'

const groupSize = 150
const tables = ['csv', 'xls', 'xlsx']
const documents = ['doc', 'docx', 'pdf', 'ppt', 'pptx', 'md', 'txt', 'json']

function side(line: Line | undefined, other: Line | undefined, changed: boolean) {
  const cell = document.createElement('div')
  if (!line) {
    return cell
  }
  const label = document.createElement('small')
  label.textContent = line.label
  cell.append(label)
  if (!changed) {
    cell.append(line.text)
    return cell
  }
  cell.className = 'changed'
  // 只强调共同前后缀之间的修改。长文本直接切片，避免按字符展开整格内容。
  const { text } = line
  const ref = other?.text ?? ''
  let start = 0
  let end = 0
  const limit = Math.min(text.length, ref.length)
  while (start < limit && text[start] === ref[start]) {
    start++
  }
  // 避免把同一代理对的高低位分到两个 DOM 节点。
  if (start && text.charCodeAt(start - 1) >= 0xd800 && text.charCodeAt(start - 1) <= 0xdbff) {
    start--
  }
  while (end < limit - start && text.at(-end - 1) === ref.at(-end - 1)) {
    end++
  }
  if (
    end &&
    text.charCodeAt(text.length - end) >= 0xdc00 &&
    text.charCodeAt(text.length - end) <= 0xdfff
  ) {
    end--
  }
  const mark = document.createElement('mark')
  mark.textContent = text.slice(start, text.length - end)
  cell.append(text.slice(0, start), mark, text.slice(text.length - end))
  return cell
}

function showComparison(rows: Difference[], original: string, revision: string) {
  const dialog = byId('comparison', 'dialog')
  const list = byId('diffRows')
  const previous = byId('prevDiff', 'button')
  const next = byId('nextDiff', 'button')
  const back = byId('prevBatch', 'button')
  const forward = byId('nextBatch', 'button')
  const changes: number[] = []
  rows.forEach((row, index) => {
    if (row.changed) {
      changes.push(index)
    }
  })
  byId('originalName').textContent = '原文 · ' + original
  byId('revisionName').textContent = '对比 · ' + revision
  let group = -1
  let selected = -1
  function render(start: number, index = -1) {
    selected = index
    const active = changes[index]
    const offset = Math.floor(start / groupSize) * groupSize
    if (offset !== group) {
      group = offset
      list.replaceChildren()
      for (const { left, right, changed } of rows.slice(group, group + groupSize)) {
        const row = document.createElement('div')
        row.append(side(left, right, changed), side(right, left, changed))
        list.append(row)
      }
      list.scrollTop = 0
      const stop = Math.min(group + groupSize, rows.length)
      byId('diffBatch').textContent = group + 1 + '–' + stop + ' / ' + rows.length
      back.disabled = group === 0
      forward.disabled = stop === rows.length
    }
    const first = changes.findIndex(i => i >= group)
    previous.disabled = selected >= 0 ? selected === 0 : first === 0 || !changes.length
    next.disabled = selected >= 0 ? selected === changes.length - 1 : first === -1
    byId('diffCount').textContent = !changes.length
      ? '未发现文字差异'
      : (selected < 0 ? '共 ' : selected + 1 + ' / ') + changes.length + ' 处差异'
    list.querySelector('[aria-current]')?.removeAttribute('aria-current')
    if (active !== undefined) {
      const row = list.children[active - group]!
      row.setAttribute('aria-current', 'true')
      const rect = row.getBoundingClientRect()
      list.scrollTop +=
        rect.top -
        list.getBoundingClientRect().top -
        Math.max(0, (list.clientHeight - rect.height) / 2)
    }
  }
  function move(delta: number) {
    const index =
      selected >= 0
        ? selected + delta
        : delta > 0
          ? changes.findIndex(i => i >= group)
          : changes.findLastIndex(i => i < group)
    if (changes[index] !== undefined) {
      render(changes[index], index)
    }
  }
  previous.onclick = () => move(-1)
  next.onclick = () => move(1)
  back.onclick = () => render(group - groupSize)
  forward.onclick = () => render(group + groupSize)
  byId('closeCompare').onclick = () => dialog.close()
  function clear() {
    if (dialog.open) {
      return
    }
    list.replaceChildren()
    byId('diffBatch').textContent = byId('diffCount').textContent = ''
    byId('originalName').textContent = byId('revisionName').textContent = ''
    previous.onclick = next.onclick = back.onclick = forward.onclick = dialog.onclose = null
  }
  dialog.onclose = clear
  dialog.showModal()
  render(changes[0] ?? 0, changes.length ? 0 : -1)
  return clear
}

export function createComparison(settings: Settings) {
  const choose = byId('chooseRevision')
  const status = byId('compareStatus')
  let clearDialog: (() => void) | undefined
  let task: AbortController | undefined
  function cancel() {
    task?.abort()
    task = undefined
    choose.textContent = '选择对比文件'
    status.textContent = ''
    const dialog = byId('comparison', 'dialog')
    dialog.close()
    // close 事件异步触发。切换用户时同步释放旧文本和事件闭包。
    clearDialog?.()
    clearDialog = undefined
  }
  choose.onclick = () => (task ? cancel() : byId('revisionFile', 'input').click())

  function bind(current: Prepared, name: string) {
    const picker = byId('revisionFile', 'input')
    const sheet = current.content.kind === 'sheets'
    const formats = sheet ? tables : documents
    const accepted = settings.limits().allowedFormats.filter(f => formats.includes(f))
    picker.accept = acceptFormats(accepted)
    byId('compareTools').hidden = settings.display.showOpen === false || !accepted.length
    picker.onchange = async () => {
      const file = picker.files?.[0]
      picker.value = ''
      if (!file || task || settings.display.showOpen === false) {
        return
      }
      task = new AbortController()
      const { signal } = task
      choose.textContent = '取消对比'
      status.textContent = '正在提取文字…'
      let next: Prepared | undefined
      try {
        const limits = settings.limits()
        const { extension } = formatOf(file.name, file.size, limits)
        if (!formats.includes(extension)) {
          throw new PreviewError(
            sheet
              ? '请选择 Excel 或 CSV 文件。'
              : '请选择 Word、PDF、演示文稿、Markdown、TXT 或 JSON 文件。',
          )
        }
        const a = linesOf(current.content)
        next = (
          await readDocument(file, file.name, signal, limits, {
            layoutSliceMs: settings.display.layoutSliceMs,
          })
        ).prepared
        signal.throwIfAborted()
        const b = linesOf(next.content)
        clearDialog = showComparison(
          sheet ? compareCells(a, b) : compareLines(a, b),
          name,
          file.name,
        )
        status.textContent = next.result.warnings.join(' · ')
      } catch (error) {
        if (!signal.aborted) {
          status.textContent = documentIssue(error).message
        }
      } finally {
        next?.destroy()
        if (!signal.aborted) {
          task = undefined
          choose.textContent = '选择对比文件'
        }
      }
    }
  }
  return {
    bind,
    reset() {
      cancel()
      byId('revisionFile', 'input').onchange = null
    },
  }
}
