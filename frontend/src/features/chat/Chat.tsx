import { App, Button, Empty, Spin } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { api, qs } from '../../api/client'
import { useAuth } from '../../app/auth'
import { Keep, useBack, useClosing } from '../../app/motion'
import { useMobile } from '../../app/useMobile'
import { useMobileTabs } from '../../layout/tabs'
import { Ic } from './ic'
import { Info } from './Info'
import { filterRooms, isInbox, preview, roomTitle, unmark, type Filter } from './logic'
import { prime, primed } from './prime'
import { Compose, Line, Mark, plain, Search, Sec, usePeople, useRooms } from './Pick'
import { PushBanner } from './push'
import { useChatLive } from './socket'
import { Thread } from './Thread'
import type { Hit, Room, Tile } from './types'
import { Avatar, TeamIcon, when } from './ui'
import { goBack } from '../../app/history'

const FILTERS: [Filter, string][] = [['all', 'Tất cả'], ['unread', 'Chưa đọc'], ['wait', 'Chờ nhận'], ['team', 'Đội'], ['dm', 'Cá nhân']]

/** Câu hỏi trong hộp thư chung: của đội nào, ai đang trả lời. */
function askTag(r: Room, uid: number) {
  const s = r.status === 'NEW' ? 'Chờ nhận' : r.status === 'DONE' ? 'Đã xong' : r.assignee_id === uid ? 'Bạn đang trả lời' : `${r.assignee_name} đang trả lời`
  return <span className={'tag ' + r.status}>{s} · {r.team_name}</span>
}

/** Cột thông tin trên máy tính: vỏ giữ nguyên khi đổi phòng nên không trượt lại từ đầu. */
function Side({ bare, children }: { bare: boolean; children: ReactNode }) {
  const out = useClosing()
  return bare ? <>{children}</> : <div className={'ch-side' + (out ? ' leaving' : '')}>{children}</div>
}

