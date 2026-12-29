import { PreviewError } from '@open-doc-preview/core/errors'
import { defaults } from '@open-doc-preview/core/file-limits'
import { inspectImage, type ImageFormat } from '@open-doc-preview/core/image-info'
import type { Page } from '@open-doc-preview/core/model'
import { pictureBlob } from './picture-decoder.js'

export type { ImageFormat }
export interface ImageDocument {
  format: ImageFormat
  pages: [Page]
  warnings: string[]
  destroy(): void
}

export async function parseImage(
  bytes: Uint8Array,
  format: ImageFormat,
  signal: AbortSignal,
  limits = defaults,
): Promise<ImageDocument> {
  signal.throwIfAborted()
  const source = inspectImage(bytes, format, limits)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(pictureBlob(bytes))
  } catch (cause) {
    throw new PreviewError('图片已损坏或浏览器无法解码', { cause })
  }
  const { width, height } = bitmap
  // 浏览器可能按相机方向交换宽高。解码无法中途取消，迟到的位图由本次任务释放。
  if (
    signal.aborted ||
    !(
      (width === source.width && height === source.height) ||
      (width === source.height && height === source.width)
    )
  ) {
    bitmap.close()
    signal.throwIfAborted()
    throw new PreviewError('图片内容与扩展名不符，或图片已损坏')
  }
  const item = { x: 0, width, height, image: { bitmap } }
  const page = {
    width,
    height,
    cells: [],
    rows: [{ items: [item], y: 0, height, baseline: height }],
  }
  return {
    format,
    pages: [page],
    warnings:
      'animated' in source && source.animated
        ? [format === 'gif' ? '动画图片仅显示首帧' : '动画 PNG 仅显示静态图']
        : [],
    destroy: () => bitmap.close(),
  }
}
