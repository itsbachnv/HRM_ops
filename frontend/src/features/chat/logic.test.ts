import { describe, expect, it } from 'vitest'
import { filterRooms, hitAt, joined, linkify, mergeMessages, newKey, richText, unmark, type Filter } from './logic'
import type { Msg, Room } from './types'

const m = (id: number, rev: number, body = '') => ({ id, rev, body }) as Msg
const r = (x: Partial<Room>) => x as Room

describe('chat', () => {
  it('ghép tin: thêm mới, thay tin đổi, bỏ bản cũ và tin ngoài đoạn đang mở', () => {
    const l = [m(5, 10), m(6, 11)]
    expect(mergeMessages(l, [m(7, 12), m(6, 13, 'sửa'), m(5, 9, 'cũ'), m(2, 14)]).map((x) => [x.id, x.rev])).toEqual([[5, 10], [6, 13], [7, 12]])
    expect(mergeMessages([], [m(2, 2), m(1, 1)]).map((x) => x.id)).toEqual([1, 2])
  })
  it('lọc danh sách: chưa đọc, chờ nhận, đội, cá nhân; giữ thứ tự mới nhất trước', () => {
    const l = [
      r({ id: 1, kind: 'ASK', peer_id: 8, status: 'DOING', unread: 0 }), r({ id: 2, kind: 'ASK', peer_id: 9, status: 'NEW', unread: 1 }),
      r({ id: 4, kind: 'ASK', peer_id: 1, status: 'NEW', unread: 0 }), r({ id: 5, kind: 'DM', unread: 2 }), r({ id: 6, kind: 'TEAM', unread: 0 }),
    ]
    const ids = (f: Filter) => filterRooms(l, f, 1).map((x) => x.id)
    expect([ids('all'), ids('unread'), ids('wait'), ids('team'), ids('dm')]).toEqual([[1, 2, 4, 5, 6], [2, 5], [2], [1, 2, 4, 6], [5]])
  })
  it('gom cụm: cùng người, trong 5 phút', () => {
    const at = (s: number, t: string) => ({ sender_id: s, created_at: `2026-12-29T${t}:00+07:00` }) as Msg
    expect(joined(at(1, '08:00'), at(1, '08:04'))).toBe(true)
    expect(joined(at(1, '08:00'), at(1, '08:06'))).toBe(false)
    expect(joined(at(1, '08:00'), at(2, '08:01'))).toBe(false)
    expect(joined(undefined, at(1, '08:00'))).toBe(false)
  })
  it('định dạng: gạch đầu dòng, in đậm, không đụng phép nhân', () => {
    expect(richText('*Kế hoạch*\n- 7:30 xe *29C*\n• 9:00\nHết')).toEqual([{ p: [{ t: 'Kế hoạch', b: true }] }, { ul: [[{ t: '7:30 xe ' }, { t: '29C', b: true }], [{ t: '9:00' }]] }, { p: [{ t: 'Hết' }] }])
    expect(richText('3*4*5 = 60, -5 độ\ndòng 2')).toEqual([{ p: [{ t: '3*4*5 = 60, -5 độ\ndòng 2' }] }])
    expect(unmark('*Gấp* xem (*ngay*) 3*4*5')).toBe('Gấp xem (ngay) 3*4*5')
  })
  it('số điện thoại bấm gọi được, biển số, giờ và mã dài thì không', () => {
    expect(linkify('gọi 0900 555 012 nhé')).toEqual([{ t: 'gọi ' }, { t: '0900 555 012', href: 'tel:0900555012' }, { t: ' nhé' }])
    expect(linkify('+84900555012')[0].href).toBe('tel:+84900555012')
    for (const x of ['29C-123.45', 'mã 120900555012345', '09 12 2026 10:30', 'TK 1.0900555012']) expect(linkify(x)).toEqual([{ t: x }])
  })
  it('tô chữ khớp khi tìm không dấu', () => {
    expect(hitAt('Vâng được ạ', 'duoc')).toEqual([5, 9])
    expect(hitAt('Vâng', 'xe')).toBe(null)
  })
  it('chỉ http(s) mới thành liên kết', () => {
    expect(linkify('xem https://a.vn/x?b=1. javascript:alert(1)')).toEqual([{ t: 'xem ' }, { t: 'https://a.vn/x?b=1', href: 'https://a.vn/x?b=1' }, { t: '. javascript:alert(1)' }])
  })
  it('mã chống trùng đủ dài và khác nhau', () => {
    const k = new Set(Array.from({ length: 500 }, newKey))
    expect(k.size).toBe(500)
    expect([...k].every((x) => x.length >= 8 && x.length <= 40)).toBe(true)
  })
})
