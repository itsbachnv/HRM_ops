import { AutoComplete, Button, Input } from 'antd'
import { CloseOutlined, LeftOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons'
import type { Hint, Spot } from './find'

/** Thanh tìm nổi trên sơ đồ 2D và 3D: gõ để gợi ý, mũi tên để sang chỗ kế tiếp. */
export function MapFind({ kw, onKw, hints, onHint, onEnter, busy, active, spots, at, setAt, onSpot, onClear }: {
  kw: string; onKw: (v: string) => void; hints: Hint[]; onHint: (h: Hint) => void; onEnter: () => void; busy?: boolean
  /** Đang tìm (có thể không thấy gì) */ active: boolean; spots: Spot[]; at: number; setAt: (i: number) => void; onSpot: (s: Spot) => void; onClear: () => void
}) {
  const s = spots[at], step = (d: number) => setAt((at + d + spots.length) % spots.length)
  return (
    <div className="mf" data-testid="wm-find">
      <AutoComplete value={kw} onChange={(v, o) => { if (!(o as any)?.hint) onKw(v ?? '') }} onSelect={(_, o) => onHint((o as any).hint)} popupMatchSelectWidth={false} classNames={{ popup: { root: 'mf-pop' } }} styles={{ popup: { root: { marginTop: active ? 58 : 0 } } }} defaultActiveFirstOption={false} style={{ width: '100%' }}
        options={hints.map((h) => ({ value: h.key, hint: h, label: <span className="mf-o"><em>{h.tag}</em><b>{h.label}</b><span>{h.sub}</span></span> }))}>
        <Input size="large" prefix={<SearchOutlined />} suffix={kw ? <button type="button" className="mf-x" aria-label="Xóa tìm kiếm" onClick={onClear}><CloseOutlined /></button> : <span />} placeholder="Tìm hàng, lô, serial, vị trí" aria-label="Tìm trên sơ đồ" enterKeyHint="search" data-testid="wm-kw"
          onKeyDown={(e) => { if (e.key === 'Escape') onClear() }} onPressEnter={(e) => { if ((e.nativeEvent as KeyboardEvent).isComposing) return; if (spots.length > 1) step(1); else if (!spots.length) onEnter() }} />
      </AutoComplete>
      {s ? (
        <div className="mf-r" role="status">
          <button type="button" className="t" onClick={() => onSpot(s)} title="Xem hàng ở chỗ này"><b>{s.label}</b><span>{s.sub}</span></button>
          {spots.length > 1 && <><Button type="text" icon={<LeftOutlined />} aria-label="Chỗ trước" onClick={() => step(-1)} /><span className="n" data-testid="wm-at">{at + 1}/{spots.length}</span><Button type="text" icon={<RightOutlined />} aria-label="Chỗ sau" onClick={() => step(1)} data-testid="wm-next" /></>}
        </div>
      ) : active && <div className="mf-r no" role="status">{busy ? 'Đang tìm…' : <>Không thấy trong kho này. <button type="button" className="lk" onClick={onEnter}>Tìm ở mọi kho</button></>}</div>}
    </div>
  )
}
