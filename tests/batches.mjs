import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'
import { benchmarkSamples } from './bench-samples.mjs'

export async function checkBatches(page) {
  const { long, tables } = benchmarkSamples()
  const results = await page.evaluate(
    async ({ long, tables, wasm }) => {
      const { parseDocx } = await import('/docx.js')
      const { layout, layoutBatches, fallback } = await import('/layout.js')
      const engines = [fallback()]
      if (wasm) {
        engines.push(
          (await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports,
        )
      }
      const results = []
      for (const engine of engines) {
        for (const input of [long, tables]) {
          const doc = parseDocx(new Uint8Array(input))
          const reference = layout(doc, engine)
          let early
          let submitted = 0
          const pages = await layoutBatches(doc, engine, {
            onFirst(page) {
              early = JSON.stringify(page)
              submitted++
            },
            sliceMs: 2,
          })
          results.push({
            count: pages.length,
            first: early === JSON.stringify(reference[0]),
            submitted,
            same:
              pages.every((page, i) => JSON.stringify(page) === JSON.stringify(reference[i])) &&
              pages.length === reference.length,
          })
          // 排版任务被取代后，下次让出主线程再恢复时不能提交最终结果。
          let stopped = false
          const cancelled = await layoutBatches(doc, engine, {
            sliceMs: 0,
            onFirst() {
              stopped = true
            },
            active: () => !stopped,
          })
          if (cancelled != null) {
            throw Error('取消后不应提交完整布局')
          }
        }
      }
      return results
    },
    { long: [...long], tables: [...tables], wasm: hasWasm },
  )
  for (const r of results) {
    assert.ok(r.count > 20)
    assert.equal(r.submitted, 1)
    assert.ok(r.first && r.same, '分批排版应与同步排版逐页相同')
  }
  if (results.length === 4) {
    assert.deepEqual(results.slice(0, 2), results.slice(2))
  }
  // 后续页面仍在度量时，临时首页应已可见。按 Escape 或打开另一份文件后，预览器都应恢复可用。
  const viewer = await page.evaluate(
    async bytes => {
      const { openDocument } = await import('/app.js')
      const file = new File([new Uint8Array(bytes)], '分批长文.docx')
      const byId = id => document.getElementById(id)
      const state = () => [
        byId('filename').textContent,
        byId('earlyPage').hidden,
        byId('loading').hidden,
      ]
      const before = state()
      let active
      let firstPixels
      let finalPixels
      let replacement
      const canvas = byId('earlyPage').querySelector('canvas')
      await openDocument(file, undefined, stage => {
        if (stage === 'preview') {
          active = [canvas.width > 0, !byId('earlyPage').hidden, !byId('loading').hidden]
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        }
      })
      const cancelled = state()
      await openDocument(file, undefined, stage => {
        if (stage === 'preview') {
          replacement = openDocument(null, 'table')
        }
      })
      await replacement
      const switched = state()
      await openDocument(file, undefined, stage => {
        if (stage === 'preview') {
          firstPixels = canvas.toDataURL()
        }
        if (stage === 'paint') {
          finalPixels = byId('paper').toDataURL()
        }
      })
      const jump = value => {
        byId('page').value = value
        byId('page').dispatchEvent(new Event('change'))
        return byId('paper').toDataURL()
      }
      const firstThumb = document.querySelector('#thumbs canvas')
      // IntersectionObserver 与动画帧分开调度。以实际绘制或释放为准，再比对往返前后的完整像素。
      async function waitThumb(visible) {
        const deadline = performance.now() + 3000
        while (!!firstThumb.width !== visible) {
          if (performance.now() > deadline) {
            throw Error(visible ? '等待首页缩略图绘制超时' : '等待离屏缩略图释放超时')
          }
          await new Promise(resolve => requestAnimationFrame(resolve))
        }
      }
      await waitThumb(true)
      const thumb = firstThumb.toDataURL()
      const last = jump(+byId('total').textContent)
      await waitThumb(false)
      const evicted = !firstThumb.width
      const restored = jump(1)
      await waitThumb(true)
      return {
        before,
        active,
        cancelled,
        switched,
        final: state(),
        evicted,
        restored:
          firstThumb.toDataURL() === thumb && !!firstThumb.width && restored === finalPixels,
        stable: firstPixels === finalPixels && last !== finalPixels,
      }
    },
    [...long],
  )
  assert.deepEqual(viewer.active, [true, true, true])
  assert.deepEqual(viewer.before, viewer.cancelled)
  assert.deepEqual(viewer.switched, ['城市漫步路线表.docx', true, true])
  assert.deepEqual(viewer.final, ['分批长文.docx', true, true])
  assert.ok(viewer.evicted && viewer.restored && viewer.stable, JSON.stringify(viewer))
}
