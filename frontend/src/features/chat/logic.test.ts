import { describe, expect, it } from 'vitest'
import { groupRooms, linkify, mergeMessages, newKey } from './logic'
import type { Msg, Room } from './types'

const m = (id: number, rev: number, body = '') => ({ id, rev, body }) as Msg
const r = (x: Partial<Room>) => x as Room

describe('chat', () => {
  it('ghép tin: thêm mới, thay tin đổi, bỏ bản cũ và tin ngoài đoạn đang mở', () => {
    const l = [m(5, 10), m(6, 11)]
    expect(mergeMessages(l, [m(7, 12), m(6, 13, 'sửa'), m(5, 9, 'cũ'), m(2, 14)]).map((x) => [x.id, x.rev])).toEqual([[5, 10], [6, 13], [7, 12]])
    expect(mergeMessages([], [m(2, 2), m(1, 1)]).map((x) => x.id)).toEqual([1, 2])
  })
  it('gom theo đội: câu hỏi chưa ai nhận lên trước, đã xong xuống cuối', () => {
    const s = groupRooms([
      r({ id: 1, kind: 'ASK', peer_id: 8, team_id: 3, team_name: 'Kế toán', status: 'DOING' }), r({ id: 2, kind: 'ASK', peer_id: 9, team_id: 3, team_name: 'Kế toán', status: 'NEW' }),
      r({ id: 3, kind: 'ASK', peer_id: 7, team_id: 3, status: 'DONE' }), r({ id: 4, kind: 'ASK', peer_id: 1, team_id: 5, status: 'DONE' }), r({ id: 5, kind: 'DM' }), r({ id: 6, kind: 'TEAM' }),
    ], 1)
    expect(s.map((x) => [x.key, x.rooms.map((y) => y.id)])).toEqual([['team', [6]], ['inbox3', [2, 1]], ['ask', [4]], ['dm', [5]], ['done', [3]]])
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
