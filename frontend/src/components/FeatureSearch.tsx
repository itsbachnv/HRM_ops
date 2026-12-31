import { CloseOutlined } from '@ant-design/icons'
import { Input } from 'antd'
import { Modal } from './Modal'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useGo } from '../app/history'
import { useAuth, type Feature } from '../app/auth'
import { focusSoon } from '../app/grabKeyboard'
import { unaccent } from '../utils/format'
import { useMobile } from '../app/useMobile'

export function openFeature(nav: (p: string) => void, f: Feature) {
  if (f.screen_type === 'PERM') return
  nav(f.route || `/f/${f.code}`)
}

/** Ô "Nhập mã" + Ctrl+K: gõ 1101 + Enter mở thẳng màn; gõ chữ tìm theo tên (không dấu). */
export function FeatureSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { features } = useAuth()
  const nav = useGo()
  const mobile = useMobile()
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const ref = useRef<any>(null)
  const list = useMemo(() => {
    const items = features.filter((f) => f.screen_type !== 'PERM')
    const k = unaccent(q.trim())
    if (!k) return items
    return items
      .filter((f) => f.code.startsWith(k) || unaccent(f.name).includes(k) || unaccent(f.module_name).includes(k))
      .sort((a, b) => (a.code === k ? -1 : b.code === k ? 1 : a.code.localeCompare(b.code)))
  }, [features, q])
  useEffect(() => {
    if (!open) return
    setQ('')
    setIdx(0)
    return focusSoon(() => ref.current?.input, setQ)
  }, [open])
  useEffect(() => setIdx(0), [q])
  const go = (f?: Feature) => {
    if (!f) return
    onClose()
    openFeature(nav, f)
  }
  return (
    <Modal open={open} onCancel={onClose} footer={null} closable={false} width={mobile ? '100%' : 560}
      style={mobile ? { top: 0, maxWidth: '100vw', margin: 0, padding: 0 } : { top: '12vh' }}
      styles={{ content: { padding: 8, ...(mobile ? { minHeight: '100vh', borderRadius: 0, paddingTop: 'calc(8px + env(safe-area-inset-top))' } : {}) } }} destroyOnClose>
      <Input ref={ref} size="large" variant="borderless" placeholder="Gõ mã (1101) hoặc tên tính năng…" value={q} data-testid="feature-search-input"
        suffix={<button type="button" className="ibtn" aria-label="Đóng" data-testid="sheet-x" onClick={onClose}><CloseOutlined /></button>}
        style={{ fontSize: 18, height: 52 }}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(i + 1, list.length - 1)) }
          if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)) }
          if (e.key === 'Enter') go(list[idx])
          if (e.key === 'Escape') onClose()
        }} />
      <ul className="pal-list">
        {list.map((f, i) => (
          <li key={f.code} className={i === idx ? 'on' : ''} onMouseEnter={() => setIdx(i)} onClick={() => go(f)}>
            <span className="c">{f.code}</span>
            <span>{f.name}</span>
            <small>{f.module_name}</small>
          </li>
        ))}
        {list.length === 0 && <li className="muted">Không tìm thấy tính năng (hoặc bạn không có quyền)</li>}
      </ul>
      <div className="small muted" style={{ padding: '6px 12px', borderTop: '1px solid var(--line)' }}>
        ↑↓ chọn · Enter mở · Esc đóng · chỉ hiện tính năng bạn có quyền xem
      </div>
    </Modal>
  )
}
