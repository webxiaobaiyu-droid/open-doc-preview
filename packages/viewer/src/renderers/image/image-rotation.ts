import type { Page, Row } from '@open-doc-preview/core/model'
import { measureView, type ZoomMode } from '../../layout/page-geometry.js'

// 只更改页面边界和行的绘制矩阵。像素始终来自同一张已按相机方向解码的位图。
export function createImageRotation(page: Page, workspace: HTMLElement) {
  const original = { ...page }
  const { width, height } = page
  const row = page.rows[0]!
  const matrices: NonNullable<Row['transform']>[] = [
    [1, 0, 0, 1, 0, 0],
    [0, 1, -1, 0, height, 0],
    [-1, 0, 0, -1, width, height],
    [0, -1, 1, 0, 0, width],
  ]
  let turn = 0
  return {
    rotate() {
      turn = (turn + 1) % 4
      page.width = turn % 2 ? height : width
      page.height = turn % 2 ? width : height
      row.transform = matrices[turn]!
      return turn * 90
    },
    // 续读和定位都以未旋转的原图为准。换算视口中心，再将其还原成可滚动的左上角偏移。
    map(x: number, y: number, mode: ZoomMode, scale: number, toOriginal: boolean) {
      if (!turn) {
        return { x, y }
      }
      const view = measureView(workspace, mode, scale, true)
      const extent = (target: Page, percent: number) => ({
        x: Math.max(0, target.width - (view.width * 100) / percent),
        y: Math.max(0, target.height - (view.height * 100) / percent),
      })
      const source = extent(original, view.scale(original, true))
      const rotated = extent(page, scale)
      const from = toOriginal ? rotated : source
      const to = toOriginal ? source : rotated
      const dx = x - from.x / 2
      const dy = y - from.y / 2
      const [a, b, c, d] = matrices[toOriginal ? 4 - turn : turn]!
      return {
        x: Math.max(0, Math.min(to.x, a * dx + c * dy + to.x / 2)),
        y: Math.max(0, Math.min(to.y, b * dx + d * dy + to.y / 2)),
      }
    },
  }
}
