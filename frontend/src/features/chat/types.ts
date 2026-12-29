export type Room = {
  id: number; kind: 'TEAM' | 'ASK' | 'DM'; team_id: number | null; team_name: string | null; icon: string | null
  peer_id: number | null; peer_name: string | null; peer_dept: string | null
  status: 'NEW' | 'DOING' | 'DONE' | null; assignee_id: number | null; assignee_name: string | null
  last_msg_id: number | null; last_at: string | null; last_body: string | null; last_sender_id: number | null; last_sender_name: string | null
  last_recalled: boolean; last_files: number; unread: number; muted: boolean; online: boolean
}
export type Tile = { id: number; name: string; icon: string; member: boolean }
export type FileRef = { id: number; name: string; mime: string; size: number }
export type Reaction = 'OK' | 'DOING' | 'THANKS'
export type Msg = {
  id: number; sender_id: number | null; sender_name: string | null; body: string; created_at: string; recalled: boolean; rev: number
  client_key: string | null; reply_to: number | null; reply_name: string | null; reply_body: string | null
  files: FileRef[]; reactions: Partial<Record<Reaction, number>>; my_reaction: Reaction | null
  card: Card | null; fwd_name: string | null; files_gone: number
}
/** Bản ghi gửi kèm tin; thông tin chụp lại lúc gửi. */
export type Card = { kind: string; id: number; title: string; sub: string; feature: string; link: string }
export type Member = { id: number; name: string; dept: string; last_read_id: number; is_lead: boolean; online: boolean }
export type RoomInfo = { room: Room; members: Member[]; pinned: Msg | null; can_send: boolean; closed: boolean; in_team: boolean; can_manage: boolean }
export type Person = { id: number; name: string; dept: string; online: boolean }

export const REACTIONS: { k: Reaction; t: string }[] = [{ k: 'OK', t: 'Đã rõ' }, { k: 'DOING', t: 'Đang làm' }, { k: 'THANKS', t: 'Cảm ơn' }]
export const ASK_STATUS = { NEW: { t: 'Chưa ai nhận', c: 'p-warn' }, DOING: { t: 'Đang xử lý', c: 'p-info' }, DONE: { t: 'Xong', c: 'p-ok' } }
/** Loại thẻ gửi được và quyền cần có để tìm. */
export const CARD_KINDS = [
  { kind: 'TRIP', t: 'Chuyến hàng', need: ['1401'], ph: 'Số chuyến, biển số, lái xe' },
  { kind: 'TICKET', t: 'Phiếu cân', need: ['1502'], ph: 'Mã phiếu, biển số, công ty' },
  { kind: 'TASK', t: 'Công việc', need: ['1302', '1303'], ph: 'Mã hoặc tên việc' },
]
