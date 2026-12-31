import { useRef, useState } from 'react'
import {
  CheckCircledIcon,
  CodeIcon,
  DownloadIcon,
  FileTextIcon,
  ResetIcon,
} from '@radix-ui/react-icons'
import { downloadJson } from '../shared/format.js'
import { Button, Modal, Notice, PageHeader } from '../shared/ui.js'
import { FormatPanel, LimitPanel, LoadingPanel } from './limits.js'
import { defaultConfig, isConfig, parseConfig, type Config } from './model.js'
import { DiagnosticsPanel, DisplayPanel } from './settings.js'
import { ConfigHistory } from './history.js'

interface JsonEditorProps {
  config: Config
  onApply: (value: Config) => void
  onClose: () => void
}

function JsonEditor({ config, onApply, onClose }: JsonEditorProps) {
  const [text, setText] = useState(() => JSON.stringify(config, null, 2))
  const [error, setError] = useState('')

  function apply() {
    const result = parseConfig(text)
    if ('error' in result) {
      setError(result.error)
    } else {
      onApply(result.config)
    }
  }

  return (
    <Modal title="编辑 config.json" open onClose={onClose}>
      <div className="config-dialog">
        <p className="muted">
          可在这里编辑来源、水印和缓存等字段。部署后配置公开可读，请勿写入密钥。
        </p>
        <textarea
          aria-label="配置 JSON"
          aria-invalid={!!error}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={text}
          onChange={event => {
            setError('')
            setText(event.currentTarget.value)
          }}
        />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="actions">
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={apply}>
            校验并应用
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function ConfigPage() {
  const input = useRef<HTMLInputElement>(null)
  const [config, setConfig] = useState(defaultConfig)
  const [source, setSource] = useState('项目默认配置')
  const [dialog, setDialog] = useState<'json' | 'reset' | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const valid = isConfig(config)

  function replace(next: Config, name: string) {
    setConfig(next)
    setSource(name)
    setError('')
    setDialog(null)
  }

  async function importFile(file: File) {
    setReading(true)
    setError('')
    try {
      // 只在本页内存中处理文件。校验通过前保留当前草稿，失败时可再次选择同一文件。
      const result = parseConfig(await file.text())
      if ('error' in result) {
        setError('未导入，当前配置已保留。' + result.error)
      } else {
        replace(result.config, file.name)
      }
    } catch {
      setError('无法读取文件，请检查本地文件后重试。')
    } finally {
      setReading(false)
    }
  }

  function exportFile() {
    if (!valid) {
      return
    }
    try {
      downloadJson(config, 'config.json')
      setError('')
    } catch {
      setError('无法下载 config.json，请检查浏览器下载权限。')
    }
  }

  const editor = {
    config,
    onChange: (patch: Config) => {
      setConfig({ ...config, ...patch })
      setError('')
    },
  }

  return (
    <>
      <PageHeader
        title="预览配置"
        subtitle="可离线编辑和下载，也可手动保存到管理服务。导出后需自行部署，线上配置不会自动重载。"
      >
        <input
          ref={input}
          type="file"
          id="config-file"
          hidden
          accept=".json,application/json"
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) {
              void importFile(file)
            }
          }}
        />
        <Button id="config-import" disabled={reading} onClick={() => input.current?.click()}>
          <FileTextIcon aria-hidden />
          {reading ? '读取中…' : '导入配置'}
        </Button>
        <Button
          id="config-export"
          variant="primary"
          disabled={reading || !valid}
          onClick={exportFile}
        >
          <DownloadIcon aria-hidden />
          导出 config.json
        </Button>
      </PageHeader>
      <fieldset className="config-editor stack" aria-label="预览配置" disabled={reading}>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="config-status">
          <div role="status" className="config-source">
            <span className="muted">来源 · {source}</span>
            {valid ? (
              <span className="config-valid">
                <CheckCircledIcon aria-hidden />
                校验通过
              </span>
            ) : (
              <span className="config-error">请修正标红的参数后再导出。</span>
            )}
          </div>
          <div className="actions">
            <Button variant="link" disabled={!valid} onClick={() => setDialog('json')}>
              <CodeIcon aria-hidden />
              编辑 JSON
            </Button>
            <Button variant="link" id="config-reset" onClick={() => setDialog('reset')}>
              <ResetIcon aria-hidden />
              重置为默认
            </Button>
          </div>
        </div>
        <div className="config-grid">
          <FormatPanel {...editor} />
          <div className="config-side">
            <DiagnosticsPanel {...editor} />
            <DisplayPanel {...editor} />
          </div>
        </div>
        <LimitPanel {...editor} />
        <LoadingPanel {...editor} />
      </fieldset>
      <div className="config-history-wrap">
        <ConfigHistory config={config} valid={valid} onLoad={replace} />
      </div>
      {dialog === 'json' && (
        <JsonEditor
          config={config}
          onApply={value => replace(value, source)}
          onClose={() => setDialog(null)}
        />
      )}
      <Modal title="重置预览配置" open={dialog === 'reset'} onClose={() => setDialog(null)}>
        <div className="config-dialog">
          <p>当前编辑内容将被项目默认配置替换。已下载的文件和线上配置不受影响。</p>
          <div className="actions">
            <Button onClick={() => setDialog(null)}>取消</Button>
            <Button variant="primary" onClick={() => replace(defaultConfig, '项目默认配置')}>
              确认重置
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
