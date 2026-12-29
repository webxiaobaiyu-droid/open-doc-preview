import type { TextStyle, ParagraphStyle } from '../../model/model.js'
import type { Level, List } from '../../shared/word/numbering.js'
import { check, empty, i16, properties, u8, u16, u32, unicode } from './doc-binary.js'
import { listCounter } from '../../shared/word/numbering.js'

type Style = { p: ParagraphStyle; r: TextStyle }

const alignment = ['left', 'center', 'right', 'both', 'distribute']
const colors = [
  '#000000',
  '#000000',
  '#0000ff',
  '#00ffff',
  '#00ff00',
  '#ff00ff',
  '#ff0000',
  '#ffff00',
  '#ffffff',
  '#000080',
  '#008080',
  '#008000',
  '#800080',
  '#800000',
  '#808000',
  '#808080',
  '#c0c0c0',
]
const toggle = (old: boolean | undefined, value: number) =>
  value === 129 ? !old : value === 128 ? old : !!value

function fontTable(bytes: Uint8Array) {
  const fonts: string[] = []
  const count = bytes.length >= 4 ? u16(bytes) : 0
  for (let i = 4; fonts.length < count && i + 40 <= bytes.length;) {
    const end = i + u8(bytes, i) + 1
    if (end > bytes.length || end <= i + 40) {
      break
    }
    fonts.push(unicode.decode(bytes.subarray(i + 40, end)).split('\0', 1)[0] ?? '')
    i = end
  }
  return fonts
}

function character(base: TextStyle, bytes: Uint8Array, fonts: string[]) {
  const r = { ...base }
  for (const [op, v] of properties(bytes)) {
    switch (op) {
      case 0x0835:
        r.bold = toggle(base.bold, u8(v))
        break
      case 0x0836:
        r.italic = toggle(base.italic, u8(v))
        break
      case 0x083c:
        r.hidden = toggle(base.hidden, u8(v))
        break
      case 0x4a43:
        r.size = Math.min(160, (u16(v) * 2) / 3)
        break
      case 0x4a4f:
        r.latinFont = fonts[u16(v)]
        break
      case 0x4a50:
        r.font = fonts[u16(v)]
        break
      case 0x4a51:
        r.highAnsi = fonts[u16(v)]
        break
      case 0x2a42:
        r.color = colors[u8(v)]
        break
      case 0x6870:
        r.color = v[3]
          ? '#000000'
          : '#' + [...v.subarray(0, 3)].map(n => n.toString(16).padStart(2, '0')).join('')
        break
      case 0x8840:
        r.spacing = i16(v) / 15
        break
      case 0x2a48:
        r.script = u8(v)
        break
      case 0x6a03:
        r.picture = u32(v)
        break
    }
  }
  return r
}

function paragraph(base: ParagraphStyle, bytes: Uint8Array, data?: Uint8Array) {
  const p = { ...base }
  for (const [op, v] of properties(bytes, data)) {
    switch (op) {
      case 0x2403:
      case 0x2461:
        p.align = alignment[u8(v)]
        break
      case 0x2405:
        p.keepLines = !!u8(v)
        break
      case 0x2406:
        p.keepNext = !!u8(v)
        break
      case 0x2407:
        p.pageBreakBefore = !!u8(v)
        break
      case 0x2431:
        p.widowControl = !!u8(v)
        break
      case 0x2640: {
        const level = u8(v)
        if (level <= 9) {
          p.outlineLevel = level
        }
        break
      }
      case 0x2416:
        p.inTable = !!u8(v)
        break
      case 0x2417:
        p.rowEnd = !!u8(v)
        break
      case 0x260a:
        p.ilvl = u8(v)
        break
      case 0x460b:
        p.numId = String(u16(v))
        break
      case 0x840e:
      case 0x845d:
        p.right = i16(v) / 15
        break
      case 0x840f:
      case 0x845e:
        p.left = i16(v) / 15
        break
      case 0x8411:
      case 0x8460:
        p.indent = i16(v) / 15
        break
      case 0xa413:
        p.before = u16(v) / 15
        break
      case 0xa414:
        p.after = u16(v) / 15
        break
      case 0x6412:
        p.line = Math.abs(i16(v))
        p.lineRule = u16(v, 2) ? 'auto' : i16(v) < 0 ? 'exact' : 'atLeast'
        break
      case 0x2447:
        p.snap = !!u8(v)
        break
      case 0x2448:
        p.adjustRight = !!u8(v)
        break
      case 0x2437:
        p.autoSpaceDE = !!u8(v)
        break
      case 0x2438:
        p.autoSpaceDN = !!u8(v)
        break
      case 0x6426:
        p.bottomBorder = v[1] ? u8(v) / 6 : 0
        break
      case 0xc60d: {
        const start = 1 + 2 * u8(v)
        const count = v[start]
        if (count === undefined || start + 1 + 3 * count > v.length) {
          break
        }
        for (let j = 0; j < count; j++) {
          const type = u8(v, start + 1 + 2 * count + j)
          if ((type & 7) === 2) {
            p.rightTab = {
              position: i16(v, start + 1 + 2 * j) / 15,
              leader: ['', '.', '-', '_'][(type >> 3) & 7],
            }
          }
        }
        break
      }
    }
  }
  return p
}

