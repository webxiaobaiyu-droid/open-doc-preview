import type { Line, Paragraph, ImageRun, Paper } from '@open-doc-preview/core/model'
import { han, navigation, textWidth } from './text-metrics.js'
import { closing } from './text-units.js'

type Tab = NonNullable<Paragraph['rightTab']>

export interface WorkingLine extends Line {
  position: number
  end: number
  imageHeight: number
  hasText: boolean
  reserve?: number
  shrink?: number
}

// 浮动图连同上下留白独占一行。将相对纸张的横坐标换算到正文内，再限制到可用宽度。
export function floatingLine(run: ImageRun, available: number, pageHeight: number, paper?: Paper) {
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
  if (!first || (!punctuation && !gaps && !first.gap)) {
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
          (han.test(item.text ?? '') && !closing.test(row.items[i + 1]?.text ?? '')),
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
  const item = row.items[i]
  if (!item) {
    return
  }
  const extra = Math.min(width, tab.position - left) - row.end
  if (extra <= 0) {
    return
  }
  item.width += extra
  if (tab.leader && !item.image) {
    item.leader = tab.leader.repeat(
      Math.min(2048, Math.floor(item.width / Math.max(1, textWidth(tab.leader, item.font)))),
    )
  }
  for (const following of row.items.slice(i + 1)) {
    following.x += extra
  }
  row.end += extra
}

// 先确定混排图片所需的行高和行宽，再释放标点余量、展开制表位，最后做整行对齐。
export function finishLine(
  row: WorkingLine,
  p: Paragraph,
  inner: number,
  left: number,
  pageHeight: number,
  ascent: number,
  descent: number,
  wrapped: boolean,
) {
  if (row.imageHeight) {
    fitPictures(row, pageHeight, ascent, descent)
  }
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
