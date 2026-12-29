import assert from 'node:assert/strict'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import {
  defaults,
  inspectImage,
  parseCsv,
  parseDoc,
  parseMarkdownTokens,
  parseText,
  parseXls,
  readDocxParts,
  readPptRecords,
  restrictLimits,
} from '@open-doc-preview/core'
import { parseDocx } from '@open-doc-preview/core/docx'
import { parseXlsx } from '@open-doc-preview/core/xlsx'
import { docSample } from '../../fixtures/word/doc.mjs'
import { pptSample } from '../../fixtures/powerpoint/ppt.mjs'
import { sample } from '../../fixtures/word/sample.mjs'
import { sheetSample } from '../../fixtures/excel/sheet.mjs'
import { xlsSample } from '../../fixtures/excel/xls.mjs'

const read = path => readFileSync(path, 'utf8')
const scope = '@open-doc-preview/'

test('工作区按包名和 exports 引用，源码、动态导入和类型依赖均受边界约束', () => {
  const dependencies = { core: [], sdk: [], viewer: ['core', 'sdk'], react: ['sdk'], vue: ['sdk'] }
  for (const [name, allowed] of Object.entries(dependencies)) {
    const dir = resolve('packages', name)
    const pkg = JSON.parse(read(dir + '/package.json'))
    assert.equal(pkg.name, scope + name)
    assert.equal(pkg.private, true)
    assert.equal(realpathSync('node_modules/' + pkg.name), realpathSync(dir))
    const declared = { ...pkg.dependencies, ...pkg.peerDependencies }
    assert.deepEqual(
      Object.keys(declared)
        .filter(id => id.startsWith(scope))
        .sort(),
      allowed.map(id => scope + id),
    )
    for (const [key, entry] of Object.entries(pkg.exports)) {
      const target = entry.default
      assert.equal(entry['odp-source'], target.replace('./dist/', './src/').replace(/\.js$/, '.ts'))
      assert.ok(read(resolve(dir, entry['odp-source'])).length)
      const id = pkg.name + key.slice(1)
      assert.equal(
        realpathSync(fileURLToPath(import.meta.resolve(id))),
        realpathSync(resolve(dir, target)),
      )
      assert.ok(read(resolve(dir, target.replace(/\.js$/, '.d.ts'))).length)
    }
    const source = resolve(dir, 'src')
    for (const file of readdirSync(source, { recursive: true })) {
      if (!file.endsWith('.ts')) {
        continue
      }
      const path = resolve(source, file)
      for (const { fileName: id } of ts.preProcessFile(read(path)).importedFiles) {
        if (id.startsWith('.')) {
          assert.ok(resolve(dirname(path), id).startsWith(source + sep), path + ' 跨包引用 ' + id)
        } else {
          const dep = id
            .split('/')
            .slice(0, id.startsWith('@') ? 2 : 1)
            .join('/')
          assert.ok(dep === pkg.name || Object.hasOwn(declared, dep), path + ' 未声明 ' + id)
          if (id.startsWith(scope)) {
            assert.ok(import.meta.resolve(id))
          }
        }
      }
    }
  }
})

test('Node 无 DOM、Canvas 和 Worker 即可读取真实样例及文本，保留格式限制', async () => {
  for (const api of ['document', 'DOMParser', 'HTMLCanvasElement', 'Worker']) {
    assert.equal(globalThis[api], undefined, api)
  }
  assert.equal(parseDoc(docSample()).blocks[0].runs[0].text, '滨河步道巡查记录')
  assert.deepEqual(
    parseXls(xlsSample()).sheets.map(sheet => sheet.name),
    ['客流记录', '点位说明'],
  )
  assert.equal(readPptRecords(pptSample()).pages.length, 3)
  assert.equal(inspectImage(readFileSync('fixtures/art/route.png'), 'png').width, 1200)
  assert.equal(parseText(Buffer.from('甲\r\n乙')).text, '甲\n乙')
  const limits = restrictLimits(defaults, { maxCharacters: 2, maxCells: 1 })
  assert.throws(() => parseText(Buffer.from('甲乙丙'), limits), /TXT 正文/)
  assert.equal((await parseCsv(Buffer.from('001'))).sheets[0].cells.get('0,0').text, '001')
  await assert.rejects(parseCsv(Buffer.from('1,2'), undefined, limits), /单元格/)
  const md = { text: '# 标题', maxDepth: 2, maxNodes: 2 }
  assert.equal((await parseMarkdownTokens(md)).parts[1].value, '标题')
  await assert.rejects(parseMarkdownTokens({ ...md, maxNodes: 1 }), /过于复杂/)
})

test('DOCX 包内字节可独立读取，完整 XML 解析在无 DOMParser 时明确报错', () => {
  const doc = sample()
  assert.ok(readDocxParts(doc)['word/document.xml'].length)
  assert.throws(() => parseDocx(doc), { code: 'DOM_PARSER_REQUIRED' })
  assert.throws(() => parseXlsx(sheetSample()), { code: 'DOM_PARSER_REQUIRED' })
})

test('core 入口声明仅用 ES2023 类型库即可消费', () => {
  const entry = fileURLToPath(import.meta.resolve(scope + 'core')).replace(/\.js$/, '.d.ts')
  const program = ts.createProgram([entry], {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2023.d.ts'],
    types: [],
    strict: true,
    noEmit: true,
  })
  const diagnostics = ts.getPreEmitDiagnostics(program)
  assert.deepEqual(
    diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')),
    [],
  )
})
