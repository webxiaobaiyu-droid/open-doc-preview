import assert from 'node:assert/strict'
import { resolve } from 'node:path'

export async function checkCacheRaces(page) {
  await page.route('**/cache-races-sdk.js', route =>
    route.fulfill({ path: resolve('dist/sdk/index.js'), contentType: 'text/javascript' }),
  )
  await page.evaluate(async () => {
    const { createViewer } = await import('/cache-races-sdk.js')
    const mount = document.body.appendChild(document.createElement('div'))
    mount.style.cssText = 'position:fixed;inset:0;z-index:100'
    const viewer = (window.reader = createViewer(mount, {
      baseUrl: '/index.html',
      showSettings: true,
      showHistory: true,
      showReview: true,
      cache: {
        namespace: 'a',
        files: true,
        history: true,
        annotations: true,
        readingPosition: true,
      },
    }))
    await viewer.ready
    window.pauseRead = reading => {
      // 只暂停一次原生数据库打开回调，或在取得原件后暂停一次文件读取。
      // 不中断真实事务，WebKit 回退到字节存储时也能覆盖同一条路径。
      const frame = viewer.element.contentWindow
      const prototype = reading ? frame.FileReader.prototype : frame.IDBFactory.prototype
      const method = reading ? 'readAsArrayBuffer' : 'open'
      const original = prototype[method]
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('未进入缓存读取阶段')), 1500)
        prototype[method] = function (...args) {
          prototype[method] = original
          if (reading) {
            clearTimeout(timer)
            resolve(() => original.apply(this, args))
            return
          }
          const request = original.apply(this, args)
          request.addEventListener('success', event => {
            event.stopImmediatePropagation()
            clearTimeout(timer)
            resolve(() => request.onsuccess(event))
          })
          return request
        }
      })
    }
    window.loadedNames = []
    viewer.on('loaded', () => {
      window.loadedNames.push(viewer.element.contentDocument.querySelector('#filename').textContent)
    })
  })
  try {
    for (const operation of ['cancel', 'replace', 'switch', 'clear', 'clearAfterRead']) {
      const state = await page.evaluate(interruptOpen, operation)
      assert.equal(state.code, 'ABORTED', operation)
      assert.deepEqual(state.loaded, operation === 'replace' ? ['new.txt'] : [], operation)
      assert.equal(
        state.name,
        operation === 'switch' ? '' : operation === 'replace' ? 'new.txt' : 'current.txt',
        operation,
      )
      assert.equal(
        state.files,
        ['switch', 'clear', 'clearAfterRead'].includes(operation) ? 0 : 1,
        operation,
      )
      assert.deepEqual(state.history, [], operation)
      if (operation === 'switch') {
        assert.equal(state.staleQuery, 'ABORTED')
      }
    }
    await checkLatePickers(page)
    await checkRemoval(page)
  } finally {
    await page.evaluate(() => window.reader.destroy())
  }
}

async function interruptOpen(operation) {
  const reader = window.reader
  await reader.setOptions({ cache: { namespace: 'a' } })
  await reader.open(new File(['旧文档'], 'old.txt'), { documentId: 'old-v1' })
  // 首次打开后直接查询，不先加载缓存模块，覆盖写入和查询同时等待动态导入的情况。
  const [stored] = (await reader.getCacheInfo()).files
  if (stored?.name !== 'old.txt') {
    throw Error(operation + ' 开始前未查到刚保存的原件')
  }
  await reader.open(new Blob(['当前文档']), { fileName: 'current.txt' })
  await reader.clearHistory()
  window.loadedNames.length = 0

  const paused = window.pauseRead(operation === 'clearAfterRead')
  const errorCode = promise =>
    promise.then(
      () => null,
      error => error.code,
    )
  const opening = errorCode(reader.openCachedFile(stored.key))
  const release = await paused
  let clearing
  let query
  try {
    if (operation === 'switch') {
      query = errorCode(reader.getCacheInfo())
      await reader.setOptions({ cache: { namespace: 'b' } })
    } else if (operation === 'replace') {
      await reader.open(new Blob(['新文档']), { fileName: 'new.txt' })
    } else if (operation === 'cancel') {
      await reader.cancel()
    } else {
      clearing = reader.clearCache('files')
      // 同库清理要排在读取之后，等待下一条指令确认清理请求已抵达。
      await reader.getHistory()
    }
  } finally {
    release()
  }
  const code = await opening
  await clearing
  return {
    code,
    staleQuery: await query,
    files: (await reader.getCacheInfo()).fileCount,
    loaded: window.loadedNames,
    history: await reader.getHistory(),
    name: reader.element.contentDocument.querySelector('#filename').textContent,
  }
}

