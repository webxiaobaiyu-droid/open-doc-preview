import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'

const schema = 'http://schemas.openxmlformats.org/'
const word = schema + 'wordprocessingml/2006/main'
const rel = schema + 'officeDocument/2006/relationships'
const drawing = schema + 'drawingml/2006/'
const picture = drawing + 'picture'
const figures = [
  ['route', 112, '图 1　观察路线　石桥—旧码头—早市—轮渡站'],
  ['method', 112, '图 2　统计流程　选点—计数—复核—汇总'],
  ['trend', 236, '图 3　每个整点对应随后一小时的双向客流合计'],
]

// 字号以半磅为单位。间距按每英寸 96 CSS 像素换算，每像素对应 15 twip。
function paragraph(
  text,
  {
    size = 24,
    line = 24,
    before = 0,
    after = 0,
    color = '253D55',
    bold = false,
    keep = false,
    align = 'left',
  } = {},
) {
  return (
    '<w:p><w:pPr>' +
    (keep ? '<w:keepNext/>' : '') +
    '<w:spacing w:before="' +
    before * 15 +
    '" w:after="' +
    after * 15 +
    '" w:line="' +
    line * 15 +
    '" w:lineRule="exact"/><w:jc w:val="' +
    align +
    '"/></w:pPr>' +
    '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="PingFang SC"/>' +
    (bold ? '<w:b/>' : '') +
    '<w:color w:val="' +
    color +
    '"/><w:sz w:val="' +
    size +
    '"/>' +
    '</w:rPr><w:t>' +
    text +
    '</w:t></w:r></w:p>'
  )
}

function figure(id, after) {
  const [name, height, caption] = figures[id - 1]
  const extent = ' cx="' + 600 * 9525 + '" cy="' + height * 9525 + '"'
  const props = ' id="' + id + '" name="' + name + '.png" descr="' + caption + '"'
  // 使用最小行高，避免 Writer 按固定行高裁掉行内图片顶部。
  return (
    '<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="120" w:line="' +
    height * 15 +
    '" w:lineRule="atLeast"/><w:jc w:val="center"/></w:pPr>' +
    '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    '<wp:extent' +
    extent +
    '/><wp:docPr' +
    props +
    '/>' +
    '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
    '<a:graphic><a:graphicData uri="' +
    picture +
    '"><pic:pic>' +
    '<pic:nvPicPr><pic:cNvPr' +
    props +
    '/><pic:cNvPicPr/></pic:nvPicPr>' +
    '<pic:blipFill><a:blip r:embed="' +
    name +
    '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext' +
    extent +
    '/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>' +
    paragraph(caption, { size: 21, line: 22, after, align: 'center', color: '496579' })
  )
}

const widths = [180, 140, 140, 140]

function row(values, index) {
  const header = index === 0
  const cells = values.map((value, column) => {
    const total = column === 3
    const fill = header ? '123C5B' : total ? 'EFF8F7' : index % 2 ? 'FFFFFF' : 'F3F7FA'
    const color = header ? 'FFFFFF' : total ? '087F79' : '253D55'
    return (
      '<w:tc><w:tcPr><w:tcW w:w="' +
      widths[column] * 15 +
      '" w:type="dxa"/>' +
      '<w:shd w:val="clear" w:fill="' +
      fill +
      '"/><w:vAlign w:val="center"/></w:tcPr>' +
      paragraph(value, { align: 'center', bold: header || total, color }) +
      '</w:tc>'
    )
  })
  return (
    '<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="900" w:hRule="exact"/>' +
    (header ? '<w:tblHeader/>' : '') +
    '</w:trPr>' +
    cells.join('') +
    '</w:tr>'
  )
}

function hourlyTable() {
  // 从 08:00 开始逐小时模拟客流，每组依次为双向总人次和往轮渡站的人次。
  const counts = [
    [48, 20],
    [72, 32],
    [96, 44],
    [84, 40],
    [60, 28],
    [66, 34],
    [90, 50],
    [126, 72],
    [108, 62],
    [78, 42],
  ]
  const hour = value => String(value).padStart(2, '0') + ':00'
  const rows = counts.map(([total, ferry], i) =>
    row([hour(8 + i) + '–' + hour(9 + i), ferry, total - ferry, total], i + 1),
  )
  const grid = widths.map(width => '<w:gridCol w:w="' + width * 15 + '"/>').join('')
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/>' +
    '<w:tblBorders><w:bottom w:val="single" w:sz="6" w:color="B8CEDD"/>' +
    '<w:insideH w:val="single" w:sz="4" w:color="D4E2EA"/></w:tblBorders>' +
    '<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>' +
    grid +
    '</w:tblGrid>' +
    row(['时段', '往轮渡站', '往石桥', '合计（人次）'], 0) +
    rows.join('') +
    '</w:tbl>'
  )
}

function documentXml() {
  const heading = { size: 30, line: 30, bold: true, color: '123C5B', keep: true }
  return (
    '<w:document xmlns:w="' +
    word +
    '" xmlns:r="' +
    rel +
    '" xmlns:wp="' +
    drawing +
    'wordprocessingDrawing" xmlns:a="' +
    drawing +
    'main" xmlns:pic="' +
    picture +
    '"><w:body>' +
    paragraph('滨河步道客流观察', { ...heading, size: 48, line: 44, after: 4 }) +
    paragraph('旧码头双向客流模拟数据，08:00 至 18:00', { color: '087F79', after: 20 }) +
    figure(1, 18) +
    figure(2, 22) +
    paragraph('每小时步行客流', { ...heading, after: 10 }) +
    hourlyTable() +
    paragraph('客流变化趋势', { ...heading, before: 28, after: 12 }) +
    figure(3, 26) +
    paragraph('观察结果', { ...heading, after: 8, color: '087F79' }) +
    paragraph('10 小时共记录 828 人次，15:00 至 16:00 最多，达 126 人次。', {
      line: 28,
      after: 4,
    }) +
    paragraph('后五小时共 468 人次，较前五小时的 360 人次增加了 30%。', { line: 28 }) +
    '<w:sectPr><w:pgSz w:w="10800" w:h="14400"/><w:pgMar w:top="840" w:right="900"' +
    ' w:bottom="840" w:left="900" w:header="420" w:footer="420" w:gutter="0"/></w:sectPr>' +
    '</w:body></w:document>'
  )
}

export function illustratedSample() {
  const relationship = (id, type, target) =>
    '<Relationship Id="' + id + '" Type="' + rel + '/' + type + '" Target="' + target + '"/>'
  const relationships = entries =>
    strToU8(
      '<Relationships xmlns="' +
        schema +
        'package/2006/relationships">' +
        entries.join('') +
        '</Relationships>',
    )
  const media = figures.map(([name]) => [
    'word/media/' + name + '.png',
    readFileSync(new URL('../art/' + name + '.png', import.meta.url)),
  ])
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<Types xmlns="' +
          schema +
          'package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="png" ContentType="image/png"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>',
      ),
      '_rels/.rels': relationships([
        relationship('document', 'officeDocument', 'word/document.xml'),
      ]),
      'word/_rels/document.xml.rels': relationships([
        relationship('settings', 'settings', 'settings.xml'),
        ...figures.map(([name]) => relationship(name, 'image', 'media/' + name + '.png')),
      ]),
      'word/settings.xml': strToU8(
        '<w:settings xmlns:w="' +
          word +
          '"><w:compat>' +
          '<w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>' +
          '</w:compat></w:settings>',
      ),
      'word/document.xml': strToU8(documentXml()),
      ...Object.fromEntries(media),
    },
    { mtime: new Date(2026, 0, 1) },
  )
}
