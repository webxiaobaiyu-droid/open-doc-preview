import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { compareDeclarations, readBaseline } from './api-compat.mjs'

// 检查器的最小反例夹具，不代表任何历史版本的完整 API。
const declaration = [
  'export type PreviewSource = string | URL',
  "export type PreviewFormat = 'pdf'",
  'export type PreviewResult = { format: PreviewFormat; pages: number; warnings: string[] }',
  'export type ReadingPosition = { format: PreviewFormat; page: number }',
  'export interface PreviewLimits { maxPages?: number }',
  'export interface DisplayOptions { toolbar?: boolean; zoom?: number | "fit" }',
  'export interface ViewerOptions extends DisplayOptions { baseUrl?: string }',
  'export interface OpenOptions { fileName?: string }',
  'export interface ViewerEvents { loaded: PreviewResult; error: Error }',
  'export interface Viewer {',
  ' readonly ready: Promise<void>',
  ' readonly element: HTMLIFrameElement',
  ' open(source: PreviewSource, options?: OpenOptions): Promise<PreviewResult>',
  ' zoom(value: number | "fit"): Promise<void>',
  ' on<K extends keyof ViewerEvents>(type: K, listener: (detail: ViewerEvents[K]) => void): () => void',
  ' destroy(): void',
  '}',
  'export declare const displayOptionKeys: readonly ["toolbar", "zoom"]',
  'export declare function createViewer(target: string | HTMLElement, options?: ViewerOptions): Viewer',
  'export default createViewer',
].join('\n')

