import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '../..')
const consumers = [
  'tests/release/historical.ts',
  'examples/javascript/consumer.ts',
  'examples/react/consumer-react.ts',
  'examples/vue/consumer-vue.ts',
]
const options = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  types: [],
  noEmit: true,
  strict: true,
  exactOptionalPropertyTypes: true,
  verbatimModuleSyntax: true,
}
const maxDeclarationBytes = 1024 * 1024

function readSmallFile(file) {
  const info = statSync(file)
  assert.ok(info.isFile() && info.size <= maxDeclarationBytes, '基线声明或清单过大或不是普通文件')
  return readFileSync(file, 'utf8')
}

// 只取 npm 包内两个固定成员到标准输出。不要安装、导入、解包到磁盘或编译旧包中的示例。
export function readBaseline(path) {
  const file = resolve(path)
  const info = statSync(file)
  function read(name) {
    if (info.isDirectory()) {
      return readSmallFile(join(file, name))
    }
    assert.ok(info.isFile() && file.endsWith('.tgz'), '基线应为 .tgz、包目录或独立 .d.ts')
    return execFileSync('tar', ['-xOzf', file, 'package/' + name], {
      encoding: 'utf8',
      maxBuffer: maxDeclarationBytes,
      timeout: 15000,
      env: { ...process.env, TAR_OPTIONS: '' },
    })
  }
  if (info.isFile() && file.endsWith('.d.ts')) {
    return readSmallFile(file)
  }
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, 'open-doc-preview', '基线包名不匹配')
  assert.equal(
    pkg.exports?.['.']?.types,
    './sdk/index.d.ts',
    '无法识别基线声明布局，请直接指定 .d.ts',
  )
  return read('sdk/index.d.ts')
}

function compile(files, settings, baseline) {
  const host = ts.createCompilerHost(settings)
  if (baseline !== undefined) {
    // 旧声明仅作为内存中的独立模块。禁止引入其他文件和修改全局类型。
    const refs = ts.preProcessFile(baseline)
    const source = ts.createSourceFile('baseline.d.ts', baseline, ts.ScriptTarget.Latest)
    assert.ok(
      ts.isExternalModule(source) &&
        !refs.isLibFile &&
        !refs.importedFiles.length &&
        !refs.referencedFiles.length &&
        !refs.typeReferenceDirectives.length &&
        !refs.libReferenceDirectives.length &&
        !source.statements.some(ts.isModuleDeclaration) &&
        !/@ts-(?:nocheck|ignore|expect-error)/.test(baseline),
      '基线必须为自包含的 SDK 根声明，不能引用外部文件、扩充全局类型或跳过检查',
    )
    assert.ok(Buffer.byteLength(baseline) <= maxDeclarationBytes, '基线声明过大')
    const read = host.readFile
    const exists = host.fileExists
    host.readFile = name => (resolve(name) === files[0] ? baseline : read(name))
    host.fileExists = name => resolve(name) === files[0] || exists(name)
  }
  const program = ts.createProgram(files, settings, host)
  const errors = ts.getPreEmitDiagnostics(program)
  if (errors.length) {
    throw Error(ts.formatDiagnostics(errors, host))
  }
  return program
}

// TS 允许方法参数双向赋值，单独比较旧参数能否继续传入，包含省略可选参数的调用。
function checkArguments(checker, oldType, newType, name, failures) {
  const [before] = oldType.getCallSignatures()
  const [after] = newType.getCallSignatures()
  if (!before || !after || before.typeParameters) {
    return // 泛型 on 另由 ViewerEvents 和消费者调用检查。
  }
  for (const [index, previous] of before.parameters.entries()) {
    const next = after.parameters[index]
    if (
      !next ||
      (previous.valueDeclaration.questionToken && !next.valueDeclaration.questionToken) ||
      !checker.isTypeAssignableTo(checker.getTypeOfSymbol(previous), checker.getTypeOfSymbol(next))
    ) {
      failures.push(name + ' 不再接受旧参数 ' + previous.name)
    }
  }
  for (const next of after.parameters.slice(before.parameters.length)) {
    if (!next.valueDeclaration.questionToken && !next.valueDeclaration.dotDotDotToken) {
      failures.push(name + ' 增加了必填参数 ' + next.name)
    }
  }
}

const inputs = new Set([
  'PreviewSource',
  'ViewerOptions',
  'DisplayOptions',
  'OpenOptions',
  'PreviewLimits',
  'WatermarkOptions',
  'CacheOptions',
  'CacheTarget',
  'DiagnosticLevel',
])

