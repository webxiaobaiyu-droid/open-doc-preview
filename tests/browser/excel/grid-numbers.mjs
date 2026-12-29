// 诊断与工作表断言使用同一份样例，函数在浏览器中执行。
export async function gridNumbers() {
  const { zipSync, unzipSync, strToU8, strFromU8 } = await import('/fflate.js')
  const { parseXlsx } = await import('/xlsx.js')
  const { createGrid, findCells } = await import('/grid.js')
  const template = new Uint8Array(await (await fetch('/sheet.xlsx')).arrayBuffer())
  const files = unzipSync(template)
  const styles = 'xl/styles.xml'
  files[styles] = strToU8(
    strFromU8(files[styles]).replace('formatCode="0.000000"', 'formatCode="[$USD-409]#,##0.00"'),
  )
  const header = ['默认列宽', '加宽列', '货币格式']
    .map(
      (text, i) => '<c r="' + 'ABC'[i] + '1" t="inlineStr" s="1"><is><t>' + text + '</t></is></c>',
    )
    .join('')
  const rows = [12345678, -12345678]
    .map((value, i) => {
      const n = i + 2
      return (
        '<row r="' +
        n +
        '"><c r="A' +
        n +
        '"><v>' +
        value +
        '</v></c><c r="B' +
        n +
        '"><v>' +
        value +
        '</v></c>' +
        (i === 0 ? '<c r="C2" s="4"><v>1234.56</v></c>' : '') +
        '</row>'
      )
    })
    .join('')
  files['xl/worksheets/sheet1.xml'] = strToU8(
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><selection activeCell="D5" sqref="D5"/></sheetView></sheetViews>' +
      '<cols><col min="2" max="2" width="16" customWidth="1"/><col min="3" max="3" width="24" customWidth="1"/></cols>' +
      '<sheetData><row r="1">' +
      header +
      '</row>' +
      rows +
      '</sheetData></worksheet>',
  )
  const sheet = parseXlsx(zipSync(files)).sheets[0]
  const container = document.createElement('div')
  container.id = 'audit-grid'
  container.style.cssText = 'position:fixed;top:0;left:0;width:372px;height:80px;z-index:1000'
  document.body.append(container)
  const grid = createGrid(container)
  grid.show(sheet)
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const ctx = container.querySelector('canvas').getContext('2d')
  // 比较第二行与第三行。跳过网格边框，分别检查默认列宽与加宽列。
  const compare = (x, width) => {
    const first = ctx.getImageData(x, 41, width, 18).data
    const second = ctx.getImageData(x, 61, width, 18).data
    return {
      hasInk: first.some((v, i) => i % 4 === 0 && v < 120),
      identical: first.every((v, i) => v === second[i]),
    }
  }
  return {
    values: [sheet.cells.get('1,0').text, sheet.cells.get('2,0').text],
    narrow: compare(29, 62),
    wide: compare(93, 110),
    usd: sheet.cells.get('1,2').text,
    hits: findCells([sheet], '1,234.56').length,
  }
}
