import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useClosing } from '../../app/motion'
import { useBackClose } from '../../app/history'
import { useMobile } from '../../app/useMobile'
import { Ic } from './ic'

export function useEsc(fn: () => void) {
  const f = useRef(fn)
  f.current = fn
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); f.current() } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
}

/** Màn mở ra từ cuộc trò chuyện: kín màn hình trên điện thoại, hộp giữa màn trên máy tính. */
export function Full({ title, onClose, onBack, children, footer }: { title: string; onClose: () => void; onBack?: () => void; children: ReactNode; footer?: ReactNode }) {
  const mobile = useMobile()
  const box = useRef<HTMLDivElement>(null)
  useEsc(onClose)
  const out = useClosing()
  useBackClose(!out, onBack ?? onClose)
  // Trả con trỏ ngay khi bắt đầu đóng, không chờ hết hiệu ứng, để không giật con trỏ khỏi ô người dùng vừa chạm
  useEffect(() => {
    if (box.current) box.current.inert = out
    if (out) return
    const old = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    return () => old?.focus?.({ preventScroll: true })
  }, [out])
  return createPortal(
    <div className={'ch-full' + (mobile ? '' : ' pc') + (out ? ' leaving' : '')} aria-hidden={out || undefined} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ch-panel" role="dialog" aria-modal aria-label={title} tabIndex={-1} ref={box}>
        <header>
          <button className="ch-ib" aria-label={onBack ? 'Quay lại' : 'Đóng'} onClick={onBack ?? onClose}><Ic n={onBack ? 'back' : 'x'} s={25} w={2} /></button>
          <strong>{title}</strong>
        </header>
        <div className="ch-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>, document.body)
}
