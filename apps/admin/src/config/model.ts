import type { DisplayOptions } from '@open-doc-preview/sdk'
import { deployment } from '../../../../packages/viewer/src/config/config.js'
import defaults from '../../../preview/config.json' with { type: 'json' }

// 保留部署文件的原始结构。deployment 会展开缺省限制、解析 self 并转换上报级别，
// 其返回值只适合预览器运行时，不能直接写回 config.json。
export interface Config extends DisplayOptions {
  diagnosticReport?: { enabled: boolean; level?: 'error' | 'warn' }
  parentOrigins?: string[]
  publicFileOrigins?: string[]
  blank?: boolean
  demo?: string
}

export interface EditorProps {
  config: Config
  onChange: (patch: Config) => void
}

// 重置采用仓库配置。导入文件省略的字段则按运行时缺省值展示，两者可能不同。
export const defaultConfig = defaults as Config
export const fallbackLimits = deployment({}).limits

export function isConfig(value: unknown): value is Config {
  try {
    deployment(value)
    return true
  } catch {
    return false
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function explainLimits(limits: Record<string, unknown>): string {
  const name = Object.keys(limits).find(key => !isConfig({ limits: { [key]: limits[key] } }))
  const sizes = limits.fileLimitsMiB
  if (name === 'fileLimitsMiB' && record(sizes)) {
    const format = Object.keys(sizes).find(
      key => !isConfig({ limits: { fileLimitsMiB: { [key]: sizes[key] } } }),
    )
    return `limits.fileLimitsMiB.${format} 无效，请检查格式名和大小上限。`
  }
  if (name === 'allowedFormats') {
    return 'limits.allowedFormats 必须是由受支持的小写格式名组成的数组。'
  }
  return `limits.${name} 无效，请检查字段名和取值。`
}

// 校验失败时用同一套规则定位错误，不回显可能包含配置原文的异常消息。
function explain(value: unknown): string {
  if (!record(value)) {
    return '配置最外层必须是 JSON 对象。'
  }
  for (const [key, entry] of Object.entries(value)) {
    if (isConfig({ [key]: entry })) {
      continue
    }
    if (key === 'limits' && record(entry)) {
      return explainLimits(entry)
    }
    if (key === 'cache' && record(entry) && 'namespace' in entry) {
      return '部署文件不允许设置 cache.namespace，请删除该字段。'
    }
    if (key === 'parentOrigins' || key === 'publicFileOrigins') {
      return `${key} 必须是数组，每项为 self 或不带路径的完整 HTTP(S) 来源。`
    }
    if (key === 'diagnosticReport') {
      return 'diagnosticReport 需包含布尔值 enabled，级别 level 仅支持 error 或 warn。'
    }
    return `配置字段 ${key} 不受支持或取值无效。`
  }
  return '配置未通过预览器校验。'
}

export function parseConfig(text: string): { config: Config } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown
  } catch {
    return { error: 'JSON 格式错误，请检查引号、逗号和括号。' }
  }
  return isConfig(value) ? { config: value } : { error: explain(value) }
}
