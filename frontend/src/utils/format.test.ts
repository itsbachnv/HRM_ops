import { describe, expect, it } from 'vitest'
import { money, unaccent } from './format'

describe('format', () => {
  it('unaccent bỏ dấu tiếng Việt', () => {
    expect(unaccent('Chấm công Đội Bốc Xếp')).toBe('cham cong doi boc xep')
  })
  it('money định dạng VNĐ', () => {
    expect(money(1803700)).toMatch(/1.803.700/)
    expect(money(null)).toBe('')
  })
})

import { fmtNumInput, parseNumVN } from './format'
describe('parseNumVN', () => {
  it('đọc số kiểu VN và kiểu máy', () => {
    const cases: [string, string][] = [['1.234.567', '1234567'], ['8.000.000', '8000000'], ['21,5', '21.5'], ['1.234,5', '1234.5'],
      ['21.0368', '21.0368'], ['105.89', '105.89'], ['1,234.5', '1234.5'], ['300.000', '300000'], ['1,234,567', '1234567'], ['12', '12'], ['-5,5', '-5.5']]
    for (const [a, b] of cases) expect(parseNumVN(a)).toBe(b)
  })
  it('hiển thị lại đúng', () => {
    expect(fmtNumInput(21.0368)).toBe('21,0368')
    expect(fmtNumInput(8000000)).toBe('8.000.000')
    expect(parseNumVN(fmtNumInput(1234567.25))).toBe('1234567.25')
  })
})
