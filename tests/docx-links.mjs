import assert from 'node:assert/strict'
import { hasWasm } from './server.mjs'

export async function checkDocxLinks(page) {
  const requests = []
  await page.route('https://example.invalid/**', route => {
    requests.push(route.request().url())
    return route.abort()
  })
  const [js, wasm] = await page.evaluate(async wasm => {
    const { zipSync, strToU8 } = await import('/fflate.js')
    const { parseDocx } = await import('/docx.js')
    const { layout, fallback } = await import('/layout.js')
    const run = text => '<w:r><w:t>' + text + '</w:t></w:r>'
    const para = content => '<w:p>' + content + '</w:p>'
    const mark = (id, name) => '<w:bookmarkStart w:id="' + id + '" w:name="' + name + '"/>'
    const toggle = type => '<w:r><w:fldChar w:fldCharType="' + type + '"/></w:r>'
    const code = instr => '<w:r><w:instrText>' + instr + '</w:instrText></w:r>'
    const simple = (instr, text) =>
      '<w:fldSimple w:instr="' + instr + '">' + run(text) + '</w:fldSimple>'
    const toc = toggle('begin') + code(' TOC \\h ') + toggle('separate')
    const ref =
      toggle('begin') +
      code(' PAGE') +
      code('REF _A \\h ') +
      toggle('separate') +
      run('2') +
      toggle('end')
    const anchor = content => '<w:hyperlink w:anchor="_A">' + content + '</w:hyperlink>'
    const picture =
      '<w:r><w:drawing><wp:inline><wp:extent cx="95250" cy="95250"/><a:blip r:embed="image"/></wp:inline></w:drawing></w:r>'
    const doc = parseDocx(
      zipSync({
        'word/document.xml': strToU8(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="urn:wp" xmlns:a="urn:a" xmlns:r="urn:r"><w:body>' +
            para(run('前') + toc + run('序章') + '<w:r><w:tab/></w:r>' + ref) +
            para(run('次章') + simple('pageref 中文2', '3') + toggle('end') + run('后')) +
            para(
              '<w:sdt><w:sdtContent>' + anchor(run('首') + run('页')) + '</w:sdtContent></w:sdt>',
            ) +
            para(
              toggle('begin') +
                code(' HYPER') +
                code('LINK \\l "_A" \\o "提示" ') +
                toggle('separate') +
                run('跳转') +
                toggle('end'),
            ) +
            para(
              simple('HYPERLINK \\l &quot;中文2&quot;', '此处') + simple('REF 不存在 \\h', '失效'),
            ) +
            para(
              '<w:hyperlink r:id="rExt" w:anchor="_A">' +
                run('外链') +
                '</w:hyperlink>' +
                simple('HYPERLINK https://example.invalid/ \\l _A', '网址') +
                simple('PAGEREF ../file', '路径'),
            ) +
            mark(1, '_A') +
            para('') +
            para('<w:r><w:br w:type="page"/></w:r>' + mark(2, '_B') + run('首章')) +
            para(run('段中') + mark(3, '_C') + run('e\u0301末尾')) +
            para(mark(4, '_Pic') + anchor(picture)) +
            para('<w:r><w:br w:type="page"/></w:r>') +
            '<w:tbl><w:tr><w:tc>' +
            para(mark(5, '中文2') + run('次章')) +
            '</w:tc></w:tr></w:tbl>' +
            '</w:body></w:document>',
        ),
        'word/_rels/document.xml.rels': strToU8(
          '<Relationships><Relationship Id="rExt" Type="test/hyperlink" Target="https://example.invalid/" TargetMode="External"/><Relationship Id="image" Type="test/image" Target="media/diagram.png"/></Relationships>',
        ),
        'word/media/diagram.png': new Uint8Array(1),
      }),
    )
    const engines = [fallback()]
    if (wasm) {
      engines.push((await WebAssembly.instantiateStreaming(fetch('/layout.wasm'))).instance.exports)
    }
    return engines.map(engine =>
      layout(doc, engine).map(p => {
        const items = p.rows.flatMap(r => r.items)
        const text = item => (item.image ? '图' : item.text)
        return {
          text: items.map(text).join(''),
          links: items.filter(i => i.link).map(i => text(i) + '=' + i.link),
          anchors: items.filter(i => i.bookmarks).map(i => [text(i), i.bookmarks]),
        }
      }),
    )
  }, hasWasm)
  if (wasm) {
    assert.deepEqual(wasm, js)
  }
  assert.equal(js.length, 3)
  assert.equal(js[0].text, '前序章    2次章3后首页跳转此处失效外链网址路径')
  assert.deepEqual(js[0].links, [
    ...'序章    2'.split('').map(ch => ch + '=_A'),
    '次=中文2',
    '章=中文2',
    '3=中文2',
    '首=_A',
    '页=_A',
    '跳=_A',
    '转=_A',
    '此=中文2',
    '处=中文2',
    '失=不存在',
    '效=不存在',
  ])
  assert.deepEqual(js[1].anchors, [
    ['首', ['_A', '_B']],
    ['e\u0301', ['_C']],
    ['图', ['_Pic']],
  ])
  assert.deepEqual(js[1].links, ['图=_A'])
  assert.deepEqual(js[2].anchors, [['次', ['中文2']]])
  assert.deepEqual(requests, [])
}
