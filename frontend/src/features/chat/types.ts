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
export type Card = { kind: string; id: number; title: string; sub: string; feature: string; link: string; name?: string; rows?: [string, string][] }
export type Member = { id: number; name: string; dept: string; last_read_id: number; is_lead: boolean; online: boolean }
export type RoomInfo = { room: Room; members: Member[]; pinned: Msg | null; can_send: boolean; can_call: boolean; closed: boolean; in_team: boolean; can_manage: boolean }
export type RoomFile = FileRef & { message_id: number; created_at: string; sender_name: string }
export type Hit = { id: number; room_id: number; sender_id: number; sender_name: string; body: string; created_at: string; room_name: string }
export type Person = { id: number; name: string; dept: string; online: boolean }

export const REACTIONS: { k: Reaction; t: string }[] = [{ k: 'OK', t: 'Đã rõ' }, { k: 'DOING', t: 'Đang làm' }, { k: 'THANKS', t: 'Cảm ơn' }]
/** Loại thẻ gửi được và quyền cần có để tìm. */
export const CARD_KINDS = [
  { kind: 'TRIP', t: 'Chuyến hàng', ic: 'truck', c: '#1457d9', open: 'Mở chuyến', need: ['1401'], ph: 'Số chuyến, biển số, lái xe' },
  { kind: 'TICKET', t: 'Phiếu cân', ic: 'scale', c: '#a8500a', open: 'Mở phiếu', need: ['1502'], ph: 'Mã phiếu, biển số, công ty' },
  { kind: 'TASK', t: 'Công việc', ic: 'task', c: '#0c7c70', open: 'Mở công việc', need: ['1302', '1303'], ph: 'Mã hoặc tên việc' },
] as const
