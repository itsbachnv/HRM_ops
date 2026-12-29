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

import { fmtNumInput, parseNumVN, typedNumVN } from './format'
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

describe('typedNumVN: gõ từng phím, ô tự chấm hàng nghìn', () => {
  // Giống ô thật: giá trị đổi thì hiện lại theo định dạng, không đổi thì giữ chữ đang gõ. "<" là phím xóa.
  const type = (keys: string, money = false) => {
    let shown = '', val = ''
    for (const k of keys) {
      const next = k === '<' ? shown.slice(0, -1) : shown + k
      const v = typedNumVN(shown, next, money)
      shown = next
      if (v !== '' && Number(v) !== Number(val || NaN)) shown = fmtNumInput(String(Number(v)))
      val = v
    }
    return Number(val)
  }
  it('số lớn, xóa bớt, phần lẻ, tự gõ dấu chấm', () => {
    for (const m of [true, false]) {
      expect(type('2500000', m)).toBe(2500000)
      expect(type('20000', m)).toBe(20000)
      expect(type('25000<', m)).toBe(2500)
      expect(type('2500000<<<', m)).toBe(2500)
      expect(type('1500,25', m)).toBe(1500.25)
      expect(type('21,5', m)).toBe(21.5)
      expect(type('12345678901', m)).toBe(12345678901)
    }
    expect(type('2.500.000', true)).toBe(2500000)
    expect(type('21.5')).toBe(21.5)
    expect(type('1500.5')).toBe(1500.5)
  })
  it('dán cả số', () => {
    expect(typedNumVN('2.000', '21.5')).toBe('21.5')
    expect(typedNumVN('', '8.000.000', true)).toBe('8000000')
    expect(typedNumVN('2.000', '300000', true)).toBe('300000')
  })
})
