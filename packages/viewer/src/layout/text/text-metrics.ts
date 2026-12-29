import type {
  Navigation,
  Glyph,
  Item,
  Run,
  Paragraph,
  TextStyle,
} from '@open-doc-preview/core/model'

const measure = document.createElement('canvas').getContext('2d')!
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
export const han = /\p{Script=Han}/u
const sans = /黑|雅黑|苹方|等线|yahei|simhei|heiti|pingfang|dengxian|sans|arial|helvetica/i
const fixedCjk = /^(宋体|SimSun|仿宋|FangSong|楷体|KaiTi|黑体|SimHei)/i
const fullwidth = /^[×±÷℃％“”‘’\u2160-\u217f\u3000-\u30ff\uff01-\uff60]$/u
// 将字符按 Word 的字体槽位分组，混排时每种实际使用的字体都要参与行高度量。
const ascii = /\p{ASCII}/u
const highAnsi = /[\u0080-\u024f\u1e00-\u1eff]/u
const other = /[^\p{ASCII}\u0080-\u024f\u1e00-\u1eff]/u

export function fontSize(run: TextStyle) {
  return Math.min(160, Math.max(1, Number(run.size) || 18))
}

const textWidths = new Map<string, number>()
const fontBoxes = new Map<string, { ascent: number; descent: number }>()
const WIDTH_CACHE_LIMIT = 50_000
const FONT_BOX_LIMIT = 4_096

// 已加载的 FontFace 动态加入或移除时不一定触发 loadingdone。每次排版都重新开始计量。
export function resetTextMetrics() {
  // WebKit 对重复写入相同字体的画布会复用之前的字体对象。
  measure.font = '10px sans-serif'
  textWidths.clear()
  fontBoxes.clear()
}
document.fonts.addEventListener('loadingdone', resetTextMetrics)

// 引导符和编号后的空格也应采用对应字素的字体，不能依赖上一次测量留下的状态。
export function textWidth(text: string, font: string) {
  const key = font + '\0' + text
  const cached = textWidths.get(key)
  if (cached !== undefined) {
    return cached
  }
  measure.font = font
  const width = measure.measureText(text).width
  if (textWidths.size >= WIDTH_CACHE_LIMIT) {
    textWidths.clear()
  }
  textWidths.set(key, width)
  return width
}

function fontBox(font: string) {
  let box = fontBoxes.get(font)
  if (!box) {
    measure.font = font
    const sample = measure.measureText('国Mg')
    box = { ascent: sample.fontBoundingBoxAscent, descent: sample.fontBoundingBoxDescent }
    if (fontBoxes.size >= FONT_BOX_LIMIT) {
      fontBoxes.clear()
    }
    fontBoxes.set(font, box)
  }
  return box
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
export function navigation<T extends Item>(item: T, run: Navigation, first: boolean) {
  if (run.link) {
    item.link = run.link
  }
  if (first && run.bookmarks) {
    item.bookmarks = run.bookmarks
  }
  return item
}

export function* glyphs(run: Run, docFormat?: boolean) {
  const size = fontSize(run)
  const script = run.script === 1 || run.script === 2
  const { east, basic, extended } = fonts(script ? { ...run, size: size * 0.52 } : run)
  for (const { segment: text, index } of segmenter.segment(run.text || '')) {
    let font =
      text.charCodeAt(0) < 128
        ? basic
        : highAnsi.test(text.charAt(0)) && !(docFormat && /[×±÷]/.test(text))
          ? extended
          : east
    if (docFormat && !run.bold && /px "(宋体|SimSun)"/i.test(font)) {
      font = run.italic ? font.replace('italic ', 'italic 300 ') : '300 ' + font
    }
    const measured = textWidth(text, font)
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

// 自动行距以自然行高的 1/240 为单位。固定值与最小值以 1/20 磅为单位，按 96 dpi 换算为像素。
export function metrics(p: Paragraph) {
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
      const box = fontBox(font)
      ascent = Math.max(ascent, box.ascent || size * 0.9)
      descent = Math.max(descent, box.descent || size * 0.3)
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