export function ChatPage() {
  const { me } = useAuth()
  const uid = me!.user_id
  const mobile = useMobile()
  const isTab = useMobileTabs().some((t) => t.code === '2101')
  const live = useChatLive()
  const nav = useNavigate()
  const loc = useLocation()
  const leave = useBack()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [sp] = useSearchParams()
  const rid = Number(sp.get('r')) || 0
  const mid = Number(sp.get('m')) || undefined
  const q = useRooms(live ? 120_000 : 10_000)
  const [f, setF] = useState<Filter>('all')
  const [s, setS] = useState('')
  const [compose, setCompose] = useState(false)
  const [info, setInfo] = useState(() => !mobile && window.innerWidth >= 1500)
  const find = useDeferredValue(s.trim())
  const people = usePeople()
  const hits = useQuery({ queryKey: ['chat', 'search', find], queryFn: () => api.get<Hit[]>('/chat/search' + qs({ q: find })), enabled: find.length >= 2 })

  const go = (id: number, m?: number) => nav('/f/2101' + qs({ r: id, m }), { replace: !mobile && !!rid, state: { list: true } })
  const shut = () => { if (mobile) setInfo(false) }
  const open = async (b: { user_id?: number; team_id?: number }) => {
    try {
      const r = await api.post<{ id: number }>('/chat/open', b)
      await Promise.race([prime(qc, r.id), new Promise((f) => setTimeout(f, 250))])
      setS(''); setCompose(false); shut()
      go(r.id)
    } catch (e: any) { message.error(e.message) }
  }
  const back = () => { setInfo(false); if ((loc.state as any)?.list) goBack(nav); else nav('/f/2101', { replace: true }) }

  // Bấm thông báo lúc đang soạn tin mới hoặc xem thông tin phòng: đóng khung đó lại, nếu không nó che phòng vừa mở
  useEffect(() => { setCompose(false); shut() }, [loc.key]) // eslint-disable-line react-hooks/exhaustive-deps

  const all = q.data?.rooms ?? []
  // Tải trước vài phòng đầu lúc rảnh: trên điện thoại chạm vào là có tin ngay
  const top = all.slice(0, 6).map((r) => r.id).join()
  useEffect(() => {
    let dead = false
    const t = setTimeout(async () => { for (const id of top.split(',').filter(Boolean)) { if (dead) return; if (!primed(qc, +id)) await prime(qc, +id) } }, 300)
    return () => { dead = true; clearTimeout(t) }
  }, [top, qc])
  const rooms = filterRooms(all, f, uid)
  const wait = f === 'wait' || all.some((r) => isInbox(r, uid)) // chỉ người có hộp thư đội mới cần lọc này
  const tiles = q.data?.teams ?? []
  const quiet = (r: Room) => r.muted || (isInbox(r, uid) && !!r.assignee_id && r.assignee_id !== uid)
  const unreadOf = (t: Tile) => all.filter((r) => r.team_id === t.id && !quiet(r)).reduce((n, r) => n + r.unread, 0)
  const match = (x: string) => plain(x).includes(plain(find))
  const foundTeams = tiles.filter((t) => match(t.name)), foundPeople = (people.data ?? []).filter((p) => p.id !== uid && match(p.name)).slice(0, 20)

  const list = (
    <div className="ch-list">
      <header className="ch-lh">
        {mobile && !isTab && <button className="ch-ib" aria-label="Quay lại" onClick={leave}><Ic n="back" s={26} w={2.2} /></button>}
        <h1>Tin nhắn</h1>
        <button className="ch-ib" aria-label="Soạn tin mới" onClick={() => setCompose(true)} data-testid="chat-new"><Ic n="pen" /></button>
      </header>
      <Search value={s} onChange={setS} placeholder="Tìm đội, người, tin nhắn" testId="chat-search" />
      {find ? (
        <div className="ch-scroll">
          <Sec title="Đội và người">{[
            ...foundTeams.map((t) => <Line key={'t' + t.id} a={<TeamIcon icon={t.icon} size={44} />} title={<Mark t={t.name} q={find} />} sub={t.member ? 'Đội của tôi' : 'Hộp thư chung'} onClick={() => open({ team_id: t.id })} />),
            ...foundPeople.map((p) => <Line key={'p' + p.id} a={<Avatar id={p.id} name={p.name} size={44} online={p.online} />} title={<Mark t={p.name} q={find} />} sub={p.dept} onClick={() => open({ user_id: p.id })} />),
          ]}</Sec>
          <Sec title="Tin nhắn">{(hits.data ?? []).map((h) => <Line key={h.id} a={<Avatar id={h.sender_id} name={h.sender_name} size={44} />} title={h.sender_id === uid ? 'Bạn' : h.sender_name} sub={<Mark t={unmark(h.body)} q={find} />} sub2={`${h.room_name}, ${when(h.created_at)}`} onClick={() => go(h.room_id, h.id)} />)}</Sec>
          {hits.isFetching && <Spin style={{ display: 'block', margin: 16 }} />}
          {find.length >= 2 && hits.isFetched && !hits.isFetching && !hits.data?.length && !foundTeams.length && !foundPeople.length && <p className="ch-none">Không tìm thấy kết quả nào.</p>}
        </div>
      ) : (
        <div className="ch-scroll">
          <PushBanner />
          {tiles.length > 0 && <nav className="ch-tiles" aria-label="Nhắn cho đội">
            {tiles.map((t) => { const n = unreadOf(t); return <button key={t.id} onClick={() => open({ team_id: t.id })}><span className="i"><TeamIcon icon={t.icon} size={52} />{n > 0 && <em aria-label={`${n} tin chưa đọc`}>{n > 99 ? '99+' : n}</em>}</span><span>{t.name}</span></button> })}
          </nav>}
          <div className={'ch-fil' + (wait ? ' five' : '')} role="group" aria-label="Lọc">{FILTERS.filter(([k]) => k !== 'wait' || wait).map(([k, t]) => <button key={k} aria-pressed={f === k} onClick={() => setF(k)}>{t}</button>)}</div>
          {q.isLoading && <Spin style={{ display: 'block', margin: 40 }} />}
          {q.isError && <Empty description="Chưa tải được danh sách"><Button onClick={() => q.refetch()}>Thử lại</Button></Empty>}
          {q.data && !rooms.length && <p className="ch-none">{f === 'unread' ? 'Đã đọc hết.' : f === 'wait' ? 'Không còn câu hỏi nào chờ nhận.' : 'Chưa có cuộc trò chuyện nào.'}</p>}
          {rooms.map((r) => {
            const inbox = isInbox(r, uid), n = r.unread, t = when(r.last_at)
            return (
              <button key={r.id} className={'ch-it' + (r.id === rid ? ' on' : '') + (n ? ' un' : '')} onPointerEnter={() => prime(qc, r.id)} onPointerDown={() => prime(qc, r.id)} onClick={() => go(r.id)} data-testid="chat-item">
                {r.kind === 'TEAM' || (r.kind === 'ASK' && !inbox) ? <TeamIcon icon={r.icon} /> : <Avatar id={r.peer_id!} name={r.peer_name ?? ''} online={r.online} />}
                <span className="m">
                  <span className="t"><b>{roomTitle(r, uid)}</b>{r.muted && <Ic n="mute" s={15} />}{t && <time>{t}</time>}</span>
                  <span className="s"><span>{preview(r, uid)}</span>{n > 0 && <em className={quiet(r) ? 'mute' : ''} aria-label={`${n} tin chưa đọc`}>{n > 99 ? '99+' : n}</em>}</span>
                  {inbox && askTag(r, uid)}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
  const side = info && rid > 0
  // Cột thông tin chỉ trượt khi tự tay mở, đóng; mở phòng thì cột có sẵn cùng lúc với phòng
  const [slide, setSlide] = useState(false)
  const toggle = (v: boolean) => { setSlide(true); setInfo(v) }
  useEffect(() => setSlide(false), [rid])
  const was = useRef(0) // phòng đang mở: nhảy tới tin khác trong cùng phòng thì không trượt lại
  useEffect(() => { was.current = rid }, [rid])
  return (
    <div className={'ch' + (mobile ? ' mob' : '') + (side && !mobile ? ' with-info' : '') + (rid ? ' deep' : '') + (slide ? ' mv' : '')}>
      {list}
      {mobile && rid > 0 && <div className="ch-back" />}
      <Keep>{rid > 0 ? <Thread key={`${rid}-${mid ?? ''}`} id={rid} jump={mid} onBack={back} onInfo={() => toggle(!info)} calm={was.current === rid} />
        : !mobile && <div className="ch-empty"><Ic n="help" s={44} w={1.3} /><p>Chọn một cuộc trò chuyện, hoặc bấm một đội để nhắn.</p></div>}</Keep>
      <Keep>{side && <Side bare={mobile}><Info key={rid} id={rid} onClose={() => toggle(false)} onDM={(user_id) => open({ user_id })} onJump={(m) => { shut(); go(rid, m) }} /></Side>}</Keep>
      <Keep>{compose && <Compose tiles={tiles} people={(people.data ?? []).filter((p) => p.id !== uid)} onPick={open} onClose={() => setCompose(false)} />}</Keep>
    </div>
  )
}
