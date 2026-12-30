import { App, Image, Spin } from 'antd'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useState, type ReactNode } from 'react'
import { api, fileUrl, qs } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { FileBox } from './Bubble'
import { Full } from './Full'
import { Ic } from './ic'
import { roomTitle, textOf, unmark } from './logic'
import { Line, Mark, Search } from './Pick'
import { TeamEditor } from './Teams'
import type { Hit, RoomFile, RoomInfo } from './types'
import { Avatar, TeamIcon, when } from './ui'
import { Keep } from '../../app/motion'

export const useRoomInfo = (id: number) => useQuery({ queryKey: ['chat', 'room', id], queryFn: () => api.get<RoomInfo>(`/chat/rooms/${id}`), retry: false })

/** Khóa đặt dưới ['chat','room',id] để có tin mới là danh sách ảnh, tệp cũng làm mới. */
const useFiles = (id: number, kind: 'image' | 'file') => useInfiniteQuery({
  queryKey: ['chat', 'room', id, kind], initialPageParam: 0,
  queryFn: ({ pageParam }) => api.get<{ files: RoomFile[]; more: boolean }>(`/chat/rooms/${id}/files` + qs({ kind, offset: pageParam })),
  getNextPageParam: (p, all) => (p.more ? all.reduce((n, x) => n + x.files.length, 0) : undefined),
})
const flat = (d: { pages: { files: RoomFile[] }[] } | undefined) => [...new Map((d?.pages ?? []).flatMap((p) => p.files).map((f) => [f.message_id + '-' + f.id, f])).values()]

/** Thông tin cuộc trò chuyện: cột phải trên máy tính, màn riêng trên điện thoại. */
export function Info({ id, onClose, onDM, onJump }: { id: number; onClose: () => void; onDM: (uid: number) => void; onJump: (m: number) => void }) {
  const { me } = useAuth()
  const mobile = useMobile()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const d = useRoomInfo(id).data
  const imgs = useFiles(id, 'image')
  const files = useFiles(id, 'file')
  const [edit, setEdit] = useState(false)
  const [find, setFind] = useState(false)
  const [all, setAll] = useState(false)
  const wrap = (title: string, body: ReactNode, back?: () => void) => mobile ? <Full title={title} onClose={onClose} onBack={back ?? onClose}>{body}</Full> : (
    <aside className="ch-info" aria-label="Thông tin cuộc trò chuyện">
      <header><strong>{title}</strong><button className="ch-ib" aria-label={back ? 'Quay lại' : 'Đóng thông tin'} onClick={back ?? onClose}><Ic n="x" s={22} /></button></header>
      <div className="ch-body">{body}</div>
    </aside>
  )
  if (!d) return wrap('Thông tin', <Spin style={{ display: 'block', margin: 40 }} />)
  if (find) return wrap('Tìm trong cuộc trò chuyện', <Find id={id} onJump={onJump} />, () => setFind(false))
  const r = d.room
  const name = roomTitle(r, me!.user_id)
  const team = r.kind === 'TEAM' || (r.kind === 'ASK' && !d.in_team)
  const mute = async () => {
    try {
      await api.post(`/chat/rooms/${id}/mute`, { muted: !r.muted })
      qc.invalidateQueries({ queryKey: ['chat'] }); qc.invalidateQueries({ queryKey: ['badges'] })
      message.success(r.muted ? 'Đã bật báo tin mới' : 'Đã tắt báo tin mới')
    } catch (e: any) { message.error(e.message) }
  }
  const pics = flat(imgs.data), docs = flat(files.data)
  const show = all ? pics : pics.slice(0, 6)
  return (
    <>
      {wrap('Thông tin', <>
        <div className="big">{team ? <TeamIcon icon={r.icon} size={84} /> : <Avatar id={r.peer_id ?? 0} name={name} size={84} online={r.online} />}<b>{name}</b>
          <small>{r.kind === 'DM' ? r.peer_dept || 'Nhắn riêng' : r.kind === 'ASK' && d.in_team ? `Hỏi ${r.team_name}` : `${d.members.length} người`}</small></div>
        <div className="qk">
          <button onClick={() => setFind(true)}><i><Ic n="search" s={21} /></i>Tìm tin</button>
          <button onClick={mute} data-testid="chat-mute"><i><Ic n={r.muted ? 'bell' : 'mute'} s={21} /></i>{r.muted ? 'Bật báo' : 'Tắt báo'}</button>
          {d.can_manage && <button onClick={() => setEdit(true)} data-testid="chat-team-edit"><i><Ic n="gear" s={21} /></i>Cài đặt</button>}
        </div>
        {d.pinned && <><h2>Tin đã ghim</h2><button className="ch-ln" onClick={() => onJump(d.pinned!.id)}><Ic n="pin" s={21} /><span className="m">{textOf(d.pinned)}</span></button></>}
        {pics.length > 0 && <><h2>Ảnh đã gửi</h2>
          <Image.PreviewGroup items={pics.map((f) => fileUrl(f.id))}><div className="g3" data-testid="chat-pics">{show.map((f) => <Image key={f.message_id + '-' + f.id} src={fileUrl(f.id)} alt={f.name} loading="lazy" preview={{ mask: null }} />)}</div></Image.PreviewGroup>
          {(pics.length > show.length || imgs.hasNextPage) && <button className="lk" disabled={imgs.isFetching} onClick={() => { if (all) imgs.fetchNextPage(); else setAll(true) }}>Xem thêm ảnh</button>}</>}
        {docs.length > 0 && <><h2>Tệp</h2>
          {docs.map((f) => <button key={f.message_id + '-' + f.id} className="ch-f" onClick={() => window.open(fileUrl(f.id), '_blank', 'noopener')}><FileBox f={f} /></button>)}
          {files.hasNextPage && <button className="lk" disabled={files.isFetching} onClick={() => files.fetchNextPage()}>Xem thêm tệp</button>}</>}
        <h2>{r.kind === 'TEAM' ? 'Thành viên' : 'Người xem được'}</h2>
        {d.members.map((m) => <Line key={m.id} testId="chat-member" a={<Avatar id={m.id} name={m.name} size={42} online={m.online} />} title={m.name + (m.id === me!.user_id ? ' (bạn)' : '')} sub={[m.is_lead && 'Trưởng đội', m.dept].filter(Boolean).join(', ')} onClick={() => { if (m.id !== me!.user_id) onDM(m.id) }} />)}
      </>)}
      <Keep>{edit && <TeamEditor id={r.team_id!} onClose={() => setEdit(false)} />}</Keep>
    </>
  )
}

function Find({ id, onJump }: { id: number; onJump: (m: number) => void }) {
  const [s, setS] = useState('')
  const q = useDeferredValue(s.trim())
  const hits = useQuery({ queryKey: ['chat', 'search', id, q], queryFn: () => api.get<Hit[]>('/chat/search' + qs({ q, room: id })), enabled: q.length >= 2 })
  return (
    <>
      <Search value={s} onChange={setS} placeholder="Từ cần tìm" testId="chat-find" />
      {hits.isFetching && <Spin style={{ display: 'block', margin: 16 }} />}
      {(hits.data ?? []).map((h) => <Line key={h.id} a={<Avatar id={h.sender_id} name={h.sender_name} size={42} />} title={h.sender_name} sub={<Mark t={unmark(h.body)} q={q} />} sub2={when(h.created_at)} onClick={() => onJump(h.id)} />)}
      {q.length >= 2 && hits.data?.length === 0 && <p className="ch-none">Không có tin nào khớp.</p>}
    </>
  )
}
