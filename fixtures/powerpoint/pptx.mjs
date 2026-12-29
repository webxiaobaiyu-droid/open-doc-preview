import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'

const base = 'http://schemas.openxmlformats.org/'
const rel = base + 'officeDocument/2006/relationships'
const namespaces = `xmlns:p="${base}presentationml/2006/main" xmlns:a="${base}drawingml/2006/main" xmlns:r="${rel}"`
const navy = '123C5B'
const teal = '087F79'
const mint = 'EFF8F7'
const white = 'FFFFFF'
const orange = 'D87C36'
const palette = {
  dk1: '000000',
  lt1: white,
  dk2: navy,
  lt2: 'F3F7FA',
  accent1: teal,
  accent2: orange,
  accent3: mint,
  accent4: '97DDD4',
  accent5: 'C4E2EC',
  accent6: '486478',
  hlink: teal,
  folHlink: navy,
}

function theme() {
  const colors = Object.entries(palette)
    .map(([key, hex]) => `<a:${key}><a:srgbClr val="${hex}"/></a:${key}>`)
    .join('')
  const fonts = '<a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/>'
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const lines = [12700, 25400, 38100].map(width => `<a:ln w="${width}">${fill}</a:ln>`).join('')
  const effects = '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)
  return strToU8(
    `<a:theme ${namespaces} name="滨河"><a:themeElements><a:clrScheme name="滨河">${colors}</a:clrScheme>` +
      `<a:fontScheme name="滨河"><a:majorFont>${fonts}</a:majorFont><a:minorFont>${fonts}</a:minorFont></a:fontScheme>` +
      `<a:fmtScheme name="滨河"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${lines}</a:lnStyleLst>` +
      `<a:effectStyleLst>${effects}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst>` +
      '</a:fmtScheme></a:themeElements></a:theme>',
  )
}

function links(items) {
  const entries = items.map(
    ([id, type, target]) => `<Relationship Id="${id}" Type="${rel}/${type}" Target="${target}"/>`,
  )
  return strToU8(
    `<Relationships xmlns="${base}package/2006/relationships">${entries.join('')}</Relationships>`,
  )
}

function transform(x, y, w, h) {
  return `<a:xfrm><a:off x="${x * 9525}" y="${y * 9525}"/><a:ext cx="${w * 9525}" cy="${h * 9525}"/></a:xfrm>`
}

function solid(hex) {
  return `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`
}

function tree(shapes = '') {
  return (
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr/>' +
    shapes +
    '</p:spTree>'
  )
}

