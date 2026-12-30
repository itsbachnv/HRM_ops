import { describe, expect, it } from 'vitest'
import { aislesOf, arrange, badOf, blockedOf, drawRack, drop, nextCode, rectOf, stateOf, type Drawing } from './map'
import type { Unit } from './wh'

const rack = (id: number, o: Partial<Unit> = {}) => ({ id, kind: 'RACK', code: `R0${id}`, sections: 4, section_w: 2.7, depth: 1.1, ...o }) as Unit
const area = (id: number, o: Partial<Unit> = {}) => ({ id, kind: 'AREA', code: `K${id}`, ...o }) as Unit
const by = (us: Unit[]) => new Map(us.map((u) => [u.id, u]))
const D = (places: Drawing['places']): Drawing => ({ places, zones: [] })

describe('sơ đồ kho', () => {
  it('kệ đúng cỡ thật và xoay được', () => {
    expect(rectOf(rack(1), { id: 1, x: 1, y: 2 })).toEqual({ x: 1, y: 2, w: 10.8, h: 1.1 })
    expect(rectOf(rack(1, { depth: 1.12 }), { id: 1, x: 0, y: 0, r: true })).toEqual({ x: 0, y: 0, w: 1.2, h: 10.8 })
  })
  it('tự xếp không đè nhau, giữ chỗ đã đặt', () => {
    const us = [...Array.from({ length: 30 }, (_, i) => rack(i + 1)), area(40), area(41, { length: 12, width: 8 })]
    const d = arrange(us, D([{ id: 5, x: 20, y: 7 }]))
    expect(d.places).toHaveLength(32)
    expect(d.places.find((p) => p.id === 5)).toEqual({ id: 5, x: 20, y: 7 })
    expect(badOf(d, by(us)).size).toBe(0)
    expect(d.places.find((p) => p.id === 41)).toMatchObject({ w: 12, h: 8 })
  })
  it('báo kệ đè nhau, ra ngoài khung', () => {
    const us = [rack(1), rack(2), rack(3)]
    expect([...badOf(D([{ id: 1, x: 0, y: 0 }, { id: 2, x: 5, y: 1 }, { id: 3, x: 0, y: 9 }]), by(us))].sort()).toEqual([1, 2])
    expect([...badOf(D([{ id: 1, x: 195, y: 0 }]), by(us))]).toEqual([1])
    expect(badOf(D([{ id: 1, x: 0, y: 0 }, { id: 2, x: 0, y: 1.1 }]), by(us)).size).toBe(0) // lưng sát lưng
  })
  it('đặt vào chỗ bấm hoặc chỗ trống đầu tiên', () => {
    const us = [rack(1), rack(2)], d = D([{ id: 1, x: 5, y: 5 }])
    expect(drop(us[1], d, by(us), { x: 10, y: 5.5 })).toBeNull()
    expect(drop(us[1], d, by(us), { x: 10, y: 12 })).toMatchObject({ x: 4.6, y: 11.5 })
    expect(badOf(D([...d.places, drop(us[1], d, by(us))!]), by(us)).size).toBe(0)
  })
  it('kéo để vẽ kệ: độ dài ra số khoang, kéo hướng nào kệ theo hướng đó', () => {
    expect(drawRack('PALLET', 10, 5, 26.5, 5.6)).toMatchObject({ x: 10, y: 5, w: 16.2, h: 1.1, r: false, sections: 6 })
    expect(drawRack('PALLET', 10, 20, 9.5, 12)).toMatchObject({ x: 8.9, y: 11.9, w: 1.1, h: 8.1, r: true, sections: 3 })
    expect(drawRack('PALLET', 3, 3, 4, 3)).toMatchObject({ sections: 1, w: 2.7 })
    expect(drawRack('CANTILEVER', 0, 0, 6.5, 0)).toMatchObject({ sections: 1, section_w: 6.5, w: 6.5 })
  })
  it('đo lối đi, bỏ lối bị kệ khác cắt', () => {
    const us = [rack(1), rack(2), rack(3)]
    expect(aislesOf(D([{ id: 1, x: 0, y: 0 }, { id: 2, x: 0, y: 4.1 }]), by(us))).toEqual([expect.objectContaining({ gap: 3, w: 10.8, vertical: false })])
    expect(aislesOf(D([{ id: 1, x: 0, y: 0 }, { id: 2, x: 0, y: 6.1 }, { id: 3, x: 0, y: 2.5 }]), by(us)).map((a) => a.gap)).toEqual([1.4, 2.5])
  })
  it('kệ kẹp giữa hai kệ là bị chặn lối', () => {
    const us = [rack(1), rack(2), rack(3)]
    expect([...blockedOf(D([{ id: 1, x: 0, y: 0 }, { id: 2, x: 0, y: 1.1 }, { id: 3, x: 0, y: 2.2 }]), by(us))]).toEqual([2])
    expect(blockedOf(D([{ id: 1, x: 0, y: 0 }, { id: 2, x: 0, y: 1.1 }]), by(us)).size).toBe(0)
  })
  it('mã kế tiếp và trạng thái', () => {
    expect(nextCode([rack(1), rack(2, { code: 'r09' }), rack(3, { code: 'R9-2' })], 'R')).toBe('R10')
    const s = (o: any) => stateOf({ open: true, room: 10, m3: 0, lots: 0, ...o })
    expect([s({}), s({ lots: 1 }), s({ lots: 1, m3: 9 }), s({ lots: 1, m3: 11 }), s({ open: false, lots: 1 }), s({ lots: 1, m3: 5, room: 0 })]).toEqual(['none', 'some', 'full', 'over', 'off', 'some'])
  })
})
