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

const BOLD = /(^|[\s(])\*([^\s*](?:[^*\n]*[^\s*])?)\*/g
/** Bỏ dấu *…* (in đậm) và gạch đầu dòng khi chỉ hiện một dòng tóm tắt. */
export const unmark = (s: string) => s.replace(BOLD, '$1$2').replace(/^\s*[-•]\s+/gm, '')

/** Một dòng thay cho tin khi trích dẫn, ghim; tin không có chữ thì lấy tên thẻ. */
export const textOf = (m: Pick<Msg, 'body' | 'card'>) => unmark(m.body) || m.card?.title || '[Tệp đính kèm]'

/** Hai tin liền nhau của cùng một người trong 5 phút thì gom thành một cụm. */
export function joined(a: Msg | undefined, b: Msg | undefined): boolean {
  return !!a && !!b && a.sender_id != null && a.sender_id === b.sender_id && Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) < 300_000 && new Date(a.created_at).getDate() === new Date(b.created_at).getDate()
}

/** Tiêu đề việc gợi ý từ nội dung tin: dòng đầu, không quá 120 ký tự. */
export function taskTitle(body: string): string {
  const line = unmark(body).trim().split('\n')[0].trim()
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
  const text = (unmark(r.last_body ?? '') || (r.last_files > 1 ? `[${r.last_files} tệp]` : '[Tệp đính kèm]')).replace(/\s+/g, ' ')
  if (r.last_sender_id == null) return text
  if (r.last_sender_id === me) return 'Bạn: ' + text
  return r.kind === 'DM' ? text : `${(r.last_sender_name ?? '').trim().split(/\s+/).pop()}: ${text}`
}

/** Câu hỏi của người khác gửi vào hộp thư đội mình. */
export const isInbox = (r: Room, me: number) => r.kind === 'ASK' && r.peer_id !== me

export type Filter = 'all' | 'unread' | 'wait' | 'team' | 'dm'
export function filterRooms(rooms: Room[], f: Filter, me: number): Room[] {
  if (f === 'unread') return rooms.filter((r) => r.unread > 0)
  if (f === 'wait') return rooms.filter((r) => isInbox(r, me) && r.status === 'NEW')
  if (f === 'team') return rooms.filter((r) => r.kind !== 'DM')
  if (f === 'dm') return rooms.filter((r) => r.kind === 'DM')
  return rooms
}

/** Mã chống gửi trùng. Không dùng crypto.randomUUID vì mở app qua http trong mạng nội bộ thì không có hàm đó. */
export const newKey = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8)

export type Part = { t: string; href?: string; b?: boolean }
const LINK = /https?:\/\/[^\s<>"']+|(?:\+84|0)(?:[ .-]?\d){9,10}(?![\d:/])/g
/** Tách link http(s) và số điện thoại để bấm được; phần còn lại luôn là chữ thường. */
export function linkify(s: string): Part[] {
  const out: Part[] = []
  let at = 0
  for (const m of s.matchAll(LINK)) {
    const web = m[0].startsWith('http')
    if (!web && /[\w.,/-]/.test(s[m.index - 1] ?? '')) continue // số nằm giữa một mã dài hơn
    const t = web ? m[0].replace(/[.,;:!?)\]]+$/, '') : m[0]
    if (m.index > at) out.push({ t: s.slice(at, m.index) })
    out.push({ t, href: web ? t : 'tel:' + t.replace(/[^\d+]/g, '') })
    at = m.index + t.length
  }
  if (at < s.length) out.push({ t: s.slice(at) })
  return out
}

function inline(s: string): Part[] {
  const out: Part[] = []
  let at = 0
  for (const m of s.matchAll(BOLD)) {
    const from = m.index + m[1].length
    if (from > at) out.push(...linkify(s.slice(at, from)))
    out.push(...linkify(m[2]).map((p) => ({ ...p, b: true })))
    at = m.index + m[0].length
  }
  if (at < s.length) out.push(...linkify(s.slice(at)))
  return out
}

export type Block = { p: Part[] } | { ul: Part[][] }
/** Định dạng nhẹ trong tin: dòng bắt đầu bằng "- " hoặc "• " thành gạch đầu dòng, *chữ* thành in đậm. */
export function richText(body: string): Block[] {
  const out: Block[] = []
  let text: string[] = []
  const flush = () => { if (text.length) out.push({ p: inline(text.join('\n')) }); text = [] }
  for (const line of body.split('\n')) {
    const m = /^\s*[-•]\s+(.+)$/.exec(line)
    if (!m) { text.push(line); continue }
    flush()
    const last = out[out.length - 1]
    if (last && 'ul' in last) last.ul.push(inline(m[1]))
    else out.push({ ul: [inline(m[1])] })
  }
  flush()
  return out
}

/** Vị trí chữ cần tô trong kết quả tìm không dấu. */
export function hitAt(text: string, q: string): [number, number] | null {
  const flat = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
  const cs = [...text.normalize('NFC')]
  const at = cs.map((c) => (flat(c).length === 1 ? flat(c) : ' ')).join('').indexOf(flat(q)) // một ký tự gốc ứng với đúng một ký tự so khớp
  return at < 0 || !q ? null : [at, at + flat(q).length]
}
