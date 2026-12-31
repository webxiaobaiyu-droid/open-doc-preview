import { formats, MiB, numericLimits, type Format } from '@open-doc-preview/core/file-limits'
import { Button, Panel } from '../shared/ui.js'
import { fallbackLimits, type EditorProps } from './model.js'

const maxInteger = 0x7fffffff
const limitLabels = {
  maxPages: '页数上限',
  maxCharacters: '字符数上限',
  maxSheets: '工作表数',
  maxCells: '单元格总数',
  maxImagePixels: '图片像素数',
  docxMediaMiB: 'DOCX 图片总量 (MiB)',
  pptxMediaMiB: 'PPTX 图片总量 (MiB)',
  maxMarkdownNodes: 'Markdown 节点数',
  maxMarkdownDepth: 'Markdown 嵌套深度',
  markdownTimeoutMs: 'Markdown 超时 (ms)',
}

interface NumberFieldProps {
  name: string
  label: string
  value: number
  onChange: (next: number) => void
  min?: number
  max?: number
  fileSize?: boolean
}

function NumberField({
  name,
  label,
  value,
  onChange,
  min = 1,
  max = maxInteger,
  fileSize = false,
}: NumberFieldProps) {
  const invalid = !(value >= min && value <= max && (fileSize || Number.isInteger(value)))
  const errorId = 'config-error-' + name
  return (
    <div className={fileSize ? 'config-size' : 'config-number'}>
      <label>
        {!fileSize && label}
        <input
          name={name}
          aria-label={label}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          type="number"
          inputMode={fileSize ? 'decimal' : 'numeric'}
          min={min}
          max={max}
          step={fileSize ? 'any' : 1}
          required
          value={Number.isFinite(value) ? value : ''}
          onChange={event => onChange(event.currentTarget.valueAsNumber)}
        />
        {fileSize && <span className="muted">MiB</span>}
      </label>
      {invalid && (
        <small id={errorId} className="config-error">
          {fileSize ? '须在 1 至 2,147,483,647 字节之间' : `请输入 ${min} 至 ${max} 的整数`}
        </small>
      )}
    </div>
  )
}

export function FormatPanel({ config: { limits }, onChange }: EditorProps) {
  const allowed = new Set(limits?.allowedFormats ?? fallbackLimits.allowedFormats)
  function select(allowedFormats: Format[]) {
    onChange({ limits: { ...limits, allowedFormats } })
  }
  function toggle(format: Format, enabled: boolean) {
    select(formats.filter(item => (item === format ? enabled : allowed.has(item))))
  }
  function setSize(format: Format, value: number) {
    onChange({
      limits: { ...limits, fileLimitsMiB: { ...limits?.fileLimitsMiB, [format]: value } },
    })
  }
  return (
    <Panel
      title="文件格式与大小"
      action={
        <div className="actions">
          <Button
            variant="link"
            disabled={allowed.size === formats.length}
            onClick={() => select(formats)}
          >
            全选
          </Button>
          <Button variant="link" disabled={!allowed.size} onClick={() => select([])}>
            全不选
          </Button>
        </div>
      }
    >
      <div className="panel-body">
        <p className="muted config-help" aria-live="polite">
          {allowed.size
            ? `已启用 ${allowed.size} / ${formats.length} 种格式，单个文件上限可填小数。`
            : '未启用任何格式，部署后将无法打开文件。'}
        </p>
        <div className="config-formats">
          {formats.map(format => (
            <div className="config-format" key={format}>
              <label>
                <input
                  type="checkbox"
                  name="limits.allowedFormats"
                  value={format}
                  checked={allowed.has(format)}
                  onChange={event => toggle(format, event.currentTarget.checked)}
                />
                {format.toUpperCase()}
              </label>
              <NumberField
                fileSize
                name={`limits.fileLimitsMiB.${format}`}
                label={format.toUpperCase() + ' 文件大小上限 (MiB)'}
                value={limits?.fileLimitsMiB?.[format] ?? fallbackLimits.fileLimitsMiB[format]}
                min={1 / MiB}
                max={maxInteger / MiB}
                onChange={value => setSize(format, value)}
              />
            </div>
          ))}
        </div>
      </div>
    </Panel>
  )
}

export function LimitPanel({ config: { limits }, onChange }: EditorProps) {
  return (
    <Panel title="内容限制">
      <div className="panel-body config-limits">
        {numericLimits.map(key => (
          <NumberField
            key={key}
            name={'limits.' + key}
            label={limitLabels[key]}
            value={limits?.[key] ?? fallbackLimits[key]}
            onChange={value => onChange({ limits: { ...limits, [key]: value } })}
          />
        ))}
      </div>
    </Panel>
  )
}

const loadingFields = [
  ['timeout', '读取超时 (ms，0 表示不限)', 0, maxInteger, 0],
  ['preloadPx', '预绘制距离 (px)', 0, 2048, 96],
  ['layoutSliceMs', '分批排版时间 (ms)', 1, 1000, 8],
] as const

export function LoadingPanel({ config, onChange }: EditorProps) {
  return (
    <Panel title="读取与排版">
      <div className="panel-body config-loading">
        {loadingFields.map(([key, label, min, max, fallback]) => (
          <NumberField
            key={key}
            name={key}
            label={label}
            value={config[key] ?? fallback}
            min={min}
            max={max}
            onChange={value => onChange({ [key]: value })}
          />
        ))}
      </div>
    </Panel>
  )
}