export function compareDeclarations(baseline, candidate) {
  const previous = join(root, 'tests/release/previous.d.ts')
  const current = resolve(candidate)
  const program = compile([previous, current], { ...options, noResolve: true }, baseline)
  const checker = program.getTypeChecker()
  function exportsOf(path) {
    const symbol = checker.getSymbolAtLocation(program.getSourceFile(path))
    assert.ok(symbol, '缺少 SDK 模块声明')
    return new Map(
      checker
        .getExportsOfModule(symbol)
        .map(item => [
          item.name,
          item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item,
        ]),
    )
  }
  const before = exportsOf(previous)
  const after = exportsOf(current)
  for (const key of ['createViewer', 'default', 'Viewer', 'ViewerEvents', 'PreviewResult']) {
    assert.ok(before.has(key), '基线不是完整的 SDK 根声明，缺少 ' + key)
  }
  const failures = []
  for (const [name, oldSymbol] of before) {
    const newSymbol = after.get(name)
    const isType = !!(oldSymbol.flags & ts.SymbolFlags.Type)
    if (!newSymbol || !(newSymbol.flags & (isType ? ts.SymbolFlags.Type : ts.SymbolFlags.Value))) {
      failures.push('缺少导出 ' + name)
      continue
    }
    const typeOf = symbol =>
      isType ? checker.getDeclaredTypeOfSymbol(symbol) : checker.getTypeOfSymbol(symbol)
    const oldType = typeOf(oldSymbol)
    const newType = typeOf(newSymbol)
    if (oldType.flags & ts.TypeFlags.Any || newType.flags & ts.TypeFlags.Any) {
      failures.push(name + ' 为 any，无法可靠对照')
      continue
    }
    if (name === 'displayOptionKeys') {
      const oldKey = oldType.getNumberIndexType()
      const newKey = newType.getNumberIndexType()
      if (!oldKey || !newKey || !checker.isTypeAssignableTo(oldKey, newKey)) {
        failures.push('displayOptionKeys 丢失旧字段')
      }
      continue
    }
    if (name === 'Viewer' || name === 'ViewerEvents') {
      for (const prop of oldType.getProperties()) {
        const key = name + '.' + prop.name
        const next = newType.getProperty(prop.name)
        if (!next) {
          failures.push('缺少 ' + key)
          continue
        }
        const a = checker.getTypeOfSymbol(prop)
        const b = checker.getTypeOfSymbol(next)
        if (!checker.isTypeAssignableTo(b, a)) {
          failures.push(key + ' 与旧声明不兼容')
        }
        checkArguments(checker, a, b, key, failures)
      }
      continue
    }
    if (oldType.getCallSignatures().length) {
      checkArguments(checker, oldType, newType, name, failures)
    }
    // 结构赋值会忽略已删除的可选属性。保留原有接口的键，同时允许增加可选项。
    if (oldSymbol.flags & ts.SymbolFlags.Interface) {
      for (const prop of oldType.getProperties()) {
        if (!newType.getProperty(prop.name)) {
          failures.push('缺少 ' + name + '.' + prop.name)
        }
      }
    }
    if (inputs.has(name) || ['ReadingPosition', 'PreviewFormat'].includes(name)) {
      if (!checker.isTypeAssignableTo(oldType, newType)) {
        failures.push(name + ' 不再接受旧输入')
      }
    }
    if (!inputs.has(name) && !checker.isTypeAssignableTo(newType, oldType)) {
      failures.push(name + ' 无法赋给旧返回类型')
    }
  }
  if (failures.length) {
    throw Error('SDK 声明差异（含新增联合分支，请核对迁移影响）\n' + failures.join('\n'))
  }
  return before.size
}

export function checkConsumers(dist = join(root, 'dist')) {
  const pkg = JSON.parse(readFileSync(join(dist, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'open-doc-preview')
  assert.equal(pkg.type, 'module')
  const paths = {}
  for (const key of ['.', './react', './vue']) {
    const entry = pkg.exports?.[key]
    assert.ok(entry?.types?.endsWith('.d.ts') && entry.import, '缺少类型或 ESM 导出 ' + key)
    paths[pkg.name + key.slice(1)] = [resolve(dist, entry.types)]
  }
  for (const key of ['./style.css', './web/*']) {
    assert.ok(pkg.exports[key], '缺少静态导出 ' + key)
  }
  assert.ok(pkg.bin?.['odp-deploy'], '缺少 odp-deploy')
  compile(
    consumers.map(file => join(root, file)),
    { ...options, paths },
  )
  return paths[pkg.name][0]
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const { values } = parseArgs({ options: { baseline: { type: 'string' } } })
    const path = values.baseline ?? process.env.ODP_BASELINE
    const candidate = checkConsumers()
    console.log('[通过] 历史调用及 JavaScript、React、Vue 消费者类型检查')
    if (path === undefined) {
      console.log('[未对照] 未指定旧包或声明。可用 --baseline <路径> 增加 SDK 声明对照。')
    } else {
      assert.ok(path.trim(), '基线路径不能为空')
      const baseline = readBaseline(path)
      const digest = data => createHash('sha256').update(data).digest('hex')
      console.log(
        'SDK 声明 SHA-256，基线',
        digest(baseline),
        '候选',
        digest(readFileSync(candidate)),
      )
      if (baseline === readFileSync(candidate, 'utf8')) {
        console.log('[同声明] SDK 根声明相同，本次仅校验声明一致性。')
      }
      const count = compareDeclarations(baseline, candidate)
      console.log('[通过] SDK 根声明对照，基线导出数', count)
    }
  } catch (error) {
    console.error('[未通过]', error.message)
    process.exitCode = 1
  }
}
