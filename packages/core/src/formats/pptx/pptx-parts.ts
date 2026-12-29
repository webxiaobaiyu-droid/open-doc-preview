import { xmlRoot } from '../../shared/xml.js'
import { PreviewError } from '../../shared/errors.js'
import type { Picture, Chart } from '../../model/model.js'
import { strFromU8, unzipSync } from 'fflate/browser'
import { readChart } from '../../shared/chart-data.js'
import { defaults, checkFileSize, MiB } from '../../shared/file-limits.js'
import { mediaViews } from '../../shared/zip-media.js'
import { relationships } from '../xlsx/xlsx-xml.js'

type Reference = { type: string; path: string } | undefined

export type Archive = ReturnType<typeof archive>

export const main = 'ppt/presentation.xml'

// 排除讲者备注、嵌入程序等无关部件。解压前分别限制 XML 和位图字节，再复用 pictureStore 的像素预算。
export function archive(bytes: Uint8Array, warnings: Set<string>, limits = defaults) {
  checkFileSize('pptx', bytes.length, limits)
  const mediaLimitMiB = limits.pptxMediaMiB
  const seen = new Set<string>()
  let entries = 0
  let xmlSize = 0
  let mediaSize = 0
  let views: Map<number, Uint8Array> | undefined
  const stored = new Map<string, Uint8Array>()
  const parts = unzipSync(bytes, {
    filter({ name, originalSize, size, compression }) {
      if (++entries > 10000) {
        throw new PreviewError('演示文稿资源过多')
      }
      const media = /^ppt\/media\/[^/]+\.(png|jpe?g)$/i.test(name)
      if (
        !media &&
        name !== main &&
        name !== 'ppt/_rels/presentation.xml.rels' &&
        !/^ppt\/(slides|slideLayouts|slideMasters|theme|charts)\/(_rels\/)?[^/]+\.xml(\.rels)?$/.test(
          name,
        )
      ) {
        return false
      }
      if (seen.has(name) || (compression === 0 && size !== originalSize)) {
        throw new PreviewError('演示文稿资源重复或大小异常')
      }
      seen.add(name)
      if (media) {
        mediaSize += originalSize
        if (mediaSize > mediaLimitMiB * MiB) {
          warnings.add('图片解压总量超过 ' + mediaLimitMiB + ' MB，部分图片未显示')
          return false
        }
        // 存储模式的大图复用包内字节。压缩条目仍由解压器处理，取图时核对文件头。
        if (compression === 0 && size >= 8 * MiB) {
          views ??= mediaViews(bytes)
          const view = views.get(entries)
          if (view?.length === size) {
            stored.set(name, view)
            return false
          }
        }
      } else {
        xmlSize += originalSize
        if (originalSize > 2 * MiB || xmlSize > 12 * MiB) {
          throw new PreviewError('演示文稿 XML 过大，单个部件限 2 MB，合计限 12 MB')
        }
      }
      return true
    },
  })
  // 小切片会让整个源缓冲区常驻。只有保留量达到原包一半时才继续共享底层字节。
  let retained = 0
  for (const view of stored.values()) {
    retained += view.length
  }
  for (const [name, view] of stored) {
    parts[name] = retained * 2 >= bytes.buffer.byteLength ? view : new Uint8Array(view)
  }

  function xml(path: string, rootName: string) {
    if (!parts[path]) {
      return
    }
    const source = strFromU8(parts[path])
    if (/<!DOCTYPE/i.test(source)) {
      throw new PreviewError('不支持包含 DTD 的演示文稿')
    }
    const root = xmlRoot(source)
    if (root.localName !== rootName || root.getElementsByTagNameNS('*', 'parsererror').length) {
      throw new PreviewError('演示文稿 XML 无法解析')
    }
    return root
  }

  function links(path: string) {
    const dir = path.slice(0, path.lastIndexOf('/') + 1)
    const rels = xml(dir + '_rels/' + path.slice(dir.length) + '.rels', 'Relationships')
    return relationships(rels, dir)
  }

  const images = new Map<string, Picture>()
  function picture(ref: Reference) {
    if (ref?.type !== 'image' || !ref.path.startsWith('ppt/media/')) {
      return
    }
    const bytes = parts[ref.path]
    const png = bytes?.[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71
    const jpeg = bytes?.[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    if (!png && !jpeg) {
      return
    }
    if (!images.has(ref.path)) {
      if (images.size >= 1000) {
        throw new PreviewError('演示文稿图片过多')
      }
      images.set(ref.path, { bytes })
    }
    return images.get(ref.path)
  }
  const charts = new Map<string, Chart | undefined>()
  let points = 0
  function chart(ref: Reference) {
    const bytes = ref && parts[ref.path]
    if (ref?.type !== 'chart' || !ref.path.startsWith('ppt/charts/') || !bytes) {
      warnings.add('图表引用缺失或为外链，未显示')
      return
    }
    if (!charts.has(ref.path)) {
      charts.set(ref.path, readChart(bytes, warnings))
    }
    const data = charts.get(ref.path)
    if (data) {
      points += data.categories.length * data.series.length
      if (points > 150000) {
        throw new PreviewError('演示文稿图表数据点过多')
      }
      return { chart: data }
    }
  }
  return { xml, links, picture, chart, images }
}
