import { strToU8, zipSync } from 'fflate'

// 虚构路线中每个点位依次记录名称、简短的路线指引和现场笔记。
const areas = [
  [
    '白鹭河岸',
    '清晨',
    [
      [
        '白鹭河旧码头\n南岸滨水步道起点',
        '从白鹭桥南端下石阶，向东走到木制引导牌。',
        '第一班渡船经过时，水面上的桥影会散成细碎的波纹。',
      ],
      ['柳湾石阶', '沿低岸步道走到第二排柳树。', '坐在上层台阶看船，给往来的晨跑者留出靠水一侧。'],
      [
        '芦花栈桥',
        '从柳湾向东穿过两段木栈道。',
        '栏杆转弯处有一块小木牌，上面画着河里的四种水鸟。',
      ],
      ['风帆广场', '从亲水平台上坡，穿过白色廊架。', '早上光线斜照，廊架的影子在地面拼成一张帆。'],
      ['鱼灯铺', '到广场东侧的小巷里找蓝布幌子。', '店主把竹篾放进热水里，趁软弯出鱼尾的形状。'],
    ],
  ],
  [
    '水车市集',
    '上午',
    [
      ['青砖门楼', '从鱼灯铺向北，经过一口旧水井。', '抬头看门梁，两尾木鱼的眼睛嵌着彩色玻璃。'],
      ['荷叶茶摊', '进门楼后沿右手边走到布篷下。', '用一杯淡淡的荷叶茶配刚出炉的芝麻薄饼。'],
      [
        '瓷碗巷',
        '在茶摊旁的小岔路向东转。',
        '巷子里的窗台上摆着大大小小的白瓷碗，雨后能照见蓝天。',
      ],
      [
        '水车书报亭',
        '经过米铺，在路口向右。',
        '留意小窗边的城市旧报纸，头版上能找到老市场的照片。',
      ],
      ['花篮作坊', '沿水渠北侧走到竹篱旁。', '靠墙的矮竹凳上放着编了一半的花篮。'],
    ],
  ],
  [
    '钟楼街区',
    '上午',
    [
      ['报时钟楼', '从北门出市集，沿石板街上坡。', '整点前几分钟到，听钟声沿着窄巷一层层传开。'],
      ['桐花照相馆', '在钟楼广场东侧找一排拱窗。', '橱窗里的全景照片拍下了石板街铺路前的模样。'],
      ['四季邮亭', '从广场穿过连廊，到旧邮局庭院。', '小亭的四面分别画着春燕、荷叶、红枫和落雪。'],
      [
        '檐下活字社',
        '沿旧邮局外墙的小巷向西走。',
        '将三枚木活字排进字框，可以印一张自己的明信片。',
      ],
      ['蓝瓦书坊', '在活字社隔壁找一扇蓝色木门。', '靠窗的书架上放着一排本地画家手绘的街巷地图。'],
    ],
  ],
  [
    '梧桐小径',
    '午间',
    [
      ['玻璃花房', '从书坊后门穿过梧桐小院。', '阳光穿过深浅不一的绿叶，在墙上留下清晰的叶脉。'],
      [
        '榆钱面馆',
        '到小径西口，认准带白帘的门。',
        '面馆有朝向小院的单人座，能看见屋檐来回穿梭的燕子。',
      ],
      ['井边棋台', '出面馆后到树荫下的水井旁。', '石桌上刻有棋盘，桌脚上还刻着几只小鸟。'],
      ['竹影回廊', '向西转入有竹林的短廊。', '廊柱上挂着七只小风铃，风来时音色各不相同。'],
      ['绣球花圃', '沿廊道走到西端的小花园。', '绕一圈看同一排绣球从浅粉渐变成蓝紫色。'],
    ],
  ],
  [
    '山麓公园',
    '午后',
    [
      ['听泉石门', '出花园西门，穿过路口到山脚。', '石门里藏着一条细小的引水槽，能听见泉水声。'],
      ['青苔小径', '顺着石门内的缓坡向上走。', '覆着青苔的石块在阳光下呈现出几种不同的绿色。'],
      ['松间凉亭', '在山腰的第一个岔口向右。', '从亭子西边朝下看，能认出上午经过的钟楼尖顶。'],
      ['云影草坡', '出亭后沿碎石路向北走。', '找一块平坦的草地坐下，看云影从坡顶移向林边。'],
      ['山顶观景台', '沿草坡侧面的台阶登顶。', '从观景台向南，可以辨出白鹭河绕城转弯的弧线。'],
    ],
  ],
  [
    '陶溪村',
    '下午',
    [
      ['陶溪小桥', '从北坡下山到溪边的木桥。', '溪底铺着碎瓷片，清水下隐约可见蓝色的花纹。'],
      ['红土窑房', '过桥后沿村道向西走。', '窑口边留着几摞旧匣钵，有的被烧出了淡绿色的釉。'],
      ['拉坯教室', '绕过窑房进入后院。', '透过落地窗，可以看见一团泥在转盘上慢慢长成小碗。'],
      [
        '釉色画廊',
        '从教室出来沿屋檐走向水渠。',
        '墙上的试釉小片按火候排列，同一配方有不同的颜色。',
      ],
      ['瓷笛小院', '沿水渠走到一座青瓦院门前。', '屋檐下挂着一排陶笛，院子中央摆着试吹用的长桌。'],
    ],
  ],
  [
    '晚霞西堤',
    '傍晚',
    [
      ['堤上风车', '穿过小院旁的长巷上堤。', '看风车转动的方向，猜一猜今天的风从哪里来。'],
      ['芦苇湾', '沿堤岸向南，经过自行车停放处。', '水湾里常有白色水鸟停留，在步道上远远观察。'],
      ['红顶船坞', '从芦苇湾顺水流走到船坞围栏外。', '傍晚，红色的屋顶和河水一起被染成了橙色。'],
      [
        '潮汐刻度墙',
        '从船坞往前走到防洪墙边。',
        '墙上的刻度旁边刻着年份，记录着河水曾经到达的高度。',
      ],
      ['西堤渡口', '穿过防洪墙上的拱洞到候船亭。', '靠窗坐一会儿，等去江心岛的渡船靠岸。'],
    ],
  ],
  [
    '江心岛',
    '夜间',
    [
      ['月牙码头', '下船后沿弧形的码头走到尽头。', '回头看看对岸，能找到一整排刚刚亮起的路灯。'],
      ['星灯小径', '在码头东边转入林间步道。', '树枝之间的暖色小灯像一串低垂的星星。'],
      ['岛北灯塔', '沿步道向北走到白色塔身前。', '塔下的铜制罗盘刻着沿河几个老码头的方向。'],
      ['临江茶室', '绕过灯塔，沿江向东走。', '茶室的长窗对着河面，适合整理一天的照片和手记。'],
      [
        '归帆平台',
        '从茶室沿亮灯的木栈道回到渡口。',
        '把第一站的照片拿出来，认一认夜色中白鹭桥的轮廓。',
      ],
    ],
  ],
]

