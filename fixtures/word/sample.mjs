import { strToU8, zipSync } from 'fflate'

// 生成完整的 DOCX 包，让内置示例和用户文件走相同的导入流程。
const chapters = [
  [
    '清晨，沿河走进老城',
    '河岸路  /  旧码头  /  东街早市',
    '六点半，石桥上的路灯还亮着。卖早点的小车从桥背后升起来，先看见白汽，接着是摞得高高的竹蒸笼，最后才看见推车的人。',
    '从石桥下出发',
    '桥下有两条沿河的小路。靠水的那条窄，一次只够两个人并肩走。每逢有自行车经过，行人就往墙边的树坑里让一步。骑车的人也放慢了速度，把铃铛按得很轻。',
    '在第三棵柳树旁停下来，回头看桥。老城的屋顶被拱洞框住了，水面上还有一座倒过来的城。',
    '拐进早市',
    '旧码头尽头，第一家开门的是修鞋铺。门口两把竹椅，一把给等鞋的客人，另一把给每天早上来读报纸的邻居。',
    '再往前是卖菜的摊子。挑一小把带露水的薄荷，夹在手记里，合上本子的那一刻，整条巷子就能带回家了。',
  ],
  [
    '午后，穿过梧桐街',
    '钟楼巷  /  旧书店  /  南门花园',
    '正午的钟声响过十二下，街上忽然安静下来。梧桐树荫里的一扇玻璃门半掩着，门后传来翻书的声音。',
    '旧书店的地图',
    '书店从外面看只有一间，拐过楼梯才发现还有一个天井。店主把旧地图挂在那里，几根细细的棉线把地图上的街角和墙上的黑白照片连在一起。',
    '照片里，钟楼旁边是一家热闹的照相馆。我照着照片找过去，原址变成了花店，门楣上的双燕子还在。',
    '一张空着的长椅',
    '南门花园里有一张长椅正对池塘。坐下几分钟，先听见蝉声，再听见池塘边有人练口琴。',
    '离开时，树影已经从长椅左边移到了右边。门口的邮筒刚刷过漆，贴着一张手写的告示，提醒大家明天再来寄信。',
  ],
  [
    '傍晚，等一班渡船',
    '西堤  /  轮渡站  /  江心岛',
    '从花园西门出来，顺着堤岸走到轮渡站。天色一点点暗下来，候船室里的长凳被夕阳照得通红。',
    '靠窗的位置',
    '渡船的二层有几排朝向岸边的木椅。船刚开动时，能看见岸上奔跑的孩子。过了一会儿，孩子消失了，藏在街道深处的钟楼却露出了尖顶。',
    '风从两边的窗子穿过来，桌上的船票翻了个面。背面印着一幅小小的江心岛地图。',
    '灯亮的时候',
    '岛上有一条环形步道，沿着它走半圈，正好能看见老城亮起的第一批灯。白天经过的石桥，这时只剩水面上一排摇晃的光点。',
    '回程的船靠岸了。收起本子，走进下船的人群，桥头那家早点摊的位置上，已经摆出了一锅冒着白汽的馄饨。',
  ],
]

function paragraph(
  text,
  {
    size = 28,
    color = '243044',
    bold = false,
    before = 0,
    after = 225,
    page = false,
    level,
    font = 'Songti SC',
  } = {},
) {
  return (
    '<w:p><w:pPr>' +
    (page ? '<w:pageBreakBefore/>' : '') +
    '<w:spacing w:before="' +
    before +
    '" w:after="' +
    after +
    '"/>' +
    (level == null ? '' : '<w:outlineLvl w:val="' + level + '"/>') +
    '</w:pPr>' +
    '<w:r><w:rPr><w:rFonts w:ascii="' +
    font +
    '" w:eastAsia="' +
    font +
    '"/>' +
    (bold ? '<w:b/>' : '') +
    '<w:color w:val="' +
    color +
    '"/><w:sz w:val="' +
    size +
    '"/></w:rPr>' +
    '<w:t xml:space="preserve">' +
    text +
    '</w:t></w:r></w:p>'
  )
}

export function sample() {
  const heading = { size: 34, color: '204F99', bold: true, before: 380, after: 125, level: 1 }
  const body = chapters
    .map(([title, route, intro, one, a, b, two, c, d], index) =>
      [
        paragraph('CITY  NOTES      /      0' + (index + 1), {
          font: 'Arial',
          size: 21,
          bold: true,
          color: '2B5FCC',
          page: index > 0,
        }),
        paragraph(title, { size: 59, bold: true, after: 65, color: '172942', level: 0 }),
        paragraph(route, { size: 23, color: '65758B', after: 530, font: 'PingFang SC' }),
        paragraph(intro),
        paragraph(one, heading),
        paragraph(a),
        paragraph(b),
        paragraph(two, heading),
        paragraph(c),
        paragraph(d),
      ].join(''),
    )
    .join('')
  const schema = 'http://schemas.openxmlformats.org/'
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
          body +
          '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1320" w:right="1320" w:bottom="1320" w:left="1320" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>' +
          '</w:body></w:document>',
      ),
    },
    { mtime: new Date(2026, 0, 1) },
  )
}