// STSH 中每个 STD 先记录基样式，再依样式种类存放 PAPX、CHPX 等 UPX。
// 递归时隔离循环引用，直接格式最后覆盖继承值。
export function styleReader(stsh: Uint8Array, ffn: Uint8Array, data: Uint8Array) {
  const fonts = fontTable(ffn)
  const defaults =
    stsh.length >= 20
      ? {
          size: 40 / 3,
          latinFont: fonts[u16(stsh, 14)],
          font: fonts[u16(stsh, 16)],
          highAnsi: fonts[u16(stsh, 18)],
          color: '#000000',
        }
      : {}
  const normal = { p: { before: 0, after: 0, widowControl: true }, r: defaults }
  const styles: {
    parent: number
    heading: number | undefined
    pap: Uint8Array
    chp: Uint8Array
    value?: Style
  }[] = []
  // 部分写入器会省略整张样式表或末尾的字符属性。保留正文并退回文档默认样式。
  const header = stsh.length >= 6 ? u16(stsh, 4) : 0
  const count = header ? u16(stsh, 2) : 0
  let pos = count ? 2 + u16(stsh) : 0
  for (let id = 0; id < count && pos + 2 <= stsh.length; id++) {
    const end = pos + 2 + u16(stsh, pos)
    const s = stsh.subarray(pos + 2, end)
    pos = end
    if (s.length < header + 4) {
      continue
    }
    const kind = u16(s, 2) & 15
    if (kind !== 1 && kind !== 2) {
      continue
    }
    const start = header + 4 + 2 * u16(s, header)
    if (start + 2 > s.length) {
      continue
    }
    const size = kind === 1 ? u16(s, start) : 0
    const ch = kind === 1 ? start + 2 + size + (size % 2) : start
    // STI 按内置样式的标识区分标题 1–9。样式表中的索引和显示名称可变。
    const sti = u16(s) & 0xfff
    styles[id] = {
      parent: u16(s, 2) >>> 4,
      heading: kind === 1 && sti >= 1 && sti <= 9 ? sti - 1 : undefined,
      pap: size > 2 ? s.subarray(start + 4, start + 2 + size) : empty,
      chp: ch + 2 <= s.length ? s.subarray(ch + 2, ch + 2 + u16(s, ch)) : empty,
    }
  }
  function resolve(id: number, depth = 0): Style {
    const s = styles[id]
    if (!s || depth >= 32) {
      return normal
    }
    if (!s.value) {
      s.value = normal
      const base = resolve(s.parent, depth + 1)
      const p = s.heading === undefined ? base.p : { ...base.p, outlineLevel: s.heading }
      s.value = { p: paragraph(p, s.pap), r: character(base.r, s.chp, fonts) }
    }
    return s.value
  }
  return {
    gridUnit: resolve(0).r.size,
    paragraph(bytes: Uint8Array) {
      const id = bytes.length >= 2 ? u16(bytes) : 0
      const base = resolve(id)
      const missingHeading = !styles[id] && id >= 1 && id <= 9
      const props = missingHeading ? { ...base.p, outlineLevel: id - 1 } : base.p
      const p = paragraph(props, bytes.subarray(2), data)
      const r = missingHeading ? { ...base.r, bold: true, size: 26 } : base.r
      return { p, r }
    },
    run(base: TextStyle, bytes: Uint8Array) {
      // 字符样式仅叠加明确指定的格式，保留段落中未被覆盖的属性。
      for (const [op, v] of properties(bytes)) {
        const style = op === 0x4a30 && styles[u16(v)]
        if (style) {
          base = character(base, style.chp, fonts)
        }
      }
      return character(base, bytes, fonts)
    },
  }
}

const formats: Partial<Record<number, string>> = {
  0: 'decimal',
  1: 'upperRoman',
  2: 'lowerRoman',
  3: 'upperLetter',
  4: 'lowerLetter',
  22: 'decimalZero',
  23: 'bullet',
  37: 'chineseCounting',
  255: 'none',
}

// PlfLst 的 lcb 仅包含 LSTF，变长 LVL 紧跟在其后。PlfLfo 的索引从 1 开始。
export function docLists(defs: Uint8Array, overrides: Uint8Array, warnings: Set<string>) {
  const levelsById = new Map<number, Level[]>()
  const lists = new Map<string, List>()
  const count = defs.length ? u16(defs) : 0
  let pos = 2 + 28 * count
  if (pos <= defs.length) {
    for (let j = 0; j < count; j++) {
      const start = 2 + 28 * j
      const levels: Level[] = []
      levelsById.set(u32(defs, start), levels)
      const num = u8(defs, start + 26) & 1 ? 1 : 9
      for (let i = 0; i < num; i++) {
        if (pos + 28 > defs.length) {
          break
        }
        const paragraphSize = u8(defs, pos + 25)
        const end = pos + 28 + paragraphSize + u8(defs, pos + 24)
        if (end + 2 > defs.length) {
          break
        }
        const length = u16(defs, end)
        if (end + 2 + length * 2 > defs.length) {
          break
        }
        const format = u8(defs, pos + 4)
        const text = unicode.decode(defs.subarray(end + 2, end + 2 + Math.min(129, length) * 2))
        levels.push({
          start: u32(defs, pos),
          format: formats[format],
          pattern: Array.from(text, c =>
            c.charCodeAt(0) < 9 ? '%' + (1 + c.charCodeAt(0)) : c,
          ).join(''),
          suffix: ['tab', 'space', 'nothing'][u8(defs, pos + 15)] ?? 'nothing',
          align: alignment[u8(defs, pos + 5) & 3],
          paragraph: paragraph(
            { left: 0, indent: 0 },
            defs.subarray(pos + 28, pos + 28 + paragraphSize),
          ),
        })
        pos = end + 2 + length * 2
      }
    }
  }
  const n = overrides.length ? u32(overrides) : 0
  check(n <= 65535 && (!n || 4 + 16 * n <= overrides.length))
  for (let j = 0; j < n; j++) {
    lists.set(String(j + 1), {
      levels: levelsById.get(u32(overrides, 4 + 16 * j)) || [],
      counters: [],
    })
  }
  return listCounter(lists, warnings)
}
