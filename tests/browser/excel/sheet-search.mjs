import assert from 'node:assert/strict'
import { strToU8, zipSync } from 'fflate'
import { xlsSample } from '../../../fixtures/excel/xls.mjs'
import { mime } from '../../helpers/server.mjs'

// 故意打乱单元格的物理顺序。覆盖同格多次出现、冻结行列、合并区内的冗余值和隐藏项。
export function sample() {
  const cell = (ref, text = '河岸') =>
    '<c r="' + ref + '" t="inlineStr"><is><t>' + text + '</t></is></c>'
  const worksheet = cells =>
    strToU8('<worksheet><sheetData><row>' + cells + '</row></sheetData></worksheet>')
  return Buffer.from(
    zipSync({
      'xl/workbook.xml': strToU8(
        '<workbook><sheets><sheet name="东岸"/><sheet name="内部" state="veryHidden"/><sheet name="西岸"/></sheets></workbook>',
      ),
      'xl/worksheets/sheet1.xml': strToU8(
        '<worksheet><sheetViews><sheetView><pane xSplit="1" ySplit="1" state="frozen"/></sheetView></sheetViews>' +
          '<cols><col min="3" max="3" hidden="1"/></cols><sheetData>' +
          '<row r="99">' +
          cell('AB99') +
          cell('Z99', '河岸 River 河岸') +
          '</row>' +
          '<row r="1">' +
          cell('C1') +
          cell('B1') +
          cell('A1', '河岸 River') +
          '</row>' +
          '<row r="2" hidden="1">' +
          cell('B2') +
          '</row>' +
          '<row r="3"><c r="B3" s="1"><f>SUM(A1:B2)</f><v>0.5</v></c><c r="D3" s="2"><v>45658</v></c></row>' +
          '</sheetData><mergeCells><mergeCell ref="Z99:AB100"/></mergeCells></worksheet>',
      ),
      'xl/styles.xml': strToU8(
        '<styleSheet><numFmts><numFmt numFmtId="170" formatCode="[$USD-409]#,##0.00"/></numFmts><cellXfs><xf/><xf numFmtId="9"/><xf numFmtId="14"/><xf numFmtId="170"/></cellXfs></styleSheet>',
      ),
      'xl/worksheets/sheet2.xml': worksheet(cell('A1')),
      'xl/worksheets/sheet3.xml': worksheet(
        cell('D1') + cell('A4', 'İA+B') + '<c r="C2" s="3"><v>1234.56</v></c>',
      ),
    }),
  )
}

// 当前匹配项是橙框，普通选区是绿框。直接检查网格画布，防止只有状态栏发生变化。
async function bounds(canvas) {
  return canvas.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const { width, height } = el
    const data = el.getContext('2d').getImageData(0, 0, width, height).data
    let left = width
    let right = -1
    let top = height
    let bottom = -1
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 217 && data[i + 1] === 107 && data[i + 2] === 0) {
        const x = (i / 4) % width
        const y = Math.floor(i / 4 / width)
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
    }
    return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 }
  })
}

export async function checkSheetSearch(page) {
  const upload = (name, buffer) =>
    page.setInputFiles('#file', { name, buffer, mimeType: mime[name.slice(name.lastIndexOf('.'))] })
  await upload('双岸.xlsx', sample())
  await page.locator('#filename').filter({ hasText: '双岸.xlsx' }).waitFor()
  const canvas = page.locator('#grid canvas')
  const query = page.locator('#query')
  const match = async (address, count) => {
    assert.equal(await page.textContent('#matchCount'), count)
    assert.equal(await page.textContent('#matchAddress'), address)
    if (address) {
      const [sheet, cell] = address.split('!')
      assert.equal(await page.textContent('#sheetTabs [aria-selected="true"]'), sheet)
      assert.ok((await canvas.getAttribute('aria-label')).startsWith(sheet + ' ' + cell + ' '))
      assert.ok((await page.textContent('#searchNotice')).includes(cell))
    }
  }
  await page.keyboard.press('Control+f')
  await query.fill('河岸')
  await match('东岸!A1', '1 / 4')
  await query.press('Enter')
  await match('东岸!B1', '2 / 4')
  await query.press('Enter')
  await match('东岸!Z99', '3 / 4')
  const merged = await bounds(canvas)
  assert.ok(
    merged.left > 640 && merged.top > 300 && merged.width >= 191 && merged.height >= 39,
    JSON.stringify(merged),
  )
  await page.click('#zoomIn')
  const enlarged = await bounds(canvas)
  assert.ok(enlarged.width > merged.width + 16 && enlarged.height > merged.height)
  await page.click('#nextMatch')
  await match('西岸!D1', '4 / 4')
  await page.click('#nextMatch')
  await match('东岸!A1', '1 / 4')
  assert.equal(await page.textContent('#zoom'), '110%')
  const frozen = await bounds(canvas)
  assert.ok(frozen.left < 40 && frozen.top < 24)
  await query.press('Shift+Enter')
  await match('西岸!D1', '4 / 4')
  await page.click('#prevMatch')
  await match('东岸!Z99', '3 / 4')
  await query.fill('riVEr')
  await match('东岸!A1', '1 / 2')
  await query.fill('SUM')
  await match('', '0 / 0')
  assert.ok(await page.isDisabled('#nextMatch'))
  assert.equal(await bounds(canvas), null)
  await query.fill('1/1/25')
  await match('东岸!D3', '1 / 1')
  await query.fill('1,234.56')
  await match('西岸!C2', '1 / 1')
  await query.fill('a+b')
  await match('西岸!A4', '1 / 1')
  await page.click('#toggleResults')
  assert.equal(await page.textContent('#resultItems mark'), 'A+B')
  await page.click('#toggleResults')
  await query.fill('50%')
  await match('东岸!B3', '1 / 1')
  await upload('损坏.xlsx', Buffer.from('bad'))
  await page.locator('#error').waitFor()
  await match('东岸!B3', '1 / 1')
  assert.ok(await bounds(canvas))
  await upload('客流.xls', xlsSample())
  await page.locator('#filename').filter({ hasText: '客流.xls' }).waitFor()
  assert.equal(await query.inputValue(), '')
  assert.ok(await query.isHidden())
  assert.equal(await bounds(canvas), null)
  await page.keyboard.press('Meta+f')
  await query.fill('隐藏样本')
  await match('', '0 / 0')
  await query.fill('2026-05-02')
  await match('客流记录!A7', '1 / 4')
  await query.fill('8,482')
  await match('客流记录!E11', '1 / 1')
  await query.fill('白鹭桥')
  await match('客流记录!B3', '1 / 3')
  await query.press('Shift+Enter')
  await match('点位说明!A3', '3 / 3')
  assert.ok(await bounds(canvas))

  // 第二个实例有自己的工作簿、查询与选区。
  await page.evaluate(() => {
    const frame = document.createElement('iframe')
    frame.src = '/?demo=xls'
    frame.style.cssText = 'position:fixed;left:0;top:0;width:390px;height:640px'
    document.body.append(frame)
  })
  const other = page.frameLocator('iframe')
  await other.locator('#grid canvas').waitFor()
  await other.locator('#toolsToggle').click()
  await other.locator('#find').click()
  await other.locator('#query').fill('8,482')
  assert.equal(await other.locator('#matchAddress').textContent(), '客流记录!E11')
  await match('点位说明!A3', '3 / 3')
  await query.press('Escape')
  assert.ok(await query.isHidden())
  assert.equal(await bounds(canvas), null)
  assert.equal(await other.locator('#query').inputValue(), '8,482')
  await page.locator('iframe').evaluate(frame => frame.remove())
}
