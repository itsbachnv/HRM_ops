import { describe, expect, it } from 'vitest'
import { hintsOf, spotsOf } from './find'
import { bandOf, cartons, dims, frameOf, palletH, slotOf } from './rack3d'
import type { Lot, Unit } from './wh'

const U = (id: number, kind: string, code: string, parent_id: number | null = 1, o = {}) => ({ id, kind, code, name: code, parent_id, lots: 0, ...o }) as Unit
const L = (lot_id: number, item_id: number, code: string, name: string, lot_no: string, unit_id: number, unit_code: string, serials: string[] = []) => ({ lot_id, item_id, code, name, lot_no, unit_id, unit_code, slot_no: 1, total: 5, unit: 'cái', serials }) as unknown as Lot
const units = [U(1, 'ROOT', 'K', null), U(2, 'RACK', 'A01'), U(3, 'CELL', 'A01-01-1', 2), U(4, 'CELL', 'A01-01-2', 2), U(5, 'AREA', 'NHAN', 1, { name: 'Khu nhận hàng' })]
const lots = [L(1, 10, 'PP-DEN', 'Hạt nhựa đen', 'BM-1', 3, 'A01-01-1'), L(2, 10, 'PP-DEN', 'Hạt nhựa đen', 'BM-2', 4, 'A01-01-2'), L(3, 11, 'MOTOR', 'Động cơ', '', 5, 'NHAN', ['SN-77', 'SN-78'])]
const find = (kw: string) => spotsOf({ t: 'word', kw }, units, lots).map((s) => s.key)

describe('tìm trên sơ đồ', () => {
  it('tìm hàng không dấu, giữ thứ tự nên lấy', () => expect(find('hat nhua')).toEqual(['l1', 'l2']))
  it('khớp đúng số lô, serial thì chỉ ra chỗ đó', () => { expect(find('bm-2')).toEqual(['l2']); expect(find('sn-77')).toEqual(['l3']) })
  it('gõ mã kệ ra cả kệ, gõ mã ô ra đúng ô', () => { expect(find('a01')).toEqual(['u2']); expect(find('A01-01-2')).toEqual(['u4']); expect(find('khu nhan')).toEqual(['u5']) })
  it('không thấy thì trống', () => { expect(find('xyz')).toEqual([]); expect(find('  ')).toEqual([]) })
  it('gợi ý gộp theo mặt hàng', () => {
    expect(hintsOf('pp', units, lots)).toMatchObject([{ tag: 'Hàng', label: 'PP-DEN', sub: 'Hạt nhựa đen · 2 chỗ' }])
    expect(hintsOf('bm', units, lots).map((h) => h.label)).toEqual(['BM-1', 'BM-2'])
    expect(hintsOf('sn', units, lots).map((h) => h.tag)).toEqual(['Serial', 'Serial'])
  })
})

const rack = (rack_kind: string, o = {}) => ({ rack_kind, sections: 3, section_w: 2.7, depth: 1.1, levels: 4, rack_h: 6, per_level: 2, deep: 1, ...o })
describe('kệ 3D', () => {
  it('kệ pallet: 8 trụ, hai xà mỗi tầng, không có xà nóc', () => { const f = frameOf(rack('PALLET')); expect(f.filter((p) => p.s === 'post')).toHaveLength(8); expect(f.filter((p) => p.s === 'beam')).toHaveLength(6); expect(Math.max(...f.filter((p) => p.s === 'beam').map((p) => p.y))).toBe(4.5) })
  it('kệ trung tải có mâm kín, sàn xếp chồng không có khung', () => { expect(frameOf(rack('SHELF')).filter((p) => p.lt === 1.1)).toHaveLength(3); expect(frameOf(rack('FLOOR'))).toEqual([]) })
  it('kệ tay đỡ: cột cách nhau tối đa 3 m', () => { const a = [...new Set(frameOf(rack('CANTILEVER', { section_w: 5 })).filter((p) => p.s === 'post').map((p) => p.a))]; expect(a).toHaveLength(7) })
  it('mọi khối nằm trong kệ', () => { for (const k of ['PALLET', 'SHELF', 'CASSETTE', 'CANTILEVER']) for (const p of frameOf(rack(k, { deep: 2 }))) { const { W, D, H } = dims(rack(k)); expect(p.a - p.la / 2).toBeGreaterThanOrEqual(-0.051); expect(p.a + p.la / 2).toBeLessThanOrEqual(W + 0.051); expect(p.t - p.lt / 2).toBeGreaterThanOrEqual(-1e-6); expect(p.t + p.lt / 2).toBeLessThanOrEqual(D + 1e-6); expect(p.y + p.h / 2).toBeLessThanOrEqual(H + 1e-6) } })
  it('hàng nằm lọt giữa hai tầng', () => { const r = rack('PALLET'), s = slotOf(r, 1, 1, 2); expect(s.base).toBeGreaterThan(1.5); expect(s.base + s.room).toBeLessThan(3); expect(s.a).toBeGreaterThan(4.05); expect(palletH(r, s.room)).toBeGreaterThan(0) })
  it('màu theo nấc đầy', () => expect([null, 10, 30, 60, 80, 95, 120].map(bandOf)).toEqual(['#d5d9e2', '#e1e8fd', '#c3d3fc', '#9db5f8', '#6f8fef', '#fad08a', '#f6b9ae']))
  it('xếp thùng, xoay cho vừa, ép lại khi quá cao', () => {
    const c = cartons(1.2, 1, 1, 10, { l: 0.5, w: 0.4, h: 0.4 })!
    expect(c).toHaveLength(10); expect(Math.max(...c.map((x) => x.y + x.h / 2))).toBeLessThanOrEqual(1)
    expect(cartons(1, 1, 1, 4, { l: 2, w: 1, h: 1 })).toBeNull(); expect(cartons(1, 1, 1, 999, { l: 0.1, w: 0.1, h: 0.1 })).toBeNull()
  })
})

it('hàng của một phiếu: đúng số cần lấy, xếp theo đường đi', () => {
  const lot = (lot_id: number, unit_code: string) => ({ lot_id, unit_id: lot_id, unit_code, slot_no: null, code: 'A', lot_no: '', unit: 'kg', total: 100, serials: [] }) as any
  const r = spotsOf({ t: 'lots', ids: [1, 2], name: 'GI', take: { 1: 5, 2: 7 } }, [], [lot(1, 'A10-01'), lot(2, 'A2-01'), lot(3, 'A1-01')])
  expect(r.map((s) => [s.label, s.sub])).toEqual([['A2-01', 'A · 7 kg'], ['A10-01', 'A · 5 kg']])
})
