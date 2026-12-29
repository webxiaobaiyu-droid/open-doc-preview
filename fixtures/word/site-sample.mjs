import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'

const schema = 'http://schemas.openxmlformats.org/'
const rel = schema + 'officeDocument/2006/relationships'
const drawing = schema + 'drawingml/2006/'
const navy = '142D54'
const blue = '295FCE'
const width = 800 - 2 * 58

// 版面尺寸按 96 dpi 设计。Word 的字号用半磅，段落间距用 twip。
function paragraph(
  text,
  { size = 17, line = 32, color = '344963', bold, page, center, before = 0, after = 10 } = {},
) {
  return (
    '<w:p><w:pPr>' +
    (page ? '<w:pageBreakBefore/>' : '') +
    `<w:spacing w:before="${before * 15}" w:after="${after * 15}" w:line="${line * 15}" w:lineRule="exact"/>` +
    (center ? '<w:jc w:val="center"/>' : '') +
    '</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="PingFang SC"/>' +
    (bold ? '<w:b/>' : '') +
    `<w:color w:val="${color}"/><w:sz w:val="${Math.round(size * 1.5)}"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`
  )
}

function title(name, page) {
  return (
    paragraph('A L P I N E   J O U R N A L      /      VOL. 01', {
      size: 13,
      line: 20,
      color: blue,
      bold: true,
      after: 7,
      page,
    }) + paragraph(name, { size: 34, line: 48, color: navy, bold: true, after: 14 })
  )
}

function heading(text) {
  return paragraph(text, { size: 22, line: 36, color: blue, before: 24, after: 8, bold: true })
}

function landscape() {
  const extent = `cx="${width * 9525}" cy="${(width / 4) * 9525}"`
  const props = 'id="1" name="alpine.png" descr="阿尔卑斯山全景插画"'
  return (
    `<w:p><w:pPr><w:spacing w:after="330" w:line="${(width / 4) * 15}" w:lineRule="atLeast"/></w:pPr>` +
    '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
    `<wp:extent ${extent}/><wp:docPr ${props}/>` +
    `<a:graphic><a:graphicData uri="${drawing}picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr ${props}/><pic:cNvPicPr/></pic:nvPicPr>` +
    '<pic:blipFill><a:blip r:embed="alpine"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${extent}/></a:xfrm>` +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
  )
}

function routeTable() {
  const columns = [236, 112, 116, 220]
  const rows = [
    ['路段', '距离', '用时', '沿途看点'],
    ['小站到木桥', '1.2 公里', '25 分钟', '石板屋顶与溪流'],
    ['木桥到牧场', '2.4 公里', '65 分钟', '云杉林与山花'],
    ['牧场到湖边', '1.8 公里', '50 分钟', '山谷与雪峰倒影'],
    ['湖边原路折返', '5.4 公里', '110 分钟', '背光的草坡与村庄'],
  ]
  const grid = columns.map(w => `<w:gridCol w:w="${w * 15}"/>`).join('')
  const body = rows.map((row, i) => {
    const fill = i === 0 ? '224889' : i % 2 ? 'EBF3FF' : 'F6F9FE'
    const cells = row.map(
      (text, j) =>
        `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${columns[j] * 15}"/><w:shd w:val="clear" w:fill="${fill}"/><w:vAlign w:val="center"/></w:tcPr>` +
        paragraph(text, {
          size: 16,
          color: i === 0 ? 'FFFFFF' : navy,
          center: true,
          bold: i === 0,
          after: 0,
        }) +
        '</w:tc>',
    )
    return (
      '<w:tr><w:trPr><w:trHeight w:val="795" w:hRule="exact"/></w:trPr>' +
      cells.join('') +
      '</w:tr>'
    )
  })
  return (
    `<w:tbl><w:tblPr><w:tblW w:type="dxa" w:w="${width * 15}"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>` +
    body.join('') +
    '</w:tbl>'
  )
}

