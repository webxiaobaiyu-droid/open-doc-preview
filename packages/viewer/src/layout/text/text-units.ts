import type { Glyph, Run, Paragraph, Item, ImageRun, Marker } from '@open-doc-preview/core/model'
import { fontSize, glyphs, han, navigation, textWidth } from './text-metrics.js'

type Unit =
  | { items: Item[]; advance: number; break?: never; floating?: never }
  | { break: 'line' | 'page'; floating?: never }
  | { floating: ImageRun; break?: never }

const latin = /^[\p{Script=Latin}\p{Number}_'’]/u
const opening = /^[（《【「『〈“‘［｛〔〖([{]$/u
export const closing = /^[，。？！：；、）》】」』〉”’…］｝〕〗％‰,.!?:;%)\]}]$/u

function markerUnit(run: Run, marker: Marker, left: number, indent: number) {
  const { align, suffix, tab } = marker
  const items = [...glyphs(run)]
  const width = items.reduce((sum, item) => sum + item.width, 0)
  const shift = align === 'right' ? width : align === 'center' ? width / 2 : 0
  let advance = -Math.min(left + indent, shift)
  for (const item of items) {
    item.x = advance
    advance += item.width
  }
  const last = items.at(-1)
  if (suffix === 'space' && last) {
    advance += textWidth(' ', last.font)
  }
  if (suffix === 'tab') {
    advance = Math.max(advance, (tab || left) - left - indent)
  }
  return { items, advance }
}

// 跨样式保留完整的拉丁单词，避免左括号落在行末、句号落在行首。超宽组合再按字素拆分。
export function* units(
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
        yield { break: run.break }
      }
      limit = inner
      continue
    }
    // 编号优先整体放在悬挂缩进处。窄单元格容不下时，转入下方的普通断行流程。
    if (run.marker) {
      const unit = markerUnit(run, run.marker, left, inner - firstWidth)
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
