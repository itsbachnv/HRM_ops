import { App, AutoComplete, Button, DatePicker, Input, InputNumber, Segmented, Select } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Money, Sheet } from '../../../components/Sheet'
import { fdate, fmtNumInput, iso, money, num, parseNumVN, unaccent } from '../../../utils/format'

export type Line = { product: string; bags: number | null; bag_kg: number | null; extra_kg: number | null; unit_price: number | null }
export type Order = {
  id: number; order_no: string; out_date: string; customer_id: number; customer_name: string; ship_to: string; vehicle_plate: string; driver_name: string
  bags: number; kg: number; amount: number; vat_percent: number; vat_amount: number; total: number; note: string; created_by: string
  cancelled_at: string | null; cancel_note: string; paid_now: number; lines: (Line & { kg: number; amount: number })[]
}
export type Customer = { id: number; name: string; phone: string; address: string; debt?: number }

export const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
export const useCustomers = () => useQuery({ queryKey: ['sl-customers'], queryFn: () => api.get<Customer[]>('/sales/customers') })
export const lineKg = (l: Line) => Math.round(((l.bags ?? 0) * (l.bag_kg ?? 0) + (l.extra_kg ?? 0)) * 1000) / 1000
const EMPTY: Line = { product: '', bags: null, bag_kg: 25, extra_kg: null, unit_price: null }
const match = (kw: string, o: any) => unaccent(String(o?.value ?? '')).includes(unaccent(kw))

function Num({ label, value, onChange, suffix, testId, integer }: { label: string; value: number | null; onChange: (v: number | null) => void; suffix: string; testId?: string; integer?: boolean }) {
  return <label className="tv-l">{label}<InputNumber size="large" min={0} precision={integer ? 0 : undefined} inputMode={integer ? 'numeric' : 'decimal'} value={value} onChange={(v) => onChange(v as number | null)} addonAfter={suffix}
    style={{ width: '100%' }} formatter={(x) => fmtNumInput(x as any)} parser={(x) => parseNumVN(x) as any} data-testid={testId} /></label>
}

