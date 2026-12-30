import { Alert, App, Button, DatePicker, Input, Segmented, Select, Tag } from 'antd'
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { Sheet } from '../../../components/Sheet'
import { fdate, iso, money, num, unaccent } from '../../../utils/format'
import { OrderForm, useCustomers, type Order } from './OrderForm'
import { Dock, Keep, Swap } from '../../../app/motion'

type Range = [dayjs.Dayjs, dayjs.Dayjs]
export const RANGES: [string, () => Range][] = [
  ['Hôm nay', () => [dayjs(), dayjs()]],
  ['7 ngày', () => [dayjs().subtract(6, 'day'), dayjs()]],
  ['Tháng này', () => [dayjs().startOf('month'), dayjs()]],
  ['Tháng trước', () => [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')]],
  ['Năm nay', () => [dayjs().startOf('year'), dayjs()]],
]
export function RangeChips({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return <div className="chips">{RANGES.map(([t, f]) => { const r = f(); return <button key={t} className={'chip' + (iso(r[0]) === iso(value[0]) && iso(r[1]) === iso(value[1]) ? ' on' : '')} onClick={() => onChange(r)}>{t}</button> })}</div>
}

/** 2001 Phiếu xuất bán. */
export function SalesOrdersPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const [range, setRange] = useState<Range>(RANGES[2][1])
  const [cus, setCus] = useState<number | undefined>()
  const [view, setView] = useState('list')
  const [form, setForm] = useState<{ order: Order | null } | null>(null)
  const [detail, setDetail] = useState<Order | null>(null)
  const p = { from: iso(range[0]), to: iso(range[1]), customer_id: cus }
  const q = useQuery({ queryKey: ['sl-orders', p], queryFn: () => api.get<Order[]>('/sales/orders' + qs(p)) })
  const customers = useCustomers().data ?? []
  const rows = q.data ?? []
  const live = useMemo(() => rows.filter((r) => !r.cancelled_at), [rows])
  const sum = (k: 'bags' | 'kg' | 'total') => live.reduce((a, r) => a + r[k], 0)
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; bags: number; kg: number; amount: number; orders: Set<number> }>()
    const add = (key: string, name: string, id: number, bags: number, kg: number, amount: number) => {
      const g = m.get(key) ?? { key, name, bags: 0, kg: 0, amount: 0, orders: new Set<number>() }
      g.bags += bags; g.kg += kg; g.amount += amount; g.orders.add(id); m.set(key, g)
    }
    live.forEach((o) => (view === 'customer' ? add(String(o.customer_id), o.customer_name, o.id, o.bags, o.kg, o.total) : o.lines.forEach((l) => add(l.product.toLowerCase(), l.product, o.id, l.bags ?? 0, l.kg, l.amount))))
    return [...m.values()].sort((a, b) => b.amount - a.amount)
  }, [live, view])
  const refresh = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['sl-debts'] }); qc.invalidateQueries({ queryKey: ['sl-customers'] }) }
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code="2001" title="Phiếu xuất bán" desc="Xuất hàng cho khách: số bao × kg/bao = tổng kg × đơn giá. Tiền chưa thu tự vào công nợ (2002)." actions={<>
        <DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as Range)} format="DD/MM/YYYY" allowClear={false} inputReadOnly />
        <Select allowClear showSearch placeholder="Tất cả khách hàng" value={cus} onChange={setCus} style={{ width: 220 }} filterOption={(kw, o) => unaccent(String(o?.label ?? '')).includes(unaccent(kw))} options={customers.map((c) => ({ value: c.id, label: c.name }))} />
        {!mobile && can('2001', 'A') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ order: null })}>Xuất hàng</Button>}
      </>} />
      <RangeChips value={range} onChange={setRange} />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="grid-stats" style={{ marginBottom: 12 }}>
        <div className="stat"><div className="l">Tiền bán</div><div className="v">{money(sum('total'))}</div></div>
        <div className="stat"><div className="l">Khối lượng</div><div className="v">{num(sum('kg') / 1000, 3)} tấn</div></div>
        <div className="stat"><div className="l">Số bao</div><div className="v">{num(sum('bags'), 0)}</div></div>
        <div className="stat"><div className="l">Số phiếu</div><div className="v">{live.length}</div></div>
      </div>
      <Segmented block value={view} onChange={(v) => setView(String(v))} style={{ marginBottom: 10 }} options={[{ value: 'list', label: 'Từng phiếu' }, { value: 'customer', label: 'Theo khách' }, { value: 'product', label: 'Theo loại hạt' }]} />
      <Swap k={view} i={['list', 'customer', 'product'].indexOf(view)}><div className="card">
        {view === 'list' ? (
          <DataTable rowKey="id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 20 }} onRow={(r) => ({ onClick: () => setDetail(r), style: { cursor: 'pointer' } })} columns={[
            { title: 'Số phiếu', dataIndex: 'order_no', m: 'sub' },
            { title: 'Ngày', dataIndex: 'out_date', m: 'sub', render: fdate },
            { title: 'Khách hàng', dataIndex: 'customer_name', m: 'title' },
            { title: 'Hàng', m: 'wide', render: (_, r) => r.lines.map((l, i) => <div key={i}>{l.product}: {num(l.bags, 0)} bao × {num(l.bag_kg, 3)} kg{!!l.extra_kg && ` + ${num(l.extra_kg, 3)} kg`} · {money(l.unit_price)} đ/kg</div>) },
            { title: 'Tổng kg', dataIndex: 'kg', align: 'right', m: undefined, render: (v) => <b>{num(v, 3)}</b> },
            { title: 'Xe', dataIndex: 'vehicle_plate' },
            { title: 'Giao đến', dataIndex: 'ship_to', m: 'wide' },
            { title: 'Tổng tiền', dataIndex: 'total', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> },
            { title: '', m: 'tag', render: (_, r) => (r.cancelled_at ? <Tag color="red">Đã hủy</Tag> : r.paid_now >= r.total && r.total > 0 ? <Tag color="green">Đã trả đủ</Tag> : null) },
          ]} />
        ) : (
          <DataTable rowKey="key" loading={q.isFetching} dataSource={groups} pagination={false} columns={[
            { title: view === 'customer' ? 'Khách hàng' : 'Loại hạt', dataIndex: 'name', m: 'title' },
            { title: 'Số phiếu', align: 'right', m: 'sub', render: (_, g) => g.orders.size, mRender: (_, g) => `${g.orders.size} phiếu` },
            { title: 'Khối lượng (kg)', dataIndex: 'kg', align: 'right', m: undefined, render: (v) => num(v, 3) },
            { title: 'Số bao', dataIndex: 'bags', align: 'right', render: (v) => num(v, 0) },
            { title: 'Giá bình quân/kg', align: 'right', render: (_, g) => view === 'product' && money(g.amount / g.kg) },
            { title: view === 'customer' ? 'Tổng tiền' : 'Tiền hàng (chưa VAT)', dataIndex: 'amount', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> },
          ]} />
        )}
      </div></Swap>
      {can('2001', 'X') && live.length > 0 && <Button block size="large" icon={<DownloadOutlined />} style={{ marginTop: 12 }} onClick={() => download('/sales/orders' + qs({ ...p, format: 'xlsx' })).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
      {mobile && can('2001', 'A') && <Dock><button className="m-fab" aria-label="Xuất hàng" onClick={() => setForm({ order: null })} data-testid="sl-add"><PlusOutlined /></button></Dock>}
      <Keep>{detail && <OrderDetail o={detail} onClose={() => setDetail(null)} onEdit={() => { setForm({ order: detail }); setDetail(null) }} onChanged={() => { setDetail(null); refresh() }} />}</Keep>
      <Keep>{form && <OrderForm order={form.order} onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh() }} />}</Keep>
    </div>
  )
}

