import type { Picture, Page, Resources, Size } from '@open-doc-preview/core/model'
import { pictureDecoder } from './picture-decoder.js'

type Callback = (() => void) | null

type Targets = Map<Picture, Size>

interface Job {
  images: Picture[]
  targets?: Targets | undefined
  next: number
  done: Callback
}

function pageImages(page: Page, targets?: Targets, canvas?: HTMLCanvasElement | null) {
  const seen = new Set<Picture>()
  const ratio =
    targets && canvas
      ? ((parseFloat(canvas.style.width) || 116) * Math.min(2, devicePixelRatio)) / page.width
      : 1
  for (const row of page.rows) {
    for (const item of row.items) {
      if (item.image?.bytes) {
        seen.add(item.image)
        if (targets) {
          const prev = targets.get(item.image)
          targets.set(item.image, {
            width: Math.max(prev?.width || 1, Math.ceil(item.width * ratio)),
            height: Math.max(prev?.height || 1, Math.ceil(item.height * ratio)),
          })
        }
      }
    }
  }
  return [...seen]
}

// 一个文档共用一条解码队列。切页改变订阅和优先级，像素预算与实际位图归解码器所有。
export function pictureStore(doc: Resources, lazy = false, maxPixels?: number) {
  const { images, warnings } = doc
  const decoder = pictureDecoder(doc, lazy, maxPixels)
  const compact = lazy
  let closed = false
  let running = false
  let paused = false
  const views = new Map<HTMLCanvasElement | null, Job>()
  let current: HTMLCanvasElement | null = null

  function trim() {
    const keep = new Set<Picture>()
    for (const view of views.values()) {
      // 已画好的缩略图由自己的小画布保留，无需再保留解码后的位图。
      if (view.targets && !view.done) {
        continue
      }
      for (const image of view.images) {
        keep.add(image)
      }
    }
    decoder.trim(keep)
  }

  // 每次解码一张，优先处理仍在视口中的正文，再处理缩略图。
  async function pump() {
    if (running || paused || closed) {
      return
    }
    running = true
    try {
      while (!paused && !closed) {
        const main = views.get(current)
        const jobs = [...views.values()]
        const job = main?.done
          ? main
          : (jobs.find(view => view.done && !view.targets) ?? jobs.find(view => view.done))
        if (!job?.done) {
          break
        }
        const image = job.images[job.next++]
        if (image) {
          if (!job.targets) {
            decoder.releasePreview(image)
          }
          if (!image.bitmap && image.bytes) {
            await decoder.decode(image, job.targets?.get(image))
            trim()
          }
        } else {
          const done = job.done
          job.done = null
          done()
          if (compact) {
            trim()
          }
        }
      }
    } finally {
      running = false
      trim()
    }
  }

  return {
    lazy,
    warnings,
    async prepare(firstPage?: Page) {
      for (const image of lazy && firstPage ? pageImages(firstPage) : images) {
        if (closed) {
          break
        }
        await decoder.decode(image)
      }
      if (!lazy) {
        decoder.releaseScratch()
      }
    },
    // 连续页面按画布分别订阅，首次绘制后只补画缺失的图片。
    watch(
      key: HTMLCanvasElement | null,
      page: Page,
      done: Callback,
      kind: 'current' | 'page' | 'thumbnail' = key ? 'thumbnail' : 'current',
    ) {
      const targets = compact && kind === 'thumbnail' ? new Map<Picture, Size>() : undefined
      const images = pageImages(page, targets, key)
      if (kind === 'current') {
        current = key
        decoder.promote(images)
      }
      if (kind !== 'thumbnail' && images.every(decoder.ready)) {
        done = null
      }
      views.set(key, { images, targets, next: 0, done })
      trim()
      void pump()
      return !!done
    },
    hide(key: HTMLCanvasElement) {
      if (key === current) {
        current = null
      }
      if (views.delete(key)) {
        trim()
      }
    },
    pause(value: boolean) {
      paused = value
      if (paused) {
        decoder.releaseScratch()
      }
      if (!paused && lazy) {
        void pump()
      }
    },
    close() {
      closed = true
      current = null
      views.clear()
      decoder.close()
    },
  }
}

// 保留整包解码入口，供无需按页加载的调用方使用。
export function decodePictures(doc: Resources) {
  return pictureStore(doc).prepare()
}
