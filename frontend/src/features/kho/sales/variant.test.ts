import { describe, expect, it } from 'vitest'
import type { Sku } from './calc'
import { axesOf, combos, pickSku, valueAt } from './variant'

const S = (...n: string[]) => n.map((name, i) => ({ id: i + 1, name }) as Sku)
describe('biến thể', () => {
  it('tách thuộc tính theo tên biến thể', () => {
    expect(axesOf({ attrs: ['Màu', 'Quy cách'], skus: S('Trắng, 1 kg', 'Trắng, 5 kg', 'Đen, 1 kg') })).toEqual([{ name: 'Màu', values: ['Trắng', 'Đen'] }, { name: 'Quy cách', values: ['1 kg', '5 kg'] }])
    expect(axesOf({ attrs: [], skus: S('Trắng, M', 'Đen, M') }).map((a) => a.name)).toEqual(['Màu', 'Cỡ'])
    expect(axesOf({ attrs: ['Màu', 'Cỡ'], skus: S('Trắng, M', 'Đen') })).toEqual([{ name: 'Loại', values: ['Trắng, M', 'Đen'] }]) // tên lệch nhau: vẫn chọn được
    expect(axesOf({ attrs: [], skus: S('') })).toEqual([])
  })
  it('đổi một thuộc tính giữ thuộc tính kia, không có thì lấy cái gần nhất', () => {
    const skus = S('Trắng, M', 'Trắng, L', 'Đen, L'), ax = axesOf({ attrs: [], skus })
    expect(pickSku(ax, skus, skus[1], 0, 'Đen').name).toBe('Đen, L')
    expect(pickSku(ax, skus, skus[0], 0, 'Đen').name).toBe('Đen, L')
    expect(valueAt(ax, skus[2], 1)).toBe('L')
  })
  it('sinh tổ hợp', () => { expect(combos([['A', 'B'], [], ['1', '2']])).toEqual(['A, 1', 'A, 2', 'B, 1', 'B, 2']); expect(combos([[], []])).toEqual([]) })
})
