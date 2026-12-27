import { strToU8, zipSync } from 'fflate'

const schema = 'http://schemas.openxmlformats.org/'
const heading = { size: 35, color: '204F99', bold: true }
const linkStyle = { size: 28, color: '2B5FCC', bold: true, underline: true }
const title = { size: 59, color: '172942', bold: true }
const note = { size: 23, color: '65758B', font: 'PingFang SC' }

function run(text, { size = 28, color = '243044', font = 'Songti SC', bold, underline } = {}) {
  return (
    `<w:r><w:rPr><w:rFonts w:ascii="${font}" w:eastAsia="${font}"/>` +
    (bold ? '<w:b/>' : '') +
    `<w:color w:val="${color}"/><w:sz w:val="${size}"/>` +
    (underline ? '<w:u w:val="single"/>' : '') +
    `</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`
  )
}

function paragraph(content, { before = 0, after = 220, page, toc, chapter } = {}) {
  return (
    '<w:p><w:pPr>' +
    (page ? '<w:pageBreakBefore/>' : '') +
    (toc ? '<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9200"/></w:tabs>' : '') +
    `<w:spacing w:before="${before}" w:after="${after}"/>` +
    (chapter ? '<w:outlineLvl w:val="0"/>' : '') +
    `</w:pPr>${content}</w:p>`
  )
}

function bookmark(id, name, content) {
  return (
    `<w:bookmarkStart w:id="${id}" w:name="${name}"/>` + content + `<w:bookmarkEnd w:id="${id}"/>`
  )
}

function link(target, text) {
  return `<w:hyperlink w:anchor="${target}">${run(text, linkStyle)}</w:hyperlink>`
}

function field(code) {
  return (
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
    `<w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r>` +
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>'
  )
}

const end = '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
function entry(target, label, page) {
  // 目录域跨越两个段落。页码域使用已保存的结果，标题和页码都能导航到同一个书签。
  const start = page === 2 ? field(String.raw`TOC \o "1-1" \h \z \u`) : ''
  return paragraph(
    start +
      link(target, label) +
      '<w:r><w:rPr><w:color w:val="A4B4CD"/></w:rPr><w:tab/></w:r>' +
      field(String.raw`PAGEREF ${target} \h`) +
      run(String(page), { ...linkStyle, font: 'Arial', underline: false }) +
      end +
      (page === 3 ? end : ''),
    { toc: true, before: 140, after: 275 },
  )
}

function banner(n, label) {
  return paragraph(
    run(`CITY  NOTES      /      0${n}      ${label}`, {
      font: 'Arial',
      size: 21,
      bold: true,
      color: '2B5FCC',
    }),
    { page: n > 1 },
  )
}

const section = text => paragraph(run(text, heading), { before: 365, after: 135 })
const body = text => paragraph(run(text))
const caption = text => paragraph(run(text, note), { after: 480 })
const back = () => paragraph(link('Contents', '返回目录'), { before: 385 })

export function navigationSample() {
  const document = [
    banner(1, '沿河手记'),
    paragraph(run('沿河听见老城', title), { after: 65 }),
    caption('石桥  /  旧码头  /  渡口'),
    body(
      '我带着一支录音笔，在河的两岸各站了十分钟。早上录到的第一声是车铃，傍晚录到的最后一声是船笛。回家再听，才发现两段录音里藏着同一阵钟声。',
    ),
    paragraph(bookmark(0, 'Contents', run('目录', heading)), { before: 520, after: 240 }),
    entry('StoneBridge', '清晨的石桥', 2),
    entry('Ferry', '傍晚的渡口', 3),
    section('听一段水路'),
    body(
      '石桥到渡口，步行只需二十分钟。我在桥下听完一场早市，沿途收了几段声音，等到最后一班渡船靠岸，才走完这段路。',
    ),
    paragraph(run('点选目录中的篇名或页码，跟着声音走一遍。', note), { before: 350 }),

    banner(2, '东岸'),
    paragraph(bookmark(1, 'StoneBridge', run('清晨的石桥', title)), { chapter: true, after: 65 }),
    caption('06:30    石桥北侧  /  河岸路'),
    body(
      '天刚亮，卖花的阿婆推着车上桥。斜坡陡，她弯着腰，一手扶住车把，一手按住后座的竹筐。车铃在颠簸里响了三下。',
    ),
    section('桥洞里的早市'),
    body(
      '站在桥面上，最响的是一排小摊的吆喝声。往下走十三级台阶，桥洞把人声收了进去，只留下一阵阵清脆的碗筷碰撞声。',
    ),
    body(
      '豆浆铺的师傅把一摞瓷碗搬到岸边，数到最后一只，抬头问我几点了。我低头看表，河的那头正好传来两声钟响。',
    ),
    section('隔着一条河'),
    body(
      '师傅笑了。他在这里摆了二十年摊，说河面起雾的时候，听见第二声钟响，就知道对岸的第一班渡船要开了。',
    ),
    paragraph(run('到了傍晚，我终于在对岸听清了') + link('Bell', '候船室的钟声') + run('。')),
    back(),

    banner(3, '西堤'),
    paragraph(bookmark(2, 'Ferry', run('傍晚的渡口', title)), { chapter: true, after: 65 }),
    caption('17:40    西堤南端  /  轮渡站'),
    body(
      '候船室的窗户比人高。夕阳从窗框里斜照进来，在长凳上切出一格一格亮斑。有人把菜篮放进其中一格，篮子里的青豆顿时透亮。',
    ),
    section('一张旧船票'),
    body(
      '坐在我旁边的小男孩一直在翻一张折了角的船票。他的外公说，船票背面印着旧城地图，找到石桥，就能找到他们家的窗户。',
    ),
    body(
      '我也跟着看了看。地图上，河道是一条细细的蓝线，石桥和渡口只隔了一个指节。两边的街巷都标得清楚，唯独看不见钟楼。',
    ),
    body(
      '“这附近有座钟楼吗？”我问。小男孩想了一会儿，把地图翻了个面，指着船票正面那幅小小的渡口速写，让我找找看。',
    ),
    section('开船以前'),
    body(
      '五点五十五分，售票员从小窗后面探出头，朝门口打了个手势。船工走到檐下，握住墙边一根磨得发白的绳子。',
    ),
    paragraph(
      run('他轻轻拉了两下，') +
        bookmark(3, 'Bell', run('候船室的钟声', { bold: true, color: '204F99' })) +
        run('越过水面，飘向清晨站过的那座石桥。'),
    ),
    body('原来钟就挂在门楣上。第一声是提醒乘客上船，第二声响起，船工便收起跳板。'),
    back(),
  ].join('')
  return zipSync(
    {
      '[Content_Types].xml': strToU8(
        `<Types xmlns="${schema}package/2006/content-types">` +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        `<Relationships xmlns="${schema}package/2006/relationships">` +
          `<Relationship Id="rId1" Type="${schema}officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
      ),
      'word/document.xml': strToU8(
        `<w:document xmlns:w="${schema}wordprocessingml/2006/main"><w:body>${document}` +
          '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1320" w:right="1320" w:bottom="1320" w:left="1320" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>' +
          '</w:body></w:document>',
      ),
    },
    { mtime: new Date(2026, 0, 1) },
  )
}
