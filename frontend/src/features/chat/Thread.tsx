import { ArrowDownOutlined, CloseOutlined, EllipsisOutlined, FileOutlined, InfoCircleOutlined, LeftOutlined, LockOutlined, PaperClipOutlined, PictureOutlined, PushpinOutlined, AuditOutlined, CheckSquareOutlined, RetweetOutlined, RollbackOutlined, SendOutlined, UndoOutlined, CopyOutlined } from '@ant-design/icons'
import { App, Button, Image, Spin } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import dayjs from 'dayjs'
import { api, ApiError, fileUrl } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { Sheet } from '../../components/Sheet'
import { TaskForm } from '../hrm/tasks/TaskDetail'
import { AttachSheet, CardView, useCardKinds } from './CardPicker'
import { linkify, mergeMessages, newKey, roomTitle, taskTitle, textOf } from './logic'
import { Compose, usePeople } from './Pick'
import { pushClear } from './pushClient'
import { onChat, useChatLive } from './socket'
import { ASK_STATUS, REACTIONS, type Card, type FileRef, type Msg, type Reaction, type Room, type RoomInfo, type Tile } from './types'
import { Avatar, dayName, TeamIcon } from './ui'
import { uploadFiles } from './upload'

type Page = { rev: number; messages: Msg[]; more?: boolean; delta: boolean }
type Pending = { key: string; body: string; files: File[]; refs?: FileRef[]; reply: Msg | null; card?: Card; state: 'sending' | 'fail'; err?: string }

const ACCEPT = '.jpg,.jpeg,.png,.webp,.gif,.heic,.pdf,.doc,.docx,.xls,.xlsx,.txt'
const isImage = (f: FileRef) => /\.(jpe?g|png|webp|gif)$/i.test(f.name)
/** Chữ đang gõ dở của từng phòng, giữ khi chuyển qua lại. */
const drafts = new Map<number, string>()

export const useRoomInfo = (id: number) => useQuery({ queryKey: ['chat', 'room', id], queryFn: () => api.get<RoomInfo>(`/chat/rooms/${id}`), retry: false })

async function copyText(s: string) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(s)
  const t = document.createElement('textarea') // http trong mạng nội bộ không có clipboard
  t.value = s
  t.style.position = 'fixed'
  t.style.opacity = '0'
  document.body.appendChild(t)
  t.select()
  document.execCommand('copy')
  t.remove()
}

/** Điện thoại: khung chat vừa đúng phần màn hình còn lại khi bàn phím mở. */
function useViewport(on: boolean) {
  const [v, setV] = useState<{ height: number; top: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!on || !vv) return
    const f = () => setV({ height: vv.height, top: vv.offsetTop })
    f()
    vv.addEventListener('resize', f)
    vv.addEventListener('scroll', f)
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { vv.removeEventListener('resize', f); vv.removeEventListener('scroll', f); document.body.style.overflow = old }
  }, [on])
  return on && v ? v : undefined
}

