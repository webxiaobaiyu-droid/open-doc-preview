import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { sheetSample } from './sheet.mjs'

const schemas = 'http://schemas.openxmlformats.org/'
const ns = schemas + 'spreadsheetml/2006/main'
const rel = schemas + 'officeDocument/2006/relationships'
const draw = schemas + 'drawingml/2006/'
const pack = files => zipSync(files, { mtime: new Date(2026, 0, 1) })
const relationships = entries =>
  strToU8(
    '<Relationships xmlns="' +
      schemas +
      'package/2006/relationships">' +
      entries
        .map(
          ([id, type, target]) =>
            '<Relationship Id="' +
            id +
            '" Type="' +
            rel +
            '/' +
            type +
            '" Target="' +
            target +
            '"/>',
        )
        .join('') +
      '</Relationships>',
  )

// 保留路线工作簿的其他工作表，便于测试工作表之间的往返切换。
function workbook(name, sheet, files = unzipSync(sheetSample())) {
  files['xl/workbook.xml'] = strToU8(
    strFromU8(files['xl/workbook.xml']).replace('城市漫步点位表', name),
  )
  files['xl/worksheets/sheet1.xml'] = strToU8(
    '<worksheet xmlns="' + ns + '" xmlns:r="' + rel + '">' + sheet + '</worksheet>',
  )
  return files
}

function drawingSample(name, anchors, links, media, extraTypes, rows = '') {
  const files = workbook(
    name,
    '<sheetViews><sheetView workbookViewId="0"><pane state="frozen" xSplit="1" ySplit="1" topLeftCell="B2"/>' +
      '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
      '<cols><col min="1" max="1" width="20" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/>' +
      '<col min="3" max="3" width="9" hidden="1"/></cols><sheetData><row r="1" ht="30" customHeight="1"/>' +
      rows +
      '</sheetData><drawing r:id="draw"/>',
  )
  files['[Content_Types].xml'] = strToU8(
    strFromU8(files['[Content_Types].xml']).replace(
      '</Types>',
      '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
        extraTypes +
        '</Types>',
    ),
  )
  files['xl/worksheets/_rels/sheet1.xml.rels'] = relationships([
    ['draw', 'drawing', '../drawings/drawing1.xml'],
  ])
  files['xl/drawings/drawing1.xml'] = strToU8(
    '<xdr:wsDr xmlns:xdr="' +
      draw +
      'spreadsheetDrawing" ' +
      'xmlns:a="' +
      draw +
      'main" xmlns:r="' +
      rel +
      '" xmlns:c="' +
      draw +
      'chart">' +
      anchors +
      '</xdr:wsDr>',
  )
  files['xl/drawings/_rels/drawing1.xml.rels'] = relationships(links)
  return pack({ ...files, ...media })
}

const point = (tag, col, row, x, y) =>
  '<xdr:' +
  tag +
  '><xdr:col>' +
  col +
  '</xdr:col><xdr:colOff>' +
  x * 9525 +
  '</xdr:colOff><xdr:row>' +
  row +
  '</xdr:row><xdr:rowOff>' +
  y * 9525 +
  '</xdr:rowOff></xdr:' +
  tag +
  '>'
const extent = (w, h) => '<xdr:ext cx="' + w * 9525 + '" cy="' + h * 9525 + '"/>'
const anchor = (kind, position, content) =>
  '<xdr:' + kind + 'Anchor>' + position + content + '<xdr:clientData/></xdr:' + kind + 'Anchor>'

const pic = (id, ref) =>
  '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="' +
  id +
  '" name="' +
  ref +
  '"/>' +
  '<xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="' +
  ref +
  '"/>' +
  '<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:prstGeom prst="rect"><a:avLst/>' +
  '</a:prstGeom></xdr:spPr></xdr:pic>'
const art = name => readFileSync(new URL('../art/' + name + '.png', import.meta.url))

export function sheetImagesSample() {
  return drawingSample(
    '沿线图示',
    anchor('oneCell', point('from', 0, 0, 8, 8) + extent(120, 22), pic(1, 'route')) +
      anchor('twoCell', point('from', 0, 0, 133, 34) + point('to', 11, 6, 7, 6), pic(2, 'method')) +
      anchor('oneCell', point('from', 4, 10, 7, 8) + extent(300, 56), pic(3, 'again')) +
      anchor('absolute', '<xdr:pos x="16192500" y="8953500"/>' + extent(300, 56), pic(4, 'route')),
    [
      ['route', 'image', '../media/route.png'],
      ['method', 'image', '../media/method.png'],
      ['again', 'image', '/xl/media/route.png'],
    ],
    { 'xl/media/route.png': art('route'), 'xl/media/method.png': art('method') },
    '<Default Extension="png" ContentType="image/png"/>',
  )
}

