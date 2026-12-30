import assert from 'node:assert/strict'
import { strToU8 } from 'fflate'
import { docxSample, word } from '../../helpers/docx-sample.mjs'
import { mime } from '../../helpers/server.mjs'

const level = n => '<w:outlineLvl w:val="' + n + '"/>'
const style = id => '<w:pStyle w:val="' + id + '"/>'
const p = (text, props = '') =>
  '<w:p><w:pPr>' + props + '</w:pPr><w:r><w:t>' + text + '</w:t></w:r></w:p>'

function styled() {
  const styles =
    '<w:styles xmlns:w="' +
    word +
    '">' +
    '<w:style w:type="paragraph" w:styleId="A"><w:name w:val="heading 1"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="B"><w:pPr>' +
    level(2) +
    '</w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="C"><w:basedOn w:val="B"/></w:style>' +
    '</w:styles>'
  const body =
    p('第一章', style('A')) +
    p('普通段落', style('A') + level(9)) +
    p('错误级别', level(10)) +
    p('空属性', level('')) +
    p('  ', level(1)) +
    '<w:tbl><w:tr><w:tc>' +
    p('表内文字', level(0)) +
    '</w:tc></w:tr></w:tbl>' +
    p('同名', style('C')) +
    p('正文').repeat(4) +
    p('</w:t><w:br w:type="page"/><w:t>下一</w:t></w:r><w:r><w:t>章', style('Heading2')) +
    p('正文').repeat(12) +
    p('同名', style('C') + level(8)) +
    p('跨</w:t><w:br/><w:t>行 &lt;标题&gt;', style('标题 4')) +
    p('末段').repeat(5)
  return docxSample(body, { 'word/styles.xml': strToU8(styles) })
}

export async function checkWordOutline(page) {
  const list = page.locator('#wordOutline button')
  const selected = page.locator('#wordOutline [aria-current=location]')
  const area = page.locator('#workspace')
  const scroll = () => area.evaluate(el => [el.scrollLeft, el.scrollTop])
  const load = async (name, buffer) => {
    await page.setInputFiles('#file', { name, buffer, mimeType: mime['.docx'] })
    await page.waitForFunction(
      name => document.querySelector('#filename').textContent === name,
      name,
    )
  }
  await page.setViewportSize({ width: 1100, height: 520 })
  assert.equal(await page.getAttribute('#showThumbs', 'aria-pressed'), 'true')
  assert.equal(await list.count(), 0)
  await page.click('#showOutline')
  assert.equal(await list.count(), 9)
  await page.click('#next')
  assert.equal(await selected.getAttribute('title'), '午后，穿过梧桐街')
  await list.nth(4).press('Enter')
  assert.equal(await selected.getAttribute('title'), '旧书店的地图')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'workspace')
  await page.click('#wordBack')
  assert.equal(await selected.getAttribute('title'), '午后，穿过梧桐街')
  await area.evaluate(el => el.scrollTo(0, el.scrollHeight))
  await selected.filter({ hasText: '灯亮的时候' }).waitFor()
  await page.click('#showThumbs')
  assert.equal(await page.textContent('#thumbs [aria-current=page]'), '3')
  await page.setInputFiles('#file', 'fixtures/word/patrol.doc')
  await page.locator('#filename', { hasText: 'patrol.doc' }).waitFor()
  await page.click('#showOutline')
  assert.deepEqual(await list.locator('span').allTextContents(), [
    '滨河步道巡查记录',
    '旧码头与轮渡站',
  ])
  await list.first().press('ArrowDown')
  await page.keyboard.press('Enter')
  assert.equal(await page.inputValue('#page'), '2')

  // 单页模式和放大时仍需准确定位到段落；重名、换行和跨样式标题各占一项。
  await page.goto(new URL('/?continuous=false&zoom=200', page.url()).href)
  await page.waitForSelector('#paper')
  await load('分级.docx', styled())
  await page.click('#showOutline')
  assert.deepEqual(
    await list.evaluateAll(items =>
      items.map(el => [el.title, el.dataset.level, el.lastChild.textContent]),
    ),
    [
      ['第一章', '1', '1'],
      ['同名', '3', '1'],
      ['下一章', '2', '2'],
      ['同名', '9', '2'],
      ['跨 行 <标题>', '4', '2'],
    ],
  )
  await area.evaluate(el => el.scrollTo(50, 70))
  const before = await scroll()
  await list.nth(3).click()
  assert.equal(await page.inputValue('#page'), '2')
  assert.equal(await selected.getAttribute('data-level'), '9')
  assert.ok(
    await page.locator('.wordRow span', { hasText: '同名' }).evaluate(el => {
      const box = el.getBoundingClientRect()
      const viewport = document.querySelector('#workspace').getBoundingClientRect()
      return (
        box.top >= viewport.top &&
        box.bottom < viewport.bottom &&
        box.left >= viewport.left &&
        box.left < viewport.right
      )
    }),
  )
  await page.click('#wordBack')
  assert.deepEqual(await scroll(), before)
  await page.setInputFiles('#file', {
    name: 'bad.docx',
    mimeType: mime['.docx'],
    buffer: Buffer.from('bad'),
  })
  await page.locator('#error').waitFor()
  assert.equal(await list.count(), 5)

  const sections = Array.from({ length: 123 }, (_, i) =>
    p('章节 ' + (i + 1), level(0) + (i ? '<w:pageBreakBefore/>' : '')),
  )
  await load('长文.docx', docxSample(sections.join('')))
  await page.click('#showOutline')
  assert.equal(await list.count(), 60)
  await list.last().press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.title), '章节 61')
  await page.click('#nextHeadings')
  assert.equal(await page.textContent('#headingCount'), '121 – 123 / 123')
  await list.last().press('Enter')
  assert.equal(await page.inputValue('#page'), '123')
  assert.equal(await page.locator('#wordPages canvas').count(), 1)
  await page.click('#wordBack')
  assert.equal(await selected.getAttribute('title'), '章节 1')
  await page.click('#find')
  await page.fill('#query', '章节 82')
  await page.click('#toggleResults')
  assert.ok(await page.isHidden('aside'))
  await page.click('#sidebar')
  assert.equal(await selected.getAttribute('title'), '章节 82')
  await page.click('#closeFind')
  await page.setViewportSize({ width: 360, height: 700 })
  await page.locator('aside').waitFor({ state: 'hidden' })
  await page.click('#toolsToggle')
  await page.click('#sidebar')
  await list.nth(4).click()
  assert.equal(await page.inputValue('#page'), '65')
  assert.equal(await page.getAttribute('#sidebar', 'aria-expanded'), 'false')
  await page.click('#toolsToggle')
  await page.click('#sidebar')
  assert.equal(await selected.getAttribute('title'), '章节 65')
  await load('无标题.docx', docxSample(p('正文')))
  await page.click('#toolsToggle')
  await page.click('#sidebar')
  assert.ok(await page.isHidden('#wordNav'))
  assert.ok(await page.isVisible('#thumbs'))
  assert.equal(await list.count(), 0)
  assert.ok(await page.isHidden('#wordBack'))
}