export function Thread({ id, jump, onBack, onInfo }: { id: number; jump?: number; onBack: () => void; onInfo?: () => void }) {
  const { me, can } = useAuth()
  const uid = me!.user_id
  const mobile = useMobile()
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const live = useChatLive()
  const info = useRoomInfo(id)
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [more, setMore] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [err, setErr] = useState('')
  const [pending, setPending] = useState<Pending[]>([])
  const [reply, setReply] = useState<Msg | null>(null)
  const [text, setText] = useState(drafts.get(id) ?? '')
  const [act, setAct] = useState<Msg | null>(null)
  const [fresh, setFresh] = useState(false)
  const [attach, setAttach] = useState(false)
  const [fwd, setFwd] = useState<Msg | null>(null)
  const [job, setJob] = useState<Msg | null>(null)
  const kinds = useCardKinds()
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const pickImg = useRef<HTMLInputElement>(null)
  const rev = useRef(-1)
  const busy = useRef(false)
  const dirty = useRef(false)
  const alive = useRef(true)
  const chain = useRef(Promise.resolve())
  const stick = useRef(true) // đang ở cuối: có tin mới thì cuộn theo
  const keep = useRef<number | null>(null) // tải tin cũ: giữ nguyên chỗ đang đọc
  const readTo = useRef(0)
  const vp = useViewport(mobile)

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

  const sync = useCallback(async () => {
    if (busy.current) { dirty.current = true; return }
    busy.current = true
    try {
      do {
        dirty.current = false
        const first = rev.current < 0
        const p = await api.get<Page>(`/chat/rooms/${id}/messages` + (first ? (jump ? `?from=${jump}` : '') : `?after_rev=${rev.current}`))
        if (!alive.current) return
        rev.current = p.rev
        if (p.delta) setMsgs((l) => mergeMessages(l, p.messages))
        else { setMsgs(p.messages); setMore(!!p.more); setLoaded(true) }
        setErr('')
      } while (dirty.current)
    } catch (e: any) {
      if (alive.current && e instanceof ApiError && (e.status === 404 || e.status === 403)) setErr(e.message)
      else if (alive.current && rev.current < 0) setErr('Chưa tải được tin nhắn. Kiểm tra mạng rồi thử lại.')
    } finally { busy.current = false }
  }, [id, jump])

  useEffect(() => {
    sync()
    return onChat((e) => {
      if (e.t === 'ready' || (e.room === id && e.t === 'room')) sync()
      if (e.t !== 'list' && (e.t === 'ready' || e.room === id)) qc.invalidateQueries({ queryKey: ['chat', 'room', id] })
    })
  }, [id, sync, qc])
  useEffect(() => {
    if (live) return
    const t = setInterval(() => { sync(); qc.invalidateQueries({ queryKey: ['chat', 'room', id] }) }, 8000)
    return () => clearInterval(t)
  }, [live, sync, id, qc])

  // Đánh dấu đã đọc khi màn đang mở thật
  const last = msgs[msgs.length - 1]?.id ?? 0
  useEffect(() => {
    const f = () => {
      if (document.visibilityState !== 'visible' || last <= readTo.current) return
      readTo.current = last
      pushClear(id).catch(() => {})
      api.post(`/chat/rooms/${id}/read`, { last_id: last }).then(() => {
        qc.invalidateQueries({ queryKey: ['chat', 'rooms'] })
        qc.invalidateQueries({ queryKey: ['badges'] })
      }).catch(() => { readTo.current = 0 })
    }
    f()
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [last, id, qc])

  const keys = new Set(msgs.map((m) => m.client_key).filter(Boolean))
  const waiting = pending.filter((p) => !keys.has(p.key))

  const toEnd = useCallback(() => { const b = box.current; if (b) b.scrollTop = b.scrollHeight; stick.current = true; setFresh(false) }, [])
  const jumped = useRef(false)
  useLayoutEffect(() => {
    const b = box.current
    if (!b || !loaded) return
    if (jump && !jumped.current) {
      jumped.current = true
      const el = b.querySelector(`[data-mid="${jump}"]`)
      if (el) { stick.current = false; el.scrollIntoView({ block: 'center' }); el.classList.add('hit'); return }
      message.info('Tin này quá cũ, đang hiện các tin gần đây')
    }
    if (keep.current != null) { b.scrollTop = b.scrollHeight - keep.current; keep.current = null; return }
    if (stick.current) toEnd()
    else setFresh(true)
  }, [last, waiting.length, loaded, msgs[0]?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (stick.current) toEnd() }, [vp?.height, toEnd])

  const older = async () => {
    const b = box.current
    if (busy.current || !b || !msgs.length) return
    busy.current = true
    try {
      const p = await api.get<Page>(`/chat/rooms/${id}/messages?before=${msgs[0].id}`)
      if (!alive.current) return
      keep.current = b.scrollHeight - b.scrollTop
      setMsgs((l) => [...p.messages.filter((m) => m.id < (l[0]?.id ?? Infinity)), ...l])
      setMore(!!p.more)
    } catch (e: any) { message.error(e.message) } finally {
      busy.current = false
      if (dirty.current) sync()
    }
  }
  const onScroll = () => {
    const b = box.current!
    stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60
    if (stick.current && fresh) setFresh(false)
    if (b.scrollTop < 80 && more && keep.current == null) older()
  }

  const push = (p: Pending) => {
    chain.current = chain.current.then(async () => {
      try {
        if (p.files.length && !p.refs) p.refs = await uploadFiles(p.files)
        const m = await api.post<Msg>(`/chat/rooms/${id}/messages`, { body: p.body, client_key: p.key, reply_to: p.reply?.id ?? null, file_ids: p.refs?.map((f) => f.id) ?? [], card: p.card && { kind: p.card.kind, id: p.card.id } })
        if (!alive.current) return
        setMsgs((l) => mergeMessages(l, [m]))
        setPending((l) => l.filter((x) => x.key !== p.key))
      } catch (e: any) {
        if (alive.current) setPending((l) => l.map((x) => (x.key === p.key ? { ...x, refs: p.refs, state: 'fail', err: e instanceof ApiError ? e.message : 'Chưa gửi được, kiểm tra mạng' } : x)))
      }
    })
  }
  const send = (files: File[] = [], card?: Card, to = reply) => {
    const extra = files.length > 0 || !!card
    const body = extra ? '' : text.trim()
    if (!body && !extra) return
    const p: Pending = { key: newKey(), body, files, card, reply: to, state: 'sending' }
    stick.current = true
    setPending((l) => [...l, p])
    setReply(null)
    if (!extra) { setText(''); drafts.delete(id) }
    push(p)
  }
  const sendFiles = (l: FileList | File[] | null) => {
    const f = [...(l ?? [])]
    if (!f.length) return
    if (f.length > 10) { message.warning('Mỗi lần gửi tối đa 10 tệp'); return }
    if (f.some((x) => x.size > 25 * 1024 * 1024)) { message.warning('Tệp lớn quá 25 MB'); return }
    send(f)
  }
  const retry = (p: Pending) => { const n = { ...p, state: 'sending' as const }; setPending((l) => l.map((x) => (x.key === p.key ? n : x))); push(n) }

  // Ô nhập tự cao lên theo nội dung
  useLayoutEffect(() => { const t = input.current; if (t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, 132) + 'px' } }, [text])

  const call = async (path: string, body: any, ok?: string) => {
    try { await api.post(path, body); if (ok) message.success(ok); sync(); info.refetch() } catch (e: any) { message.error(e.message) }
  }
  const claim = () => {
    const r = info.data?.room
    if (r?.status === 'DOING' && r.assignee_id !== uid) modal.confirm({ title: 'Nhận thay?', content: `${r.assignee_name} đang trả lời cuộc này. Bạn nhận thay chứ?`, okText: 'Nhận thay', cancelText: 'Để nguyên', onOk: () => call(`/chat/rooms/${id}/claim`, { take: true }) })
    else call(`/chat/rooms/${id}/claim`, {})
  }

  const toTickets = async (m: Msg) => {
    try {
      const r = await api.post<{ created: number; duplicate: string }>(`/chat/messages/${m.id}/tickets`, {})
      message.success(`Đã đưa ${r.created} ảnh vào soát phiếu`)
      if (r.duplicate) message.warning(r.duplicate)
      sync()
      qc.invalidateQueries({ queryKey: ['badges'] })
    } catch (e: any) { message.error(e.message) }
  }

  const d = info.data
  const room = d?.room
  const title = room ? roomTitle(room, uid) : ''
  const ask = room?.kind === 'ASK'
  const lastMine = [...msgs].reverse().find((m) => m.sender_id != null)
  const seen = lastMine && lastMine.sender_id === uid && !lastMine.recalled ? (d?.members ?? []).filter((m) => m.id !== uid && m.last_read_id >= lastMine.id) : []
  const fatal = err && !loaded

  return (
    <section className={'ch-th' + (mobile ? ' full' : '')} style={vp ? { height: vp.height, top: vp.top } : undefined} aria-label={title ? `Trò chuyện: ${title}` : 'Trò chuyện'} data-testid="chat-thread">
      <header>
        {mobile && <button className="ibtn" aria-label="Quay lại" onClick={onBack}><LeftOutlined /></button>}
        {room && (room.kind === 'TEAM' || (ask && !d?.in_team) ? <TeamIcon icon={room.icon} size={38} /> : <Avatar id={room.peer_id ?? 0} name={title} size={38} online={room.online} />)}
        <div className="t"><b>{title}</b><span>
          {room?.kind === 'TEAM' && `${d!.members.length} người`}
          {ask && (d!.in_team ? `Hỏi ${room!.team_name}${room!.peer_dept ? ' · ' + room!.peer_dept : ''}` : `${d!.members.length - 1} người cùng nhận tin`)}
          {room?.kind === 'DM' && (room.online ? 'Đang mở app' : room.peer_dept || 'Nhắn riêng')}
        </span></div>
        {onInfo && <button className="ibtn" aria-label="Thông tin" onClick={onInfo} data-testid="chat-info"><InfoCircleOutlined /></button>}
      </header>
      {ask && d!.in_team && (
        <div className="ch-ask" data-testid="chat-ask">
          <span className={'pill ' + ASK_STATUS[room!.status!].c}>{ASK_STATUS[room!.status!].t}</span>
          <span className="w">{room!.assignee_name && (room!.assignee_id === uid ? 'Bạn trả lời' : room!.assignee_name)}</span>
          {room!.status !== 'DONE' && room!.assignee_id === uid
            ? <Button onClick={() => call(`/chat/rooms/${id}/done`, {})}>Đánh dấu xong</Button>
            : !d!.closed && <Button type={room!.status === 'NEW' ? 'primary' : 'default'} onClick={claim}>{room!.status === 'DOING' ? 'Nhận thay' : room!.status === 'DONE' ? 'Mở lại' : 'Nhận trả lời'}</Button>}
        </div>
      )}
      {ask && !d!.in_team && !d!.closed && d!.members.length < 2 && <div className="ch-off" role="status">{room!.team_name} chưa có thành viên nên chưa ai đọc được tin. Báo quản trị thêm người vào đội.</div>}
      {ask && !d!.in_team && <div className="ch-note"><LockOutlined /> Chỉ bạn và {room!.team_name} thấy cuộc trò chuyện này.</div>}
      {d?.pinned && (
        <div className="ch-pin">
          <button onClick={() => { const el = box.current?.querySelector(`[data-mid="${d.pinned!.id}"]`); if (el) el.scrollIntoView({ block: 'center' }); else message.info('Tin ghim nằm ở phần cũ hơn, kéo lên để xem') }}><PushpinOutlined /><span>{textOf(d.pinned)}</span></button>
          {d.can_send && <button className="ibtn" aria-label="Bỏ ghim" onClick={() => call(`/chat/rooms/${id}/pin`, { message_id: null })}><CloseOutlined /></button>}
        </div>
      )}
      {fatal ? <div className="ch-empty"><p>{err}</p><Button onClick={() => { setErr(''); sync(); info.refetch() }}>Thử lại</Button></div> : (
        <div className="ch-ms" ref={box} onScroll={onScroll} data-testid="chat-messages" role="log" aria-live="polite" tabIndex={0}>
          {!loaded && <Spin style={{ margin: 'auto' }} />}
          {loaded && more && <Button type="link" onClick={older} style={{ alignSelf: 'center' }}>Xem tin cũ hơn</Button>}
          {loaded && !msgs.length && !waiting.length && <div className="ch-empty"><p>{d?.can_send === false ? 'Chưa có tin nhắn.' : 'Chưa có tin nhắn. Gửi tin đầu tiên nhé.'}</p></div>}
          <Image.PreviewGroup>
            {msgs.map((m, i) => {
              const prev = msgs[i - 1]
              const newDay = !prev || !dayjs(prev.created_at).isSame(m.created_at, 'day')
              const head = newDay || prev?.sender_id !== m.sender_id
              return (
                <Fragment key={m.id}>
                  {newDay && <div className="ch-day">{dayName(m.created_at)}</div>}
                  {m.sender_id == null ? <div className="ch-sys" data-mid={m.id}>{m.body}</div>
                    : <Bubble m={m} mine={m.sender_id === uid} head={head} role={ask && m.sender_id !== room!.peer_id ? room!.team_name : null} dm={room?.kind === 'DM'} onAct={() => setAct(m)} />}
                </Fragment>
              )
            })}
          </Image.PreviewGroup>
          {waiting.map((p) => (
            <div className="ch-m me" key={p.key}>
              <div className="b wait">
                {p.reply && <Quote name={p.reply.sender_name} body={textOf(p.reply)} />}
                {p.body && <div className="x">{p.body}</div>}
                {p.card && <CardView c={p.card} />}
                {p.files.map((f, i) => <div className="ch-f" key={i}><FileOutlined /><span>{f.name}</span></div>)}
              </div>
              {p.state === 'sending' ? <span className="ch-seen">Đang gửi…</span> : (
                <span className="ch-seen bad" role="alert">{p.err}. <Button type="link" size="small" onClick={() => retry(p)}>Gửi lại</Button><Button type="link" size="small" danger onClick={() => setPending((l) => l.filter((x) => x.key !== p.key))}>Bỏ</Button></span>
              )}
            </div>
          ))}
          {seen.length > 0 && !waiting.length && <span className="ch-seen" data-testid="chat-seen">{room?.kind === 'DM' ? 'Đã xem' : `${seen.length} người đã xem`}</span>}
        </div>
      )}
      {fresh && !fatal && <button className="ch-new" onClick={toEnd}><ArrowDownOutlined /> Tin mới</button>}
      {!live && loaded && <div className="ch-off" role="status">Mất kết nối trực tiếp, đang nối lại…</div>}
      {err && loaded && <div className="ch-off" role="alert">{err}</div>}
      {d && !fatal && (d.can_send && !err ? (
        <footer>
          {reply && <div className="ch-re"><Quote name={reply.sender_name} body={textOf(reply)} /><button className="ibtn" aria-label="Bỏ trả lời" onClick={() => setReply(null)}><CloseOutlined /></button></div>}
          <div className="ch-in">
            <button className="ibtn" aria-label="Gửi kèm" onClick={() => (kinds.length ? setAttach(true) : pick.current?.click())}><PaperClipOutlined /></button>
            <button className="ibtn" aria-label="Gửi ảnh" onClick={() => pickImg.current?.click()}><PictureOutlined /></button>
            <textarea ref={input} rows={1} value={text} maxLength={4000} aria-label="Nội dung tin nhắn" placeholder={mobile ? 'Nhắn tin' : `Nhắn cho ${ask && d.in_team ? title : room?.kind === 'DM' ? title : room?.team_name}`} data-testid="chat-input"
              onChange={(e) => { setText(e.target.value); drafts.set(id, e.target.value) }}
              onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); sendFiles(e.clipboardData.files) } }}
              // Bộ gõ tiếng Việt đang ghép chữ thì Enter là chốt chữ, không phải gửi
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !mobile && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); send() } }} />
            <button className="ibtn go" aria-label="Gửi" disabled={!text.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => send()} data-testid="chat-send"><SendOutlined /></button>
          </div>
          <input ref={pick} type="file" hidden multiple accept={ACCEPT} data-testid="chat-file" onChange={(e) => { sendFiles(e.target.files); e.target.value = '' }} />
          <input ref={pickImg} type="file" hidden multiple accept="image/*" onChange={(e) => { sendFiles(e.target.files); e.target.value = '' }} />
        </footer>
      ) : <footer className="ro">{d.closed ? 'Cuộc trò chuyện đã đóng, chỉ xem lại được.' : err ? '' : 'Kênh thông báo: chỉ trưởng đội và quản trị được gửi.'}</footer>)}

      {act && (
        <Sheet title={<span className="ch-act-t">{textOf(act)}</span>} onClose={() => setAct(null)}>
          <div className="ch-act">
            <div className="rx">{REACTIONS.map((r) => <button key={r.k} aria-pressed={act.my_reaction === r.k} onClick={() => { call(`/chat/messages/${act.id}/react`, { kind: act.my_reaction === r.k ? '' : r.k }); setAct(null) }}>{r.t}</button>)}</div>
            {d?.can_send && <button onClick={() => { setReply(act); setAct(null); setTimeout(() => input.current?.focus(), 300) }}><RollbackOutlined /> Trả lời</button>}
            {d?.can_send && <button onClick={() => { const un = d.pinned?.id === act.id; call(`/chat/rooms/${id}/pin`, { message_id: un ? null : act.id }, un ? 'Đã bỏ ghim' : 'Đã ghim'); setAct(null) }}><PushpinOutlined /> {d.pinned?.id === act.id ? 'Bỏ ghim' : 'Ghim lên đầu'}</button>}
            {can('2101', 'A') && <button onClick={() => { setFwd(act); setAct(null) }}><RetweetOutlined /> Chuyển tiếp</button>}
            {can('1302', 'A') && !act.card && <button onClick={() => { setJob(act); setAct(null) }}><CheckSquareOutlined /> Giao thành việc</button>}
            {can('1501', 'A') && act.files.some(isImage) && <button onClick={() => { toTickets(act); setAct(null) }}><AuditOutlined /> Đưa ảnh vào soát phiếu cân</button>}
            {act.body && <button onClick={() => { copyText(act.body).then(() => message.success('Đã sao chép')).catch(() => message.error('Không sao chép được')); setAct(null) }}><CopyOutlined /> Sao chép</button>}
            {act.sender_id === uid && dayjs().diff(act.created_at, 'hour') < 24 && <button className="bad" onClick={() => { const m = act; setAct(null); modal.confirm({ title: 'Thu hồi tin này?', content: 'Nội dung bị xóa với tất cả mọi người.', okText: 'Thu hồi', okButtonProps: { danger: true }, cancelText: 'Giữ lại', onOk: () => call(`/chat/messages/${m.id}/recall`, {}) }) }}><UndoOutlined /> Thu hồi</button>}
          </div>
        </Sheet>
      )}
      {attach && <AttachSheet onClose={() => setAttach(false)} onFile={() => { setAttach(false); pick.current?.click() }} onCard={(c) => { setAttach(false); send([], c) }} />}
      {fwd && <Forward m={fwd} onClose={() => setFwd(null)} />}
      {job && <TaskForm id={null} init={{ title: taskTitle(job.body), description: job.body ? `${job.body}\n\n(Từ tin nhắn của ${job.sender_name})` : `Từ tin nhắn của ${job.sender_name}` }} onClose={() => setJob(null)}
        onSaved={(t) => { setJob(null); if (t && d?.can_send) send([], { kind: 'TASK', id: t.id, title: t.task_no, sub: '', feature: '1303', link: `/f/1303?task=${t.id}` }, job) }} />}
    </section>
  )
}

