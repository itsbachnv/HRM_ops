import { describe, expect, it } from 'vitest'
import type { Feature } from '../app/auth'
import { pickTabs } from './pickTabs'

const f = (...codes: string[]) => codes.map((code) => ({ code, name: code, screen_type: 'CUSTOM' }) as Feature)
const codes = (x: Feature[]) => x.map((v) => v.code)

describe('thanh dưới trên điện thoại', () => {
  it('giữ thứ tự cài đặt, tối đa 4 màn', () => {
    expect(codes(pickTabs(['1301', '2101', '1101', '1303', '1501'], f('1101', '1301', '1303', '1501', '2101')))).toEqual(['1301', '2101', '1101', '1303'])
  })
  it('thiếu quyền màn nào thì màn sau thay vào', () => {
    expect(codes(pickTabs(['1501', '2101', '1201', '1101', '1303', '1301'], f('1101', '1301', '1303', '2101')))).toEqual(['2101', '1101', '1303', '1301'])
  })
  it('chưa cài đặt thì theo mặc định', () => {
    expect(codes(pickTabs(undefined, f('1101', '1201', '1303', '2101')))).toEqual(['2101', '1303', '1101'])
  })
})