const pending = new Map([
  [12, ['正门和侧门的位置尚未区分', '对照橱窗照片，记录临广场的正门。']],
  [13, ['庭院有两座相似的小亭', '按亭子四面的彩绘核对位置。']],
  [14, ['手绘地图使用了旧巷名', '从邮局西墙起重新确认步行方向。']],
  [16, ['花房入口随季节调整', '核对小院开放的门和花房入口。']],
])

const schemas = 'http://schemas.openxmlformats.org/'
const ns = schemas + 'spreadsheetml/2006/main'
const relations = schemas + 'officeDocument/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const names = ['城市漫步点位表', '待核对点位', '说明']

function styles() {
  const fonts = [
    [11, '172330'],
    [11, 'FFFFFF', true],
    [10, '172330'],
    [16, '1F4E78', true],
    [12, '1F4E78', true],
  ].map(
    ([pt, color, bold]) =>
      '<font><name val="Microsoft YaHei"/>' +
      (bold ? '<b/>' : '') +
      '<color rgb="FF' +
      color +
      '"/><sz val="' +
      pt +
      '"/></font>',
  )
  const fills = ['none', 'gray125'].map(
    type => '<fill><patternFill patternType="' + type + '"/></fill>',
  )
  for (const rgb of ['1F4E78', 'FFFFFF', 'F4F6FC', 'FFF2CC']) {
    fills.push(
      '<fill><patternFill patternType="solid"><fgColor rgb="FF' +
        rgb +
        '"/><bgColor indexed="64"/></patternFill></fill>',
    )
  }
  const edges = ['left', 'right', 'top', 'bottom']
    .map(side => '<' + side + ' style="thin"><color rgb="FFCCD1D8"/></' + side + '>')
    .join('')
  const normal = '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'
  const xfs = [normal]

  function add(font, fill, align, wrap = false, format = 0) {
    const index = xfs.length
    xfs.push(
      '<xf xfId="0" fontId="' +
        font +
        '" fillId="' +
        fill +
        '" borderId="' +
        (fill ? 1 : 0) +
        '" numFmtId="' +
        format +
        '" applyNumberFormat="1" applyFill="1" applyBorder="1" applyFont="1" applyAlignment="1">' +
        '<alignment vertical="center" horizontal="' +
        align +
        '" wrapText="' +
        Number(wrap) +
        '"/></xf>',
    )
    return index
  }

  const header = add(1, 2, 'center', true)
  const bands = [3, 4, 5].map(fill => ({
    center: add(2, fill, 'center'),
    text: add(0, fill, 'left', true),
    coordinate: add(2, fill, 'center', false, 164),
    note: add(2, fill, 'left', true),
  }))
  const headings = [3, 4, 0].map(font => add(font, 0, 'left', true))
  const xml =
    '<styleSheet xmlns="' +
    ns +
    '">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.000000"/></numFmts>' +
    '<fonts count="' +
    fonts.length +
    '">' +
    fonts.join('') +
    '</fonts>' +
    '<fills count="' +
    fills.length +
    '">' +
    fills.join('') +
    '</fills>' +
    '<borders count="2"><border/><border>' +
    edges +
    '</border></borders>' +
    '<cellStyleXfs count="1">' +
    normal +
    '</cellStyleXfs>' +
    '<cellXfs count="' +
    xfs.length +
    '">' +
    xfs.join('') +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  return { header, bands, headings, xml }
}

