import { xmlRoot } from '../../shared/xml.js'
import { PreviewError } from '../../shared/errors.js'
import type { Workbook } from '../../model/model.js'
import {
  finishSheet,
  sheetBudget,
  type Sheet,
  type Cell,
  type Position,
  type Entry,
  type SheetBudget,
} from '../../model/sheet.js'
import { unzipSync, strFromU8 } from 'fflate/browser'
import { defaults, type Limits, checkFileSize, MiB } from '../../shared/file-limits.js'
import { formatNumber } from './xlsx-format.js'
import {
  attr,
  cellAddress,
  child,
  clamp,
  flag,
  list,
  maxCols,
  maxRows,
  number,
  refId,
  relationships,
} from './xlsx-xml.js'
import { readStyles } from './xlsx-styles.js'
import { applyConditions } from './xlsx-conditions.js'
import { readDrawings } from './xlsx-drawings.js'

interface Tab {
  name: string
  path: string
}

export type Archive = ReturnType<typeof openArchive>

export type Book = SheetBudget &
  ReturnType<typeof readStyles> & { strings: string[]; date1904: boolean }

export type SheetPart = ReturnType<typeof readSheet>

// 分批解压引用到的包内资源。各批次共用大小上限，已加载的路径只计一次。
function openArchive(bytes: Uint8Array, limits: Limits) {
  checkFileSize('xlsx', bytes.length, limits)
  let total = 0
  const loaded = new Map<string, Uint8Array>()

  function load(paths: string[]) {
    const wanted = new Set(paths.filter(path => path && !loaded.has(path)))
    const seen = new Set<string>()
    let count = 0
    const parts = unzipSync(bytes, {
      filter({ name, originalSize, size, compression }) {
        if (++count > 10000) {
          throw new PreviewError('工作簿包含的资源过多')
        }
        if (!wanted.has(name)) {
          return false
        }
        if (seen.has(name) || (compression === 0 && size !== originalSize)) {
          throw new PreviewError('工作簿资源重复或大小异常')
        }
        seen.add(name)
        total += originalSize
        if (originalSize > 8 * MiB || total > 24 * MiB) {
          throw new PreviewError('工作簿资源过大，单个资源限 8 MB，合计限 24 MB')
        }
        return true
      },
    })
    for (const [name, data] of Object.entries(parts)) {
      loaded.set(name, data)
    }
  }

  function xml(path: string, rootName: string) {
    const data = loaded.get(path)
    if (!data) {
      return
    }
    const source = strFromU8(data)
    if (/<!DOCTYPE/i.test(source)) {
      throw new PreviewError('不支持带有 DTD 的工作簿')
    }
    const root = xmlRoot(source)
    if (root.localName !== rootName) {
      throw new PreviewError('工作簿 XML 无法解析')
    }
    return root
  }

  return { load, xml, bytes: (path: string) => loaded.get(path) }
}

function richString(node: Element | undefined) {
  let text = ''
  for (const part of node?.children ?? []) {
    if (part.localName === 't') {
      text += part.textContent
    }
    if (part.localName === 'r') {
      text += child(part, 't')?.textContent || ''
    }
  }
  return text.replace(/_x([0-9a-f]{4})_/gi, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  )
}

function readCell(
  node: Element,
  styleId: number,
  book: Book,
  entries: Entry[] | null,
  pos: Position,
) {
  const style = book.styles[styleId] ?? book.defaultStyle
  const type = attr(node, 't') || 'n'
  const value = child(node, 'v')?.textContent ?? ''
  const isNumber = type === 'n' && value !== ''
  let text = value
  if (type === 's' && value !== '') {
    text = book.strings[Number(value)] ?? ''
  } else if (type === 'inlineStr') {
    text = richString(child(node, 'is'))
  } else if (type === 'b' && value !== '') {
    text = flag(value) ? 'TRUE' : 'FALSE'
  } else if (isNumber) {
    text = formatNumber(value, style.format, book.formats, book.date1904)
  }
  if (child(node, 'f')) {
    if (value === '') {
      book.warnings.add('部分公式没有缓存结果')
    } else {
      book.warnings.add('公式显示上次保存的结果')
    }
  }
  const align =
    style.cell.align ||
    (isNumber || type === 'd' ? 'right' : type === 'b' || type === 'e' ? 'center' : 'left')
  const cell: Cell = { ...style.cell, text, align }
  if (isNumber && value.trim() && Number.isFinite(+value)) {
    cell.number = +value
  }
  if (entries) {
    // 条件格式按原始数值比较，避免百分比、日期或显示精度影响排序和阈值。
    const cached =
      cell.number ??
      (['s', 'inlineStr', 'str'].includes(type) && text ? text.toLowerCase() : undefined)
    if (cached !== undefined) {
      entries.push({ ...pos, cell, value: cached })
    }
  }
  return cell
}

