import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { pptxSample } from './pptx.mjs'

const root = 'http://schemas.openxmlformats.org/'
const chartNs = root + 'drawingml/2006/chart'
const rel = root + 'officeDocument/2006/relationships'
const solid = color => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`
function transform(x, y, width, height, angle = 0, nested = '') {
  return (
    `<a:xfrm rot="${angle * 60000}"><a:off x="${x * 9525}" y="${y * 9525}"/>` +
    `<a:ext cx="${width * 9525}" cy="${height * 9525}"/>${nested}</a:xfrm>`
  )
}

function text(value, tag, { size = 22, color = '123C5B', bold = false, align = 'ctr' } = {}) {
  return (
    `<${tag}:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr algn="${align}"/>` +
    `<a:r><a:rPr sz="${size * 75}" b="${+bold}">${solid(color)}<a:ea typeface="PingFang SC"/></a:rPr><a:t>${value}</a:t></a:r></a:p></${tag}:txBody>`
  )
}

function table() {
  const cell = (value, color, attrs = '') =>
    `<a:tc ${attrs}>${text(value, 'a')}<a:tcPr><a:lnB w="38100">${solid('087F79')}</a:lnB>${solid(color)}</a:tcPr></a:tc>`
  const row = cells => `<a:tr h="666750">${cells}</a:tr>`
  return (
    '<a:tbl><a:tblPr/><a:tblGrid>' +
    '<a:gridCol w="1143000"/>'.repeat(3) +
    '</a:tblGrid>' +
    row(
      cell('步道流量', '97DDD4', 'gridSpan="2"') +
        cell('', 'FFFFFF', 'hMerge="1"') +
        cell('人次', '97DDD4'),
    ) +
    row(cell('上午', 'C4E2EC', 'rowSpan="2"') + cell('石桥', 'EFF8F7') + cell('64', 'EFF8F7')) +
    row(cell('', 'FFFFFF', 'vMerge="1"') + cell('老码头', 'EFF8F7') + cell('92', 'EFF8F7')) +
    '</a:tbl>'
  )
}

function chart() {
  const points = values => values.map((n, i) => `<c:pt idx="${i}"><c:v>${n}</c:v></c:pt>`).join('')
  return (
    `<c:chartSpace xmlns:c="${chartNs}" xmlns:a="${root}drawingml/2006/main"><c:chart><c:plotArea>` +
    '<c:lineChart><c:grouping val="standard"/><c:ser><c:idx val="0"/><c:order val="0"/>' +
    '<c:tx><c:v>访客</c:v></c:tx><c:spPr><a:ln>' +
    solid('B22F47') +
    '</a:ln></c:spPr>' +
    '<c:cat><c:strLit><c:ptCount val="4"/>' +
    points(['08:00', '09:00', '10:00', '11:00']) +
    '</c:strLit></c:cat>' +
    '<c:val><c:numRef><c:f>Sheet1!$A$1:$A$4</c:f><c:numCache><c:ptCount val="4"/>' +
    points([24, 40, 32, 60]) +
    '</c:numCache></c:numRef></c:val></c:ser><c:axId val="1"/><c:axId val="2"/></c:lineChart>' +
    '<c:catAx><c:axId val="1"/><c:scaling/><c:axPos val="b"/><c:crossAx val="2"/></c:catAx>' +
    '<c:valAx><c:axId val="2"/><c:scaling/><c:axPos val="l"/><c:crossAx val="1"/></c:valAx>' +
    '</c:plotArea></c:chart></c:chartSpace>'
  )
}

// 替换首张幻灯片，保留原样例中乱序的 sldIdLst、版式、主题和后两页。
export function pptxObjects({ demo = false } = {}) {
  const parts = unzipSync(pptxSample())
  let id = 1
  function frame(uri, graphic, box) {
    return (
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++id}" name="对象 ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
      box.replaceAll('a:xfrm', 'p:xfrm') +
      `<a:graphic><a:graphicData uri="${uri}">${graphic}</a:graphicData></a:graphic></p:graphicFrame>`
    )
  }
  const shape = (box, fill, value = '', style) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="矩形 ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
    `<p:spPr>${box}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill}</p:spPr>${value ? text(value, 'p', style) : ''}</p:sp>`
  const gradient =
    '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs>' +
    '<a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="0" scaled="1"/></a:gradFill>'
  const chartRef = `<c:chart xmlns:c="${chartNs}" r:id="trend"/>`
  // 校验用例把高饱和色块刻意叠放在采样位置。菜单示例保留原生对象，整页展示客流数据。
  const label = (y, value, size, color, bold = false) =>
    shape(transform(44, y, 810, size * 1.8), '<a:noFill/>', value, {
      size,
      color,
      bold,
      align: 'l',
    })
  const objects = demo
    ? shape(
        transform(0, 0, 960, 540),
        gradient.replace('FF0000', '123C5B').replace('0000FF', '087F79'),
      ) +
      label(34, '城市漫步    /    RIVER WALK', 16, '97DDD4', true) +
      shape(transform(780, 34, 136, 29), '<a:noFill/>', '01   /   03', {
        size: 16,
        color: '97DDD4',
        bold: true,
        align: 'r',
      }) +
      label(77, '上午四小时，沿河走过 156 人次', 38, 'FFFFFF', true) +
      frame(root + 'drawingml/2006/table', table(), transform(54, 184, 340, 225)) +
      frame(chartNs, chartRef, transform(426, 184, 414, 225)) +
      '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="' +
      ++id +
      '" name="方位"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>' +
      transform(
        426,
        184,
        481,
        225,
        180,
        '<a:chOff x="0" y="0"/><a:chExt cx="4581525" cy="2143125"/>',
      ) +
      '</p:grpSpPr>' +
      shape(transform(-92, 92, 225, 41, 90), solid('97DDD4'), '北岸', { size: 18, bold: true }) +
      '</p:grpSp>' +
      label(452, '两处点位合计，每小时统计一次。图表使用模拟数据。', 17, 'EFF8F7')
    : shape(transform(40, 30, 360, 80), gradient) +
      frame(root + 'drawingml/2006/table', table(), transform(40, 140, 360, 210)) +
      frame(chartNs, chartRef, transform(455, 40, 460, 280)) +
      shape(transform(375, 320, 64, 64), solid('D87C36')) +
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${++id}" name="旋转组合"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
      '<p:grpSpPr>' +
      transform(
        570,
        340,
        300,
        160,
        180,
        '<a:chOff x="0" y="0"/><a:chExt cx="2857500" cy="1524000"/>',
      ) +
      '</p:grpSpPr>' +
      shape(transform(0, 60, 140, 40, -90), solid('C4E2EC'), '北岸') +
      '</p:grpSp>'
  function replace(path, pattern, value) {
    parts[path] = strToU8(strFromU8(parts[path]).replace(pattern, value))
  }
  replace('ppt/slides/slide3.xml', /<p:sp>.*<\/p:spTree>/, objects + '</p:spTree>')
  replace(
    'ppt/slides/_rels/slide3.xml.rels',
    '</Relationships>',
    `<Relationship Id="trend" Type="${rel}/chart" Target="../charts/trend.xml"/></Relationships>`,
  )
  replace(
    '[Content_Types].xml',
    '</Types>',
    '<Override PartName="/ppt/charts/trend.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>',
  )
  parts['ppt/charts/trend.xml'] = strToU8(chart())
  return zipSync(parts, { level: 6, mtime: new Date(2020, 0, 1) })
}
