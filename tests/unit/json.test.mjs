import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaults, parseJson, restrictLimits } from '@open-doc-preview/core'

const parse = (data, options) => parseJson(Buffer.from(data), restrictLimits(defaults, options))

test('JSON 保留原文、重名键、顺序、精度、指数和字符串转义', () => {
  const text =
    ' \r\n{"2" : 900719925474099312345, "1":-0,"2":1.2300E+500,\t"名称": "🌉\\u6865\\n\\"/\\\\,{}", "其他":[{},[],true,false,null]}\r\n'
  const result = parse('\ufeff' + text)
  assert.equal(result.text, text)
  assert.deepEqual(result.warnings, [])
  assert.equal(
    result.formatted,
    [
      '{',
      '  "2": 900719925474099312345,',
      '  "1": -0,',
      '  "2": 1.2300E+500,',
      '  "名称": "🌉\\u6865\\n\\"/\\\\,{}",',
      '  "其他": [',
      '    {},',
      '    [],',
      '    true,',
      '    false,',
      '    null',
      '  ]',
      '}',
    ].join('\n'),
  )
  for (const scalar of ['"\\t\\r\\f\\b\\/"', '0', '-7.99e-12', 'true', 'null', 'false']) {
    assert.equal(parse(' \r\n' + scalar + '\t').formatted, scalar)
  }
})

test('JSON 拒绝非法字节、空输入、错误结构、无效转义和数字，报错不回显原文', () => {
  for (const invalid of [
    [255, 254, 48, 0],
    [34, 128, 34],
    '',
    ' ',
    '[] {}',
    '{} /* ... */',
    '{"私密字段":}',
    '{abc:1}',
    '{"x":1,}',
    '{"x" 0}',
    '[[1,]',
    '[1,]',
    '[1 2]',
    '[1}',
    '[,]',
    '\u00a0true',
    '"\\u123"',
    '"\\x22"',
    '"x\n"',
    '"',
    '"\\',
    '01',
    '+1',
    '-.1',
    '1.',
    '1e-',
    'NaN',
    'Infinity',
  ]) {
    assert.throws(
      () => parse(invalid),
      error => {
        assert.equal(error.code, 'INVALID_DOCUMENT')
        assert.doesNotMatch(error.message, /私密字段/)
        return true
      },
    )
  }
})

test('JSON 校验文件大小、字符数、白名单、嵌套深度和格式化后的显示量', () => {
  assert.throws(() => parse('[]', { allowedFormats: ['txt'] }), { code: 'UNSUPPORTED_FORMAT' })
  assert.throws(() => parse('[]', { fileLimitsMiB: { json: 1 / 1048576 } }), {
    code: 'FILE_TOO_LARGE',
  })
  assert.equal(parse('"😀"', { maxCharacters: 4 }).text, '"😀"')
  assert.throws(() => parse('"😀"', { maxCharacters: 3 }), /3 个字符/)
  const wrap = (n, body) => '['.repeat(n) + body + ']'.repeat(n)
  assert.equal(parse(wrap(64, '0')).text, wrap(64, '0'))
  assert.throws(() => parse(wrap(65, '0')), /64 层/)
  const big = wrap(64, '1,'.repeat(10000) + '0')
  const result = parse(big)
  assert.equal(result.text, big)
  assert.equal(result.formatted, undefined)
  assert.match(result.warnings[0], /已显示原文/)
  assert.throws(() => parse(big + '!'), /语法错误/)
})
