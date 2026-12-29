import type { Page, Section, Engine, Budget, Line } from '@open-doc-preview/core/model'
import { addLine, measureParagraph } from '../../layout/text/text.js'
export { headerReader } from '@open-doc-preview/core/docx-fields'

// 正文分页完成后才知道 NUMPAGES。页眉页脚限制在页边距内，避免填入页码后再次影响正文分页。
export function addHeaders(
  pages: Page[],
  owners: (Section | null)[],
  engine: Engine,
  budget: Budget,
  warnings: string[],
) {
  let previous
  let number = 0
  for (const [index, page] of pages.entries()) {
    const section = owners[index]
    // 为奇偶页分节补的空白页也计入页码，但没有所属节，不绘制页眉页脚。
    if (!section) {
      number++
      continue
    }
    const first = section !== previous
    number = first && section.startNumber != null ? section.startNumber : number + 1
    previous = section
    if (!section.refs || !section.page) {
      continue
    }
    const variant =
      first && section.titlePage
        ? 'first'
        : section.evenOdd && number % 2 === 0
          ? 'even'
          : 'default'
    const { left, right, top, bottom } = section.page
    const width = page.width - left - right
    for (const region of ['header', 'footer'] as const) {
      const paragraphs = section.refs[region + variant]
      if (!paragraphs?.length) {
        continue
      }
      const header = region === 'header'
      const space = header ? top : bottom
      const clip = { x: left, y: header ? 0 : page.height - bottom, width, height: space }
      let height = 0
      let after = 0
      const lines: [Line, number, number | undefined][] = []
      for (const p of paragraphs) {
        const runs = p.runs.map(r =>
          r.field ? { ...r, text: String(r.field === 'PAGE' ? number : pages.length) } : r,
        )
        const block = measureParagraph({ ...p, runs }, width, engine, budget)
        height += Math.max(after, p.before ?? 0)
        for (const line of block.parts.flat()) {
          lines.push([line, height, p.bottomBorder])
          height += line.height
        }
        after = p.after ?? 0
        if (height > space) {
          break
        }
      }
      if (height > space && !warnings.includes('页眉页脚超出页边距，已裁剪')) {
        warnings.push('页眉页脚超出页边距，已裁剪')
      }
      const offset = Math.max(0, Math.min(section[region] ?? 0, space - height))
      const y = header ? offset : page.height - offset - height
      for (const [line, dy, border] of lines) {
        if (!line.items.length) {
          continue
        }
        addLine(page, line, left, y + dy, clip)
        page.rows.at(-1)!.region = region
        if (border) {
          page.cells.push({
            x: left - 2,
            y: y + dy,
            width: width + 4,
            height: line.height + 2,
            borders: { bottom: { width: border, color: '#000000' } },
          })
        }
      }
    }
  }
}