async function checkLatePickers(page) {
  const frame = page.frameLocator('iframe')
  const open = async namespace => {
    await page.evaluate(async namespace => {
      const reader = window.reader
      await reader.setOptions({ cache: { namespace } })
      await reader.open(new File([namespace], namespace + '.txt'), { documentId: 'shared-v1' })
    }, namespace)
    await frame.locator('#review').click()
    await frame.locator('#addNote:enabled').waitFor()
  }
  const choose = async selector => {
    const pending = page.waitForEvent('filechooser')
    await frame.locator(selector).click()
    return (await pending).element()
  }
  await open('a')
  const notes = await choose('#importNotes')
  const revision = await choose('#chooseRevision')
  await frame.locator('#closeReview').click()
  const file = await choose('#open')
  await frame.locator('#localTools').click()
  await frame.locator('.localRecord', { hasText: 'a.txt' }).waitFor()
  await switchWithDialog(page, 'b')
  await open('b')
  const position = await page.evaluate(() => window.reader.getPosition())
  const noteFile = body => JSON.stringify({ version: 1, notes: [{ position, body }] })
  for (const [picker, name, text] of [
    [file, 'late.txt', '旧账号原件'],
    [notes, 'late.json', noteFile('旧账号批注')],
    [revision, 'revision.txt', '旧账号对比文件'],
  ]) {
    // 模拟系统选择器向最初发起请求的节点返回结果，包括已从 DOM 移除的节点。
    const detached = await picker.evaluate(
      (input, { name, text }) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([text], name))
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        return !input.isConnected && !input.onchange
      },
      { name, text },
    )
    assert.ok(detached, name)
  }
  assert.deepEqual(
    await page.evaluate(async () => {
      const files = (await window.reader.getCacheInfo()).files.map(item => item.name)
      const history = (await window.reader.getHistory()).map(item => item.name)
      return { files, history }
    }),
    { files: ['b.txt'], history: ['b.txt'] },
  )
  assert.equal(await frame.locator('#plainText').textContent(), 'b')
  assert.equal(await frame.locator('#noteCount').textContent(), '0')
  assert.ok(await frame.locator('#comparison').isHidden())
  // 新账号的选择器依然可用。对比框在切换确认时必须已清空。
  const select = async (selector, name, text) => {
    const picker = await choose(selector)
    await picker.setInputFiles({
      name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(text),
    })
  }
  await select('#importNotes', 'b.json', noteFile('新账号批注'))
  await frame.locator('#noteList', { hasText: '新账号批注' }).waitFor()
  await select('#chooseRevision', 'b2.txt', '新账号对比')
  await frame.locator('#comparison[open]').waitFor()
  await switchWithDialog(page, 'c')
  await select('#open', 'c.txt', '新账号原件')
  await frame.locator('#plainText', { hasText: '新账号原件' }).waitFor()
}

async function switchWithDialog(page, namespace) {
  const state = await page.evaluate(async namespace => {
    const reader = window.reader
    await reader.setOptions({ cache: { namespace } })
    const doc = reader.element.contentDocument
    return {
      open: !!doc.querySelector('dialog[open]'),
      text: ['localRecords', 'cacheInfo', 'originalName', 'revisionName', 'diffRows', 'noteList']
        .map(id => doc.getElementById(id).textContent)
        .join(''),
    }
  }, namespace)
  assert.deepEqual(state, { open: false, text: '' })
}

// 上一组在两个空间各留下了一份相同版本、名称不同的记录。
async function checkRemoval(page) {
  const frame = page.frameLocator('iframe')
  await page.evaluate(() => window.reader.setOptions({ cache: { namespace: 'a' } }))
  await frame.locator('#localTools').click()
  await frame.getByRole('button', { name: '移除 a.txt' }).waitFor()
  page.once('dialog', dialog => dialog.accept())
  const result = await page.evaluate(async () => {
    const reader = window.reader
    const button = reader.element.contentDocument.querySelector('[aria-label="移除 a.txt"]')
    const paused = window.pauseRead(false)
    button.click()
    const release = await paused
    const removed = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('移除原件未完成')), 5000)
      const observer = new MutationObserver(() => {
        if (!button.disabled) {
          observer.disconnect()
          clearTimeout(timer)
          resolve()
        }
      })
      observer.observe(button, { attributes: true })
    })
    await reader.setOptions({ cache: { namespace: 'b' } })
    release()
    await removed
    const remaining = async () => ({
      files: (await reader.getCacheInfo()).files.map(item => item.name),
      history: (await reader.getHistory()).map(item => item.name),
    })
    const b = await remaining()
    await reader.setOptions({ cache: { namespace: 'a' } })
    return { a: await remaining(), b }
  })
  assert.deepEqual(result, {
    a: { files: [], history: [] },
    b: { files: ['b.txt'], history: ['b.txt'] },
  })
}
