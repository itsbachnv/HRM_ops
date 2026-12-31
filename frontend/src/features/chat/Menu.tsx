import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import dayjs from 'dayjs'
import { useClosing } from '../../app/motion'
import { useBackClose } from '../../app/history'
import { useMobile } from '../../app/useMobile'
import { Content } from './Bubble'
import { useEsc } from './Full'
import { Ic, type IcName } from './ic'
import { REACTIONS, type Msg, type Reaction } from './types'

export type Action = { n: IcName; t: string; bad?: boolean; f: () => void }

/** Bảng thao tác hiện ngay cạnh tin: điện thoại nền tối và tin nổi lên, máy tính là bảng nhỏ cạnh con trỏ. */
export function Menu({ m, mine, at, actions, onReact, onClose }: { m: Msg; mine: boolean; at: DOMRect; actions: Action[]; onReact: (k: Reaction | '') => void; onClose: () => void }) {
  const mobile = useMobile()
  const box = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>()
  const out = useClosing()
  useBackClose(!out, onClose)
  // Bảng mở ngay dưới ngón tay đang giữ. Lúc nhấc tay, điện thoại có thể phát thêm một cú bấm vào bảng (nhất là khi hệ điều hành
  // đã giành cử chỉ nhấn giữ), làm bảng đóng ngay. Chỉ nhận cú bấm có lần chạm bắt đầu sau khi bảng mở; detail 0 là bấm bằng phím.
  const fresh = useRef(false)
  useEsc(onClose)
  useLayoutEffect(() => {
    const b = box.current!
    b.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    if (mobile) return
    const { width: w, height: h } = b.getBoundingClientRect()
    setPos({ left: Math.max(8, Math.min(mine ? at.right - w : at.left, window.innerWidth - w - 8)), top: Math.max(8, Math.min(at.bottom + 4, window.innerHeight - h - 8)) })
  }, [at, mine, mobile])
  return createPortal(
    <div className={'ch-menu' + (mobile ? '' : ' pc') + (mine ? ' me' : '') + (out ? ' leaving' : '')} aria-hidden={out || undefined}
      onPointerDownCapture={() => { fresh.current = true }}
      onClickCapture={(e) => { if (!fresh.current && e.detail > 0) { e.preventDefault(); e.stopPropagation() } }}
      onContextMenu={(e) => { if (mobile) e.preventDefault() }}
      onClick={(e) => { if (e.target === e.currentTarget || e.target === box.current) onClose() }}>
      <div className="in" ref={box} style={mobile ? undefined : pos ?? { visibility: 'hidden' }} role="dialog" aria-label="Thao tác với tin này">
        <div className="pk">{REACTIONS.map((r) => <button key={r.k} aria-pressed={m.my_reaction === r.k} onClick={() => onReact(m.my_reaction === r.k ? '' : r.k)}>{r.t}</button>)}</div>
        {mobile && <div className={'ch-m' + (mine ? ' me' : '')} {...({ inert: '' } as object)}><div className="b"><Content m={m} still /></div></div>}
        <div className="mn">
          <small>{dayjs(m.created_at).format('HH:mm, DD/MM/YYYY')}</small>
          {actions.map((a) => <button key={a.t} className={a.bad ? 'bad' : ''} onClick={a.f}><Ic n={a.n} s={21} />{a.t}</button>)}
        </div>
      </div>
    </div>, document.body)
}
