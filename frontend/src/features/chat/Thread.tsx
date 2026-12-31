import { App, Button, Image, Spin } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import dayjs from 'dayjs'
import { api, ApiError, fileUrl } from '../../api/client'
import { useAuth } from '../../app/auth'
import { CallTo } from '../call/CallLine'
import { dial, useCall } from '../call/engine'
import { isStill, Keep, useClosing, useRise, useStable } from '../../app/motion'
import { useMobile } from '../../app/useMobile'
import { TaskForm } from '../hrm/tasks/TaskDetail'
import { Bubble, FileBox, isImage, Quote, Rich } from './Bubble'
import { Composer } from './Composer'
import { AttachTray, CardView } from './CardPicker'
import { Editor, isPic } from './Editor'
import { Ic } from './ic'
import { useRoomInfo } from './Info'
import { isInbox, joined, mergeMessages, newKey, roomTitle, taskTitle, textOf } from './logic'
import { useKeyboard } from './keyboard'
import { Menu, type Action } from './Menu'
import { Forward } from './Pick'
import { forget, primed, stash, type Page } from './prime'
import { pushClear } from './pushClient'
import { onChat, useChatLive } from './socket'
import type { Card, FileRef, Msg, Room } from './types'
import { Avatar, dayName, TeamIcon } from './ui'
import { uploadFiles } from './upload'

type Pending = { key: string; body: string; files: File[]; refs?: FileRef[]; reply: Msg | null; card?: Card; state: 'sending' | 'fail'; err?: string }

const ACCEPT = '.jpg,.jpeg,.png,.webp,.gif,.heic,.pdf,.doc,.docx,.xls,.xlsx,.txt'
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

const firstUnread = (p: Page, uid: number) => (p.read_id ? p.messages.find((m) => m.id > p.read_id! && m.sender_id != null && m.sender_id !== uid)?.id ?? 0 : 0)