export function sheetConditionsSample() {
  const files = unzipSync(sheetSample())
  const style = strFromU8(files['xl/styles.xml'])
  const percent = Number(/<cellXfs count="(\d+)"/.exec(style)[1])
  const text = (ref, value) => '<c r="' + ref + '" t="inlineStr"><is><t>' + value + '</t></is></c>'
  const headers = ['客流', '完成率', '进度', '核对', '批次']
  const rows = [
    '<row r="1">' + headers.map((title, i) => text('ABCDE'[i] + 1, title)).join('') + '</row>',
  ]
  for (const [i, status] of ['待复核', '完成', '待复核', '完成', '待登记'].entries()) {
    const r = i + 2
    const saved = [0.25, 0.5, 0.504, 1, undefined][i]
    rows.push(
      '<row r="' +
        r +
        '"><c r="A' +
        r +
        '"><v>' +
        (i + 1) * 10 +
        '</v></c>' +
        '<c r="B' +
        r +
        '" s="' +
        percent +
        '"><f>A' +
        r +
        '/40</f>' +
        (saved == null ? '' : '<v>' + saved + '</v>') +
        '</c>' +
        '<c r="C' +
        r +
        '"><v>' +
        i * 25 +
        '</v></c>' +
        text('D' + r, status) +
        '<c r="E' +
        r +
        '"><v>' +
        [1, 2, 2, 4, 5][i] +
        '</v></c></row>',
    )
  }
  const group = (ref, body) =>
    '<conditionalFormatting sqref="' + ref + '">' + body + '</conditionalFormatting>'
  const rule = (type, priority, attrs, body = '') =>
    '<cfRule type="' + type + '" priority="' + priority + '" ' + attrs + '>' + body + '</cfRule>'
  const steps = '<cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/>'
  workbook(
    '现场统计',
    '<sheetFormatPr defaultRowHeight="18"/><cols>' +
      '<col min="1" max="5" width="16" customWidth="1"/></cols><sheetData>' +
      rows.join('') +
      '</sheetData>' +
      group(
        'A2:A6',
        rule(
          'colorScale',
          1,
          '',
          '<colorScale>' +
            steps +
            '<color rgb="FFEE6464"/><color rgb="FFFFEC98"/><color rgb="FF60BE78"/></colorScale>',
        ),
      ) +
      group(
        'B2:B6',
        rule(
          'cellIs',
          4,
          'dxfId="1" operator="between"',
          '<formula>0.25</formula><formula>1</formula>',
        ) +
          rule(
            'cellIs',
            2,
            'dxfId="0" operator="greaterThan" stopIfTrue="1"',
            '<formula>0.5</formula>',
          ),
      ) +
      group(
        'C2:C6',
        rule(
          'dataBar',
          3,
          '',
          '<dataBar minLength="0" maxLength="100">' +
            '<cfvo type="num" val="0"/><cfvo type="num" val="100"/><color rgb="FF529AD0"/></dataBar>',
        ),
      ) +
      group(
        'D2:D4 D6',
        rule(
          'containsText',
          5,
          'dxfId="1" operator="containsText" text="待"',
          '<formula>NOT(ISERROR(SEARCH("待",D2)))</formula>',
        ),
      ) +
      group(
        'E2:E6',
        rule('duplicateValues', 6, 'dxfId="0"') + rule('top10', 7, 'dxfId="1" rank="1"'),
      ),
    files,
  )
  const dxfs =
    '<dxfs count="2"><dxf><font><b/><color rgb="FF106044"/></font><fill><patternFill>' +
    '<bgColor rgb="FFD0F8DD"/></patternFill></fill></dxf><dxf><font><i/></font><fill><patternFill patternType="solid">' +
    '<fgColor rgb="FFFFEECB"/></patternFill></fill></dxf></dxfs>'
  files['xl/styles.xml'] = strToU8(
    style
      .replace(/<cellXfs count="\d+"/, '<cellXfs count="' + (percent + 1) + '"')
      .replace('</cellXfs>', '<xf numFmtId="9" applyNumberFormat="1"/></cellXfs>')
      .replace('</styleSheet>', dxfs + '</styleSheet>'),
  )
  return pack(files)
}

