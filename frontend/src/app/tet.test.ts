import { expect, it } from 'vitest'
import { tetLine } from './tet'

it('đếm ngược, chúc Tết, rồi thôi', () => {
  expect(tetLine('2026-12-31T23:30:00')).toBe('Còn 37 ngày đến Tết Đinh Mùi')
  expect(tetLine('2027-02-05T08:00:00')).toBe('Còn 1 ngày đến Tết Đinh Mùi')
  expect(tetLine('2027-02-06T00:10:00')).toBe('Chúc mừng năm mới Đinh Mùi')
  expect(tetLine('2027-02-15T12:00:00')).toBe('Chúc mừng năm mới Đinh Mùi')
  expect(tetLine('2027-02-16T00:00:00')).toBe('')
  expect(tetLine('2027-12-01T00:00:00')).toBe('Còn 56 ngày đến Tết Mậu Thân')
})