export function Thread({ id, jump, calm, onBack, onInfo }: { id: number; jump?: number; calm?: boolean; onBack: () => void; onInfo?: () => void }) {
  const { me, can } = useAuth()
  const uid = me!.user_id
  const mobile = useMobile()
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const live = useChatLive()
  const [lost, setLost] = useState(false) // chỉ báo khi mất kết nối thật, không báo lúc đang nối lần đầu
  useEffect(() => {
    if (live) { setLost(false); return }
    const t = setTimeout(() => setLost(true), 2500)
    return () => clearTimeout(t)
  }, [live])
  const info = useRoomInfo(id)
  // Có sẵn tin (tải trước, hoặc từng mở) thì hiện ngay, máy chủ trả về rồi thay sau
  const [seed] = useState(() => (jump ? null : primed(qc, id)))
  const [look] = useState(() => qc.getQueryData<{ rooms: Room[] }>(['chat', 'rooms'])?.rooms.find((r) => r.id === id))
  const [msgs, setMsgs] = useState<Msg[]>(seed?.page.messages ?? [])
  const [more, setMore] = useState(!!seed?.page.more)
  const [loaded, setLoaded] = useState(!!seed)
  const [synced, setSynced] = useState(false) // máy chủ đã trả lời lần đầu
  const [err, setErr] = useState('')
  const [pending, setPending] = useState<Pending[]>([])
  const [reply, setReply] = useState<Msg | null>(null)
  const [act, setAct] = useState<{ m: Msg; at: DOMRect } | null>(null)
  const [mark, setMark] = useState(() => (seed?.hot ? firstUnread(seed.page, uid) : 0)) // tin đầu tiên chưa đọc lúc mở phòng
  const [view, setView] = useState({ on: false, i: 0 }) // ảnh đang xem lớn
  const [fmt, setFmt] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [attach, setAttach] = useState(false)
  const [draft, setPics] = useState<{ pics: File[]; rest: File[] } | null>(null) // ảnh vừa chọn, đang xem và sửa trước khi gửi
  const [fwd, setFwd] = useState<Msg | null>(null)
  const [job, setJob] = useState<Msg | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)
  const pickImg = useRef<HTMLInputElement>(null)
  const rev = useRef(seed?.hot ? seed.page.rev : -1)
  const busy = useRef(false)
  const dirty = useRef(false)
  const alive = useRef(true)
  const chain = useRef(Promise.resolve())
  const stick = useRef(true) // đang ở cuối: có tin mới thì cuộn theo
  const keep = useRef<number | null>(null) // tải tin cũ: giữ nguyên chỗ đang đọc
  const readTo = useRef(0)
  const sec = useRef<HTMLElement>(null)
  const tall = useRef(0)
  const gliding = useRef(false) // đang tự cuộn mượt xuống cuối
  const base = useRef(Infinity) // tin mới nhất lúc mở phòng: chỉ tin đến sau mới có hiệu ứng hiện ra
  const sent = useRef(new Map<string, number>()) // lúc bấm gửi từng tin, để tin thật chạy tiếp hiệu ứng của bong bóng tạm
  const out = useClosing()
  const [quiet] = useState(calm)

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
        if (p.delta) {
          setMsgs((l) => mergeMessages(l, p.messages))
          if (base.current === Infinity) {
            // Mở từ bản có sẵn: phần đổi đầu tiên có thể gồm tin chưa đọc tới sau lúc tải trước
            const read = seed?.page.read_id
            const late = [...p.messages].sort((a, b) => a.id - b.id)
            base.current = Math.max(0, ...(seed?.page.messages ?? []).map((m) => m.id), ...late.map((m) => m.id))
            setMark((m) => m || firstUnread({ ...p, messages: late, read_id: read }, uid))
            setSynced(true)
          }
        }
        else {
          base.current = p.messages[p.messages.length - 1]?.id ?? 0
          setMsgs(p.messages); setMore(!!p.more); setLoaded(true); setSynced(true)
          if (first && !jump) setMark(firstUnread(p, uid))
        }
        setErr('')
      } while (dirty.current)
    } catch (e: any) {
      if (alive.current && e instanceof ApiError && (e.status === 404 || e.status === 403)) { forget(qc, id); setMsgs([]); setLoaded(false); setErr(e.message) }
      else if (alive.current && rev.current < 0) setErr('Chưa tải được tin nhắn. Kiểm tra mạng rồi thử lại.')
    } finally { busy.current = false }
  }, [id, jump, uid, qc, seed])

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

  const ready = loaded && (!!info.data || info.isError) // tin và các thanh phía trên hiện cùng một lượt, không đẩy nhau
  const latest = useRef({ msgs, more })
  latest.current = { msgs, more }
  useEffect(() => () => { if (rev.current >= 0 && !jump) stash(qc, id, latest.current.msgs, latest.current.more, rev.current, readTo.current) }, [qc, id, jump])

  // Đánh dấu đã đọc khi màn đang mở thật
  const last = msgs[msgs.length - 1]?.id ?? 0
  useEffect(() => {
    const f = () => {
      if (out || document.visibilityState !== 'visible' || last <= readTo.current) return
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
  }, [last, id, qc, out])

  const keys = new Set(msgs.map((m) => m.client_key).filter(Boolean))
  const waiting = pending.filter((p) => !keys.has(p.key))

  const toEnd = useCallback((smooth = false) => {
    const b = box.current
    if (b) {
      const far = b.scrollHeight - b.clientHeight - b.scrollTop
      gliding.current = smooth && !isStill() && far > 2 && far < b.clientHeight
      if (gliding.current) b.scrollTo({ top: b.scrollHeight, behavior: 'smooth' })
      else b.scrollTop = b.scrollHeight
    }
    stick.current = true
    setFresh(false)
  }, [])
  const grab = () => { gliding.current = false } // người dùng tự cuộn thì thôi kéo xuống
  const jumped = useRef(false)
  const marked = useRef(false)
  useLayoutEffect(() => {
    const b = box.current
    if (!b || !ready) return
    if (jump && !jumped.current) {
      jumped.current = true
      const el = b.querySelector(`[data-mid="${jump}"]`)
      if (el) { stick.current = false; el.scrollIntoView({ block: 'center' }); el.classList.add('hit'); return }
      message.info('Tin này quá cũ, đang hiện các tin gần đây')
    }
    if (keep.current != null) { b.scrollTop = b.scrollHeight - keep.current; keep.current = null; return }
    // Nhiều tin chưa đọc hơn một màn hình: đứng ở vạch "Tin chưa đọc" thay vì cuộn tuột xuống cuối
    const opened = marked.current
    const line = !opened && b.querySelector<HTMLElement>('.ch-nw')
    if (synced) marked.current = true
    if (line && b.scrollHeight - line.offsetTop > b.clientHeight) { stick.current = false; b.scrollTop = line.offsetTop - 12; setFresh(true); return }
    if (stick.current) toEnd(opened)
    else setFresh(true)
  }, [last, waiting.length, ready, synced, msgs[0]?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useKeyboard(mobile, sec, () => { if (stick.current) toEnd() })
  // Ô nhập vừa hiện ra, cao lên, mở khung trả lời hay cột thông tin đều làm vùng tin đổi cỡ: vẫn phải thấy tin cuối
  const shown = !(err && !loaded)
  useLayoutEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(() => { if (stick.current && !gliding.current) toEnd() })
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [shown, toEnd])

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
  useRise(() => box.current, ready)
  const onScroll = () => {
    const b = box.current!
    // Vùng tin vừa đổi cỡ (bàn phím mở, đóng) chứ không phải người dùng cuộn: vẫn bám tin cuối
    if (b.clientHeight !== tall.current) { tall.current = b.clientHeight; if (stick.current) { toEnd(); return } }
    const near = b.scrollHeight - b.scrollTop - b.clientHeight < 60
    if (gliding.current) { if (near) gliding.current = false; else return }
    stick.current = near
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
  const send = (body: string, files: File[] = [], card?: Card, to = reply) => {
    const extra = files.length > 0 || !!card
    if (!body && !extra) return
    const p: Pending = { key: newKey(), body, files, card, reply: to, state: 'sending' }
    stick.current = true
    sent.current.set(p.key, performance.now())
    setPending((l) => [...l, p])
    setReply(null)
    setMark(0)
    push(p)
  }
  const sendFiles = (l: FileList | File[] | null) => {
    const f = [...(l ?? [])]
    if (!f.length) return
    if (f.length > 10) { message.warning('Mỗi lần gửi tối đa 10 tệp'); return }
    if (f.some((x) => x.size > 25 * 1024 * 1024)) { message.warning('Tệp lớn quá 25 MB'); return }
    const pics = f.filter(isPic)
    if (pics.length) setPics({ pics, rest: f.filter((x) => !isPic(x)) })
    else send('', f)
  }
  const retry = (p: Pending) => { const n = { ...p, state: 'sending' as const }; setPending((l) => l.map((x) => (x.key === p.key ? n : x))); push(n) }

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

  const d = info.data
  const room = d?.room
  // Chưa có thông tin đầy đủ thì lấy tên và ảnh ở danh sách, để khung phòng đứng yên ngay từ đầu
  const face0 = room ?? look
  const title = face0 ? roomTitle(face0, uid) : ''
  const ask = room?.kind === 'ASK'
  const team = face0?.kind === 'TEAM' || (face0?.kind === 'ASK' && (d ? !d.in_team : !isInbox(face0, uid)))
  const lastMine = [...msgs].reverse().find((m) => m.sender_id != null)
  const seen = lastMine && lastMine.sender_id === uid && !lastMine.recalled ? (d?.members ?? []).filter((m) => m.id !== uid && m.last_read_id >= lastMine.id) : []
  const fatal = err && !loaded
  const pics = msgs.flatMap((m) => (m.recalled ? [] : m.files.filter(isImage).map((f) => ({ f, m }))))
  const pic = pics[view.i]
  const unview = () => setView((v) => ({ ...v, on: false }))
  const onView = useStable((m: Msg, f: number) => setView({ on: true, i: Math.max(0, pics.findIndex((x) => x.m.id === m.id && x.f.id === f)) }))
  const onAct = useStable((m: Msg, el: HTMLElement) => setAct({ m, at: el.getBoundingClientRect() }))
  const canTicket = can('1501', 'A'), canFwd = can('2101', 'A')
  const face = (size: number) => face0 && (team ? <TeamIcon icon={face0.icon} size={size} /> : <Avatar id={face0.peer_id ?? 0} name={title} size={size} online={face0.online} />)

  const actions = (m: Msg): Action[] => {
    const l: (Action | false | undefined)[] = [
      d?.can_send && { n: 'reply', t: 'Trả lời', f: () => { setReply(m); setTimeout(() => input.current?.focus({ preventScroll: true }), 60) } },
      canFwd && { n: 'fwd', t: 'Chuyển tiếp', f: () => setFwd(m) },
      can('1302', 'A') && !m.card && { n: 'task', t: 'Giao thành việc', f: () => setJob(m) },
      canTicket && m.files.some(isImage) && { n: 'scale', t: 'Đưa ảnh vào soát phiếu cân', f: () => toTickets(m) },
      d?.can_send && { n: 'pin', t: d.pinned?.id === m.id ? 'Bỏ ghim' : 'Ghim lên đầu', f: () => { const un = d.pinned?.id === m.id; call(`/chat/rooms/${id}/pin`, { message_id: un ? null : m.id }, un ? 'Đã bỏ ghim' : 'Đã ghim') } },
      !!m.body && { n: 'copy', t: 'Sao chép', f: () => { copyText(m.body).then(() => message.success('Đã sao chép')).catch(() => message.error('Không sao chép được')) } },
      m.sender_id === uid && dayjs().diff(m.created_at, 'hour') < 24 && { n: 'undo', t: 'Thu hồi', bad: true, f: () => { modal.confirm({ title: 'Thu hồi tin này?', content: 'Nội dung bị xóa với tất cả mọi người.', okText: 'Thu hồi', okButtonProps: { danger: true }, cancelText: 'Giữ lại', onOk: () => call(`/chat/messages/${m.id}/recall`, {}) }) } },
    ]
    return l.filter((x): x is Action => !!x).map((x) => ({ ...x, f: () => { setAct(null); x.f() } }))
  }

  const inCall = !!useCall()
  const callTo = useMemo(() => (d?.can_call && room?.peer_id ? (video: boolean) => { dial(id, { id: room.peer_id!, name: room.peer_name ?? '', dept: room.peer_dept ?? '' }, video) } : null), [d?.can_call, id, room?.peer_id, room?.peer_name, room?.peer_dept])

  return (
    <CallTo.Provider value={callTo}>
    <section ref={sec} className={'ch-th' + (mobile ? ' full' : '') + (quiet ? ' calm' : '') + (out ? ' leaving' : '')} aria-hidden={out || undefined} aria-label={title ? `Trò chuyện: ${title}` : 'Trò chuyện'} data-testid="chat-thread">
      <header>
        {mobile && <button className="ch-ib" aria-label="Quay lại" onClick={onBack}><Ic n="back" s={26} w={2.2} /></button>}
        <button className="who" onClick={onInfo} tabIndex={-1}>{face(40)}
          <span className="t"><b>{title}</b><span>
            {!d && '\u00a0'}
            {room?.kind === 'TEAM' && `${d!.members.length} người`}
            {ask && (d!.in_team ? `Hỏi ${room!.team_name}${room!.peer_dept ? ', ' + room!.peer_dept : ''}` : room!.status === 'DOING' ? `${room!.assignee_name} đang trả lời` : `${d!.members.length - 1} người cùng nhận tin`)}
            {room?.kind === 'DM' && (room.online ? 'Đang mở app' : room.peer_dept || 'Nhắn riêng')}
          </span></span></button>
        {callTo && <button className="ch-ib" aria-label="Gọi thoại" disabled={inCall} onClick={() => callTo(false)} data-testid="call-voice"><Ic n="phone" s={23} /></button>}
        {callTo && <button className="ch-ib" aria-label="Gọi video" disabled={inCall} onClick={() => callTo(true)} data-testid="call-video"><Ic n="video" s={25} /></button>}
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
          <button onClick={() => { const el = box.current?.querySelector(`[data-mid="${d.pinned!.id}"]`); if (el) el.scrollIntoView({ block: 'center', behavior: isStill() ? 'auto' : 'smooth' }); else message.info('Tin ghim nằm ở phần cũ hơn, kéo lên để xem') }}><Ic n="pin" s={18} /><span>{textOf(d.pinned)}</span></button>
          {d.can_send && <button className="ch-ib" aria-label="Bỏ ghim" onClick={() => call(`/chat/rooms/${id}/pin`, { message_id: null })}><Ic n="x" s={18} /></button>}
        </div>
      )}
      {fatal ? <div className="ch-empty"><p>{err}</p><Button onClick={() => { setErr(''); sync(); info.refetch() }}>Thử lại</Button></div> : (
        <div className="ch-ms" ref={box} onScroll={onScroll} onWheel={grab} onTouchStart={grab} data-testid="chat-messages" role="log" aria-live="polite" tabIndex={0}>
          {!ready && <Spin style={{ margin: 'auto' }} />}
          {ready && more && <Button type="link" onClick={older} style={{ alignSelf: 'center' }}>Xem tin cũ hơn</Button>}
          {ready && !more && d && <div className="ch-hi">{face(64)}<b>{title}</b>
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
            {ready && msgs.map((m, i) => {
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
                      born={mine ? sent.current.get(m.client_key ?? '') : m.id > base.current ? 0 : undefined} onView={onView} onAct={onAct} />}
                </Fragment>
              )
            })}
          </Image.PreviewGroup>
          {waiting.map((p) => (
            <div className="ch-m me head tail in" key={p.key}><div className="c">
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
      {fresh && !fatal && <button className="ch-new" onClick={() => toEnd(true)}><Ic n="down" s={18} w={2.2} /> Tin mới</button>}
      {lost && ready && <div className="ch-off" role="status">Mất kết nối trực tiếp, đang nối lại…</div>}
      {err && loaded && <div className="ch-off" role="alert">{err}</div>}
      {(d || look) && !fatal && (!d || (d.can_send && !err) ? (
        <footer>
          <Composer id={id} ready={!!d} mobile={mobile} title={title} input={input} reply={reply} fmt={fmt} onFmt={setFmt} onUnreply={() => setReply(null)} onSend={(b) => send(b)} onFiles={sendFiles} onAttach={() => setAttach(true)} onPickImage={() => pickImg.current?.click()} />
          <input ref={pick} type="file" hidden multiple accept={ACCEPT} data-testid="chat-file" onChange={(e) => { sendFiles(e.target.files); e.target.value = '' }} />
          <input ref={pickImg} type="file" hidden multiple accept="image/*" onChange={(e) => { sendFiles(e.target.files); e.target.value = '' }} />
        </footer>
      ) : <footer className="ro">{d.closed ? 'Cuộc trò chuyện đã đóng, chỉ xem lại được.' : err ? '' : 'Kênh thông báo: chỉ trưởng đội và quản trị được gửi.'}</footer>)}

      <Keep>{act && <Menu m={act.m} mine={act.m.sender_id === uid} at={act.at} actions={actions(act.m)} onReact={(kind) => { call(`/chat/messages/${act.m.id}/react`, { kind }); setAct(null) }} onClose={() => setAct(null)} />}</Keep>
      <Keep>{attach && <AttachTray onClose={() => setAttach(false)} onFile={() => { setAttach(false); pick.current?.click() }} onFormat={() => { setAttach(false); setFmt(true); setTimeout(() => input.current?.focus({ preventScroll: true }), 60) }} onCard={(c) => { setAttach(false); send('', [], c) }} />}</Keep>
      <Keep>{draft && <Editor files={draft.pics} onClose={() => setPics(null)} onSend={(l) => { setPics(null); send('', [...l, ...draft.rest]) }} />}</Keep>
      <Keep>{fwd && <Forward m={fwd} onClose={() => setFwd(null)} />}</Keep>
      <Keep>{job && <TaskForm id={null} heading="Giao thành việc" init={{ title: taskTitle(job.body), description: job.body ? `${job.body}\n\n(Từ tin nhắn của ${job.sender_name})` : `Từ tin nhắn của ${job.sender_name}` }} onClose={() => setJob(null)}
        onSaved={(t) => { setJob(null); if (t && d?.can_send) send('', [], { kind: 'TASK', id: t.id, title: t.task_no, sub: '', feature: '1303', link: `/f/1303?task=${t.id}` }, job) }} />}</Keep>
    </section>
    </CallTo.Provider>
  )
}
