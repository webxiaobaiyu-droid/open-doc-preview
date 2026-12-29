import { PreviewError } from '../../shared/errors.js'
import type { Media } from '../../model/model.js'
import { mediaViews } from '../../shared/zip-media.js'
import { unzipSync } from 'fflate/browser'
import { defaults, checkFileSize, MiB } from '../../shared/file-limits.js'

// XML 始终已解压。仅媒体部件可以保留压缩数据。
export type Parts = Record<string, Media | boolean | undefined>

export function xmlPart(parts: Parts, name: string) {
  const part = parts[name]
  return part instanceof Uint8Array ? part : undefined
}

export const bodyPart = 'word/document.xml'
export const stylesPart = 'word/styles.xml'
export const settingsPart = 'word/settings.xml'
export const numberingPart = 'word/numbering.xml'
const partLimits = new Map<string, [number, string]>([
  ['word/_rels/document.xml.rels', [1, '关系']],
  [numberingPart, [2, '编号']],
  [bodyPart, [4, '正文']],
  [stylesPart, [2, '样式']],
  [settingsPart, [1, '设置']],
])
// 包内图片单独计量，压缩文件通过大小检查后仍可能超出这项预算。
export function readParts(bytes: Uint8Array, limits = defaults) {
  const mediaLimitMiB = limits.docxMediaMiB
  checkFileSize('docx', bytes.length, limits)
  const seen = new Set<string>()
  let entries = 0
  let mediaSize = 0
  let marginSize = 0
  let chartSize = 0
  let views: Map<number, Uint8Array> | undefined
  const large = new Map<string, Media>()
  // 解压前按目录声明的原始大小筛选部件。图片超限后跳过剩余图片，所需 XML 超限则中止解析。
  // ZIP 存储模式（compression 为 0）压缩前后的字节数必须相等。
  const parts: Parts = unzipSync(bytes, {
    filter({ name, originalSize, size, compression }) {
      if (++entries > 10000) {
        throw new PreviewError('文件包含的资源过多')
      }
      if (/^word\/media\/[^/]+\.(png|jpe?g)$/i.test(name)) {
        mediaSize += originalSize
        if (
          mediaSize > mediaLimitMiB * MiB ||
          seen.has(name) ||
          (compression === 0 && size !== originalSize)
        ) {
          return false
        }
        seen.add(name)
        if (originalSize >= 8 * MiB) {
          views ??= mediaViews(bytes)
          const view = views.get(entries)
          if (view?.length === size) {
            large.set(name, compression === 0 ? view : { packed: view, length: originalSize })
            return false
          }
        }
        return true
      }
      if (/^word\/charts\/[^/]+\.xml$/i.test(name)) {
        chartSize += originalSize
        if (chartSize > 4 * MiB || seen.has(name) || (compression === 0 && size !== originalSize)) {
          throw new PreviewError('图表 XML 超过 4 MB 或大小异常')
        }
        seen.add(name)
        return true
      }
      if (/^word\/(header|footer)[^/]*\.xml$/i.test(name)) {
        marginSize += originalSize
        if (
          marginSize > 2 * MiB ||
          seen.has(name) ||
          (compression === 0 && size !== originalSize)
        ) {
          throw new PreviewError('页眉页脚 XML 超过 2 MB 或大小异常')
        }
        seen.add(name)
        return true
      }
      const limits = partLimits.get(name)
      if (!limits) {
        return false
      }
      const [limit, label] = limits
      if (seen.has(name)) {
        throw new PreviewError('文档包含重复的' + label + '文件')
      }
      seen.add(name)
      if (originalSize > limit * MiB || (compression === 0 && size !== originalSize)) {
        throw new PreviewError(label + ' XML 超过 ' + limit + ' MB 或大小异常')
      }
      return true
    },
  })
  // 小切片不应让带有大量无关内容的源缓冲区一直存活。
  let retained = 0
  for (const part of large.values()) {
    retained += ('packed' in part ? part.packed : part).length
  }
  for (const [name, part] of large) {
    if (retained * 2 >= bytes.buffer.byteLength) {
      parts[name] = part
    } else {
      parts[name] =
        'packed' in part ? { ...part, packed: new Uint8Array(part.packed) } : new Uint8Array(part)
    }
  }
  if (mediaSize > mediaLimitMiB * MiB) {
    parts.mediaExceeded = true
  }
  return parts
}
