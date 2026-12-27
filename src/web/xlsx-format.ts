// XLS 与 XLSX 共用的默认索引颜色。工作簿内的自定义调色板优先。
export const palette = (
  '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF '.repeat(2) +
  '800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF ' +
  '000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 ' +
  '3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'
).split(' ')

// 常见的内置格式。工作簿自定义的格式码优先于同编号的内置格式。
const builtin: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '$#,##0',
  6: '$#,##0',
  7: '$#,##0.00',
  8: '$#,##0.00',
  9: '0%',
  10: '0.00%',
  11: '0.00E+00',
  14: 'm/d/yy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm AM/PM',
  19: 'h:mm:ss AM/PM',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yy h:mm',
  27: 'yyyy/m/d',
  28: 'yyyy年m月d日',
  29: 'yyyy年m月d日',
  30: 'm/d/yy',
  31: 'yyyy年m月d日',
  32: 'h时mm分',
  33: 'h时mm分ss秒',
  34: 'yyyy年m月',
  35: 'm月d日',
  36: 'yyyy/m/d',
  37: '#,##0;(#,##0)',
  38: '#,##0;(#,##0)',
  39: '#,##0.00;(#,##0.00)',
  40: '#,##0.00;(#,##0.00)',
  41: '#,##0',
  42: '$#,##0',
  43: '#,##0.00',
  44: '$#,##0.00',
  45: 'mm:ss',
  46: '[h]:mm:ss',
  47: 'mm:ss.0',
  48: '0.0E+0',
  50: 'yyyy/m/d',
  51: 'yyyy年m月d日',
  52: 'yyyy年m月',
  53: 'm月d日',
  54: 'yyyy年m月',
  55: 'yyyy年m月',
  56: 'm月d日',
  57: 'yyyy年m月',
  58: 'm月d日',
}
const monthNames =
  'January February March April May June July August September October November December'.split(' ')
const dayNames = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ')
const pad = (value: number | string, digits: number) => String(value).padStart(digits, '0')

function dateText(value: number, format: string, date1904: boolean) {
  if (value < 0 || value > 2958466) {
    return String(value)
  }
  const days = Math.floor(value)
  const millis = Math.round((value - days) * 86400000)
  // Excel 的 1900 日期系统把序号 60 当成虚构的 2 月 29 日，此后需扣去一天。
  // 用 UTC 拆分日期和时间，避免本地时区及夏令时改变显示值。
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31)
  const date = new Date(epoch + (days - (!date1904 && days >= 60 ? 1 : 0)) * 86400000 + millis)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + 1
  const day = !date1904 && days === 60 ? 29 : date.getUTCDate()
  const hour = date.getUTCHours()
  const minute = date.getUTCMinutes()
  const second = date.getUTCSeconds()
  const twelve = /AM\/PM/i.test(format)
  let previous = ''
  return format.replace(
    /"[^"]*"|\\.|AM\/PM|\[[hms]\]|y+|m+|d+|h+|s+|\.0+/gi,
    (token, index: number) => {
      if (token.startsWith('"')) {
        return token.slice(1, -1)
      }
      if (token.startsWith('\\')) {
        return token.slice(1)
      }
      const len = token.length
      const key = token.charAt(0).toLowerCase()
      const last = previous
      previous = key === '[' ? token.charAt(1).toLowerCase() : key
      if (key === '[') {
        const units = previous === 'h' ? 24 : previous === 'm' ? 1440 : 86400
        return String(Math.floor(value * units + 1e-8))
      }
      if (key === 'y') {
        return len <= 2 ? pad(year % 100, 2) : String(year)
      }
      if (key === 'd') {
        if (len <= 2) {
          return pad(day, len)
        }
        const name = dayNames[date.getUTCDay()] ?? String(day)
        return len === 3 ? name.slice(0, 3) : name
      }
      if (key === 'h') {
        return pad(twelve ? hour % 12 || 12 : hour, len)
      }
      if (key === 'm') {
        // m 跟在小时后或出现在 :ss 前时表示分钟，其余情况表示月份。
        const isMinute = last === 'h' || /^\s*:\s*s/i.test(format.slice(index + len))
        if (isMinute || len < 3) {
          return pad(isMinute ? minute : month, len)
        }
        const name = monthNames[month - 1] ?? String(month)
        return len === 3 ? name.slice(0, 3) : len === 5 ? name.charAt(0) : name
      }
      if (key === 's') {
        return pad(second, len)
      }
      if (key === '.') {
        return '.' + pad(date.getUTCMilliseconds(), 3).slice(0, len - 1)
      }
      return hour < 12 ? 'AM' : 'PM'
    },
  )
}

function unquote(literal: string) {
  return literal.replace(
    /"([^"]*)"|\\(.)/g,
    (_, text?: string, escaped?: string) => text ?? escaped ?? '',
  )
}

export function formatNumber(
  raw: string,
  id: number,
  custom: Map<number, string>,
  date1904: boolean,
) {
  const code = custom.get(id) ?? builtin[id]
  const value = Number(raw)
  if (!code || !Number.isFinite(value) || !raw.trim()) {
    return raw
  }
  // 只在字段之间分段。引号、转义字符和货币标记内的字母、百分号与数字均为字面量。
  const sections = ['']
  for (const [token] of code.matchAll(/"[^"]*"|\\.|\[[^\]]*\]|[_*].|./g)) {
    if (token === ';') {
      sections.push('')
    } else if (token.startsWith('[$')) {
      const symbol = token.slice(2, -1).split('-')[0]
      if (symbol) {
        sections[sections.length - 1] += '"' + symbol.replaceAll('"', '') + '"'
      }
    } else if (!/^[_*]/.test(token) && (!token.startsWith('[') || /^\[[hms]\]$/i.test(token))) {
      sections[sections.length - 1] += token
    }
  }
  const section = value < 0 && sections.length > 1 ? 1 : value === 0 && sections.length > 2 ? 2 : 0
  const format = sections[section]
  if (!format) {
    return ''
  }
  if (/^[Gg]eneral$|^@$/i.test(format)) {
    return raw
  }
  const fields = format.replace(/"[^"]*"|\\./g, literal => ' '.repeat(literal.length))
  if (/[ymdhs]/i.test(fields)) {
    return dateText(value, format, date1904)
  }
  const match = /[#,0]+(?:\.[#0]+)?(?:E[+-]0+)?/i.exec(fields)
  if (!match) {
    return format.includes('"') ? unquote(format) : raw
  }
  const prefix = unquote(format.slice(0, match.index))
  const suffix = unquote(format.slice(match.index + match[0].length))
  const [pattern = '', exp] = match[0].split(/E[+-]/i)
  const [whole = '', fraction = ''] = pattern.split('.')
  const number = Math.abs(value) * (/%/.test(fields) ? 100 : 1)
  const sign = value < 0 && section === 0 ? '-' : ''
  const decimals = Math.min(20, fraction.length)
  let text
  if (exp) {
    const [mantissa, exponent = '0'] = number.toExponential(decimals).split('e')
    text = mantissa + 'E' + (+exponent < 0 ? '-' : '+') + pad(Math.abs(+exponent), exp.length)
  } else {
    let [integer = '', digits = ''] = number.toFixed(decimals).split('.')
    integer = pad(integer, whole.replace(/[^0]/g, '').length)
    if (whole.includes(',')) {
      integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }
    const required = fraction.lastIndexOf('0') + 1
    while (digits.length > required && digits.endsWith('0')) {
      digits = digits.slice(0, -1)
    }
    text = integer + (digits ? '.' + digits : '')
  }
  return sign + prefix + text + suffix
}
