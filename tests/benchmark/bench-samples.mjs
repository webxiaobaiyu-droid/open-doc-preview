import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { illustratedSample } from '../../fixtures/word/illustrated.mjs'
import { tableSample } from '../../fixtures/word/table.mjs'

const options = { mtime: new Date(2026, 0, 1) }
const body = 'word/document.xml'

function replaceBody(file, transform) {
  const parts = unzipSync(file)
  parts[body] = strToU8(transform(strFromU8(parts[body]), parts))
  return zipSync(parts, options)
}

const paragraph = text => '<w:p><w:r><w:t>' + text + '</w:t></w:r></w:p>'

function longText(count) {
  const text = '沿着老街向东慢慢行走，停在石桥边看两岸的风景。'.repeat(10).slice(0, 200)
  return replaceBody(tableSample(), xml =>
    xml.replace(
      /<w:body>.*<\/w:body>/s,
      '<w:body>' +
        paragraph(text).repeat(Math.floor(count / 200)) +
        (count % 200 ? paragraph(text.slice(0, count % 200)) : '') +
        '</w:body>',
    ),
  )
}

// 各页图片内容和显示尺寸相同，分别指向不同的包内路径，确保每张图都计入像素上限。
function manyPictures(file) {
  return replaceBody(file, (xml, parts) => {
    const rel = 'word/_rels/document.xml.rels'
    const figure = xml.match(
      /<wp:inline[^>]*>(?:(?!<\/wp:inline>).)*r:embed="trend".*?<\/wp:inline>/s,
    )[0]
    const links = []
    const blocks = []
    for (let i = 1; i <= 48; i++) {
      const id = 'fig' + i
      parts['word/media/' + id + '.png'] = parts['word/media/trend.png']
      links.push(
        '<Relationship Id="' +
          id +
          '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' +
          id +
          '.png"/>',
      )
      blocks.push(
        '<w:p><w:r><w:drawing>' +
          figure
            .replace('r:embed="trend"', 'r:embed="' + id + '"')
            .replace('<wp:docPr id="3"', '<wp:docPr id="' + i + '"') +
          '</w:drawing></w:r></w:p>' +
          paragraph('图 ' + i),
      )
    }
    parts[rel] = strToU8(
      strFromU8(parts[rel]).replace('</Relationships>', links.join('') + '</Relationships>'),
    )
    return xml.replace(/<w:body>.*<w:sectPr>/s, '<w:body>' + blocks.join('') + '<w:sectPr>')
  })
}

export function benchmarkSamples() {
  const illustrated = illustratedSample()
  return {
    illustrated,
    long: longText(100000),
    tables: replaceBody(tableSample(), xml =>
      xml.replace(/<w:tbl>.*?<\/w:tbl>/s, table => table.repeat(24)),
    ),
    pictures: manyPictures(illustrated),
    limit: longText(150000),
    over: longText(150001),
  }
}