function row(number, data, styles, height = 45) {
  const cells = data.map((value, column) => {
    const ref = String.fromCharCode(65 + column) + number
    const start = '<c r="' + ref + '" s="' + styles[column] + '"'
    if (value == null) {
      return start + '/>'
    }
    if (typeof value === 'number') {
      return start + '><v>' + value + '</v></c>'
    }
    const text = value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    return start + ' t="inlineStr"><is><t>' + text + '</t></is></c>'
  })
  return (
    '<row r="' +
    number +
    '" ht="' +
    height * 0.75 +
    '" customHeight="1">' +
    cells.join('') +
    '</row>'
  )
}

function sheet(widths, rows, merges = []) {
  const columns = widths
    .map(
      (width, index) =>
        '<col min="' +
        (index + 1) +
        '" max="' +
        (index + 1) +
        '" width="' +
        (width / 7).toFixed(4) +
        '" customWidth="1"/>',
    )
    .join('')
  const merged = merges.map(ref => '<mergeCell ref="' + ref + '"/>').join('')
  const end = String.fromCharCode(64 + widths.length) + rows.length
  return (
    '<worksheet xmlns="' +
    ns +
    '"><dimension ref="A1:' +
    end +
    '"/>' +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="' +
    (merged ? 0 : 1) +
    '">' +
    (merged ? '' : '<pane ySplit="1" topLeftCell="A2" activePane="topLeft" state="frozen"/>') +
    '<selection activeCell="A1" sqref="A1"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
    '<cols>' +
    columns +
    '</cols><sheetData>' +
    rows.join('') +
    '</sheetData>' +
    (merged ? '<mergeCells count="' + merges.length + '">' + merged + '</mergeCells>' : '') +
    '</worksheet>'
  )
}

