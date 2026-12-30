import { Empty, Spin } from 'antd'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../../api/client'
import { useAuth } from '../../app/auth'
import { Keep, useClosing } from '../../app/motion'
import { Full, useEsc } from './Full'
import { Ic, type IcName } from './ic'
import { Line, Search } from './Pick'
import { CARD_KINDS, type Card } from './types'

type Kind = (typeof CARD_KINDS)[number]

/** Khay mở ra từ dấu +: tệp, thẻ, định dạng chữ. */
export function AttachTray({ onFile, onFormat, onCard, onClose }: { onFile: () => void; onFormat: () => void; onCard: (c: Card) => void; onClose: () => void }) {
  const { can } = useAuth()
  const kinds = CARD_KINDS.filter((k) => k.need.some((c) => can(c)))
  const [kind, setKind] = useState<Kind | null>(null)
  useEsc(() => { if (!kind) onClose() })
  const b = (n: IcName, c: string, t: string, f: () => void) => <button key={t} onClick={f}><i style={{ background: c }}><Ic n={n} s={27} /></i>{t}</button>
  return (
    <>
      <Keep>{!kind && <Tray onClose={onClose}>
        {b('file', '#3d5a80', 'Tệp', onFile)}
        {kinds.map((k) => b(k.ic, k.c, k.t, () => setKind(k)))}
        {b('text', '#7a4bd0', 'Định dạng', onFormat)}
      </Tray>}</Keep>
      <Keep>{kind && <CardPicker kind={kind} onCard={onCard} onBack={() => setKind(null)} onClose={onClose} />}</Keep>
    </>
  )
}

function Tray({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const out = useClosing()
  return (
    <div className={'ch-dim' + (out ? ' leaving' : '')} aria-hidden={out || undefined} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ch-tray" role="dialog" aria-label="Gửi kèm">{children}</div>
    </div>
  )
}

function CardPicker({ kind, onCard, onBack, onClose }: { kind: Kind; onCard: (c: Card) => void; onBack: () => void; onClose: () => void }) {
  const [s, setS] = useState('')
  const find = useDeferredValue(s.trim())
  const q = useQuery({ queryKey: ['chat', 'cards', kind.kind, find], queryFn: () => api.get<Card[]>('/chat/cards' + qs({ kind: kind.kind, q: find })), placeholderData: keepPreviousData })
  return (
    <Full title={`Gửi ${kind.t.toLowerCase()}`} onClose={onClose} onBack={onBack}>
      <Search value={s} onChange={setS} placeholder={kind.ph} testId="card-search" />
      {q.isLoading && <Spin style={{ display: 'block', margin: 24 }} />}
      {q.isError && <p className="ch-none">{(q.error as Error).message}</p>}
      {q.data?.map((c) => <Line key={c.id} a={<span className="ch-av sq" style={{ width: 44, height: 44, background: kind.c }}><Ic n={kind.ic} s={22} /></span>} title={c.title} sub={c.sub} onClick={() => onCard(c)} testId="card-pick" />)}
      {q.data?.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy" />}
    </Full>
  )
}

/** Thẻ trong tin. Người không có quyền xem màn đó chỉ thấy phần tóm tắt, không có nút mở. */
export function CardView({ c }: { c: Card }) {
  const { can } = useAuth()
  const nav = useNavigate()
  const k = CARD_KINDS.find((x) => x.kind === c.kind)
  const body = (
    <>
      <span className="h"><i style={{ background: k?.c }}><Ic n={k?.ic ?? 'file'} s={20} /></i><span><small>{k?.t}</small><b>{c.name || c.title}</b></span></span>
      {c.rows?.length ? <span className="rows">{c.rows.map(([l, v]) => <span key={l}><small>{l}</small><span>{v}</span></span>)}</span> : c.sub && <small className="sub">{c.sub}</small>}
    </>
  )
  return can(c.feature)
    ? <button className="ch-card" onClick={() => nav(c.link)} data-testid="chat-card">{body}<span className="go">{k?.open ?? 'Mở'}</span></button>
    : <div className="ch-card" data-testid="chat-card">{body}</div>
}
