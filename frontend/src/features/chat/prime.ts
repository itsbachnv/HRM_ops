import type { QueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { Msg, RoomInfo } from './types'

export type Page = { rev: number; messages: Msg[]; more?: boolean; delta: boolean; read_id?: number }

const key = (id: number) => ['chat', 'first', id]
const KEEP = 40

/** Trang tin mới nhất đã có sẵn của một phòng; `hot` = vừa tải, chỉ cần hỏi thêm phần đổi. */
export function primed(qc: QueryClient, id: number) {
  const s = qc.getQueryState<Page>(key(id))
  return s?.data ? { page: s.data, hot: Date.now() - s.dataUpdatedAt < 10_000 } : null
}

/** Tải trước tin và thông tin phòng, để mở phòng là có ngay. Không bao giờ báo lỗi. */
export const prime = (qc: QueryClient, id: number) => Promise.all([
  qc.prefetchQuery({ queryKey: key(id), queryFn: () => api.get<Page>(`/chat/rooms/${id}/messages`), staleTime: 10_000 }),
  qc.prefetchQuery({ queryKey: ['chat', 'room', id], queryFn: () => api.get<RoomInfo>(`/chat/rooms/${id}`), staleTime: 10_000 }),
])

/** Rời phòng thì cất lại những tin cuối, lần sau mở là thấy ngay. `read` = tin cuối đã đọc thật: tin tới lúc phòng đang trượt ra vẫn là chưa đọc. */
export function stash(qc: QueryClient, id: number, msgs: Msg[], more: boolean, rev: number, read: number) {
  const l = msgs.slice(-KEEP)
  if (l.length) qc.setQueryData<Page>(key(id), { rev, messages: l, more: more || l.length < msgs.length, delta: false, read_id: read })
}
export const forget = (qc: QueryClient, id: number) => qc.removeQueries({ queryKey: key(id) })
