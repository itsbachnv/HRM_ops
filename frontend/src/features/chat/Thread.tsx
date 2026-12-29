import { App, Button, Image, Spin } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import dayjs from 'dayjs'
import { api, ApiError, fileUrl } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { TaskForm } from '../hrm/tasks/TaskDetail'
import { Bubble, FileBox, isImage, Quote, Rich } from './Bubble'
import { AttachTray, CardView } from './CardPicker'
import { Ic } from './ic'
import { useRoomInfo } from './Info'
import { joined, mergeMessages, newKey, roomTitle, taskTitle, textOf } from './logic'
import { Menu, type Action } from './Menu'
import { Forward } from './Pick'
import { pushClear } from './pushClient'
import { onChat, useChatLive } from './socket'
import type { Card, FileRef, Msg } from './types'
import { Avatar, dayName, TeamIcon } from './ui'
import { uploadFiles } from './upload'

type Page = { rev: number; messages: Msg[]; more?: boolean; delta: boolean; read_id?: number }
type Pending = { key: string; body: string; files: File[]; refs?: FileRef[]; reply: Msg | null; card?: Card; state: 'sending' | 'fail'; err?: string }

const ACCEPT = '.jpg,.jpeg,.png,.webp,.gif,.heic,.pdf,.doc,.docx,.xls,.xlsx,.txt'
/** Chữ đang gõ dở của từng phòng, giữ khi chuyển qua lại. */
const drafts = new Map<number, string>()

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
  const [act, setAct] = useState<{ m: Msg; at: DOMRect } | null>(null)
  const [mark, setMark] = useState(0) // tin đầu tiên chưa đọc lúc mở phòng
  const [view, setView] = useState({ on: false, i: 0 }) // ảnh đang xem lớn
  const [fmt, setFmt] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [attach, setAttach] = useState(false)
  const [fwd, setFwd] = useState<Msg | null>(null)
  const [job, setJob] = useState<Msg | null>(null)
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
        else {
          setMsgs(p.messages); setMore(!!p.more); setLoaded(true)
          if (first && !jump && p.read_id) setMark(p.messages.find((m) => m.id > p.read_id! && m.sender_id != null && m.sender_id !== uid)?.id ?? 0)
        }
        setErr('')
      } while (dirty.current)
    } catch (e: any) {
      if (alive.current && e instanceof ApiError && (e.status === 404 || e.status === 403)) setErr(e.message)
      else if (alive.current && rev.current < 0) setErr('Chưa tải được tin nhắn. Kiểm tra mạng rồi thử lại.')
    } finally { busy.current = false }
  }, [id, jump, uid])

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
  const marked = useRef(false)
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
    // Nhiều tin chưa đọc hơn một màn hình: đứng ở vạch "Tin chưa đọc" thay vì cuộn tuột xuống cuối
    const line = !marked.current && b.querySelector<HTMLElement>('.ch-nw')
    marked.current = true
    if (line && b.scrollHeight - line.offsetTop > b.clientHeight) { stick.current = false; b.scrollTop = line.offsetTop - 12; setFresh(true); return }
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
    setMark(0)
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

  const toTickets = async (m: Msg, file_id?: number) => {
    try {
      const r = await api.post<{ created: number; duplicate: string }>(`/chat/messages/${m.id}/tickets`, { file_id })
      message.success(`Đã đưa ${r.created} ảnh vào soát phiếu`)
      if (r.duplicate) message.warning(r.duplicate)
      sync()
      qc.invalidateQueries({ queryKey: ['badges'] })
    } catch (e: any) { message.error(e.message) }
  }

  // Định dạng chữ: *chữ* là in đậm, dòng bắt đầu bằng "- " là gạch đầu dòng
  const format = (kind: 'bold' | 'list') => {
    const t = input.current!
    const [a, b] = [t.selectionStart, t.selectionEnd]
    let next: string, from: number, to: number
    if (kind === 'bold') {
      const sel = text.slice(a, b)
      const l = sel.length - sel.trimStart().length, core = sel.trim()
      next = text.slice(0, a + l) + '*' + core + '*' + text.slice(a + l + core.length)
      from = a + l + 1; to = from + core.length
    } else {
      const s0 = text.lastIndexOf('\n', a - 1) + 1
      const lines = text.slice(s0, b).split('\n')
      const on = lines.every((x) => /^- /.test(x))
      const out = lines.map((x) => (on ? x.slice(2) : /^- /.test(x) ? x : '- ' + x)).join('\n')
      next = text.slice(0, s0) + out + text.slice(b)
      from = to = s0 + out.length
    }
    setText(next); drafts.set(id, next)
    requestAnimationFrame(() => { t.focus(); t.setSelectionRange(from, to) })
  }

  const d = info.data
  const room = d?.room
  const title = room ? roomTitle(room, uid) : ''
  const ask = room?.kind === 'ASK'
  const team = room?.kind === 'TEAM' || (ask && !d?.in_team)
  const lastMine = [...msgs].reverse().find((m) => m.sender_id != null)
  const seen = lastMine && lastMine.sender_id === uid && !lastMine.recalled ? (d?.members ?? []).filter((m) => m.id !== uid && m.last_read_id >= lastMine.id) : []
  const fatal = err && !loaded
  const pics = msgs.flatMap((m) => (m.recalled ? [] : m.files.filter(isImage).map((f) => ({ f, m }))))
  const pic = pics[view.i]
  const unview = () => setView((v) => ({ ...v, on: false }))
  const canTicket = can('1501', 'A'), canFwd = can('2101', 'A')
  const face = (size: number) => room && (team ? <TeamIcon icon={room.icon} size={size} /> : <Avatar id={room.peer_id ?? 0} name={title} size={size} online={room.online} />)

  const actions = (m: Msg): Action[] => {
    const l: (Action | false | undefined)[] = [
      d?.can_send && { n: 'reply', t: 'Trả lời', f: () => { setReply(m); setTimeout(() => input.current?.focus(), 60) } },
      canFwd && { n: 'fwd', t: 'Chuyển tiếp', f: () => setFwd(m) },
      can('1302', 'A') && !m.card && { n: 'task', t: 'Giao thành việc', f: () => setJob(m) },
      canTicket && m.files.some(isImage) && { n: 'scale', t: 'Đưa ảnh vào soát phiếu cân', f: () => toTickets(m) },
      d?.can_send && { n: 'pin', t: d.pinned?.id === m.id ? 'Bỏ ghim' : 'Ghim lên đầu', f: () => { const un = d.pinned?.id === m.id; call(`/chat/rooms/${id}/pin`, { message_id: un ? null : m.id }, un ? 'Đã bỏ ghim' : 'Đã ghim') } },
      !!m.body && { n: 'copy', t: 'Sao chép', f: () => { copyText(m.body).then(() => message.success('Đã sao chép')).catch(() => message.error('Không sao chép được')) } },
      m.sender_id === uid && dayjs().diff(m.created_at, 'hour') < 24 && { n: 'undo', t: 'Thu hồi', bad: true, f: () => { modal.confirm({ title: 'Thu hồi tin này?', content: 'Nội dung bị xóa với tất cả mọi người.', okText: 'Thu hồi', okButtonProps: { danger: true }, cancelText: 'Giữ lại', onOk: () => call(`/chat/messages/${m.id}/recall`, {}) }) } },
    ]
    return l.filter((x): x is Action => !!x).map((x) => ({ ...x, f: () => { setAct(null); x.f() } }))
  }

  return (
    <section className={'ch-th' + (mobile ? ' full' : '')} style={vp ? { height: vp.height, top: vp.top } : undefined} aria-label={title ? `Trò chuyện: ${title}` : 'Trò chuyện'} data-testid="chat-thread">
      <header>
        {mobile && <button className="ch-ib" aria-label="Quay lại" onClick={onBack}><Ic n="back" s={26} w={2.2} /></button>}
        <button className="who" onClick={onInfo} tabIndex={-1}>{face(40)}
          <span className="t"><b>{title}</b><span>
            {room?.kind === 'TEAM' && `${d!.members.length} người`}
            {ask && (d!.in_team ? `Hỏi ${room!.team_name}${room!.peer_dept ? ', ' + room!.peer_dept : ''}` : room!.status === 'DOING' ? `${room!.assignee_name} đang trả lời` : `${d!.members.length - 1} người cùng nhận tin`)}
            {room?.kind === 'DM' && (room.online ? 'Đang mở app' : room.peer_dept || 'Nhắn riêng')}
          </span></span></button>
        {onInfo && <button className="ch-ib" aria-label="Thông tin" onClick={onInfo} data-testid="chat-info"><Ic n="info" /></button>}
      </header>
      {ask && d!.in_team && (
        <div className="ch-ask" data-testid="chat-ask">
          <span>{room!.status === 'NEW' ? 'Chưa ai nhận câu hỏi này' : room!.status === 'DONE' ? 'Đã trả lời xong' : room!.assignee_id === uid ? 'Bạn đang trả lời' : `${room!.assignee_name} đang trả lời`}</span>
          {room!.status !== 'DONE' && room!.assignee_id === uid
            ? <button className="ch-btn s" onClick={() => call(`/chat/rooms/${id}/done`, {})}>Đánh dấu xong</button>
            : !d!.closed && <button className={'ch-btn' + (room!.status === 'NEW' ? '' : ' s')} onClick={claim}>{room!.status === 'DOING' ? 'Nhận thay' : room!.status === 'DONE' ? 'Mở lại' : 'Nhận trả lời'}</button>}
        </div>
      )}
      {ask && !d!.in_team && !d!.closed && d!.members.length < 2 && <div className="ch-off" role="status">{room!.team_name} chưa có thành viên nên chưa ai đọc được tin. Báo quản trị thêm người vào đội.</div>}
      {d?.pinned && (
        <div className="ch-pin">
          <button onClick={() => { const el = box.current?.querySelector(`[data-mid="${d.pinned!.id}"]`); if (el) el.scrollIntoView({ block: 'center' }); else message.info('Tin ghim nằm ở phần cũ hơn, kéo lên để xem') }}><Ic n="pin" s={18} /><span>{textOf(d.pinned)}</span></button>
          {d.can_send && <button className="ch-ib" aria-label="Bỏ ghim" onClick={() => call(`/chat/rooms/${id}/pin`, { message_id: null })}><Ic n="x" s={18} /></button>}
        </div>
      )}
      {fatal ? <div className="ch-empty"><p>{err}</p><Button onClick={() => { setErr(''); sync(); info.refetch() }}>Thử lại</Button></div> : (
        <div className="ch-ms" ref={box} onScroll={onScroll} data-testid="chat-messages" role="log" aria-live="polite" tabIndex={0}>
          {!loaded && <Spin style={{ margin: 'auto' }} />}
          {loaded && more && <Button type="link" onClick={older} style={{ alignSelf: 'center' }}>Xem tin cũ hơn</Button>}
          {loaded && !more && d && <div className="ch-hi">{face(64)}<b>{title}</b>
            {ask && !d.in_team && <span><Ic n="lock" s={15} /> Chỉ bạn và {room!.team_name} thấy cuộc trò chuyện này.</span>}
            {!msgs.length && !waiting.length && <span>{d.can_send ? 'Chưa có tin nhắn. Gửi tin đầu tiên nhé.' : 'Chưa có tin nhắn.'}</span>}</div>}
          <Image.PreviewGroup items={pics.map((x) => fileUrl(x.f.id))} preview={{
            visible: view.on, onVisibleChange: (on) => { if (!on) unview() }, current: view.i, onChange: (i) => setView((v) => ({ ...v, i })),
            toolbarRender: () => pic && (
              <>
                <div className="ch-vw-t"><b>{pic.m.sender_name}</b><small>{dayjs(pic.m.created_at).format('HH:mm, DD/MM/YYYY')}</small></div>
                <div className="ch-vw">
                  <a href={fileUrl(pic.f.id)} download={pic.f.name}><Ic n="down" />Tải về</a>
                  {canFwd && <button onClick={() => { unview(); setFwd(pic.m) }}><Ic n="fwd" />Chuyển tiếp</button>}
                  {canTicket && <button onClick={() => { unview(); toTickets(pic.m, pic.f.id) }}><Ic n="scale" />Soát phiếu</button>}
                </div>
              </>),
          }}>
            {msgs.map((m, i) => {
              const prev = msgs[i - 1]
              const newDay = !prev || !dayjs(prev.created_at).isSame(m.created_at, 'day')
              const mine = m.sender_id === uid
              const line = m.id === mark
              return (
                <Fragment key={m.id}>
                  {newDay && <div className="ch-day">{dayName(m.created_at)}</div>}
                  {line && <div className="ch-nw">Tin chưa đọc</div>}
                  {m.sender_id == null ? <div className="ch-sys" data-mid={m.id}>{m.body}</div>
                    : <Bubble m={m} mine={mine} head={line || !joined(prev, m)} tail={!joined(m, msgs[i + 1]) || msgs[i + 1].id === mark} name={room?.kind === 'DM' ? null : m.sender_name}
                      status={mine && m === lastMine && !m.recalled && !waiting.length && (seen.length ? <span data-testid="chat-seen"> · {room?.kind === 'DM' ? 'Đã xem' : `${seen.length} người đã xem`}</span> : ' · Đã gửi')}
                      onView={(f) => setView({ on: true, i: Math.max(0, pics.findIndex((x) => x.m.id === m.id && x.f.id === f)) })} onAct={(el) => setAct({ m, at: el.getBoundingClientRect() })} />}
                </Fragment>
              )
            })}
          </Image.PreviewGroup>
          {waiting.map((p) => (
            <div className="ch-m me head tail" key={p.key}><div className="c">
              <div className={'b' + (p.state === 'sending' ? ' wait' : '')}>
                {p.reply && <Quote label="Trả lời " name={p.reply.sender_name} body={textOf(p.reply)} />}
                {p.body && <div className="x"><Rich body={p.body} /></div>}
                {p.card && <CardView c={p.card} />}
                {p.files.map((f, i) => <div className="ch-f" key={i}><FileBox f={f} /></div>)}
              </div>
              {p.state === 'sending' ? <span className="tl">Đang gửi…</span> : (
                <span className="tl bad" role="alert">{p.err}. <button onClick={() => retry(p)}>Gửi lại</button><button onClick={() => setPending((l) => l.filter((x) => x.key !== p.key))}>Bỏ</button></span>
              )}
            </div></div>
          ))}
        </div>
      )}
      {fresh && !fatal && <button className="ch-new" onClick={toEnd}><Ic n="down" s={18} w={2.2} /> Tin mới</button>}
      {!live && loaded && <div className="ch-off" role="status">Mất kết nối trực tiếp, đang nối lại…</div>}
      {err && loaded && <div className="ch-off" role="alert">{err}</div>}
      {d && !fatal && (d.can_send && !err ? (
        <footer>
          {reply && <div className="ch-re"><Quote label="Trả lời " name={reply.sender_name} body={textOf(reply)} /><button className="ch-ib" aria-label="Bỏ trả lời" onClick={() => setReply(null)}><Ic n="x" s={20} /></button></div>}
          {fmt && <div className="ch-fmt" role="toolbar" aria-label="Định dạng chữ" onMouseDown={(e) => e.preventDefault()}>
            <button onClick={() => format('bold')}><Ic n="bold" s={18} w={2.4} /> In đậm</button><button onClick={() => format('list')}><Ic n="list" s={18} w={2.2} /> Gạch đầu dòng</button>
            <button className="ch-ib" aria-label="Đóng định dạng chữ" onClick={() => setFmt(false)}><Ic n="x" s={18} /></button></div>}
          <div className="ch-in">
            <button className="ch-ib" aria-label="Gửi kèm" onClick={() => setAttach(true)}><Ic n="plus" s={26} w={2} /></button>
            <button className="ch-ib" aria-label="Gửi ảnh" onClick={() => pickImg.current?.click()}><Ic n="img" /></button>
            <textarea ref={input} rows={1} value={text} maxLength={4000} aria-label="Nội dung tin nhắn" placeholder={mobile ? 'Nhắn tin' : `Nhắn cho ${title}`} data-testid="chat-input"
              onChange={(e) => { setText(e.target.value); drafts.set(id, e.target.value) }}
              onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); sendFiles(e.clipboardData.files) } }}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); format('bold'); return }
                // Bộ gõ tiếng Việt đang ghép chữ thì Enter là chốt chữ, không phải gửi
                if (e.key === 'Enter' && !e.shiftKey && !mobile && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); send() }
              }} />
            <button className="ch-snd" aria-label="Gửi" disabled={!text.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => send()} data-testid="chat-send"><Ic n="send" s={22} w={2.2} /></button>
          </div>
          <input ref={pick} type="file" hidden multiple accept={ACCEPT} data-testid="chat-file" onChange={(e) => { sendFiles(e.target.files); e.target.value = '' }} />
          <input ref={pickImg} type="file" hidden multiple accept="image/*" onChange={(e) => { sendFiles(e.target.files); e.target.value = '' }} />
        </footer>
      ) : <footer className="ro">{d.closed ? 'Cuộc trò chuyện đã đóng, chỉ xem lại được.' : err ? '' : 'Kênh thông báo: chỉ trưởng đội và quản trị được gửi.'}</footer>)}

      {act && <Menu m={act.m} mine={act.m.sender_id === uid} at={act.at} actions={actions(act.m)} onReact={(kind) => { call(`/chat/messages/${act.m.id}/react`, { kind }); setAct(null) }} onClose={() => setAct(null)} />}
      {attach && <AttachTray onClose={() => setAttach(false)} onFile={() => { setAttach(false); pick.current?.click() }} onFormat={() => { setAttach(false); setFmt(true); setTimeout(() => input.current?.focus(), 60) }} onCard={(c) => { setAttach(false); send([], c) }} />}
      {fwd && <Forward m={fwd} onClose={() => setFwd(null)} />}
      {job && <TaskForm id={null} heading="Giao thành việc" init={{ title: taskTitle(job.body), description: job.body ? `${job.body}\n\n(Từ tin nhắn của ${job.sender_name})` : `Từ tin nhắn của ${job.sender_name}` }} onClose={() => setJob(null)}
        onSaved={(t) => { setJob(null); if (t && d?.can_send) send([], { kind: 'TASK', id: t.id, title: t.task_no, sub: '', feature: '1303', link: `/f/1303?task=${t.id}` }, job) }} />}
    </section>
  )
}