/** Lập / sửa phiếu xuất: khách → hàng (bao × kg/bao) → tiền. */
export function OrderForm({ order, onClose, onSaved }: { order: Order | null; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const key = useRef(newKey())
  const [v, setV] = useState(() => ({
    out_date: order?.out_date ?? iso(dayjs()), customer_id: order?.customer_id ?? null as number | null, ship_to: order?.ship_to ?? '', vehicle_plate: order?.vehicle_plate ?? '',
    driver_name: order?.driver_name ?? '', vat_percent: order?.vat_percent ?? 0, note: order?.note ?? '',
  }))
  const [lines, setLines] = useState<Line[]>(order?.lines ?? [EMPTY])
  const [paid, setPaid] = useState<number | null>(null)
  const [method, setMethod] = useState('CASH')
  const [nc, setNc] = useState<{ name: string; phone: string; address: string } | null>(null)
  const cq = useCustomers()
  const sq = useQuery({ queryKey: ['sl-suggest', v.customer_id], queryFn: () => api.get<any>('/sales/suggest' + qs({ customer_id: v.customer_id })) })
  const cus = cq.data?.find((c) => c.id === v.customer_id)
  const up = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)))
  const amount = lines.reduce((a, l) => a + Math.round(lineKg(l) * (l.unit_price ?? 0)), 0)
  const total = amount + Math.round((amount * v.vat_percent) / 100)
  const kg = lines.reduce((a, l) => a + lineKg(l), 0)
  const bags = lines.reduce((a, l) => a + (l.bags ?? 0), 0)
  const miss = !v.customer_id ? 'Chọn khách hàng' : lines.some((l) => !l.product.trim()) ? 'Nhập loại hạt' : lines.some((l) => lineKg(l) <= 0) ? 'Nhập số bao và kg' : lines.some((l) => l.unit_price === null) ? 'Nhập đơn giá' : ''
  const save = useMutation({
    mutationFn: () => {
      const body = { ...v, client_key: key.current, lines: lines.map((l) => ({ product: l.product, bags: l.bags ?? 0, bag_kg: l.bag_kg ?? 0, extra_kg: l.extra_kg ?? 0, unit_price: l.unit_price ?? 0 })), paid_now: paid ?? 0, paid_method: method }
      return order ? api.put(`/sales/orders/${order.id}`, body) : api.post('/sales/orders', body)
    },
    onSuccess: (r: any) => { message.success(order ? 'Đã lưu phiếu' : `Đã lập phiếu ${r.order_no}`); qc.invalidateQueries({ queryKey: ['sl-suggest'] }); qc.invalidateQueries({ queryKey: ['sl-customers'] }); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  const addCus = useMutation({
    mutationFn: () => api.post('/sales/customers', nc),
    onSuccess: async (r: any) => { await cq.refetch(); setV((x) => ({ ...x, customer_id: r.id, ship_to: x.ship_to || nc!.address })); setNc(null) },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <Sheet title={order ? `Sửa phiếu ${order.order_no}` : 'Xuất bán hàng'} onClose={onClose} footer={<>
      <Button onClick={onClose} style={{ flex: '0 0 84px' }}>Hủy</Button>
      <Button type="primary" disabled={!!miss} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-save">{miss || `Lưu · ${money(total)} đ`}</Button>
    </>}>
      {nc ? (
        <div className="sl-box">
          <b>Khách hàng mới</b>
          <label className="tv-l" style={{ marginTop: 8 }}>Tên công ty / khách<Input size="large" autoFocus value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} data-testid="sl-cus-name" /></label>
          <label className="tv-l">Điện thoại<Input size="large" inputMode="tel" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} /></label>
          <label className="tv-l">Địa chỉ<Input size="large" value={nc.address} onChange={(e) => setNc({ ...nc, address: e.target.value })} /></label>
          <div style={{ display: 'flex', gap: 8 }}><Button block size="large" onClick={() => setNc(null)}>Bỏ</Button><Button block size="large" type="primary" disabled={!nc.name.trim()} loading={addCus.isPending} onClick={() => addCus.mutate()} data-testid="sl-cus-save">Thêm khách</Button></div>
        </div>
      ) : (
        <div className="tv-l">Bán cho
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <Select size="large" showSearch style={{ flex: 1, minWidth: 0 }} value={v.customer_id} placeholder="Chọn khách hàng" data-testid="sl-customer"
              onChange={(id) => setV({ ...v, customer_id: id, ship_to: cq.data?.find((c) => c.id === id)?.address ?? '' })}
              filterOption={(kw, o) => unaccent(String(o?.label ?? '')).includes(unaccent(kw))} options={(cq.data ?? []).map((c) => ({ value: c.id, label: c.name }))} />
            <Button size="large" icon={<PlusOutlined />} onClick={() => setNc({ name: '', phone: '', address: '' })} aria-label="Thêm khách mới" data-testid="sl-cus-new" />
          </div>
          {cus?.debt !== undefined && cus.debt !== 0 && <div className="small" style={{ color: cus.debt > 0 ? 'var(--warn)' : 'var(--ok)' }}>{cus.debt > 0 ? `Đang nợ ${money(cus.debt)} đ` : `Đã trả trước ${money(-cus.debt)} đ`}</div>}
        </div>
      )}
      <div className="sl-2">
        <label className="tv-l">Ngày xuất<DatePicker size="large" style={{ width: '100%' }} value={dayjs(v.out_date)} onChange={(d) => d && setV({ ...v, out_date: iso(d) })} format="DD/MM/YYYY" allowClear={false} inputReadOnly disabledDate={(d) => d.isAfter(dayjs(), 'day')} /></label>
        <label className="tv-l">Biển số xe<AutoComplete size="large" style={{ width: '100%' }} value={v.vehicle_plate} onChange={(x) => setV({ ...v, vehicle_plate: x ?? '' })} options={(sq.data?.plates ?? []).map((x: string) => ({ value: x }))} filterOption={match} /></label>
      </div>
      <label className="tv-l">Giao đến<AutoComplete size="large" style={{ width: '100%' }} value={v.ship_to} onChange={(x) => setV({ ...v, ship_to: x ?? '' })} options={(sq.data?.ship_to ?? []).map((x: string) => ({ value: x }))} filterOption={match} placeholder="Địa chỉ giao hàng" /></label>
      {lines.map((l, i) => (
        <div key={i} className="sl-box">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}><b>Hàng {lines.length > 1 ? i + 1 : ''}</b>
            {lines.length > 1 && <Button type="text" danger icon={<DeleteOutlined />} aria-label="Xóa dòng" onClick={() => setLines(lines.filter((_, j) => j !== i))} />}</div>
          <label className="tv-l">Loại hạt<AutoComplete size="large" style={{ width: '100%' }} value={l.product} placeholder="VD: Hạt PP đen" filterOption={match} data-testid={`sl-product-${i}`}
            onChange={(x) => up(i, { product: x ?? '' })}
            onSelect={(x: string) => { const s = sq.data?.products.find((p: any) => p.product === x); if (s) up(i, { product: x, bag_kg: s.bag_kg || l.bag_kg, unit_price: s.unit_price }) }}
            options={(sq.data?.products ?? []).map((p: any) => ({ value: p.product, label: <div>{p.product}<div className="small muted">{money(p.unit_price)} đ/kg · {p.same_customer ? 'giá khách này' : 'giá gần nhất'} {fdate(p.date).slice(0, 5)}</div></div> }))} /></label>
          <div className="sl-2">
            <Num label="Số bao" integer value={l.bags} onChange={(x) => up(i, { bags: x })} suffix="bao" testId={`sl-bags-${i}`} />
            <Num label="Mỗi bao" value={l.bag_kg} onChange={(x) => up(i, { bag_kg: x })} suffix="kg" testId={`sl-bagkg-${i}`} />
            <Num label="Kg lẻ thêm" value={l.extra_kg} onChange={(x) => up(i, { extra_kg: x })} suffix="kg" />
            <Num label="Đơn giá" value={l.unit_price} onChange={(x) => up(i, { unit_price: x })} suffix="đ/kg" testId={`sl-price-${i}`} />
          </div>
          <div className="sl-calc"><span>Tổng <b data-testid={`sl-kg-${i}`}>{num(lineKg(l), 3)} kg</b></span><b>{money(lineKg(l) * (l.unit_price ?? 0))} đ</b></div>
        </div>
      ))}
      <Button block size="large" icon={<PlusOutlined />} style={{ marginBottom: 14 }} onClick={() => setLines([...lines, EMPTY])}>Thêm loại hạt khác</Button>
      <div className="tv-l">Thuế VAT<Segmented block size="large" style={{ marginTop: 4 }} value={v.vat_percent} onChange={(x) => setV({ ...v, vat_percent: Number(x) })}
        options={[...new Set([0, 5, 8, 10, v.vat_percent])].sort((a, b) => a - b).map((x) => ({ value: x, label: x ? `${x}%` : 'Không' }))} /></div>
      {!order && can('2002', 'A') && <>
        <label className="tv-l">Khách trả ngay (để trống nếu ghi nợ)<Money value={paid} onChange={setPaid} testId="sl-paid" /></label>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}><Button disabled={!total} onClick={() => setPaid(total)}>Trả đủ</Button>
          {!!paid && <Segmented value={method} onChange={(x) => setMethod(String(x))} options={[{ value: 'CASH', label: 'Tiền mặt' }, { value: 'BANK', label: 'Chuyển khoản' }]} />}</div>
      </>}
      <label className="tv-l">Tài xế<Input size="large" value={v.driver_name} onChange={(e) => setV({ ...v, driver_name: e.target.value })} /></label>
      <label className="tv-l">Ghi chú<Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
      <div className="sl-total">
        <div><span>Tổng khối lượng</span><b>{num(bags, 0)} bao · {num(kg, 3)} kg</b></div>
        <div><span>Tiền hàng</span><b>{money(amount)} đ</b></div>
        {v.vat_percent > 0 && <div><span>VAT {v.vat_percent}%</span><b>{money(total - amount)} đ</b></div>}
        <div className="big"><span>Tổng tiền</span><b data-testid="sl-total">{money(total)} đ</b></div>
        {!!paid && <div><span>{total - paid >= 0 ? 'Ghi nợ' : 'Trả dư'}</span><b>{money(Math.abs(total - paid))} đ</b></div>}
      </div>
    </Sheet>
  )
}
