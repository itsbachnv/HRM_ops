import { SearchOutlined } from '@ant-design/icons'
import { Input } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { api } from '../../api/client'
import { Sheet } from '../../components/Sheet'
import type { Person, Tile } from './types'
import { Avatar, TeamIcon } from './ui'

export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()

export const usePeople = () => useQuery({ queryKey: ['chat', 'people'], queryFn: () => api.get<Person[]>('/chat/people'), staleTime: 60_000 })

export function Sec({ title, children }: { title: string; children: ReactNode[] }) {
  return children.length ? <section><h2>{title}</h2>{children}</section> : null
}

export function Item({ a, title, sub, time, unread = 0, muted, on, extra, onClick }: { a: ReactNode; title: string; sub: string; time?: string; unread?: number; muted?: boolean; on?: boolean; extra?: ReactNode; onClick: () => void }) {
  return (
    <button className={'ch-it' + (on ? ' on' : '') + (unread ? ' un' : '')} onClick={onClick} data-testid="chat-item">
      {a}
      <span className="m"><span className="t"><b>{title}</b><time>{time}</time></span><span className="s"><span>{sub}</span>{unread > 0 && <em className={muted ? 'mute' : ''} aria-label={`${unread} tin chưa đọc`}>{unread > 99 ? '99+' : unread}</em>}</span>{extra && <span className="e">{extra}</span>}</span>
    </button>
  )
}

/** Chọn một đội hoặc một người: soạn tin mới, chuyển tiếp. */
export function Compose({ title = 'Soạn tin mới', tiles, people, onPick, onClose }: { title?: string; tiles: Tile[]; people: Person[]; onPick: (b: { user_id?: number; team_id?: number }) => void; onClose: () => void }) {
  const [s, setS] = useState('')
  const ok = (x: string) => plain(x).includes(plain(s.trim()))
  return (
    <Sheet title={title} onClose={onClose}>
      <Input size="large" allowClear prefix={<SearchOutlined />} placeholder="Tên đội hoặc tên người" value={s} onChange={(e) => setS(e.target.value)} data-testid="chat-pick" />
      <div className="ch-list flat">
        <Sec title="Đội">{tiles.filter((t) => ok(t.name)).map((t) => <Item key={t.id} a={<TeamIcon icon={t.icon} size={40} />} title={t.name} sub={t.member ? 'Đội của tôi' : 'Hộp thư chung'} onClick={() => onPick({ team_id: t.id })} />)}</Sec>
        <Sec title="Người">{people.filter((p) => ok(p.name)).map((p) => <Item key={p.id} a={<Avatar id={p.id} name={p.name} size={40} online={p.online} />} title={p.name} sub={p.dept} onClick={() => onPick({ user_id: p.id })} />)}</Sec>
      </div>
    </Sheet>
  )
}