function OrderDetail({ o, onClose, onEdit, onChanged }: { o: Order; onClose: () => void; onEdit: () => void; onChanged: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [reason, setReason] = useState<string | null>(null)
  const cancel = useMutation({
    mutationFn: () => api.post(`/sales/orders/${o.id}/cancel`, { note: reason }),
    onSuccess: () => { message.success('Đã hủy phiếu, công nợ đã trừ lại'); onChanged() },
    onError: (e: any) => message.error(e.message),
  })
  const kv = (k: string, v: any) => (v ? <div className="tv-day"><span className="muted" style={{ flex: '0 0 96px' }}>{k}</span><span style={{ flex: 1, overflowWrap: 'anywhere' }}>{v}</span></div> : null)
  return (
    <Sheet title={`${o.order_no} · ${fdate(o.out_date)}`} onClose={onClose} footer={reason === null ? <>
      <Button onClick={onClose}>Đóng</Button>
      {!o.cancelled_at && can('2001', 'D') && <Button danger onClick={() => setReason('')}>Hủy phiếu</Button>}
      {!o.cancelled_at && can('2001', 'E') && <Button type="primary" onClick={onEdit}>Sửa</Button>}
    </> : <>
      <Button onClick={() => setReason(null)}>Không hủy</Button>
      <Button danger type="primary" disabled={!reason.trim()} loading={cancel.isPending} onClick={() => cancel.mutate()} data-testid="sl-cancel-ok">Xác nhận hủy</Button>
    </>}>
      {reason !== null && <div className="sl-box">
        <label className="tv-l">Lý do hủy phiếu<Input size="large" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} data-testid="sl-cancel-reason" /></label>
        {o.paid_now > 0 && <div className="small" style={{ color: 'var(--warn)' }}>Phiếu này đã thu {money(o.paid_now)} đ. Khoản thu vẫn giữ cho khách; nếu đã trả lại tiền thì hủy thêm phiếu thu ở 2002.</div>}
      </div>}
      {o.cancelled_at && <Alert type="error" message={`Đã hủy: ${o.cancel_note}`} style={{ marginBottom: 10 }} />}
      {kv('Khách hàng', <b>{o.customer_name}</b>)}{kv('Giao đến', o.ship_to)}{kv('Xe', [o.vehicle_plate, o.driver_name].filter(Boolean).join(' · '))}
      {o.lines.map((l, i) => (
        <div key={i} className="tv-day"><div style={{ flex: 1 }}><b>{l.product}</b><div className="small muted">{num(l.bags, 0)} bao × {num(l.bag_kg, 3)} kg{!!l.extra_kg && ` + ${num(l.extra_kg, 3)} kg lẻ`} = {num(l.kg, 3)} kg<br />× {num(l.unit_price)} đ/kg</div></div><b className="num">{money(l.amount)}</b></div>
      ))}
      <div className="sl-total" style={{ marginTop: 12 }}>
        <div><span>Khối lượng</span><b>{num(o.bags, 0)} bao · {num(o.kg, 3)} kg</b></div>
        {o.vat_percent > 0 && <div><span>VAT {num(o.vat_percent)}%</span><b>{money(o.vat_amount)} đ</b></div>}
        <div className="big"><span>Tổng tiền</span><b>{money(o.total)} đ</b></div>
        {o.paid_now > 0 && <div><span>Đã thu khi xuất</span><b>{money(o.paid_now)} đ</b></div>}
      </div>
      {o.note && <p>Ghi chú: {o.note}</p>}
      <p className="small muted">Người lập: {o.created_by}</p>
    </Sheet>
  )
}
