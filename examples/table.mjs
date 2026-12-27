import { strToU8, zipSync } from 'fflate'

// 第一站从桥南端出发，距离以米为单位。
const routes = [
  ['河岸路', '三孔石桥', '站在桥北回望，三座拱洞正好框住对岸的屋檐。', 150],
  ['河岸路', '柳树湾', '沿亲水步道走到第三棵柳树，听早班渡船鸣笛。', 320],
  ['旧码头', '青石埠头', '找找石阶上几道深浅不一的旧水线。', 260],
  ['旧码头', '货栈长廊', '顺着红砖拱廊向东，在尽头的长凳上喝杯豆浆。', 180],
  ['东街早市', '竹篷街口', '到街角的早点摊买一块刚出锅的葱油饼。', 410],
  ['东街早市', '香草巷', '穿过挂满竹篮的小巷，薄荷摊就在水井旁。', 190],
  ['钟楼巷', '老邮局', '从侧门进院，看墙上保留下来的手绘邮路图。', 360],
  ['钟楼巷', '钟楼广场', '广场北侧能同时望见钟面和屋顶上的风向标。', 240],
  ['梧桐街', '双燕花店', '留意门楣上的一对木雕燕子，那是老照相馆的印记。', 290],
  ['梧桐街', '拐角书店', '穿过书架去天井，翻一翻店主收集的老城地图。', 210],
  ['南门花园', '白茶亭', '绕过竹篱笆，在小亭里歇脚，避开正午的太阳。', 430],
  ['南门花园', '荷花池', '沿池岸走到西门，长椅背后藏着一只绿色邮筒。', 270],
  ['瓷器街', '旧窑门', '从窑门旁的小路上坡，回望层层叠叠的青瓦。', 370],
  ['瓷器街', '青瓷工坊', '隔窗看匠人拉坯，门口挂着一串碎瓷风铃。', 160],
  ['西堤', '风车草坡', '顺石阶登上堤顶，江心岛在两座桥之间露了出来。', 490],
  ['西堤', '芦苇滩', '沿木栈道慢走，白鹭常在浅水边觅食。', 350],
  ['轮渡站', '老候船室', '抬头看屋架下那块木牌，上面还刻着旧航线的名字。', 280],
  ['轮渡站', '西堤栈桥', '从栈桥登船，在二层靠窗的位置看老城慢慢退远。', 120],
  ['江心岛', '灯塔步道', '下船后沿岸向北，灯塔下有一排朝西的长椅。', 540],
  ['江心岛', '落日平台', '看完日落沿林间小路回到码头，记得留意末班船。', 380],
]
const widths = [128, 192, 519, 136]
const headings = ['路段', '停靠点', '沿途看点', '步行距离']
const alignments = ['center', 'left', 'left', 'right']
const schema = 'http://schemas.openxmlformats.org/'

function paragraph(
  text,
  { size = 24, color = '253D55', bold = false, align = 'left', after = 0 } = {},
) {
  return (
    '<w:p><w:pPr><w:spacing w:before="0" w:after="' +
    after * 15 +
    '"/><w:jc w:val="' +
    align +
    '"/></w:pPr>' +
    '<w:r><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="PingFang SC"/>' +
    (bold ? '<w:b/>' : '') +
    '<w:color w:val="' +
    color +
    '"/><w:sz w:val="' +
    size +
    '"/></w:rPr><w:t>' +
    text +
    '</w:t></w:r></w:p>'
  )
}

function cell(text, index, { fill, merge, span = 1, ...style }) {
  const width = widths.slice(index, index + span).reduce((sum, value) => sum + value, 0)
  return (
    '<w:tc><w:tcPr><w:tcW w:w="' +
    width * 15 +
    '" w:type="dxa"/>' +
    (span > 1 ? '<w:gridSpan w:val="' + span + '"/>' : '') +
    (merge ? '<w:vMerge w:val="' + merge + '"/>' : '') +
    '<w:shd w:val="clear" w:fill="' +
    fill +
    '"/><w:vAlign w:val="center"/></w:tcPr>' +
    (text ? paragraph(text, { align: alignments[index], ...style }) : '<w:p/>') +
    '</w:tc>'
  )
}

function row(cells, header = false) {
  return (
    '<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="735" w:hRule="atLeast"/>' +
    (header ? '<w:tblHeader/>' : '') +
    '</w:trPr>' +
    cells.join('') +
    '</w:tr>'
  )
}

function routeTable() {
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(edge => '<w:' + edge + ' w:val="single" w:sz="6" w:color="B8CEDD"/>')
    .join('')
  const grid = widths.map(width => '<w:gridCol w:w="' + width * 15 + '"/>').join('')
  const header = row(
    headings.map((text, index) =>
      cell(text, index, {
        fill: '123C5B',
        bold: true,
        color: 'FFFFFF',
      }),
    ),
    true,
  )
  const body = routes
    .map(([area, stop, notes, distance], i) => {
      const continued = routes[i - 1]?.[0] === area
      const fill = continued ? 'F4F8FB' : 'FFFFFF'
      return row([
        cell(continued ? '' : area, 0, {
          merge: continued ? 'continue' : 'restart',
          fill: 'E2EEF5',
          bold: true,
          color: '164767',
        }),
        cell(stop, 1, { fill, bold: true }),
        cell(notes, 2, { fill }),
        cell(distance + ' 米', 3, { fill, color: '205779' }),
      ])
    })
    .join('')
  const total = routes.reduce((sum, route) => sum + route[3], 0)
  const summary = { fill: 'CDE1ED', color: '123C5B', bold: true }
  const footer = row([
    cell('全程步行合计（不含轮渡）', 0, { ...summary, span: 3, align: 'left' }),
    cell((total / 1000).toFixed(1) + ' 公里', 3, summary),
  ])
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="14625" w:type="dxa"/><w:tblBorders>' +
    borders +
    '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>' +
    '<w:top w:w="120" w:type="dxa"/><w:left w:w="180" w:type="dxa"/>' +
    '<w:bottom w:w="120" w:type="dxa"/><w:right w:w="180" w:type="dxa"/>' +
    '</w:tblCellMar></w:tblPr><w:tblGrid>' +
    grid +
    '</w:tblGrid>' +
    header +
    body +
    footer +
    '</w:tbl>'
  )
}

export function tableSample() {
  const title = paragraph('城市漫步路线表', { size: 48, color: '123C5B', bold: true, after: 5 })
  const intro = paragraph(
    '从石桥南岸出发，穿过早市和梧桐街，傍晚到江心岛看日落。每站里程从上一站算起。',
    {
      color: '4C6982',
      after: 16,
    },
  )
  const section =
    '<w:sectPr><w:pgSz w:w="16845" w:h="11910" w:orient="landscape"/>' +
    '<w:pgMar w:top="750" w:right="1110" w:bottom="750" w:left="1110" w:header="450" w:footer="450" w:gutter="0"/></w:sectPr>'
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        '<Types xmlns="' +
          schema +
          'package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        '<Relationships xmlns="' +
          schema +
          'package/2006/relationships">' +
          '<Relationship Id="rId1" Type="' +
          schema +
          'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="' +
          schema +
          'wordprocessingml/2006/main"><w:body>' +
          title +
          intro +
          routeTable() +
          section +
          '</w:body></w:document>',
      ),
    },
    { mtime: new Date(2026, 0, 1) },
  )
}