function documentXml() {
  const lead = { size: 19, line: 34, color: navy, after: 22 }
  return (
    `<w:document xmlns:w="${schema}wordprocessingml/2006/main" xmlns:r="${rel}" ` +
    `xmlns:wp="${drawing}wordprocessingDrawing" xmlns:a="${drawing}main" xmlns:pic="${drawing}picture"><w:body>` +
    title('阿尔卑斯山徒步指南') +
    landscape() +
    paragraph(
      '从山谷里的小站出发，穿过云杉林和开满野花的牧场，去看雪峰在湖面的倒影。这一程，我们留了一整天，走到哪里，便在哪里歇一歇。',
      lead,
    ) +
    heading('清晨，沿溪流走进山谷') +
    paragraph(
      '火车刚开走，站台就安静下来。顺着石板路往村里走，面包房的木窗刚刚支起，第一炉面包摆在窗边。我们买了两只小面包，装进背包最上面的小袋。',
    ) +
    paragraph(
      '穿过村子，溪水先在耳边响起来。木桥另一头有一段缓坡，走到一半再回头，车站的红屋顶还露在树梢上。',
    ) +
    heading('午后，在湖边等一阵风停') +
    paragraph(
      '走出树林，牧场的牛铃声忽远忽近。小路从草坡上斜穿过去，翻过最后一道矮坡，湖水才一下子展现在眼前。',
    ) +
    paragraph(
      '湖边的长椅正好坐两个人。我们拆开纸袋，分了面包。等吃到最后一口，水上的细纹慢慢消失了，远处的雪峰在脚边又出现了一次。',
    ) +
    title('从山谷到高山湖泊', true) +
    paragraph(
      '把往返的路分成四段，在每次地貌变化的地方停一停。沿途记下的时间，能告诉我们在哪一段走得最慢。',
      lead,
    ) +
    routeTable() +
    paragraph('示例行程，地名与里程为虚构。用时只计步行，不含途中停留。', {
      size: 14,
      line: 24,
      color: '5B708D',
      before: 10,
    }) +
    heading('去程与回程的差别') +
    paragraph(
      '往返一共走了 10.8 公里，步行用时 4 小时 10 分钟。去程用了 140 分钟，回程比去程少用半小时，却拍了更多照片。',
    ) +
    paragraph(
      '往山上走时，雪峰始终在眼前。下山才发现，河流在村口转了两个弯，早上经过的木桥原来就在铁路线旁。',
    ) +
    heading('藏在表格之外的两个小时') +
    paragraph(
      '在林间听鸟叫、在湖边吃午餐、在牧场旁画一张速写，三次停留加起来正好两小时。从早晨八点出站到下午两点十分回来，这些空白占了全程近三分之一。',
    ) +
    title('写一页自己的山野手记', true) +
    paragraph(
      '一张折起来的纸，一支短铅笔，就够记下一天的见闻。选三处停留的地方，分别记下一种声音、一种颜色和一个小问题。',
      lead,
    ) +
    heading('01　听一听，林子里有什么声音') +
    paragraph(
      '走到木桥边，闭眼听一会儿。把最远的声音写在上面，最近的写在下面。我们的第一行是远处火车进隧道前的长鸣，最后一行是鞋底蹭过木板的响声。',
    ) +
    heading('02　给湖水选三种颜色') +
    paragraph(
      '把纸折成三栏，分别写下岸边、湖心和对岸的颜色。近处能看见细石的灰白，湖心是一片蓝，贴着对岸的地方却像云杉那样深绿。',
    ) +
    heading('03　带着一个问题走回去') +
    paragraph(
      '为什么走到湖边才看见雪峰的倒影？回程经过同一处草坡，试着画下湖水一点点从视野里消失的过程。那道不起眼的矮坡，正好遮住了整片湖。',
    ) +
    paragraph(
      '回到车站，翻开早上的速写，把矮坡补在湖和牧场之间。再沿着溪水画一条细线，让它从木桥底下穿过，一直流到纸的另一面。',
    ) +
    paragraph('“今天最想带回家的，是风停下来的那一分钟。”', {
      size: 22,
      line: 38,
      color: navy,
      bold: true,
      center: true,
      before: 44,
    }) +
    paragraph('山谷小站，返程列车上', { size: 15, color: blue, center: true }) +
    '<w:sectPr><w:pgSz w:w="12000" w:h="15000"/><w:pgMar w:top="600" w:right="870" w:bottom="600" w:left="870" w:header="300" w:footer="300" w:gutter="0"/></w:sectPr></w:body></w:document>'
  )
}

export function siteSample() {
  const relationships = (type, target) =>
    strToU8(
      `<Relationships xmlns="${schema}package/2006/relationships">` +
        `<Relationship Id="alpine" Type="${rel}/${type}" Target="${target}"/></Relationships>`,
    )
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        `<Types xmlns="${schema}package/2006/content-types">` +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="png" ContentType="image/png"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': relationships('officeDocument', 'word/document.xml'),
      'word/_rels/document.xml.rels': relationships('image', 'media/alpine.png'),
      'word/document.xml': strToU8(documentXml()),
      'word/media/alpine.png': readFileSync(
        new URL('../../apps/website/assets/alpine.png', import.meta.url),
      ),
    },
    { mtime: new Date(2026, 0, 1) },
  )
}
