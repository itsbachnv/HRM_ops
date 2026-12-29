import { App } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState, type ReactNode } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { Full } from './Full'
import { Ic } from './ic'
import { hitAt, newKey, textOf } from './logic'
import type { Msg, Person, Room, Tile } from './types'
import { Avatar, TeamIcon } from './ui'

export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()

export const usePeople = () => useQuery({ queryKey: ['chat', 'people'], queryFn: () => api.get<Person[]>('/chat/people'), staleTime: 60_000 })
export const useRooms = (every?: number) => useQuery({ queryKey: ['chat', 'rooms'], queryFn: () => api.get<{ rooms: Room[]; teams: Tile[] }>('/chat/rooms'), refetchInterval: every })

export function Search({ value, onChange, placeholder, testId }: { value: string; onChange: (v: string) => void; placeholder: string; testId?: string }) {
  return (
    <label className="ch-se"><Ic n="search" s={20} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} data-testid={testId} enterKeyHint="search" />
      {value && <button aria-label="Xóa ô tìm" onClick={() => onChange('')}><Ic n="x" s={18} /></button>}
    </label>
  )
}

export function Sec({ title, children }: { title: string; children: ReactNode[] }) {
  return children.length ? <section><h2>{title}</h2>{children}</section> : null
}

/** Chữ khớp với ô tìm được tô nền; kết quả dài thì cắt bớt phần đầu để thấy chỗ khớp. */
export function Mark({ t, q }: { t: string; q: string }) {
  const h = hitAt(t, q)
  if (!h) return <>{t}</>
  const cs = [...t.normalize('NFC')]
  const from = h[0] > 28 ? h[0] - 20 : 0
  return <>{from > 0 && '…'}{cs.slice(from, h[0]).join('')}<mark>{cs.slice(h[0], h[1]).join('')}</mark>{cs.slice(h[1]).join('')}</>
}

/** Một dòng chọn: đội, người, kết quả tìm. */
export function Line({ a, title, sub, sub2, picked, onClick, testId = 'chat-item' }: { a: ReactNode; title: ReactNode; sub?: ReactNode; sub2?: string; picked?: boolean; onClick: () => void; testId?: string }) {
  return (
    <button className="ch-ln" onClick={onClick} data-testid={testId} aria-pressed={picked}>
      {a}<span className="m"><b>{title}</b>{sub && <small>{sub}</small>}{sub2 && <small>{sub2}</small>}</span>
      {picked != null && <span className="tk"><Ic n="chk" s={15} w={3} /></span>}
    </button>
  )
}

/** Soạn tin mới: chọn một đội hoặc một người. */
export function Compose({ tiles, people, onPick, onClose }: { tiles: Tile[]; people: Person[]; onPick: (b: { user_id?: number; team_id?: number }) => void; onClose: () => void }) {
  const [s, setS] = useState('')
  const ok = (x: string) => plain(x).includes(plain(s.trim()))
  return (
    <Full title="Tin nhắn mới" onClose={onClose}>
      <Search value={s} onChange={setS} placeholder="Tìm đội hoặc người" testId="chat-pick" />
      <Sec title="Đội">{tiles.filter((t) => ok(t.name)).map((t) => <Line key={t.id} a={<TeamIcon icon={t.icon} size={44} />} title={t.name} sub={t.member ? 'Đội của tôi' : 'Hộp thư chung'} onClick={() => onPick({ team_id: t.id })} />)}</Sec>
      <Sec title="Người">{people.filter((p) => ok(p.name)).map((p) => <Line key={p.id} a={<Avatar id={p.id} name={p.name} size={44} online={p.online} />} title={p.name} sub={p.dept} onClick={() => onPick({ user_id: p.id })} />)}</Sec>
    </Full>
  )
}

/** Chuyển tiếp một tin tới một hoặc nhiều nơi. Nơi nào lỗi thì giữ lại để gửi tiếp, nơi đã xong không gửi lại. */
export function Forward({ m, onClose }: { m: Msg; onClose: () => void }) {
  const { me } = useAuth()
  const { message } = App.useApp()
  const people = (usePeople().data ?? []).filter((p) => p.id !== me!.user_id)
  const tiles = useRooms().data?.teams ?? []
  const [s, setS] = useState('')
  const [to, setTo] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const keys = useRef(new Map<string, string>())
  const ok = (x: string) => plain(x).includes(plain(s.trim()))
  const flip = (k: string) => setTo((l) => (l.includes(k) ? l.filter((x) => x !== k) : l.length < 10 ? [...l, k] : (message.warning('Mỗi lần chuyển tới tối đa 10 nơi'), l)))
  const go = async () => {
    setBusy(true)
    const bad: string[] = []
    let why = ''
    for (const k of to) {
      if (!keys.current.has(k)) keys.current.set(k, newKey())
      const id = Number(k.slice(1))
      try { await api.post(`/chat/messages/${m.id}/forward`, { ...(k[0] === 't' ? { team_id: id } : { user_id: id }), client_key: keys.current.get(k) }) } catch (e: any) { bad.push(k); why = e.message }
    }
    setBusy(false)
    if (!bad.length) { message.success(to.length > 1 ? `Đã chuyển tiếp tới ${to.length} nơi` : 'Đã chuyển tiếp'); onClose(); return }
    setTo(bad)
    message.error(to.length > bad.length ? `Còn ${bad.length} nơi chưa gửi được: ${why}` : why)
  }
  const n = m.files.length
  return (
    <Full title="Chuyển tiếp" onClose={onClose} footer={<button className="ch-btn" disabled={!to.length || busy} onClick={go} data-testid="forward-send">{busy ? 'Đang gửi…' : to.length > 1 ? `Gửi tới ${to.length} nơi` : 'Gửi'}</button>}>
      <div className="ch-pv"><b>{m.sender_name}</b><span>{m.body || m.card ? textOf(m) : `${n} tệp đính kèm`}</span></div>
      <Search value={s} onChange={setS} placeholder="Tìm đội hoặc người" testId="chat-pick" />
      <Sec title="Đội">{tiles.filter((t) => ok(t.name)).map((t) => <Line key={t.id} a={<TeamIcon icon={t.icon} size={44} />} title={t.name} picked={to.includes('t' + t.id)} onClick={() => flip('t' + t.id)} />)}</Sec>
      <Sec title="Người">{people.filter((p) => ok(p.name)).map((p) => <Line key={p.id} a={<Avatar id={p.id} name={p.name} size={44} online={p.online} />} title={p.name} sub={p.dept} picked={to.includes('u' + p.id)} onClick={() => flip('u' + p.id)} />)}</Sec>
    </Full>
  )
}
