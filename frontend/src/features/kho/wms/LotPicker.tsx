import { Alert, App, Button, Input, Select } from 'antd'
import { useState } from 'react'
import { api } from '../../../api/client'
import { NumInput } from '../../../components/NumInput'
import { Sheet } from '../../../components/Sheet'
import { LotTable } from './LotTable'
import { has, searchLabel, useItems, useLots, type Lot } from './wh'

/** Chọn hàng đang có trong kho để xuất hoặc chuyển: tự chia theo thứ tự xuất, hoặc tự tay chọn lô. */
export function LotPicker({ site, auto, used, onAdd, onClose }: { site: number; auto: boolean; used: Set<number>; onAdd: (x: { lot: Lot; qty: number; serials: string[] }[]) => void; onClose: () => void }) {
  const { message } = App.useApp()
  const [item, setItem] = useState<number | undefined>()
  const [qty, setQty] = useState<number | null>(null)
  const [kw, setKw] = useState('')
  const [keys, setKeys] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [miss, setMiss] = useState<string[]>([])
  const items = useItems()
  const q = useLots({ site_id: site, free: 1 })
  const lots = (q.data ?? []).filter((l) => !used.has(l.lot_id) && (!item || l.item_id === item) && (!kw || has(kw, l.code, l.name, l.lot_no, l.unit_code, ...l.serials)))
  const split = async () => {
    setBusy(true); setMiss([])
    try {
      const r = await api.post<{ lots: Lot[]; takes: Record<string, { qty: number; serials: string[] }>; missing: string[] }>('/wh/allot', { site_id: site, lines: [{ item_id: item, qty }] })
      const got = r.lots.map((lot) => ({ lot, ...r.takes[lot.lot_id] }))
      if (got.length) onAdd(got)
      if (r.missing.length) setMiss(r.missing)
      else { setItem(undefined); setQty(null); message.success(`Đã thêm ${got.length} lô`) }
    } catch (e: any) { message.error(e.message) } finally { setBusy(false) }
  }
  const add = () => { onAdd((q.data ?? []).filter((l) => keys.includes(l.lot_id)).map((lot) => ({ lot, qty: lot.available, serials: lot.serials.slice(0, lot.available) }))); onClose() }
  return (
    <Sheet wide title="Chọn hàng trong kho" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" disabled={!keys.length} onClick={add} data-testid="wh-lots-add">{keys.length ? `Thêm ${keys.length} lô` : 'Tích chọn lô ở dưới'}</Button></>}>
      <label className="tv-l">Mặt hàng<Select size="large" allowClear showSearch style={{ width: '100%' }} placeholder="Tất cả mặt hàng" value={item} onChange={setItem} filterOption={searchLabel} data-testid="wh-pick-item"
        options={(items.data ?? []).filter((i) => i.total > 0).map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, search: `${i.code} ${i.name} ${i.barcode ?? ''}` }))} /></label>
      {auto && item && <div className="sl-box"><div className="tv-l" style={{ marginBottom: 8 }}>Số lượng cần xuất<div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <NumInput size="large" min={0} value={qty} onChange={setQty} style={{ width: '100%', flex: 1 }} data-testid="wh-allot-qty" /><Button size="large" type="primary" disabled={!qty} loading={busy} onClick={split} data-testid="wh-allot">Tự chia lô</Button></div></div>
        <div className="small muted">Lấy theo cách xuất của mặt hàng, bỏ qua hàng hết hạn và hàng đang giữ.</div></div>}
      {miss.length > 0 && <Alert type="warning" showIcon message={`Kho không đủ hàng: ${miss.join('; ')}`} style={{ marginBottom: 10 }} />}
      <Input size="large" allowClear placeholder="Tìm lô, vị trí, serial" value={kw} onChange={(e) => setKw(e.target.value)} style={{ marginBottom: 8 }} />
      <LotTable lots={lots} loading={q.isFetching} pick={{ keys, set: setKeys }} />
    </Sheet>
  )
}
