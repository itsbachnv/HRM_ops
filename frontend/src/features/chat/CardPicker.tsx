import { FileOutlined, SearchOutlined } from '@ant-design/icons'
import { Button, Empty, Input, Spin } from 'antd'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../../api/client'
import { useAuth } from '../../app/auth'
import { Sheet } from '../../components/Sheet'
import { FeatureIcon } from '../../layout/icons'
import { CARD_KINDS, type Card } from './types'

export function useCardKinds() {
  const { can } = useAuth()
  return CARD_KINDS.filter((k) => k.need.some((c) => can(c)))
}

/** Nút kẹp giấy: gửi tệp, hoặc chọn một chuyến hàng / phiếu cân / công việc để gửi thành thẻ. */
export function AttachSheet({ onFile, onCard, onClose }: { onFile: () => void; onCard: (c: Card) => void; onClose: () => void }) {
  const kinds = useCardKinds()
  const [kind, setKind] = useState<(typeof CARD_KINDS)[number] | null>(null)
  const [s, setS] = useState('')
  const find = useDeferredValue(s.trim())
  const q = useQuery({ queryKey: ['chat', 'cards', kind?.kind, find], queryFn: () => api.get<Card[]>('/chat/cards' + qs({ kind: kind!.kind, q: find })), enabled: !!kind, placeholderData: keepPreviousData })
  if (!kind)
    return (
      <Sheet title="Gửi kèm" onClose={onClose}>
        <div className="ch-act">
          <button onClick={onFile}><FileOutlined /> Tệp trong máy</button>
          {kinds.map((k) => <button key={k.kind} onClick={() => setKind(k)}><FeatureIcon code={k.need[k.need.length - 1]} /> {k.t}</button>)}
        </div>
      </Sheet>
    )
  return (
    <Sheet title={`Gửi ${kind.t.toLowerCase()}`} onClose={onClose} footer={<><Button onClick={() => { setKind(null); setS('') }}>Quay lại</Button><Button onClick={onClose}>Đóng</Button></>}>
      <Input size="large" allowClear prefix={<SearchOutlined />} placeholder={kind.ph} value={s} onChange={(e) => setS(e.target.value)} data-testid="card-search" />
      <div className="ch-cards">
        {q.isLoading && <Spin style={{ display: 'block', margin: 24 }} />}
        {q.isError && <p className="muted">{(q.error as Error).message}</p>}
        {q.data?.map((c) => <button key={c.id} className="ch-card" onClick={() => onCard(c)} data-testid="card-pick"><CardBody c={c} /></button>)}
        {q.data?.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy" />}
      </div>
    </Sheet>
  )
}

function CardBody({ c }: { c: Card }) {
  return <><i><FeatureIcon code={c.feature} /></i><span><b>{c.title}</b><small>{c.sub}</small></span></>
}

/** Thẻ trong bong bóng tin. Người không có quyền xem màn đó chỉ thấy phần tóm tắt. */
export function CardView({ c }: { c: Card }) {
  const { can } = useAuth()
  const nav = useNavigate()
  return can(c.feature)
    ? <button className="ch-card" onClick={() => nav(c.link)} data-testid="chat-card"><CardBody c={c} /></button>
    : <div className="ch-card" data-testid="chat-card"><CardBody c={c} /></div>
}
