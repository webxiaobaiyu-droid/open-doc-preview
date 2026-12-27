import type {
  Navigation,
  Glyph,
  Line,
  Run,
  Paragraph,
  TextStyle,
  Item,
  ImageRun,
  Paper,
  Page,
  Box,
  Budget,
  Engine,
} from './model.js'

type Tab = NonNullable<Paragraph['rightTab']>

interface WorkingLine extends Line {
  position: number
  end: number
  imageHeight: number
  hasText: boolean
  reserve?: number
  shrink?: number
}

type Unit =
  | { items: Item[]; advance: number; break?: never; floating?: never }
  | { break: 'line' | 'page'; floating?: never }
  | { floating: ImageRun; break?: never }

export interface MeasuredParagraph extends Paragraph {
  parts: Line[][]
  height?: number
}

const measure = document.createElement('canvas').getContext('2d')!
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const latin = /^[\p{Script=Latin}\p{Number}_'’]/u
const han = /\p{Script=Han}/u
const opening = /^[（《【「『〈“‘［｛〔〖([{]$/u
const closing = /^[，。？！：；、）》】」』〉”’…］｝〕〗％‰,.!?:;%)\]}]$/u
const sans = /黑|雅黑|苹方|等线|yahei|simhei|heiti|pingfang|dengxian|sans|arial|helvetica/i
const fixedCjk = /^(宋体|SimSun|仿宋|FangSong|楷体|KaiTi|黑体|SimHei)/i
const fullwidth = /^[×±÷℃％“”‘’\u2160-\u217f\u3000-\u30ff\uff01-\uff60]$/u
// 将字符按 Word 的字体槽位分组，混排时每种实际使用的字体都要参与行高度量。
const ascii = /\p{ASCII}/u
const highAnsi = /[\u0080-\u024f\u1e00-\u1eff]/u
const other = /[^\p{ASCII}\u0080-\u024f\u1e00-\u1eff]/u

function fontSize(run: TextStyle) {
  return Math.min(160, Math.max(1, Number(run.size) || 18))
}

function fontString(run: TextStyle, face: string | null | undefined) {
  const name = String(face || '').replace(/["\\\r\n]/g, '')
  let family = name ? '"' + name + '", ' : ''
  if (/楷体|KaiTi|SimKai/i.test(name)) {
    family += '"Kaiti SC", "KaiTi", '
  } else if (/仿宋|FangSong/i.test(name)) {
    family += '"STFangsong", "FangSong", '
  } else if (/Courier|Consolas|monospace/i.test(name)) {
    family += '"Courier New", monospace, '
  }
  const fallback = sans.test(name)
    ? '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
    : '"Songti SC", "SimSun", "Noto Serif CJK SC", serif'
  return (
    (run.italic ? 'italic ' : '') +
    (run.bold ? 'bold ' : '') +
    fontSize(run) +
    'px ' +
    family +
    fallback
  )
}

// 同一 w:r 内也会中西文混排。测量字宽、计算行高和绘制时要使用一致的字体选择规则。
function fonts(run: TextStyle) {
  const latin = run.latinFont || run.highAnsi
  const east = fontString(run, run.font || (sans.test(latin ?? '') ? latin : ''))
  const basic = latin ? fontString(run, latin) : east
  const extended = run.highAnsi && run.highAnsi !== latin ? fontString(run, run.highAnsi) : basic
  return { east, basic, extended }
}

// 链接覆盖整个文字范围，书签只落在首字素。避免在换行、跨页时复制定位点。
function navigation<T extends Item>(item: T, run: Navigation, first: boolean) {
  if (run.link) {
    item.link = run.link
  }
  if (first && run.bookmarks) {
    item.bookmarks = run.bookmarks
  }
  return item
}

function* glyphs(run: Run, docFormat?: boolean) {
  const size = fontSize(run)
  const script = run.script === 1 || run.script === 2
  const { east, basic, extended } = fonts(script ? { ...run, size: size * 0.52 } : run)
  let lastFont
  for (const { segment: text, index } of segmenter.segment(run.text || '')) {
    let font =
      text.charCodeAt(0) < 128
        ? basic
        : highAnsi.test(text[0]) && !(docFormat && /[×±÷]/.test(text))
          ? extended
          : east
    if (docFormat && !run.bold && /px "(宋体|SimSun)"/i.test(font)) {
      font = run.italic ? font.replace('italic ', 'italic 300 ') : '300 ' + font
    }
    if (font !== lastFont) {
      measure.font = lastFont = font
    }
    const measured = measure.measureText(text).width
    let width = measured
    // 旧版宋体的英文、数字是半角。替代字体的比例字宽会令表格中的数字意外换行。
    if (docFormat) {
      const em = size * (script ? 0.52 : 1)
      if (ascii.test(text) && fixedCjk.test(run.latinFont || run.highAnsi || run.font || '')) {
        width = em / 2
      } else if (fullwidth.test(text) || han.test(text)) {
        width = em
      }
      if (text === ' ' && run.font && /宋|仿|楷|黑/.test(run.font)) {
        width = em / 2
      }
      width = Math.max(0, width + (run.spacing || 0))
    }
    const item: Glyph = { text, x: 0, width, font, color: run.color || '#202936' }

    if (docFormat && ascii.test(text) && measured > width && width > 0) {
      item.fit = width
    }
    if (script) {
      item.dy = run.script === 1 ? -size / 2 : size / 9
    }
    yield navigation(item, run, index === 0)
  }
}

function markerUnit(run: Run, left: number, indent: number) {
  const { align, suffix, tab } = run.marker!
  const items = [...glyphs(run)]
  const width = items.reduce((sum, item) => sum + item.width, 0)
  const shift = align === 'right' ? width : align === 'center' ? width / 2 : 0
  let advance = -Math.min(left + indent, shift)
  for (const item of items) {
    item.x = advance
    advance += item.width
  }
  if (suffix === 'space') {
    advance += measure.measureText(' ').width
  }
  if (suffix === 'tab') {
    advance = Math.max(advance, (tab || left) - left - indent)
  }
  return { items, advance }
}

// 跨样式保留完整的拉丁单词，避免左括号落在行末、句号落在行首。超宽组合再按字素拆分。
function* units(
  p: Paragraph,
  firstWidth: number,
  inner: number,
  maxHeight: number,
  left: number,
  justify: boolean,
): Generator<Unit> {
  let items: Glyph[] = []
  let advance = 0
  let previous = ''
  let limit = firstWidth
  const spaceDN = p.autoSpaceDN ?? p.docFormat
  const spaceDE = p.autoSpaceDE ?? p.docFormat
  for (const run of p.runs) {
    if (run.break || run.image) {
      if (items.length) {
        yield { items, advance }
        limit = inner
      }
      items = []
      advance = 0
      previous = ''
      if (run.anchor) {
        yield { floating: run }
        continue
      }
      if (run.image) {
        // 只有首个单元必须避开首行缩进，后续图片可以换到使用完整段宽的新行。
        const scale = Math.min(1, limit / run.width, maxHeight / run.height)
        const width = run.width * scale
        yield {
          items: [
            navigation({ image: run.image, x: 0, width, height: run.height * scale }, run, true),
          ],
          advance: width,
        }
      } else {
        yield { break: run.break! }
      }
      limit = inner
      continue
    }
    // 编号优先整体放在悬挂缩进处。窄单元格容不下时，转入下方的普通断行流程。
    if (run.marker) {
      const unit = markerUnit(run, left, inner - firstWidth)
      if (unit.advance <= limit) {
        yield unit
        limit = inner
        continue
      }
    }
    for (const item of glyphs(run, p.docFormat)) {
      const { text, width: size } = item
      const joined =
        opening.test(previous) ||
        closing.test(text) ||
        /^[\u00a0\u2011\u202f]$/u.test(previous) ||
        /^[\u00a0\u2011\u202f]$/u.test(text) ||
        (/^[.,]$/.test(previous) && /^\d$/.test(text) && /^\d$/.test(items.at(-2)?.text ?? '')) ||
        (text === '—' && previous === '—') ||
        (latin.test(previous) && latin.test(text))
      if (items.length && (!joined || advance + size > limit)) {
        yield { items, advance }
        items = []
        advance = 0
        limit = inner
      }
      if (p.docFormat) {
        if (/^[，。、；：！？]$/.test(text) || (justify && /^[（）]$/.test(text))) {
          item.squeeze = size * 0.14
          if (justify) {
            item.reserve = size / 2 - item.squeeze
          }
        }
        if (p.inTable && /^[（）]$/.test(text)) {
          item.squeeze = size / 2
        }
      }
      if ((spaceDN || spaceDE) && previous && han.test(previous) !== han.test(text)) {
        const ch = han.test(previous) ? text : previous
        if ((spaceDN && /^[0-9]$/.test(ch)) || (spaceDE && /^[A-Za-z]$/.test(ch))) {
          item.gap = fontSize(run) / 4
          item.minimumGap = item.gap * (justify ? 0.5 : 0.7)
          advance += item.minimumGap
        }
      }
      item.x = advance
      items.push(item)
      advance += size - (item.squeeze || 0)
      previous = text
    }
  }
  if (items.length) {
    yield { items, advance }
  }
}

// 自动行距以自然行高的 1/240 为单位。固定值与最小值以 1/20 磅为单位，按 96 dpi 换算为像素。
function metrics(p: Paragraph) {
  if (p.docFormat) {
    // 旧 DOC 的自动行高用半磅字号与 twip 计算，不依赖宿主替代字体的行框。
    // 开启文档行网格时向上取整，段落标记也会决定空段落的高度。
    let size = fontSize(p.markStyle ?? {})
    for (const run of p.runs) {
      if (!run.image && !run.break && !run.script) {
        size = Math.max(size, fontSize(run))
      }
    }
    const natural = Math.round(size * 19.47) / 15
    const multiple = p.lineRule === 'auto' && p.line ? p.line / 240 : 1
    const ascent = size
    const descent = natural - ascent
    let height = Math.round(natural * multiple * 15) / 15
    let baseline = ascent
    if (p.lineRule === 'exact' && p.line) {
      height = p.line / 15
      baseline = (height + ascent - descent) / 2
    } else {
      if (p.lineRule === 'atLeast' && p.line) {
        height = Math.max(height, p.line / 15)
      }
      if (p.pitch) {
        height = p.pitch * Math.max(multiple, Math.ceil(natural / p.pitch - 1e-7))
        baseline = (height + ascent - descent) / 2
      }
    }
    return { height: Math.min(2048, Math.max(1, height)), baseline, ascent, descent }
  }
  let ascent = 0
  let descent = 0
  let minimum = 0
  for (const run of p.runs) {
    if (run.break || run.image) {
      continue
    }
    const size = fontSize(run)
    const { east, basic, extended } = fonts(run)
    const used = new Set<string>()
    if (ascii.test(run.text ?? '')) {
      used.add(basic)
    }
    if (highAnsi.test(run.text ?? '')) {
      used.add(extended)
    }
    if (!used.size || other.test(run.text ?? '')) {
      used.add(east)
    }
    for (const font of used) {
      measure.font = font
      const sample = measure.measureText('国Mg')
      ascent = Math.max(ascent, sample.fontBoundingBoxAscent || size * 0.9)
      descent = Math.max(descent, sample.fontBoundingBoxDescent || size * 0.3)
    }
    // 旧版中文段落以字号的 1.5 倍估算最小行高，实测字体更高时保留实测值。
    if (p.legacyFonts && han.test(run.text ?? '')) {
      minimum = Math.max(minimum, size * 1.5)
    }
  }
  if (ascent + descent === 0) {
    ascent = 16
    descent = 5
  }
  const natural = Math.max(ascent + descent, minimum)
  let height = natural
  if (p.line && p.line > 0) {
    if (p.lineRule === 'exact') {
      height = p.line / 15
    } else if (p.lineRule === 'atLeast') {
      height = Math.max(natural, p.line / 15)
    } else {
      height = (natural * p.line) / 240
    }
  }
  height = Math.min(2048, Math.max(1, height))
  return { height, baseline: (height + ascent - descent) / 2, ascent, descent }
}

// 浮动图连同上下留白独占一行。将相对纸张的横坐标换算到正文内，再限制到可用宽度。
function floatingLine(run: ImageRun, available: number, pageHeight: number, paper?: Paper) {
  const { from, align, x: offset, above, below } = run.anchor!
  const scale = Math.min(1, available / run.width, pageHeight / run.height)
  const width = run.width * scale
  const height = run.height * scale
  const page = from === 'page' && paper && available === paper.width - paper.left - paper.right
  const free = (page ? paper.width : available) - width
  const position =
    align === 'center' ? free / 2 : align === 'right' ? free : align === 'left' ? 0 : offset
  const x = Math.max(0, Math.min(available - width, position - (page ? paper.left : 0)))
  const gaps = above + below
  const factor = gaps ? Math.max(0, Math.min(1, (pageHeight - height) / gaps)) : 0
  return {
    items: [navigation({ image: run.image, x, width, height }, run, true)],
    height: height + gaps * factor,
    baseline: height + above * factor,
  }
}

// 断行后才能确定图片是否与文字同排。混排时要为基线下方的文字留出空间。
function fitPictures(row: WorkingLine, pageHeight: number, ascent: number, descent: number) {
  if (!row.hasText) {
    row.height = Math.min(pageHeight, Math.max(row.height, row.imageHeight))
    row.baseline = Math.min(row.height, Math.max(row.baseline, row.imageHeight))
    return
  }
  const below = Math.max(descent, row.height - row.baseline)
  const limit = Math.max(1, pageHeight - below)
  if (row.imageHeight > limit) {
    // 图片等比缩小后，后续元素都要左移累计缩减的宽度，行尾也要同步更新才能正确对齐。
    let saved = 0
    for (const item of row.items) {
      item.x -= saved
      if (!item.image || item.height <= limit) {
        continue
      }
      const width = item.width * (limit / item.height)
      saved += item.width - width
      item.width = width
      item.height = limit
    }
    row.end -= saved
    row.imageHeight = limit
  }
  row.baseline = Math.max(row.baseline, ascent, row.imageHeight)
  row.height = row.baseline + below
}

// 先以可压缩的标点和中西文间距试排，再恢复行内剩余空间所允许的自然宽度。
function expandLine(row: WorkingLine, width: number) {
  let punctuation = 0
  let gaps = 0
  const first = row.items[0]
  for (const item of row.items) {
    punctuation += item.squeeze || 0
    if (item.gap && item !== first) {
      gaps += item.gap - (item.minimumGap ?? 0)
    }
  }
  if (!punctuation && !gaps && !first?.gap) {
    return
  }
  // 行首没有前一个字，断行前预留的中西文间距应全部撤回。
  let shift = -(first.minimumGap || 0)
  // 若句末标点会另起一行，可继续压缩本行的标点留白，最多压至半角。
  const extra = Math.min(row.reserve || 0, Math.max(0, row.end + shift - width))
  const free = Math.max(0, width - row.end - shift)
  const gapFactor = gaps ? Math.min(1, free / gaps) : 0
  const factor = punctuation ? Math.max(0, Math.min(1, (free - gaps) / punctuation)) : 0
  for (const item of row.items) {
    if (item.gap && item !== first) {
      shift += (item.gap - (item.minimumGap ?? 0)) * gapFactor
    }
    item.x += shift
    if (item.squeeze) {
      const trim = row.reserve ? (extra * (item.reserve ?? 0)) / row.reserve : 0
      if (item.text === '（') {
        item.x -= item.squeeze * (1 - factor) + trim
      }
      item.width -= item.squeeze * (1 - factor) + trim
      shift += item.squeeze * factor - trim
    }
  }
  row.end += shift
}

function alignRow(
  row: WorkingLine,
  align: string | undefined,
  left: number,
  width: number,
  wrapped: boolean,
) {
  const free = Math.max(0, width - row.end)
  let shift = left
  if (align === 'center') {
    shift += free / 2
  }
  if (align === 'right') {
    shift += free
  }
  if ((align === 'both' && wrapped) || align === 'distribute') {
    const gaps = row.items
      .slice(0, -1)
      .filter(
        (item, i) =>
          align === 'distribute' ||
          /\s/u.test(item.text ?? '') ||
          (han.test(item.text ?? '') && !closing.test(row.items[i + 1].text ?? '')),
      )
    const step = gaps.length ? free / gaps.length : 0
    let gap = 0
    for (const item of row.items) {
      item.x += shift + gap * step
      if (item === gaps[gap]) {
        gap++
      }
    }
  } else {
    for (const item of row.items) {
      item.x += shift
    }
  }
}

// 目录中右对齐制表位以其后文本的右端为准。引导符只绘制，不写入搜索文本。
function rightTab(row: WorkingLine, tab: Tab, width: number, left: number) {
  const i = row.items.findIndex(item => item.text === '	')
  if (i < 0) {
    return
  }
  const item = row.items[i]
  const extra = Math.min(width, tab.position - left) - row.end
  if (extra <= 0) {
    return
  }
  item.width += extra
  if (tab.leader && !item.image) {
    measure.font = item.font
    item.leader = tab.leader.repeat(
      Math.min(2048, Math.floor(item.width / Math.max(1, measure.measureText(tab.leader).width))),
    )
  }
  for (let j = i + 1; j < row.items.length; j++) {
    row.items[j].x += extra
  }
  row.end += extra
}

// 正文和单元格共用断行逻辑。每个显式分页符开启一个新片段，保留空片段以表示连续分页。
export function measureParagraph(
  p: Paragraph,
  width: number,
  engine: Engine,
  budget: Budget,
  pageHeight = budget.pageHeight ?? 2048,
): MeasuredParagraph {
  if (p.docFormat && p.runs.some(r => r.break === 'page')) {
    // 分页符前后的字号各自决定行高，不能让下一页的大标题撑高上一页的末行。
    const parts: Line[][] = []
    let runs: Run[] = []
    function part(last: boolean) {
      const markStyle = last ? p.markStyle : runs.at(-1) || p.markStyle
      parts.push(
        runs.length
          ? measureParagraph({ ...p, runs, markStyle }, width, engine, budget, pageHeight).parts[0]
          : [],
      )
      runs = []
    }
    for (const run of p.runs) {
      if (run.break === 'page') {
        part(false)
      } else {
        runs.push(run)
      }
    }
    part(true)
    return { ...p, parts }
  }
  if (
    p.gridUnit &&
    p.adjustRight !== false &&
    !p.inTable &&
    !p.runs.some(r => r.image && r.width > Math.floor(width / p.gridUnit!) * p.gridUnit!)
  ) {
    width = Math.max(p.gridUnit, Math.floor((width + 1e-7) / p.gridUnit) * p.gridUnit)
  }
  const left = Math.max(0, Math.min(width - 1, p.left || 0))
  const inner = Math.max(1, width - left - Math.max(0, p.right || 0))
  const indent = Math.max(
    -left,
    Math.min(inner - 1, (p.indent || 0) + (p.docFormat ? Math.min(0, p.left || 0) : 0)),
  )
  const { height, baseline, ascent, descent } = metrics(p)
  const justify = !!p.docFormat && !p.inTable && p.align === 'both' && p.adjustRight !== false
  const em = justify ? fontSize(p.markStyle || {}) : 0
  const parts: Line[][] = [[]]
  // 空段落和手动换行后的空行也占行高，单独的分页符则不额外生成空行。
  let row: WorkingLine | undefined
  let pending = true
  // 此处只用 top() 的变化识别自动换行。用足够大的高度关闭自动分页，待实际行高确定后再分页。
  engine.reset(inner, Number.MAX_SAFE_INTEGER)
  engine.paragraph(height, indent)

  function finish(wrapped: boolean) {
    if (row?.imageHeight) {
      fitPictures(row, pageHeight, ascent, descent)
    }
    if (row) {
      if (p.docFormat || p.autoSpaceDE || p.autoSpaceDN) {
        expandLine(row, inner)
        if (p.docFormat && row.imageHeight && !row.hasText && p.pitch) {
          const full = Math.min(
            pageHeight,
            p.pitch * Math.ceil((row.imageHeight + descent * 2) / p.pitch),
          )
          row.baseline += Math.max(0, (full - row.height - descent) / 2)
          row.height = Math.max(row.height, full - descent)
        }
      }
      if (p.rightTab) {
        rightTab(row, p.rightTab, inner, left)
      }
      alignRow(row, p.align, left, inner, wrapped)
    }
    if (row || pending) {
      parts.at(-1)!.push(row || { items: [], height, baseline })
    }
    row = undefined
    pending = false
  }

  for (const unit of units(p, inner - indent, inner, pageHeight, left, justify)) {
    if (unit.break) {
      if (unit.break === 'page') {
        if (row) {
          finish(false)
        }
        parts.push([])
        pending = false
        engine.page_break()
      } else {
        finish(false)
        engine.newline()
        pending = true
      }
      continue
    }
    budget.glyphs += unit.floating ? 1 : unit.items.length
    if (budget.glyphs > 150000) {
      throw Error('当前版本最多支持 15 万个字符')
    }
    if (unit.floating) {
      if (row) {
        finish(false)
        engine.newline()
      }
      parts.at(-1)!.push(floatingLine(unit.floating, width, pageHeight, budget.paper))
      pending = false
      continue
    }
    let reserve = 0
    let shrink = 0
    if (justify) {
      for (const item of unit.items) {
        reserve += item.reserve || 0
        if (item.gap) {
          shrink += item.gap - (item.minimumGap ?? 0)
        }
      }
      // 混排密集时限制整行间距的压缩总量，避免把下一行的首字挤进本行。
      const excess = Math.max(0, (row?.shrink || 0) + shrink - em / 2)
      // 中文句末至多借用一个标点的宽度，连续两个则允许借两个。西文单词仍整词换行。
      const closingMark =
        unit.items.at(-1)?.reserve &&
        closing.test(unit.items.at(-1)?.text ?? '') &&
        !unit.items.some(i => /^[a-zA-Z]$/.test(i.text ?? ''))
      const marks = closing.test(unit.items.at(-2)?.text ?? '') ? 2 : 1
      const allowance = Math.min((row?.reserve || 0) + reserve, em * marks)
      engine.set_width(inner - excess + (closingMark ? allowance : 0))
    }
    const x = engine.place(unit.advance)
    const position = engine.top()
    if (row && row.position !== position) {
      finish(true)
    }
    row ??= { items: [], height, baseline, end: 0, position, imageHeight: 0, hasText: false }
    if (justify) {
      row.reserve = (row.reserve || 0) + reserve
      row.shrink = (row.shrink || 0) + shrink
    }
    for (const item of unit.items) {
      if (item.image) {
        row.imageHeight = Math.max(row.imageHeight, item.height)
      } else {
        row.hasText = true
      }
      item.x += x
      row.items.push(item)
    }
    row.end = x + unit.advance
  }
  finish(false)
  return { ...p, parts, height }
}

export function addLine(page: Page, line: Line, x: number, y: number, clip?: Box) {
  if (!line.items.length) {
    return
  }
  page.rows.push({
    y,
    height: line.height,
    baseline: y + line.baseline,
    clip,
    items: line.items.map(item => ({ ...item, x: item.x + x })),
  })
}