function slide(i) {
  let id = 1
  let shapes = ''
  function shape(x, y, w, h, fill, kind = 'rect', body = '') {
    const slot = Object.keys(palette).find(key => palette[key] === fill)
    shapes +=
      `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="${kind} ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
      `<p:spPr>${transform(x, y, w, h)}<a:prstGeom prst="${kind}"><a:avLst/></a:prstGeom>` +
      (slot ? `<a:solidFill><a:schemeClr val="${slot}"/></a:solidFill>` : '<a:noFill/>') +
      `<a:ln><a:noFill/></a:ln></p:spPr>${body}</p:sp>`
  }
  function label(x, y, w, text, size, color, bold = false, align = 'l') {
    shape(
      x,
      y,
      w,
      Math.round(size * 1.6),
      null,
      'rect',
      '<p:txBody><a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0" anchor="ctr"/><a:lstStyle/>' +
        `<a:p><a:pPr algn="${align}"/><a:r><a:rPr lang="zh-CN" sz="${size * 75}" b="${+bold}">${solid(color)}` +
        `<a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/></a:rPr><a:t>${text}</a:t></a:r></a:p></p:txBody>`,
    )
  }
  function picture(x, y, w, h) {
    shapes +=
      `<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="插图"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>` +
      '<p:blipFill><a:blip r:embed="figure"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
      `<p:spPr>${transform(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  }

  const ink = i === 0 ? white : navy
  const accent = i === 0 ? '97DDD4' : teal
  shape(60, 45, 14, 14, orange, 'ellipse')
  label(86, 39, 600, '城市漫步    /    RIVER WALK', 16, accent, true)
  label(780, 39, 120, `0${i + 1}   /   03`, 16, accent, true, 'r')
  if (i === 0) {
    label(60, 103, 840, '滨河步道观察报告', 54, ink, true)
    label(62, 201, 840, '从石桥到轮渡站，沿河记录十小时的客流变化。', 24, 'C4E2EC')
    shape(0, 306, 960, 234, mint)
    picture(90, 342, 780, 146)
  } else if (i === 1) {
    label(60, 96, 840, '怎样记录双向客流？', 40, ink, true)
    label(60, 171, 840, '在旧码头选定一个断面，每小时分别记录两个方向的过路人次。', 22, navy)
    shape(60, 258, 840, 186, 'F3F7FA', 'roundRect')
    picture(90, 281, 780, 146)
    label(60, 472, 840, '统计时段为 08:00 至 18:00，图表使用模拟数据。', 17, teal)
  } else {
    label(60, 96, 840, '下午三点迎来客流高峰', 40, ink, true)
    picture(44, 204, 600, 236)
    shape(688, 202, 212, 224, mint, 'roundRect')
    label(708, 233, 172, '15:00 – 16:00', 21, navy, true, 'ctr')
    label(708, 265, 172, '126', 56, teal, true, 'ctr')
    label(708, 351, 172, '双向合计人次', 18, navy, false, 'ctr')
    label(60, 472, 840, '高峰时段有 72 人次走向轮渡站，另有 54 人次返回石桥方向。', 17, teal)
  }
  const bg = solid(i === 0 ? navy : white)
  return strToU8(
    `<p:sld ${namespaces}><p:cSld><p:bg><p:bgPr>${bg}</p:bgPr></p:bg>${tree(shapes)}</p:cSld></p:sld>`,
  )
}

// 只使用仓库内原创插图。刻意打乱文件名次序，验证阅读顺序取自 sldIdLst。
export function pptxSample() {
  const order = [3, 1, 2]
  const parts = {
    '_rels/.rels': links([['main', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': strToU8(
      `<p:presentation ${namespaces}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="master"/></p:sldMasterIdLst>` +
        '<p:sldIdLst>' +
        order.map(file => `<p:sldId id="${255 + file}" r:id="s${file}"/>`).join('') +
        '</p:sldIdLst>' +
        '<p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    ),
    'ppt/_rels/presentation.xml.rels': links([
      ['master', 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ...[1, 2, 3].map(file => ['s' + file, 'slide', `slides/slide${file}.xml`]),
    ]),
    'ppt/slideMasters/slideMaster1.xml': strToU8(
      `<p:sldMaster ${namespaces}><p:cSld>${tree()}</p:cSld>` +
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="layout"/></p:sldLayoutIdLst></p:sldMaster>',
    ),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': links([
      ['layout', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['theme', 'theme', '../theme/theme1.xml'],
    ]),
    'ppt/theme/theme1.xml': theme(),
    'ppt/slideLayouts/slideLayout1.xml': strToU8(
      `<p:sldLayout ${namespaces} type="blank"><p:cSld>${tree()}</p:cSld></p:sldLayout>`,
    ),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': links([
      ['master', 'slideMaster', '../slideMasters/slideMaster1.xml'],
    ]),
  }
  const overrides = [
    ['presentation', 'presentation'],
    ['slideMasters/slideMaster1', 'slideMaster'],
    ['slideLayouts/slideLayout1', 'slideLayout'],
  ]
  for (const [i, file] of order.entries()) {
    const name = ['route', 'method', 'trend'][i] + '.png'
    parts['ppt/media/' + name] = readFileSync(new URL('../art/' + name, import.meta.url))
    parts[`ppt/slides/slide${file}.xml`] = slide(i)
    parts[`ppt/slides/_rels/slide${file}.xml.rels`] = links([
      ['layout', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['figure', 'image', '../media/' + name],
    ])
    overrides.push(['slides/slide' + file, 'slide'])
  }
  parts['[Content_Types].xml'] = strToU8(
    `<Types xmlns="${base}package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
      '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      overrides
        .map(
          ([path, type]) =>
            `<Override PartName="/ppt/${path}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.${type}${type === 'presentation' ? '.main' : ''}+xml"/>`,
        )
        .join('') +
      '</Types>',
  )
  return zipSync(parts, { level: 6, mtime: new Date(2020, 0, 1) })
}
