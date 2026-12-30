import { describe, expect, it } from 'vitest'
import { cellState, diffOf, groupsOf, hitOf, isOff, rollUp, withMarks, type CountData, type CountLine } from './count'
import type { Unit } from './wh'

const U = (id: number, kind: string, code: string, parent_id: number | null, o = {}) => ({ id, kind, code, parent_id, open: true, lots: 0, ...o }) as Unit
const units = [U(1, 'ROOT', 'K', null), U(2, 'RACK', 'A01', 1), U(3, 'CELL', 'A01-01-1', 2), U(4, 'CELL', 'A01-01-2', 2), U(5, 'AREA', 'NHAN', 1), U(6, 'AREA', 'TO', 1), U(7, 'RACK', 'A2', 6), U(8, 'CELL', 'A2-01-1', 7)]
const line = (id: number, unit_id: number, code: string, lot_no: string, system: number, counted: number | null = null, o = {}) => ({ id, unit_id, code, lot_no, system, counted, tracking: 'LOT', serials: [], unit_code: 'x', ...o }) as unknown as CountLine
const data = (lines: CountLine[], places = [3, 4, 5]): CountData => ({ count: {} as any, places: places.map((unit_id) => ({ unit_id, is_empty: false })), lines })
const sn = (id: number, no: string, found: boolean | null = null, known = true) => ({ id, no, known, found })

describe('kiểm kê', () => {
  it('trạng thái ô', () => {
    expect(cellState([], false)).toBe('todo'); expect(cellState([], true)).toBe('done')
    expect(cellState([line(1, 3, 'P', 'L', 5)], false)).toBe('todo')
    expect(cellState([line(1, 3, 'P', 'L', 5, 5), line(2, 3, 'P', 'M', 5)], false)).toBe('doing')
    expect(cellState([line(1, 3, 'P', 'L', 5, 5)], false)).toBe('done'); expect(cellState([line(1, 3, 'P', 'L', 5, 0)], false)).toBe('diff')
  })
  it('trạng thái kệ bỏ qua ô không chọn', () => { expect(rollUp(['off', 'done'])).toBe('done'); expect(rollUp(['off', 'off'])).toBe('off'); expect(rollUp(['todo', 'done'])).toBe('doing'); expect(rollUp(['diff', 'done'])).toBe('diff') })
  it('gộp theo kệ, khu có chia nhỏ không phải là nhóm', () => {
    const g = groupsOf(units, data([line(1, 3, 'P', 'L', 5, 5), line(2, 8, 'P', 'M', 5, 4)], [3, 8]))
    expect(g.groups.map((x) => [x.unit.code, x.on, x.done, x.state])).toEqual([['A01', 1, 1, 'done'], ['A2', 1, 1, 'diff'], ['NHAN', 0, 0, 'off']])
    expect(g.state.get(6)).toBe('diff')
  })
  it('số đếm chưa gửi hiện ngay, gồm serial và chỗ trống', () => {
    const d = data([line(1, 3, 'P', 'L', 5), line(2, 4, 'S', '', 2, null, { tracking: 'SERIAL', serials: [sn(1, 'A', true), sn(2, 'B')] })])
    const r = withMarks(d, { l1: { line_id: 1, counted: 0, t: 0 }, s2: { serial_id: 2, found: false, t: 0 }, u5: { unit_id: 5, empty: true, t: 0 } })
    expect(r.lines.map((l) => l.counted)).toEqual([0, 1]); expect(r.places[2].is_empty).toBe(true); expect(diffOf(r.lines[1])).toBe(-1)
    expect(withMarks(d, { l1: { line_id: 1, counted: null, t: 0 } }).lines[0].counted).toBeNull()
  })
  it('serial thiếu một, thừa một vẫn là lệch', () => { const l = line(1, 3, 'S', '', 1, 1, { serials: [sn(1, 'A', false), sn(2, 'B', true, false)] }); expect(diffOf(l)).toBe(0); expect(isOff(l)).toBe(true) })
  it('hiểu mã quét, ưu tiên kệ đang mở', () => {
    const d = data([line(1, 3, 'P', 'L1', 5), line(2, 5, 'P', 'L1', 5), line(3, 4, 'S', '', 1, null, { tracking: 'SERIAL', serials: [sn(9, 'SN-1')] })])
    const h = (c: string, open: number[] = []) => hitOf(c, d, units, new Set(open)) as any
    expect(h('http://x/f/1711?u=4').unit.id).toBe(4); expect(h('a01-01-2').unit.id).toBe(4)
    expect(h('Mã hàng: P; Lô/Serial: L1; Số lượng: 5', [5]).lines.map((l: CountLine) => l.id)).toEqual([2]); expect(h('l1').lines).toHaveLength(2)
    expect(h('sn-1')).toMatchObject({ t: 'serial', serial: { id: 9 } }); expect(h('P', [3]).lines.map((l: CountLine) => l.id)).toEqual([1]); expect(h('???').t).toBe('none')
  })
})