function readSheet(root: Element, { name, path }: Tab, book: Book) {
  const cells = new Map<string, Cell>()
  const merges = []
  const rules = list(root, 'conditionalFormatting')
  const entries: Entry[] | null = rules.length ? [] : null
  let rows = 1
  let cols = 1

  function extend(r: number, c: number) {
    if (
      r >= maxRows ||
      c >= maxCols ||
      r < 0 ||
      c < 0 ||
      !Number.isInteger(r) ||
      !Number.isInteger(c)
    ) {
      throw new PreviewError('单张工作表最多预览 10 万行、16384 列')
    }
    rows = Math.max(rows, r + 1)
    cols = Math.max(cols, c + 1)
  }

  const view = child(child(root, 'sheetViews'), 'sheetView')
  const pane = child(view, 'pane')
  const frozen = ['frozen', 'frozenSplit'].includes(attr(pane, 'state') ?? '')
  const freezeRows = frozen ? clamp(Math.floor(number(pane, 'ySplit')), 0, maxRows - 1) : 0
  const freezeCols = frozen ? clamp(Math.floor(number(pane, 'xSplit')), 0, maxCols - 1) : 0
  extend(freezeRows, freezeCols)
  const selections = list(view, 'selection')
  const selection =
    selections.find(s => attr(s, 'pane') === attr(pane, 'activePane')) ?? selections.at(-1)
  const activeCell = cellAddress(attr(selection, 'activeCell')) ?? { r: 0, c: 0 }
  const showGridLines = !['false', '0'].includes(attr(view, 'showGridLines') ?? '')
  const defaults = child(root, 'sheetFormatPr')
  // 列宽以字符为单位，按每字符 7 px 估算。行高以磅为单位，按 96 dpi 换算。
  const colWidth = (width: number) => clamp(Math.round(width * 7), 0, 1800)
  const rowHeight = (height: number) => clamp((height * 4) / 3, 0, 550)
  const defaultWidth = colWidth(number(defaults, 'defaultColWidth', 64 / 7))
  const defaultHeight = rowHeight(number(defaults, 'defaultRowHeight', 15))
  const widths: number[] = []
  const heights: number[] = []
  const colStyles: number[] = []
  for (const col of list(child(root, 'cols'), 'col')) {
    const start = number(col, 'min') - 1
    const end = number(col, 'max')
    if (
      start < 0 ||
      end > maxCols ||
      start >= end ||
      !Number.isInteger(start) ||
      !Number.isInteger(end)
    ) {
      continue
    }
    book.columnBudget -= end - start
    if (book.columnBudget < 0) {
      throw new PreviewError('列设置过多')
    }
    const width = flag(attr(col, 'hidden')) ? 0 : colWidth(number(col, 'width', defaultWidth / 7))
    const style = number(col, 'style')
    for (let c = start; c < end; c++) {
      widths[c] = width
      colStyles[c] = style
    }
  }
  let nextRow = 0
  for (const row of list(child(root, 'sheetData'), 'row')) {
    const r = number(row, 'r', nextRow + 1) - 1
    extend(r, 0)
    nextRow = r + 1
    heights[r] = flag(attr(row, 'hidden'))
      ? 0
      : rowHeight(number(row, 'ht', (defaultHeight * 3) / 4))
    let nextCol = 0
    for (const node of list(row, 'c')) {
      book.countCell()
      const pos = cellAddress(attr(node, 'r')) || { r, c: nextCol }
      extend(pos.r, pos.c)
      nextCol = pos.c + 1
      const style = number(node, 's', number(row, 's', colStyles[pos.c] || 0))
      const cell = readCell(node, style, book, entries, pos)
      book.characters -= cell.text.length
      if (book.characters < 0) {
        throw new PreviewError('工作簿文字内容过多')
      }
      cells.set(pos.r + ',' + pos.c, cell)
    }
  }
  for (const merge of list(child(root, 'mergeCells'), 'mergeCell')) {
    const [start, end] = (attr(merge, 'ref') || '').split(':').map(cellAddress)
    if (!start || !end || start.r > end.r || start.c > end.c) {
      continue
    }
    extend(end.r, end.c)
    book.mergeBudget -= (end.r - start.r + 1) * (end.c - start.c + 1)
    if (book.mergeBudget < 0 || merges.length >= 10000) {
      throw new PreviewError('合并区域过大')
    }
    merges.push({ ...start, r2: end.r, c2: end.c })
  }
  const sheet: Sheet = {
    name,
    rows,
    cols,
    widths,
    heights,
    cells,
    merges,
    freezeRows,
    freezeCols,
    showGridLines,
    activeCell,
    drawings: [],
  }
  const drawing = child(root, 'drawing')
  const id = refId(drawing)
  if (drawing && !id) {
    book.warnings.add('无法识别工作表图形引用')
  }
  if (entries) {
    applyConditions(rules, entries, book)
  }
  return {
    sheet,
    path,
    id,
    defaultWidth,
    defaultHeight: flag(attr(defaults, 'zeroHeight')) ? 0 : defaultHeight,
  }
}