function worksheets({ header, bands, headings }) {
  const title = labels =>
    row(
      1,
      labels,
      labels.map(() => header),
      44,
    )
  const stops = [
    title([
      '序号',
      '点位名称',
      '经度 (WGS84)',
      '纬度 (WGS84)',
      '坐标（经度，纬度）',
      '到达提示',
      '所在片区',
      '适合时段',
      '核对状态',
      '停留建议 / 观察记录',
    ]),
  ]
  const checks = [title(['原表序号', '点位名称', '所在片区', '待核对事项', '下一步怎么核对'])]
  for (const [area, time, points] of areas) {
    for (const [name, hint, note] of points) {
      const i = stops.length
      const todo = pending.get(i)
      const lon = todo ? null : (118452300 + (i - 1) * 912) / 1e6
      const lat = todo ? null : (30291600 + (i - 1) * 637) / 1e6
      const coords = todo ? '待核对' : lon.toFixed(6) + ', ' + lat.toFixed(6)
      const s = todo ? bands[2] : bands[(i - 1) % 2]
      stops.push(
        row(
          i + 1,
          [i, name, lon, lat, coords, hint, area, time, todo ? '待核对' : '已记录', note],
          [
            s.center,
            s.text,
            s.coordinate,
            s.coordinate,
            s.center,
            s.note,
            s.center,
            s.center,
            s.center,
            s.note,
          ],
        ),
      )
      if (todo) {
        const b = bands[(checks.length - 1) % 2]
        checks.push(
          row(
            checks.length + 1,
            [i, name, area, ...todo],
            [b.center, b.text, b.center, b.text, b.text],
            50,
          ),
        )
      }
    }
  }
  const guide = [
    ['城市漫步点位表使用说明', 0],
    ['一、从河岸走到江心岛', 1],
    [
      '沿白鹭河岸出发，穿过市集、钟楼街区和梧桐小径，翻过山麓公园，再经陶溪村和晚霞西堤前往江心岛。全程分成八个片区，每个片区收录五个停留点。',
      2,
    ],
    ['二、查看坐标', 1],
    [
      '第一个工作表按步行顺序排列。经度和纬度用十进制度表示，保留六位小数。向右滑动可以查看到达提示、适合时段和沿途观察记录。',
      2,
    ],
    ['三、核对黄色标记', 1],
    ['黄色行的经纬度暂时留空。打开“待核对点位”，按原表序号查看核对事项和建议。', 2],
    ['四、关于示例数据', 1],
    ['地名、路线和坐标均为虚构，仅供体验电子表格预览，请勿用于实际导航。', 2],
  ]
  return [
    sheet([49, 190, 105, 105, 188, 316, 106, 96, 98, 384], stops),
    sheet([94, 184, 126, 285, 320], checks),
    sheet(
      Array(8).fill(94),
      guide.map(([text, style], i) => row(i + 1, [text], [headings[style]], [60, 38, 66][style])),
      guide.map((_, i) => 'A' + (i + 1) + ':H' + (i + 1)),
    ),
  ]
}

export function sheetSample() {
  const style = styles()
  const sheets = worksheets(style)
  const link = (id, type, target) =>
    '<Relationship Id="rId' +
    id +
    '" Type="' +
    relations +
    '/' +
    type +
    '" Target="' +
    target +
    '"/>'
  const rels = body =>
    '<Relationships xmlns="' + schemas + 'package/2006/relationships">' + body + '</Relationships>'
  const override = (path, type) =>
    '<Override PartName="/xl/' + path + '.xml" ContentType="' + mime + type + '+xml"/>'
  const files = {
    '[Content_Types].xml': strToU8(
      '<Types xmlns="' +
        schemas +
        'package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        override('workbook', 'sheet.main') +
        override('styles', 'styles') +
        sheets.map((_, i) => override('worksheets/sheet' + (i + 1), 'worksheet')).join('') +
        '</Types>',
    ),
    '_rels/.rels': strToU8(rels(link(1, 'officeDocument', 'xl/workbook.xml'))),
    'xl/workbook.xml': strToU8(
      '<workbook xmlns="' +
        ns +
        '" xmlns:r="' +
        relations +
        '">' +
        '<bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
        names
          .map(
            (name, i) =>
              '<sheet name="' + name + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>',
          )
          .join('') +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      rels(
        sheets
          .map((_, i) => link(i + 1, 'worksheet', 'worksheets/sheet' + (i + 1) + '.xml'))
          .join('') + link(4, 'styles', 'styles.xml'),
      ),
    ),
    'xl/styles.xml': strToU8(style.xml),
  }
  sheets.forEach((xml, i) => {
    files['xl/worksheets/sheet' + (i + 1) + '.xml'] = strToU8(xml)
  })
  return zipSync(files, { mtime: new Date(2026, 0, 1) })
}
