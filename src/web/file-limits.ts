import { PreviewError } from './errors.js'
import type { PreviewResult } from '../sdk/index.js'

export type Format = PreviewResult['format']

export const MiB = 1024 * 1024

export const fileLimitsMiB = {
  doc: 50,
  docx: 50,
  xls: 16,
  xlsx: 16,
  ppt: 100,
  pptx: 100,
  pdf: 100,
  md: 2,
} as const satisfies Record<Format, number>

// 入口在读取 File 前检查，解析器也检查传入的字节，避免两条路径的上限不一致。
export function checkFileSize(extension: Format, size: number) {
  const limit = fileLimitsMiB[extension]
  if (size > limit * MiB) {
    throw new PreviewError(extension.toUpperCase() + ' 文件最大支持 ' + limit + ' MB', {
      code: 'FILE_TOO_LARGE',
    })
  }
}
