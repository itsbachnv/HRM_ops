import { EditOutlined, PushpinOutlined, SearchOutlined, SettingOutlined, BellOutlined } from '@ant-design/icons'
import { App, Button, Empty, Input, Spin, Switch } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api, qs } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { Sheet } from '../../components/Sheet'
import { groupRooms, preview, roomTitle } from './logic'
import { useChatLive } from './socket'
import { TeamEditor } from './Teams'
import { Thread, useRoomInfo } from './Thread'
import { ASK_STATUS, type Person, type Room, type Tile } from './types'
import { Avatar, TeamIcon, when } from './ui'

const FILTERS = [['all', 'Tất cả'], ['unread', 'Chưa đọc'], ['team', 'Đội'], ['dm', 'Cá nhân']] as const
type Hit = { id: number; room_id: number; sender_name: string; body: string; created_at: string; room_name: string }
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()

export const usePeople = () => useQuery({ queryKey: ['chat', 'people'], queryFn: () => api.get<Person[]>('/chat/people'), staleTime: 60_000 })

export function ChatPage() {
  const { me } = useAuth()
  const uid = me!.user_id
  const mobile = useMobile()
  const live = useChatLive()
  const nav = useNavigate()
  const loc = useLocation()
  const { message } = App.useApp()
  const [sp] = useSearchParams()
  const rid = Number(sp.get('r')) || 0
  const mid = Number(sp.get('m')) || undefined
  const q = useQuery({ queryKey: ['chat', 'rooms'], queryFn: () => api.get<{ rooms: Room[]; teams: Tile[] }>('/chat/rooms'), refetchInterval: live ? 120_000 : 10_000 })
  const [f, setF] = useState<(typeof FILTERS)[number][0]>('all')
  const [s, setS] = useState('')
  const [compose, setCompose] = useState(false)
  const [info, setInfo] = useState(false)
  const find = useDeferredValue(s.trim())
  const people = usePeople()
  const hits = useQuery({ queryKey: ['chat', 'search', find], queryFn: () => api.get<Hit[]>('/chat/search' + qs({ q: find })), enabled: find.length >= 2 })

  const go = (id: number, m?: number) => nav('/f/2101' + qs({ r: id, m }), { replace: !mobile && !!rid, state: { list: true } })
  const open = async (b: { user_id?: number; team_id?: number }) => {
    try {
      const r = await api.post<{ id: number }>('/chat/open', b)
      setS(''); setCompose(false); setInfo(false)
      go(r.id)
    } catch (e: any) { message.error(e.message) }
  }
  const back = () => ((loc.state as any)?.list ? nav(-1) : nav('/f/2101', { replace: true }))

  const rooms = (q.data?.rooms ?? []).filter((r) => f === 'all' || (f === 'unread' ? r.unread > 0 : f === 'dm' ? r.kind === 'DM' : r.kind !== 'DM'))
  const tiles = q.data?.teams ?? []
  const unreadOf = (t: Tile) => (q.data?.rooms ?? []).filter((r) => r.team_id === t.id && !r.muted && !(r.kind === 'ASK' && r.peer_id !== uid && r.assignee_id && r.assignee_id !== uid)).reduce((n, r) => n + r.unread, 0)
  const match = (x: string) => plain(x).includes(plain(find))

  const list = (
    <div className="ch-list">
      <div className="ch-top">
        <Input allowClear size="large" prefix={<SearchOutlined />} placeholder="Tìm đội, người, tin nhắn" aria-label="Tìm đội, người, tin nhắn" value={s} onChange={(e) => setS(e.target.value)} data-testid="chat-search" />
        <Button size="large" icon={<EditOutlined />} aria-label="Soạn tin mới" onClick={() => setCompose(true)} data-testid="chat-new" />
      </div>
      {find ? (
        <div className="ch-scroll">
          <Sec title="Đội">{tiles.filter((t) => match(t.name)).map((t) => <Item key={t.id} a={<TeamIcon icon={t.icon} />} title={t.name} sub={t.member ? 'Đội của tôi' : 'Nhắn vào hộp thư chung'} onClick={() => open({ team_id: t.id })} />)}</Sec>
          <Sec title="Người">{(people.data ?? []).filter((p) => p.id !== uid && match(p.name)).slice(0, 20).map((p) => <Item key={p.id} a={<Avatar id={p.id} name={p.name} online={p.online} />} title={p.name} sub={p.dept} onClick={() => open({ user_id: p.id })} />)}</Sec>
          <Sec title="Tin nhắn">{(hits.data ?? []).map((h) => <Item key={h.id} a={<Avatar id={h.id} name={h.sender_name} />} title={h.sender_name} sub={h.body} extra={h.room_name} time={when(h.created_at)} onClick={() => go(h.room_id, h.id)} />)}</Sec>
          {hits.isFetching && <Spin style={{ display: 'block', margin: 16 }} />}
          {find.length >= 2 && hits.isFetched && !hits.isFetching && !hits.data?.length && <p className="muted" style={{ padding: '4px 16px' }}>Không có tin nhắn nào khớp.</p>}
        </div>
      ) : (
        <div className="ch-scroll">
          {tiles.length > 0 && <nav className="ch-tiles" aria-label="Nhắn cho đội"><b>Nhắn cho đội</b><div>
            {tiles.map((t) => { const n = unreadOf(t); return <button key={t.id} onClick={() => open({ team_id: t.id })}><span className="i"><TeamIcon icon={t.icon} size={50} />{n > 0 && <em>{n > 99 ? '99+' : n}</em>}</span>{t.name}</button> })}
          </div></nav>}
          <div className="ch-fil" role="group" aria-label="Lọc">{FILTERS.map(([k, t]) => <button key={k} aria-pressed={f === k} onClick={() => setF(k)}>{t}</button>)}</div>
          {q.isLoading && <Spin style={{ display: 'block', margin: 40 }} />}
          {q.isError && <Empty description="Chưa tải được danh sách"><Button onClick={() => q.refetch()}>Thử lại</Button></Empty>}
          {q.data && !rooms.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={f === 'unread' ? 'Đã đọc hết' : 'Chưa có cuộc trò chuyện nào'} />}
          {groupRooms(rooms, uid).map((g) => (
            <Sec key={g.key} title={g.title}>{g.rooms.map((r) => {
              const inbox = r.kind === 'ASK' && r.peer_id !== uid
              return <Item key={r.id} on={r.id === rid} title={roomTitle(r, uid)} sub={preview(r, uid)} time={when(r.last_at)} unread={r.unread} muted={r.muted || (inbox && !!r.assignee_id && r.assignee_id !== uid)}
                a={r.kind === 'TEAM' ? <TeamIcon icon={r.icon} solid /> : r.kind === 'ASK' && !inbox ? <TeamIcon icon={r.icon} /> : <Avatar id={r.peer_id!} name={r.peer_name ?? ''} online={r.online} />}
                extra={inbox && r.status !== 'DONE' ? <span className={'pill ' + ASK_STATUS[r.status!].c}>{r.status === 'DOING' && r.assignee_id !== uid ? r.assignee_name : ASK_STATUS[r.status!].t}</span> : undefined} onClick={() => go(r.id)} />
            })}</Sec>
          ))}
        </div>
      )}
    </div>
  )
  return (
    <div className={'ch' + (mobile ? ' mob' : '')}>
      {list}
      {rid ? <Thread key={`${rid}-${mid ?? ''}`} id={rid} jump={mid} onBack={back} onInfo={() => setInfo(true)} /> : !mobile && <div className="ch-empty"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chọn một cuộc trò chuyện, hoặc bấm một đội để nhắn" /></div>}
      {info && rid > 0 && <InfoSheet id={rid} onClose={() => setInfo(false)} onDM={(user_id) => open({ user_id })} />}
      {compose && <Compose tiles={tiles} people={(people.data ?? []).filter((p) => p.id !== uid)} onPick={open} onClose={() => setCompose(false)} />}
    </div>
  )
}

function Sec({ title, children }: { title: string; children: ReactNode[] }) {
  return children.length ? <section><h2>{title}</h2>{children}</section> : null
}

function Item({ a, title, sub, time, unread = 0, muted, on, extra, onClick }: { a: ReactNode; title: string; sub: string; time?: string; unread?: number; muted?: boolean; on?: boolean; extra?: ReactNode; onClick: () => void }) {
  return (
    <button className={'ch-it' + (on ? ' on' : '') + (unread ? ' un' : '')} onClick={onClick} data-testid="chat-item">
      {a}
      <span className="m"><span className="t"><b>{title}</b><time>{time}</time></span><span className="s"><span>{sub}</span>{unread > 0 && <em className={muted ? 'mute' : ''} aria-label={`${unread} tin chưa đọc`}>{unread > 99 ? '99+' : unread}</em>}</span>{extra && <span className="e">{extra}</span>}</span>
    </button>
  )
}

function Compose({ tiles, people, onPick, onClose }: { tiles: Tile[]; people: Person[]; onPick: (b: { user_id?: number; team_id?: number }) => void; onClose: () => void }) {
  const [s, setS] = useState('')
  const ok = (x: string) => plain(x).includes(plain(s.trim()))
  return (
    <Sheet title="Soạn tin mới" onClose={onClose}>
      <Input size="large" allowClear prefix={<SearchOutlined />} placeholder="Tên đội hoặc tên người" value={s} onChange={(e) => setS(e.target.value)} data-testid="chat-pick" />
      <div className="ch-list flat">
        <Sec title="Đội">{tiles.filter((t) => ok(t.name)).map((t) => <Item key={t.id} a={<TeamIcon icon={t.icon} size={40} />} title={t.name} sub={t.member ? 'Đội của tôi' : 'Hộp thư chung'} onClick={() => onPick({ team_id: t.id })} />)}</Sec>
        <Sec title="Người">{people.filter((p) => ok(p.name)).map((p) => <Item key={p.id} a={<Avatar id={p.id} name={p.name} size={40} online={p.online} />} title={p.name} sub={p.dept} onClick={() => onPick({ user_id: p.id })} />)}</Sec>
      </div>
    </Sheet>
  )
}

function InfoSheet({ id, onClose, onDM }: { id: number; onClose: () => void; onDM: (uid: number) => void }) {
  const { me } = useAuth()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const d = useRoomInfo(id).data
  const [edit, setEdit] = useState(false)
  if (!d) return null
  if (edit) return <TeamEditor id={d.room.team_id!} onClose={() => setEdit(false)} />
  const mute = async (muted: boolean) => {
    try {
      await api.post(`/chat/rooms/${id}/mute`, { muted })
      qc.invalidateQueries({ queryKey: ['chat'] }); qc.invalidateQueries({ queryKey: ['badges'] })
    } catch (e: any) { message.error(e.message) }
  }
  return (
    <Sheet title={roomTitle(d.room, me!.user_id)} onClose={onClose}>
      <div className="ch-list flat">
        {d.pinned && <p className="ch-pinned"><PushpinOutlined /> {d.pinned.body || '[Tệp đính kèm]'}</p>}
        <label className="ch-sw"><BellOutlined /><span>Tính vào số tin chưa đọc</span><Switch checked={!d.room.muted} onChange={(v) => mute(!v)} aria-label="Tính vào số tin chưa đọc" /></label>
        {d.can_manage && <Button block size="large" icon={<SettingOutlined />} onClick={() => setEdit(true)} data-testid="chat-team-edit">Cài đặt đội và thành viên</Button>}
        <Sec title={`${d.members.length} người xem được`}>{d.members.map((m) => <Item key={m.id} a={<Avatar id={m.id} name={m.name} size={40} online={m.online} />} title={m.name + (m.id === me!.user_id ? ' (bạn)' : '')} sub={[m.is_lead && 'Trưởng đội', m.dept].filter(Boolean).join(' · ')} onClick={() => { if (m.id !== me!.user_id) onDM(m.id) }} />)}</Sec>
      </div>
    </Sheet>
  )
}