function withDirectory(run) {
  const directory = mkdtempSync(join(tmpdir(), 'odp-api-unit-'))
  try {
    return run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function compare(next, before = declaration) {
  return withDirectory(directory => {
    const candidate = join(directory, 'candidate.d.ts')
    // 确保候选声明作为 ESM 解析，与包目录的 type 一致。
    writeFileSync(join(directory, 'package.json'), '{"type":"module"}')
    writeFileSync(candidate, next)
    return compareDeclarations(before, candidate)
  })
}

test('经符号链接启动命令仍执行参数校验并返回失败退出码', () =>
  withDirectory(directory => {
    const command = join(directory, 'api-compat.mjs')
    symlinkSync(fileURLToPath(new URL('./api-compat.mjs', import.meta.url)), command)
    const result = spawnSync(process.execPath, [command, '--unsupported'], { encoding: 'utf8' })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Unknown option/)
  }))

test('相同声明、兼容新增字段和方法通过，显示字段允许扩展', () => {
  assert.equal(compare(declaration), 13)
  assert.equal(
    compare(
      declaration
        .replace('toolbar?: boolean', 'toolbar?: boolean; sidebar?: boolean')
        .replace(' destroy(): void', ' cancel(): Promise<void>\n destroy(): void')
        .replace('loaded: PreviewResult;', 'ready: void; loaded: PreviewResult;')
        .replace('["toolbar", "zoom"]', '["toolbar", "zoom", "sidebar"]'),
    ),
    13,
  )
})

test('删除导出、可选配置、方法和事件会失败', () => {
  for (const [before, after, message] of [
    ['export interface PreviewLimits { maxPages?: number }', '', /缺少导出 PreviewLimits/],
    ['toolbar?: boolean;', '', /缺少 DisplayOptions.toolbar/],
    [' destroy(): void', '', /缺少 Viewer.destroy/],
    ['error: Error', '', /缺少 ViewerEvents.error/],
    ['["toolbar", "zoom"]', '["toolbar"]', /displayOptionKeys 丢失旧字段/],
  ]) {
    assert.throws(() => compare(declaration.replace(before, after)), message)
  }
})

test('检查必填变化、参数收窄、返回值改变和结果联合新增分支', () => {
  for (const [before, after, message] of [
    ['toolbar?: boolean', 'toolbar: boolean', /DisplayOptions 不再接受旧输入/],
    ['zoom(value: number | "fit")', 'zoom(value: number)', /Viewer.zoom 不再接受旧参数 value/],
    ['options?: OpenOptions', 'options: OpenOptions', /Viewer.open 不再接受旧参数 options/],
    [
      'zoom(value: number | "fit")',
      'zoom(value: number | "fit", required: boolean)',
      /Viewer.zoom/,
    ],
    [
      'zoom(value: number | "fit"): Promise<void>',
      'zoom(value: number | "fit"): Promise<string>',
      /Viewer.zoom/,
    ],
    ['pages: number', 'pages: string', /PreviewResult 无法赋给旧返回类型/],
    ["PreviewFormat = 'pdf'", "PreviewFormat = 'pdf' | 'txt'", /PreviewFormat 无法赋给旧返回类型/],
  ]) {
    assert.throws(() => compare(declaration.replace(before, after)), message)
  }
})

test('不完整、带依赖、全局扩充、跳过检查和语法损坏的基线会失败', () => {
  for (const bad of [
    'export interface Viewer {}',
    'import type { Value } from "./external.js"\n' + declaration,
    '/// <reference path="external.d.ts"/>\n' + declaration,
    '/// <reference types="node"/>\n' + declaration,
    '/// <reference lib="dom"/>\n' + declaration,
    'declare global { interface Window { bypass: true } }\n' + declaration,
    '// @ts-nocheck\n' + declaration,
    declaration + '\nexport type Broken = ;',
    declaration.replace(
      'interface PreviewLimits { maxPages?: number }',
      'type PreviewLimits = any',
    ),
  ]) {
    assert.throws(() => compare(declaration, bad))
  }
})

test('只读取本地包的根声明，忽略生命周期、导出脚本和包内消费者', () =>
  withDirectory(directory => {
    const pkg = join(directory, 'package')
    const marker = join(directory, 'executed')
    mkdirSync(join(pkg, 'sdk'), { recursive: true })
    const script = 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "unexpected")'
    writeFileSync(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: 'open-doc-preview',
        type: 'module',
        exports: { '.': { types: './sdk/index.d.ts', import: './trap.cjs' } },
        scripts: {
          preinstall: 'node trap.cjs',
          install: 'node trap.cjs',
          postinstall: 'node trap.cjs',
        },
      }),
    )
    writeFileSync(join(pkg, 'sdk/index.d.ts'), declaration)
    writeFileSync(join(pkg, 'trap.cjs'), script)
    writeFileSync(join(pkg, 'consumer.mjs'), script)
    const archive = join(directory, 'baseline.tgz')
    execFileSync('tar', ['-czf', archive, '-C', directory, 'package'])
    const standalone = join(directory, 'baseline.d.ts')
    writeFileSync(standalone, declaration)
    for (const source of [pkg, archive, standalone]) {
      assert.equal(readBaseline(source), declaration)
    }
    assert.equal(existsSync(marker), false)
    assert.equal(readFileSync(join(pkg, 'sdk/index.d.ts'), 'utf8'), declaration)
    assert.equal(existsSync(join(directory, 'sdk')), false)
  }))

test('缺失文件、包名错误、不支持的声明布局和过大基线均会失败', () =>
  withDirectory(directory => {
    assert.throws(() => readBaseline(join(directory, 'missing.tgz')), /ENOENT/)
    const manifest = join(directory, 'package.json')
    writeFileSync(manifest, '{"name":"other"}')
    assert.throws(() => readBaseline(directory), /基线包名不匹配/)
    writeFileSync(manifest, '{"name":"open-doc-preview","types":"./external.js"}')
    assert.throws(() => readBaseline(directory), /无法识别基线声明布局/)
    const large = join(directory, 'large.d.ts')
    writeFileSync(large, ' '.repeat(1024 * 1024 + 1))
    assert.throws(() => readBaseline(large), /过大/)
  }))
