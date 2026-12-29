// Word 和幻灯片共用断行规则。宽高和坐标均使用未缩放的 CSS 像素。
export const KEEP_LINES = 1
export const WIDOW_CONTROL = 2
export const KEEP_NEXT = 4
// 容忍亚像素累加误差，避免刚好排满时提前换行或分页。
const EPSILON = 1e-7

function fitLines(
  remaining: number,
  pageHeight: number,
  lineHeight: number,
  lines: number,
  flags: number,
  nextHeight: number,
) {
  if (!lines) {
    return 0
  }
  if (lineHeight <= 0) {
    return lines
  }
  const capacity = Math.floor((Math.max(0, remaining) + EPSILON) / lineHeight)
  return fitMeasured(
    remaining,
    pageHeight,
    lines * lineHeight,
    lines,
    capacity,
    lineHeight,
    flags,
    nextHeight,
  )
}

// capacity 是按实测行高能放下的行数。非空片段返回 0 时，需换页或去掉页首段间距后重试。
function fitMeasured(
  remaining: number,
  pageHeight: number,
  contentHeight: number,
  lines: number,
  capacity: number,
  lastHeight: number,
  flags: number,
  nextHeight: number,
) {
  if (!lines) {
    return 0
  }
  const fresh = remaining + EPSILON >= pageHeight
  const fitsWhole = contentHeight <= pageHeight + EPSILON
  const keepWhole = flags & KEEP_LINES && fitsWhole
  let take = Math.min(lines, capacity)
  if (take < lines && keepWhole && !fresh) {
    return 0
  }

  // 短标题尽量和下段开头一起移到新页。长段落无法整体移动时，尝试留下末行与下段同页。
  if (flags & KEEP_NEXT && nextHeight > 0) {
    const group = contentHeight + nextHeight
    if (group <= pageHeight + EPSILON && group > remaining + EPSILON && !fresh) {
      return 0
    }
    if (
      !keepWhole &&
      take === lines &&
      group > remaining + EPSILON &&
      lines > 1 &&
      lastHeight + nextHeight <= pageHeight + EPSILON
    ) {
      take--
    }
  }

  if (flags & WIDOW_CONTROL && take < lines) {
    if (lines - take === 1 && take >= 3) {
      take--
    }
    if (!fresh && (take < 2 || lines - take < 2) && (fitsWhole || lines >= 4)) {
      return 0
    }
  }
  // 即使首行超高，空白整页也必须接收至少一行，否则调用方会无限翻页。
  return fresh ? Math.max(1, take) : take
}

// 返回 1 表示本页可放下，0 表示移至下页，2 表示必须拆行。
// remaining 已扣除本页表头，仅在判断新页容量时扣除重复表头。
function fitRows(
  remaining: number,
  pageHeight: number,
  rowHeight: number,
  headerHeight: number,
): number {
  if (rowHeight <= remaining + EPSILON) {
    return 1
  }
  return rowHeight + Math.max(0, headerHeight) <= pageHeight + EPSILON ? 0 : 2
}

// 每份文档独享排版状态，分批排版让出主线程期间可以安全打开另一份文档。
export function createLayoutEngine() {
  let x: number
  let y: number
  let w: number
  let h: number
  let line: number
  let pageIndex: number
  let occupied: boolean

  function newline() {
    x = 0
    y += line
    occupied = false
  }

  function pageBreak() {
    pageIndex++
    x = y = 0
    occupied = false
  }

  function ensureLine() {
    if (y > 0 && y + line > h) {
      pageBreak()
    }
  }

  return {
    reset(width: number, height: number) {
      w = width
      h = height
      line = 0
      pageIndex = -1
      pageBreak()
    },
    setWidth(width: number) {
      w = width
    },
    spacing(distance: number) {
      y += Math.max(0, distance)
    },
    paragraph(height: number, indent: number) {
      line = height
      ensureLine()
      x = indent
      occupied = false
    },
    place(width: number) {
      // 悬挂缩进时 x 可以为负，只有实际放入过单元才算占用了这一行。
      if (occupied && x + width > w + EPSILON) {
        newline()
      }
      ensureLine()
      occupied = true
      const left = x
      x += width
      return left
    },
    newline,
    pageBreak,
    fitLines,
    fitMeasured,
    fitRows,
    page: () => pageIndex,
    top: () => y,
  }
}
