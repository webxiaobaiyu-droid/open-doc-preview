import assert from 'node:assert/strict'

// 三页，页对象编号 3、4、5，目录从对象 7 开始。保留交叉引用表，避免依赖损坏文档回退。
export function bookmarkedPdf(entries, extraCatalog = '') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 6 0 R ' + extraCatalog + ' >>',
    '<< /Type /Pages /Count 3 /Kids [3 0 R 4 0 R 5 0 R] /MediaBox [0 0 600 800] >>',
    ...Array(3).fill('<< /Type /Page /Parent 2 0 R >>'),
    '<< /Type /Outlines /First 7 0 R >>',
    ...entries,
  ]
  let body = '%PDF-1.7\n'
  let xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n'
  for (const [index, object] of objects.entries()) {
    xref += String(body.length).padStart(10, '0') + ' 00000 n \n'
    body += index + 1 + ' 0 obj\n' + object + '\nendobj\n'
  }
  const trailer = 'trailer\n<< /Root 1 0 R /Size ' + (objects.length + 1) + ' >>\n'
  return Buffer.from(body + xref + trailer + 'startxref\n' + body.length + '\n%%EOF\n', 'latin1')
}

export async function checkPdfBookmarks(page) {
  const button = page.locator('#showOutline')
  const list = page.locator('#wordOutline button')
  const selected = page.locator('#wordOutline [aria-current=location]')
  const load = async (name, entries) => {
    await page.setInputFiles('#file', {
      name,
      buffer: bookmarkedPdf(entries),
      mimeType: 'application/pdf',
    })
    await page.waitForFunction(
      name => document.querySelector('#filename').textContent === name,
      name,
    )
  }
  await page.setViewportSize({ width: 1100, height: 520 })
  let requests = 0
  const external = route => {
    requests++
    return route.abort()
  }
  const pattern = 'https://example.invalid/**'
  await page.route(pattern, external)
  try {
    await load('书签.pdf', [
      '<< /Title <feff7b2c4e097ae0> /Dest [5 0 R /Fit] /First 8 0 R /Next 9 0 R >>',
      '<< /Title (First) /A << /S /GoTo /D [3 0 R /XYZ null 72 null] >> /First 7 0 R >>',
      '<< /Title (External) /A << /S /URI /URI (https://example.invalid/) >> /Next 10 0 R >>',
      '<< /Title (Bad) /Dest [100 0 R /Fit] /Next 11 0 R >>',
      '<< /Title (Second) /Dest [4 0 R /FitH 60] /Next 12 0 R >>',
      '<< /Title (Same page) /Dest [4 0 R /Fit] /Next 7 0 R >>',
    ])
    assert.equal(await button.textContent(), '书签')
    await button.click()
    assert.deepEqual(
      await list.evaluateAll(buttons =>
        buttons.map(button => [button.title, button.dataset.level, button.lastChild.textContent]),
      ),
      [
        ['第三章', '1', '3'],
        ['First', '2', '1'],
        ['Second', '1', '2'],
        ['Same page', '1', '2'],
      ],
    )
    assert.equal(await selected.getAttribute('title'), 'First')
    await list.first().click()
    assert.equal(await page.inputValue('#page'), '3')
    assert.equal(await selected.getAttribute('title'), '第三章')
    await list.first().press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await page.inputValue('#page'), '1')
    await list.last().click()
    assert.equal(await page.inputValue('#page'), '2')
    assert.equal(await selected.getAttribute('title'), 'Same page')
    await page.click('#showThumbs')
    await page.click('#next')
    await button.click()
    assert.equal(await selected.getAttribute('title'), '第三章')
    assert.equal(requests, 0)
    await load(
      '长目录.pdf',
      Array.from(
        { length: 61 },
        (_, i) =>
          '<< /Title (Section ' +
          i +
          ') /Dest [' +
          (i === 60 ? 5 : 3) +
          ' 0 R /Fit] /Next ' +
          (i + 8) +
          ' 0 R >>',
      ),
    )
    await button.click()
    assert.equal(await list.count(), 60)
    await list.last().press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await list.count(), 1)
    assert.equal(await selected.getAttribute('title'), 'Section 60')
    assert.equal(await page.inputValue('#page'), '3')
    await page.click('#prev')
    assert.equal(await selected.getAttribute('title'), 'Section 0')
    await load('无目录.pdf', ['<< /Title (invalid) /Dest [2 0 R /Fit] >>'])
    assert.equal(await button.isVisible(), false)
    assert.equal(await list.count(), 0)
    assert.equal(await button.textContent(), '大纲')
    assert.equal(await page.isVisible('#thumbs'), true)
  } finally {
    await page.unroute(pattern, external)
  }
}
