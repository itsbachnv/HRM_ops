import { Image } from 'antd'
import dayjs from 'dayjs'
import { memo, useRef, useState, type ReactNode } from 'react'
import { fileUrl } from '../../api/client'
import { CallLine } from '../call/CallLine'
import { CardView } from './CardPicker'
import { Ic } from './ic'
import { richText, unmark, type Part } from './logic'
import { REACTIONS, type FileRef, type Msg } from './types'
import { Avatar } from './ui'

export const isImage = (f: Pick<FileRef, 'name'>) => /\.(jpe?g|png|webp|gif)$/i.test(f.name)
export const fileSize = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB')

export function FileBox({ f }: { f: Pick<FileRef, 'name' | 'size'> }) {
  const ext = (/\.(\w{2,4})$/.exec(f.name)?.[1] ?? 'tệp').toUpperCase()
  return <><i className={/^XLS/.test(ext) ? 'x' : /^(DOC|TXT)/.test(ext) ? 'd' : ''}>{ext}</i><span><b>{f.name}</b><small>{fileSize(f.size)}</small></span></>
}

const parts = (l: Part[]) => l.map((p, i) => {
  const t: ReactNode = p.href ? <a key={i} href={p.href} {...(p.href.startsWith('tel:') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}>{p.t}</a> : p.t
  return p.b ? <strong key={i}>{t}</strong> : t
})
export const Rich = ({ body }: { body: string }) => <>{richText(body).map((b, i) => ('ul' in b ? <ul key={i}>{b.ul.map((l, j) => <li key={j}>{parts(l)}</li>)}</ul> : <div key={i}>{parts(b.p)}</div>))}</>

export function Quote({ name, body, label }: { name: string | null; body: string | null; label?: string }) {
  return <div className="q"><b>{label}{name}</b><span>{unmark(body || '') || '[Tệp đính kèm]'}</span></div>
}

/** Nội dung một tin. still: bản sao hiện trong bảng thao tác, ảnh không bấm mở được. */
export function Content({ m, still, onView }: { m: Msg; still?: boolean; onView?: (file: number) => void }) {
  if (m.recalled) return <div className="x off">Tin nhắn đã thu hồi</div>
  const imgs = m.files.filter(isImage)
  return (
    <>
      {m.fwd_name && <div className="fw"><Ic n="fwd" s={15} />Chuyển tiếp từ {m.fwd_name}</div>}
      {m.reply_to && <Quote label="Trả lời " name={m.reply_name} body={m.reply_body} />}
      {m.card && (m.card.kind === 'CALL' ? <CallLine m={m} /> : <CardView c={m.card} />)}
      {m.files_gone > 0 && <div className="x off">{m.files_gone} tệp đã hết hạn lưu</div>}
      {imgs.length > 0 && <div className={'ch-imgs n' + Math.min(imgs.length, 4)}>{imgs.map((f) => (still ? <img key={f.id} src={fileUrl(f.id)} alt="" /> : <Image key={f.id} src={fileUrl(f.id)} alt={f.name} preview={{ mask: null }} onClick={() => onView?.(f.id)} />))}</div>}
      {m.files.filter((f) => !isImage(f)).map((f) => <button className="ch-f" key={f.id} onClick={() => window.open(fileUrl(f.id), '_blank', 'noopener')}><FileBox f={f} /></button>)}
      {m.body && <div className="x"><Rich body={m.body} /></div>}
    </>
  )
}

/** memo: phòng nhiều tin mà mở bảng thao tác, trả lời… thì chỉ vẽ lại tin có đổi. onAct, onView phải là hàm cố định (useStable). */
export const Bubble = memo(function Bubble({ m, mine, head, tail, name, status, born, onAct, onView }: { m: Msg; mine: boolean; head: boolean; tail: boolean; name: string | null; status?: ReactNode; born?: number; onAct: (m: Msg, el: HTMLElement) => void; onView: (m: Msg, file: number) => void }) {
  // born = lúc bong bóng tạm hiện ra (0 = tin vừa tới). Tin thật thay bong bóng tạm giữa chừng thì chạy tiếp, không giật
  const [age] = useState(() => (born == null ? null : born && performance.now() - born))
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const held = useRef(false)
  const from = useRef([0, 0])
  const stop = () => clearTimeout(timer.current)
  const rx = REACTIONS.filter((x) => m.reactions[x.k])
  return (
    <div className={'ch-m' + (mine ? ' me' : '') + (head ? ' head' : '') + (tail ? ' tail' : '') + (age != null && age < 200 ? ' in' : '')} style={age ? { animationDelay: `-${age}ms` } : undefined} data-mid={m.id} data-testid="chat-msg">
      {!mine && <span className="a">{tail && <Avatar id={m.sender_id!} name={m.sender_name ?? ''} size={30} />}</span>}
      <div className="c">
        {!mine && head && name && <span className="n">{name}</span>}
        <div className="r">
          <div className="b" title={dayjs(m.created_at).format('HH:mm DD/MM/YYYY')}
            onTouchStart={(e) => { held.current = false; stop(); from.current = [e.touches[0]?.clientX ?? 0, e.touches[0]?.clientY ?? 0]; const el = e.currentTarget; if (!m.recalled && m.card?.kind !== 'CALL') timer.current = setTimeout(() => { held.current = true; onAct(m, el) }, 450) }}
            // Nhấc tay sau khi giữ: không để thành một cú bấm vào ảnh, thẻ hay nền bảng thao tác
            onTouchEnd={(e) => { stop(); if (held.current) e.preventDefault() }} onTouchMove={(e) => { const t = e.touches[0]; if (Math.hypot(t.clientX - from.current[0], t.clientY - from.current[1]) > 10) stop() }} onTouchCancel={stop}
            onContextMenu={(e) => { if (!m.recalled && window.matchMedia('(pointer: coarse)').matches) e.preventDefault() }}>
            <Content m={m} onView={(f) => onView(m, f)} />
          </div>
          {!m.recalled && m.card?.kind !== 'CALL' && <button className="ch-ib o" aria-label="Thao tác với tin này" onClick={(e) => onAct(m, e.currentTarget)}><Ic n="dots" s={20} w={2.6} /></button>}
        </div>
        {rx.length > 0 && <span className="ch-rx">{rx.map((x) => <i key={x.k} className={m.my_reaction === x.k ? 'on' : ''}>{x.t}{m.reactions[x.k]! > 1 && ' ' + m.reactions[x.k]}</i>)}</span>}
        {tail && <span className="tl"><time>{dayjs(m.created_at).format('HH:mm')}</time>{status}</span>}
      </div>
    </div>
  )
})