export function parseXlsx(bytes: Uint8Array, limits = defaults): Workbook {
  const archive = openArchive(bytes, limits)
  const { load, xml } = archive
  load(['_rels/.rels'])
  const path =
    relationships(xml('_rels/.rels', 'Relationships'), '').byType.get('officeDocument') ||
    'xl/workbook.xml'
  const dir = path.slice(0, path.lastIndexOf('/') + 1)
  const rels = dir + '_rels/' + path.slice(dir.length) + '.rels'
  load([path, rels])
  const root = xml(path, 'workbook')
  if (!root) {
    throw new PreviewError('未找到 XLSX 工作簿')
  }
  const { byType, byId } = relationships(xml(rels, 'Relationships'), dir)
  const stylePath = byType.get('styles') || dir + 'styles.xml'
  const stringsPath = byType.get('sharedStrings') || dir + 'sharedStrings.xml'
  const themePath = byType.get('theme') || dir + 'theme/theme1.xml'
  const tabs = list(child(root, 'sheets'), 'sheet')
  const activeTab = number(child(child(root, 'bookViews'), 'workbookView'), 'activeTab')
  const visible: Tab[] = []
  const warnings = new Set<string>()
  const paths = new Set<string>()
  let active = 0
  tabs.forEach((tab, index) => {
    if (['hidden', 'veryHidden'].includes(attr(tab, 'state') ?? '')) {
      return
    }
    const part = byId.get(refId(tab) ?? '')
    if (part && part.type !== 'worksheet') {
      warnings.add('仅显示普通工作表')
      return
    }
    const path = part?.path ?? dir + 'worksheets/sheet' + (index + 1) + '.xml'
    if (paths.has(path)) {
      throw new PreviewError('重复的工作表引用')
    }
    paths.add(path)
    // activeTab 按原工作簿编号，过滤隐藏页和非工作表后要映射到可见列表。
    if (index === activeTab) {
      active = visible.length
    }
    visible.push({ path, name: attr(tab, 'name') || 'Sheet' + (index + 1) })
  })
  if (!visible.length) {
    throw new PreviewError('未找到可预览的工作表')
  }
  if (visible.length > limits.maxSheets) {
    throw new PreviewError('当前版本最多预览 ' + limits.maxSheets + ' 张工作表')
  }
  load([stylePath, stringsPath, themePath, ...paths])
  // 各表共用一份预算。字符数按单元格显示文本的长度累计，同一共享字符串被引用多次也要分别计数。
  const book: Book = {
    ...sheetBudget(warnings, limits.maxCells),
    date1904: flag(attr(child(root, 'workbookPr'), 'date1904')),
    strings: list(xml(stringsPath, 'sst'), 'si').map(richString),
    ...readStyles(xml(stylePath, 'styleSheet'), xml(themePath, 'theme')),
  }
  const parsed = visible.map(part => {
    const sheet = xml(part.path, 'worksheet')
    if (!sheet) {
      throw new PreviewError('未找到工作表内容')
    }
    return readSheet(sheet, part, book)
  })
  // 图片或图表可能伸出最后一个有值的单元格，先扩展范围，再补齐默认行高和列宽。
  const images = readDrawings(
    archive,
    parsed.filter(part => part.id),
    warnings,
  )
  const sheets = parsed.map(({ sheet, defaultWidth, defaultHeight }) =>
    finishSheet(sheet, defaultWidth, defaultHeight, book),
  )
  return { sheets, active, images, warnings: [...warnings] }
}