function Forward({ m, onClose }: { m: Msg; onClose: () => void }) {
  const { me } = useAuth()
  const { message } = App.useApp()
  const people = usePeople()
  const q = useQuery({ queryKey: ['chat', 'rooms'], queryFn: () => api.get<{ rooms: Room[]; teams: Tile[] }>('/chat/rooms') })
  const key = useRef(newKey())
  const busy = useRef(false)
  const go = async (to: { user_id?: number; team_id?: number }) => {
    if (busy.current) return
    busy.current = true
    try {
      await api.post(`/chat/messages/${m.id}/forward`, { ...to, client_key: key.current })
      message.success('Đã chuyển tiếp')
      onClose()
    } catch (e: any) { message.error(e.message); key.current = newKey() } finally { busy.current = false }
  }
  return <Compose title="Chuyển tiếp tới" tiles={q.data?.teams ?? []} people={(people.data ?? []).filter((p) => p.id !== me!.user_id)} onPick={go} onClose={onClose} />
}

function Quote({ name, body }: { name: string | null; body: string | null }) {
  return <div className="q"><b>{name}</b><span>{body || '[Tệp đính kèm]'}</span></div>
}

function Bubble({ m, mine, head, role, dm, onAct }: { m: Msg; mine: boolean; head: boolean; role: string | null; dm?: boolean; onAct: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const stop = () => clearTimeout(timer.current)
  const rx = Object.entries(m.reactions) as [Reaction, number][]
  const imgs = m.files.filter(isImage)
  return (
    <div className={'ch-m' + (mine ? ' me' : '') + (head ? ' head' : '')} data-mid={m.id} data-testid="chat-msg">
      {!mine && <span className="a">{head && <Avatar id={m.sender_id!} name={m.sender_name ?? ''} size={32} />}</span>}
      <div className="c">
        {!mine && head && !dm && <span className="n"><b>{m.sender_name}</b>{role && ` · ${role}`}</span>}
        <div className="r">
          <div className={'b' + (m.recalled ? ' gone' : '')}
            onTouchStart={() => { if (!m.recalled) timer.current = setTimeout(onAct, 450) }} onTouchEnd={stop} onTouchMove={stop} onTouchCancel={stop}
            onContextMenu={(e) => { if (!m.recalled && window.matchMedia('(pointer: coarse)').matches) e.preventDefault() }}>
            {m.recalled ? 'Tin nhắn đã thu hồi' : (
              <>
                {m.fwd_name && <div className="fw"><RetweetOutlined /> Chuyển tiếp từ {m.fwd_name}</div>}
                {m.reply_to && <Quote name={m.reply_name} body={m.reply_body} />}
                {m.card && <CardView c={m.card} />}
                {m.files_gone > 0 && <div className="fw"><FileOutlined /> {m.files_gone} tệp đã hết hạn lưu</div>}
                {imgs.length > 0 && <div className={'ch-imgs' + (imgs.length > 1 ? ' many' : '')}>{imgs.map((f) => <Image key={f.id} src={fileUrl(f.id)} alt={f.name} />)}</div>}
                {m.files.filter((f) => !isImage(f)).map((f) => <button className="ch-f" key={f.id} onClick={() => window.open(fileUrl(f.id), '_blank', 'noopener')}><FileOutlined /><span>{f.name}<small>{f.size > 1e6 ? (f.size / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1000)) + ' KB'}</small></span></button>)}
                {m.body && <div className="x">{linkify(m.body).map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.t}</a> : p.t))}</div>}
              </>
            )}
            <time>{dayjs(m.created_at).format('HH:mm')}</time>
          </div>
          {!m.recalled && <button className="ibtn o" aria-label="Thao tác với tin này" onClick={onAct}><EllipsisOutlined /></button>}
        </div>
        {rx.length > 0 && <span className="ch-rx">{REACTIONS.filter((x) => m.reactions[x.k]).map((x) => <i key={x.k} className={m.my_reaction === x.k ? 'on' : ''}>{x.t} · {m.reactions[x.k]}</i>)}</span>}
      </div>
    </div>
  )
}
