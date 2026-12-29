import type { Msg, Room } from './types'

/** Ghép tin mới / tin vừa đổi vào danh sách đang có; bỏ tin cũ hơn đoạn đang mở (cuộn lên sẽ tải sau). */
export function mergeMessages(list: Msg[], incoming: Msg[]): Msg[] {
  if (!incoming.length) return list
  const oldest = list[0]?.id ?? 0
  const by = new Map(list.map((m) => [m.id, m]))
  for (const m of incoming) {
    const cur = by.get(m.id)
    if (cur ? m.rev >= cur.rev : m.id > oldest) by.set(m.id, m)
  }
  return [...by.values()].sort((a, b) => a.id - b.id)
}

/** Một dòng thay cho tin khi trích dẫn, ghim; tin không có chữ thì lấy tên thẻ. */
export const textOf = (m: Pick<Msg, 'body' | 'card'>) => m.body || m.card?.title || '[Tệp đính kèm]'

/** Tiêu đề việc gợi ý từ nội dung tin: dòng đầu, không quá 120 ký tự. */
export function taskTitle(body: string): string {
  const line = body.trim().split('\n')[0].trim()
  return line.length > 120 ? line.slice(0, 119).trimEnd() + '…' : line
}

/** Tên phòng dưới mắt người đang xem. */
export function roomTitle(r: Room, me: number): string {
  if (r.kind === 'DM') return r.peer_name ?? ''
  if (r.kind === 'ASK' && r.peer_id !== me) return r.peer_name ?? ''
  return r.team_name ?? ''
}

export function preview(r: Room, me: number): string {
  if (!r.last_msg_id) return 'Chưa có tin nhắn'
  if (r.last_recalled) return 'Tin nhắn đã thu hồi'
  const text = (r.last_body || (r.last_files > 1 ? `[${r.last_files} tệp]` : '[Tệp đính kèm]')).replace(/\s+/g, ' ')
  if (r.last_sender_id == null) return text
  if (r.last_sender_id === me) return 'Bạn: ' + text
  return r.kind === 'DM' ? text : `${(r.last_sender_name ?? '').trim().split(/\s+/).pop()}: ${text}`
}

export type Section = { key: string; title: string; rooms: Room[] }

/** Gom danh sách theo đội: đội của tôi, hộp thư chung đang chờ, đội khác mình đang hỏi, cá nhân, việc đã xong. */
export function groupRooms(rooms: Room[], me: number): Section[] {
  const inbox = rooms.filter((r) => r.kind === 'ASK' && r.peer_id !== me)
  const rank = { NEW: 0, DOING: 1, DONE: 2 }
  const open = inbox.filter((r) => r.status !== 'DONE').sort((a, b) => rank[a.status!] - rank[b.status!])
  const teams = [...new Map(open.map((r) => [r.team_id, r.team_name])).entries()]
  return [
    { key: 'team', title: 'Đội của tôi', rooms: rooms.filter((r) => r.kind === 'TEAM') },
    ...teams.map(([id, name]) => ({ key: 'inbox' + id, title: `Hộp thư ${name}`, rooms: open.filter((r) => r.team_id === id) })),
    { key: 'ask', title: 'Đang trao đổi với đội khác', rooms: rooms.filter((r) => r.kind === 'ASK' && r.peer_id === me) },
    { key: 'dm', title: 'Cá nhân', rooms: rooms.filter((r) => r.kind === 'DM') },
    { key: 'done', title: 'Đã trả lời xong', rooms: inbox.filter((r) => r.status === 'DONE') },
  ].filter((s) => s.rooms.length > 0)
}

/** Mã chống gửi trùng. Không dùng crypto.randomUUID vì mở app qua http trong mạng nội bộ thì không có hàm đó. */
export const newKey = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8)

export type Part = { t: string; href?: string }
/** Tách link http(s) trong nội dung để hiện thành liên kết; phần còn lại luôn là chữ thường. */
export function linkify(s: string): Part[] {
  const out: Part[] = []
  let at = 0
  for (const m of s.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '')
    if (m.index > at) out.push({ t: s.slice(at, m.index) })
    out.push({ t: url, href: url })
    at = m.index + url.length
  }
  if (at < s.length) out.push({ t: s.slice(at) })
  return out
}
