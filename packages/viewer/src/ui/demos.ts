import { byId } from './dom.js'

export const demos: Record<string, { name: string; path: string }> = {
  txt: { path: './walk.txt', name: '清晨巡查手记.txt' },
  json: { path: './records.json', name: '滨河步道观测点.json' },
  csv: { path: './traffic.csv', name: '沿线客流记录.csv' },
  image: { path: './route.png', name: '滨河步道路线图.png' },
  pdf: { path: './report.pdf', name: 'Open Doc Preview 技术概览.pdf' },
  md: { path: './guide.md', name: '给网页加上文档预览.md' },
  doc: { path: './sample.doc', name: '滨河步道巡查记录.doc' },
  xls: { path: './sheet.xls', name: '滨河步道客流表.xls' },
  objects: { path: './objects.pptx', name: '步道流量与图表.pptx' },
  curve: { path: './objects.xls', name: '步道客流曲线.xls' },
  pptx: { path: './slides.pptx', name: '滨河步道观察报告.pptx' },
  ppt: { path: './walk.ppt', name: '沿河慢行指南.ppt' },
  sheet: { path: './sheet.xlsx', name: '城市漫步点位表.xlsx' },
  text: { path: './sample.docx', name: '城市漫步手记.docx' },
  illustrated: { path: './illustrated.docx', name: '滨河步道客流观察.docx' },
  table: { path: './table.docx', name: '城市漫步路线表.docx' },
}

export function demoAllowed(name: string, formats: readonly string[]) {
  const path = demos[name]?.path
  return !!path && formats.some(format => path.endsWith('.' + format))
}

export function showSource(name: string, demo: string | undefined, publicOnly: boolean) {
  byId('filename').textContent = byId('filename').title = name
  for (const id of Object.keys(demos)) {
    byId(id + 'Demo').setAttribute('aria-pressed', String(demo === id))
  }
  const url = new URL(location.href)
  if (!publicOnly) {
    url.searchParams.delete('url')
    url.searchParams.delete('fileName')
  }
  if (demo && demo !== 'text') {
    url.searchParams.set('demo', demo)
  } else {
    url.searchParams.delete('demo')
  }
  if (url.href !== location.href) {
    // 嵌入环境或高频切换可能限制历史记录。地址更新失败不影响已经提交的文档。
    try {
      history.replaceState(null, '', url)
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'SecurityError')) {
        throw error
      }
    }
  }
}