export function sheetChartSample() {
  const labels = ['石桥', '旧码头', '早市', '轮渡站']
  const counts = [48, 72, null, 84]
  const points = values =>
    '<c:ptCount val="' +
    values.length +
    '"/>' +
    values
      .map((v, i) => (v == null ? '' : '<c:pt idx="' + i + '"><c:v>' + v + '</c:v></c:pt>'))
      .join('')
  const axis = (tag, id, other, pos) =>
    '<c:' +
    tag +
    '><c:axId val="' +
    id +
    '"/><c:scaling>' +
    '<c:orientation val="minMax"/></c:scaling><c:axPos val="' +
    pos +
    '"/><c:crossAx val="' +
    other +
    '"/></c:' +
    tag +
    '>'
  const chart =
    '<c:chartSpace xmlns:c="' +
    draw +
    'chart" xmlns:a="' +
    draw +
    'main"><c:chart><c:plotArea>' +
    '<c:lineChart><c:grouping val="standard"/><c:ser><c:idx val="0"/><c:order val="0"/>' +
    '<c:tx><c:v>清晨客流</c:v></c:tx><c:spPr><a:ln><a:solidFill><a:srgbClr val="A12070"/>' +
    '</a:solidFill></a:ln></c:spPr><c:cat><c:strRef><c:f>客流曲线!$A$2:$A$5</c:f><c:strCache>' +
    points(labels) +
    '</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>客流曲线!$B$2:$B$5</c:f>' +
    '<c:numCache><c:formatCode>General</c:formatCode>' +
    points(counts) +
    '</c:numCache></c:numRef></c:val></c:ser>' +
    '<c:axId val="1"/><c:axId val="2"/></c:lineChart>' +
    axis('catAx', 1, 2, 'b') +
    axis('valAx', 2, 1, 'l') +
    '</c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>'
  const graphic =
    '<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="1" name="客流"/>' +
    '<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/>' +
    '</xdr:xfrm><a:graphic><a:graphicData uri="' +
    draw +
    'chart"><c:chart r:id="trend"/></a:graphicData>' +
    '</a:graphic></xdr:graphicFrame>'
  const rows = labels
    .map(
      (label, i) =>
        '<row r="' +
        (i + 2) +
        '"><c r="A' +
        (i + 2) +
        '" t="inlineStr"><is><t>' +
        label +
        '</t></is></c>' +
        (counts[i] == null ? '' : '<c r="B' + (i + 2) + '"><v>' + counts[i] + '</v></c>') +
        '</row>',
    )
    .join('')
  return drawingSample(
    '客流曲线',
    anchor('oneCell', point('from', 3, 1, 10, 10) + extent(480, 260), graphic),
    [['trend', 'chart', '../charts/chart1.xml']],
    { 'xl/charts/chart1.xml': strToU8(chart) },
    '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>',
    rows,
  )
}

// 合并上面的公开样例，供 Calc 导出 Excel 97 的 objects.xls。
// 自动化直接读取导出结果，无需安装办公软件。
export function xlsObjectsSource() {
  const files = unzipSync(sheetChartSample())
  function insert(path, before, xml) {
    files[path] = strToU8(strFromU8(files[path]).replace(before, xml + before))
  }
  const sheet = 'xl/worksheets/sheet1.xml'
  insert(
    sheet,
    '</sheetData>',
    '<row r="6"><c r="A6" t="inlineStr"><is><t>总客流</t></is></c><c r="B6"><f>SUM(B2:B5)</f><v>204</v></c></row>' +
      '<row r="65"><c r="AF65" t="inlineStr"><is><t>复核终点</t></is></c></row>',
  )
  insert(
    sheet,
    '<drawing',
    '<conditionalFormatting sqref="B2:B6"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan" stopIfTrue="1"><formula>50</formula></cfRule>' +
      '<cfRule type="cellIs" dxfId="1" priority="2" operator="between"><formula>10</formula><formula>100</formula></cfRule></conditionalFormatting>',
  )
  files['xl/styles.xml'] = unzipSync(sheetConditionsSample())['xl/styles.xml']
  insert(
    'xl/drawings/drawing1.xml',
    '</xdr:wsDr>',
    anchor('oneCell', point('from', 0, 0, 8, 8) + extent(120, 22), pic(2, 'route')) +
      anchor('oneCell', point('from', 4, 17, 7, 8) + extent(300, 56), pic(3, 'route')),
  )
  files['xl/drawings/_rels/drawing1.xml.rels'] = relationships([
    ['trend', 'chart', '../charts/chart1.xml'],
    ['route', 'image', '../media/route.png'],
  ])
  files['xl/media/route.png'] = art('route')
  insert('[Content_Types].xml', '</Types>', '<Default Extension="png" ContentType="image/png"/>')
  return pack(files)
}
