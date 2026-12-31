import { describe, expect, it } from 'vitest'
import { drag, fit, flip, hit, start, turn, type Edit, type Label } from './edit'

const label: Label = { id: 1, s: 'A', c: '#fff', x: 10, y: 20, size: 10, a: 0 }
const e: Edit = { ...start(400, 300), crop: { x: 10, y: 20, w: 100, h: 50 }, strokes: [{ c: '#fff', w: 4, p: [[10, 20], [30, 40]] }], labels: [label] }
const at = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

describe('sửa ảnh', () => {
  it('xoay: ảnh, nét vẽ, chữ, khung cắt cùng xoay một kiểu', () => {
    const t = turn(e)
    expect([t.w, t.h]).toEqual([300, 400])
    expect(at(t.m, 10, 20)).toEqual([280, 10])
    expect(t.strokes[0].p[0]).toEqual([280, 10])
    expect(t.labels[0]).toMatchObject({ x: 280, y: 10, a: 90 })
    expect(t.crop).toEqual({ x: 230, y: 10, w: 50, h: 100 })
    const back = turn(turn(turn(t)))
    expect(back.crop).toEqual(e.crop)
    expect(back.strokes).toEqual(e.strokes)
    expect(back.labels).toEqual(e.labels)
    expect(at(back.m, 7, 9)).toEqual([7, 9])
  })
  it('xoay rồi lật vẫn khớp giữa ảnh và nét vẽ; lật hai lần về như cũ', () => {
    const f = flip(turn(e))
    expect(at(f.m, 10, 20)).toEqual(f.strokes[0].p[0])
    expect(flip(flip(e)).crop).toEqual(e.crop)
    expect(flip(flip(e)).labels).toEqual(e.labels)
  })
  it('kéo khung cắt không ra ngoài ảnh, không nhỏ quá mức', () => {
    const r = { x: 50, y: 50, w: 100, h: 100 }
    expect(drag(r, 'move', 999, -999, 400, 300, null, 20)).toEqual({ x: 300, y: 0, w: 100, h: 100 })
    expect(drag(r, 'se', 999, 999, 400, 300, null, 20)).toEqual({ x: 50, y: 50, w: 350, h: 250 })
    expect(drag(r, 'nw', 999, 999, 400, 300, null, 20)).toEqual({ x: 130, y: 130, w: 20, h: 20 })
    expect(drag(r, 'e', 10, 99, 400, 300, null, 20)).toEqual({ x: 50, y: 50, w: 110, h: 100 })
  })
  it('giữ tỉ lệ: góc đối diện đứng yên, vẫn trong ảnh', () => {
    const r = { x: 50, y: 50, w: 100, h: 100 }
    expect(drag(r, 'se', 999, 0, 400, 300, 1, 20)).toEqual({ x: 50, y: 50, w: 250, h: 250 })
    expect(drag(r, 'nw', -999, 0, 400, 300, 1, 20)).toEqual({ x: 0, y: 0, w: 150, h: 150 })
    expect(fit(400, 300, 1)).toEqual({ x: 50, y: 0, w: 300, h: 300 })
    expect(fit(400, 300, 2)).toEqual({ x: 0, y: 50, w: 400, h: 200 })
  })
  it('chạm trúng chữ đã xoay', () => {
    const size = () => [100, 10] as [number, number]
    const l = { ...label, x: 100, y: 100, a: 90 }
    expect(hit([l], 100, 145, 0, size)).toBe(l)
    expect(hit([l], 145, 100, 0, size)).toBeUndefined()
  })
})
