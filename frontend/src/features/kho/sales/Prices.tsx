import { Alert, App, Button, DatePicker, Input, Popconfirm, Segmented, Select, Switch, Tag } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep, Swap } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { Money, Sheet } from '../../../components/Sheet'
import { fdate, iso, money, num } from '../../../utils/format'
import { priceOf, unitOf, unitsOf } from './calc'
import { useCustomers } from './OrderForm'
import { useProducts } from './Products'
import { pick, q3, useShops } from './sell'

export type PriceList = { id: number; name: string; is_active: boolean; customers: number }
type RuleRow = { id: number; list_id: number | null; customer_id: number | null; who: string; product_id: number; code: string; product: string; base: string; unit: string; min_qty: number; price: number; from_date: string | null; to_date: string | null }
type PromoRow = { id: number; name: string; kind: string; value: number; min_total: number; product_id: number | null; product: string | null; shop_id: number | null; shop: string | null; from_date: string | null; to_date: string | null; is_active: boolean }
type Data = { lists: PriceList[]; rules: RuleRow[]; promos: PromoRow[]; accounts: { customer_id: number; price_list_id: number }[] }
export const usePrices = (on = true) => useQuery({ queryKey: ['sl', 'prices'], enabled: on, queryFn: () => api.get<Data>('/sales/prices') })
const today = () => iso(dayjs())
const live = (r: { from_date: string | null; to_date: string | null }) => (!r.from_date || r.from_date <= today()) && (!r.to_date || r.to_date >= today())
const span = (r: { from_date: string | null; to_date: string | null }) => (r.from_date || r.to_date ? `${r.from_date ? fdate(r.from_date) : '…'} – ${r.to_date ? fdate(r.to_date) : '…'}` : 'Luôn áp dụng')

/** 2005 Bảng giá và khuyến mãi. */
export function PricesPage() {
  const { can } = useAuth()
  const mobile = useMobile()
  const q = usePrices()
  const [tab, setTab] = useState('rule')
  const [who, setWho] = useState('')
  const [form, setForm] = useState<{ what: 'rule' | 'promo' | 'list'; row?: any } | null>(null)
  const d = q.data
  const rules = (d?.rules ?? []).filter((r) => !who || (who === 'c' ? r.customer_id : r.list_id === Number(who)))
  const add = can('2005', 'A')
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code="2005" title="Bảng giá và khuyến mãi" desc="Khi bán, máy lấy giá theo thứ tự: giá riêng của khách, bảng giá của khách, rồi giá niêm yết ở 2003." actions={<>
        {tab === 'rule' && add && <Button onClick={() => setForm({ what: 'list' })} data-testid="sl-list-add">Thêm bảng giá</Button>}
        {!mobile && add && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ what: tab as 'rule' })} data-testid="sl-price-add">{tab === 'rule' ? 'Thêm giá' : 'Thêm khuyến mãi'}</Button>}</>} />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <Segmented block value={tab} onChange={(v) => setTab(String(v))} style={{ marginBottom: 10 }} options={[{ value: 'rule', label: 'Bảng giá' }, { value: 'promo', label: 'Khuyến mãi' }]} />
      <Swap k={tab} i={tab === 'rule' ? 0 : 1}>{tab === 'rule' ? <>
        <div className="chips">{[['', 'Tất cả'], ...(d?.lists ?? []).map((l) => [String(l.id), `${l.name} (${l.customers} khách)`]), ['c', 'Giá riêng từng khách']].map(([k, t]) => <button key={k} className={'chip' + (who === k ? ' on' : '')} onClick={() => setWho(k)}>{t}</button>)}
          {Number(who) > 0 && can('2005', 'E') && <button className="chip" onClick={() => setForm({ what: 'list', row: d!.lists.find((l) => l.id === Number(who)) })}>Sửa bảng giá này</button>}</div>
        <Try d={d} />
        <div className="card"><DataTable<RuleRow> rowKey="id" loading={q.isFetching} dataSource={rules} pagination={{ pageSize: 50, showSizeChanger: false }} onRow={(r) => ({ onClick: () => setForm({ what: 'rule', row: r }), style: { cursor: 'pointer' } })} columns={[
          { title: 'Áp dụng cho', dataIndex: 'who', m: 'sub', render: (v, r) => <>{v}{r.customer_id && <Tag color="blue" style={{ marginLeft: 6 }}>Khách</Tag>}</> },
          { title: 'Mặt hàng', dataIndex: 'product', m: 'title' },
          { title: 'Mua từ', align: 'right', m: 'sub', render: (_, r) => (r.min_qty ? `từ ${q3(r.min_qty)} ${r.unit || r.base}` : 'mọi số lượng') },
          { title: 'Thời gian', m: 'wide', render: (_, r) => <span style={{ color: live(r) ? undefined : 'var(--muted)' }}>{span(r)}{!live(r) && ' (không hiệu lực)'}</span> },
          { title: 'Giá', align: 'right', m: 'right', render: (_, r) => <b>{money(r.price)}/{r.unit || r.base}</b> }]} /></div></>
        : <div className="card"><DataTable<PromoRow> rowKey="id" loading={q.isFetching} dataSource={d?.promos ?? []} pagination={{ pageSize: 50, showSizeChanger: false }} onRow={(r) => ({ onClick: () => setForm({ what: 'promo', row: r }), style: { cursor: 'pointer' } })} columns={[
          { title: 'Chương trình', dataIndex: 'name', m: 'title' },
          { title: 'Áp dụng', m: 'sub', render: (_, r) => [r.product ?? 'Cả hóa đơn', r.shop, r.min_total ? `từ ${money(r.min_total)} đ` : ''].filter(Boolean).join(' · ') },
          { title: 'Thời gian', m: 'wide', render: (_, r) => span(r) },
          { title: 'Giảm', align: 'right', m: 'right', render: (_, r) => <b>{r.kind === 'PERCENT' ? `${num(r.value)}%` : `${money(r.value)} đ`}</b> },
          { title: 'Trạng thái', m: 'tag', render: (_, r) => (!r.is_active ? <Tag>Đã tắt</Tag> : live(r) ? <Tag color="green">Đang chạy</Tag> : <Tag color="gold">Ngoài thời gian</Tag>) }]} /></div>}</Swap>
      {mobile && add && <Dock><button className="m-fab" aria-label="Thêm" onClick={() => setForm({ what: tab as 'rule' })}><PlusOutlined /></button></Dock>}
      <Keep>{form && d && <PriceForm what={form.what} row={form.row} d={d} list={Number(who) || undefined} onClose={() => setForm(null)} />}</Keep>
    </div>
  )
}

/** Thử giá: khách này mua chừng này thì ra bao nhiêu, theo giá nào. */
function Try({ d }: { d?: Data }) {
  const ps = useProducts().data?.products ?? [], cs = useCustomers().data ?? []
  const [v, setV] = useState({ c: null as number | null, p: null as number | null, u: '', q: 1 as number | null })
  const p = ps.find((x) => x.id === v.p)
  let out = ''
  if (p && d) {
    const list = d.accounts.find((a) => a.customer_id === v.c)?.price_list_id
    const rs = d.rules.filter((r) => live(r) && (r.customer_id ? r.customer_id === v.c : r.list_id === list && d.lists.some((l) => l.id === list && l.is_active))).map((r) => ({ ...r, own: !!r.customer_id }))
    const u = unitOf(p, v.u), sku = p.skus[0] ?? { price: null }, price = priceOf(p, sku, u, v.q ?? 0, rs), base = priceOf(p, sku, u, v.q ?? 0, [])
    out = `${money(price)} đ/${u.name}, tổng ${money(price * (v.q ?? 0))} đ` + (price !== base ? ` (niêm yết ${money(base)} đ)` : ' (giá niêm yết)')
  }
  return <div className="sl-box ps-try"><b>Thử giá</b><Select showSearch allowClear placeholder="Khách" value={v.c} onChange={(c) => setV({ ...v, c: c ?? null })} filterOption={pick} options={cs.map((c) => ({ value: c.id, label: c.name }))} /><Select showSearch placeholder="Mặt hàng" value={v.p} onChange={(x) => setV({ ...v, p: x, u: '' })} filterOption={pick} options={ps.map((x) => ({ value: x.id, label: x.name }))} data-testid="sl-try-p" />
    <NumInput min={0} value={v.q} onChange={(x) => setV({ ...v, q: x })} style={{ width: '100%' }} aria-label="Số lượng" data-testid="sl-try-q" /><Select value={p ? unitOf(p, v.u).name : undefined} placeholder="Đơn vị" onChange={(u) => setV({ ...v, u })} options={(p ? unitsOf(p) : []).map((u) => ({ value: u.name, label: u.name }))} />{out && <span className="out" data-testid="sl-try">{out}</span>}</div>
}

function PriceForm({ what, row, d, list, onClose }: { what: 'rule' | 'promo' | 'list'; row?: any; d: Data; list?: number; onClose: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const ps = useProducts().data?.products ?? [], cs = useCustomers().data ?? [], shops = useShops().data?.shops ?? []
  const [own, setOwn] = useState(!!row?.customer_id)
  const [v, setV] = useState<any>(row ?? { name: '', is_active: true, list_id: list ?? d.lists[0]?.id ?? null, customer_id: null, product_id: null, shop_id: null, unit: '', min_qty: null, price: null, kind: 'PERCENT', value: null, min_total: null, from_date: null, to_date: null })
  const up = (x: object) => setV((o: any) => ({ ...o, ...x }))
  const p = ps.find((x) => x.id === v.product_id)
  const save = useMutation({
    mutationFn: () => api.post('/sales/prices' + (row ? `?id=${row.id}` : ''), { what, name: v.name, is_active: v.is_active, list_id: what === 'rule' && !own ? v.list_id : null, customer_id: what === 'rule' && own ? v.customer_id : null, product_id: v.product_id, shop_id: v.shop_id, unit: v.unit ?? '', min_qty: v.min_qty ?? 0, price: v.price ?? 0, kind: v.kind, value: v.value ?? 0, min_total: v.min_total ?? 0, from_date: v.from_date, to_date: v.to_date }),
    onSuccess: () => { message.success('Đã lưu'); qc.invalidateQueries({ queryKey: ['sl'] }); onClose() },
    onError: (e: any) => { message.error(e.message) },
  })
  const del = useMutation({ mutationFn: () => api.del(`/sales/prices/${row.id}?what=${what}`), onSuccess: () => { message.success('Đã xóa'); qc.invalidateQueries({ queryKey: ['sl'] }); onClose() }, onError: (e: any) => { message.error(e.message) } })
  const day = (k: string, t: string) => <label className="tv-l">{t}<DatePicker size="large" style={{ width: '100%' }} value={v[k] ? dayjs(v[k]) : null} onChange={(x) => up({ [k]: x ? iso(x) : null })} format="DD/MM/YYYY" inputReadOnly placeholder="Không giới hạn" /></label>
  const bad = what === 'rule' ? !v.product_id || v.price === null || !(own ? v.customer_id : v.list_id) : what === 'promo' ? !v.name.trim() || !v.value : !v.name.trim()
  return (
    <Sheet title={what === 'list' ? (row ? 'Sửa bảng giá' : 'Bảng giá mới') : what === 'rule' ? (row ? 'Sửa giá' : 'Thêm giá') : row ? 'Sửa khuyến mãi' : 'Khuyến mãi mới'} onClose={onClose} footer={<>
      {row && what !== 'list' && can('2005', 'D') && <Popconfirm title="Xóa dòng này?" okText="Xóa" cancelText="Không" onConfirm={() => del.mutate()}><Button danger icon={<DeleteOutlined />} aria-label="Xóa" style={{ flex: '0 0 56px' }} /></Popconfirm>}
      <Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button>{can('2005', row ? 'E' : 'A') && <Button type="primary" disabled={bad} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-price-save">Lưu</Button>}</>}>
      {what !== 'rule' && <label className="tv-l">Tên<Input size="large" autoFocus value={v.name} maxLength={100} onChange={(e) => up({ name: e.target.value })} placeholder={what === 'list' ? 'VD: Đại lý' : 'VD: Giảm 10% cuối tuần'} data-testid="sl-price-name" /></label>}
      {what === 'list' && <p className="small muted">Gán bảng giá cho khách ở màn 2002: chọn khách, bấm Sửa.</p>}
      {what === 'rule' && <>
        <Segmented block value={own ? 'c' : 'l'} onChange={(x) => setOwn(x === 'c')} options={[{ value: 'l', label: 'Theo bảng giá' }, { value: 'c', label: 'Riêng một khách' }]} style={{ marginBottom: 12 }} />
        {own ? <label className="tv-l">Khách<Select size="large" showSearch style={{ width: '100%' }} value={v.customer_id} onChange={(x) => up({ customer_id: x })} filterOption={pick} options={cs.map((c) => ({ value: c.id, label: c.name }))} /></label>
          : <label className="tv-l">Bảng giá<Select size="large" style={{ width: '100%' }} value={v.list_id} onChange={(x) => up({ list_id: x })} options={d.lists.map((l) => ({ value: l.id, label: l.name }))} notFoundContent="Chưa có bảng giá, bấm “Thêm bảng giá” trước" /></label>}</>}
      {what !== 'list' && <label className="tv-l">{what === 'rule' ? 'Mặt hàng' : 'Chỉ áp dụng cho mặt hàng'}<Select size="large" showSearch allowClear={what === 'promo'} style={{ width: '100%' }} value={v.product_id} onChange={(x) => up({ product_id: x ?? null, unit: '' })} filterOption={pick} options={ps.map((x) => ({ value: x.id, label: `${x.name} · ${x.code}` }))} placeholder={what === 'promo' ? 'Cả hóa đơn' : 'Chọn mặt hàng'} data-testid="sl-price-product" /></label>}
      {what === 'rule' && <><div className="sl-2"><label className="tv-l">Đơn vị<Select size="large" style={{ width: '100%' }} value={v.unit || p?.unit} onChange={(x) => up({ unit: x })} options={(p ? unitsOf(p) : []).map((u) => ({ value: u.name, label: u.name }))} /></label>
        <label className="tv-l">Mua từ<NumInput size="large" min={0} value={v.min_qty} onChange={(x) => up({ min_qty: x })} addonAfter={v.unit || p?.unit} placeholder="0" style={{ width: '100%' }} /></label></div>
        <label className="tv-l">Giá bán<Money value={v.price} onChange={(x) => up({ price: x })} suffix={`đ/${v.unit || p?.unit || ''}`} testId="sl-rule-price" />{p && <span className="small muted">Niêm yết {money(priceOf(p, p.skus[0] ?? { price: null }, unitOf(p, v.unit), 1, []))} đ. Giá theo {p.unit} cũng áp dụng khi bán đơn vị lớn hơn, trừ khi đơn vị đó có giá riêng.</span>}</label></>}
      {what === 'promo' && <><div className="tv-l">Mức giảm<div style={{ display: 'flex', gap: 8, marginTop: 4 }}><Segmented size="large" value={v.kind} onChange={(x) => up({ kind: x })} options={[{ value: 'PERCENT', label: '%' }, { value: 'AMOUNT', label: 'đ' }]} /><NumInput size="large" min={0} max={v.kind === 'PERCENT' ? 100 : undefined} money={v.kind === 'AMOUNT'} value={v.value} onChange={(x) => up({ value: x })} addonAfter={v.kind === 'PERCENT' ? '%' : v.product_id ? `đ/đơn vị` : 'đ'} style={{ width: '100%', flex: 1 }} data-testid="sl-promo-value" /></div></div>
        <label className="tv-l">Hóa đơn từ<Money value={v.min_total} onChange={(x) => up({ min_total: x })} /></label>
        <label className="tv-l">Điểm bán<Select size="large" allowClear style={{ width: '100%' }} value={v.shop_id} onChange={(x) => up({ shop_id: x ?? null })} options={shops.map((s) => ({ value: s.id, label: s.name }))} placeholder="Mọi điểm bán có bật khuyến mãi" /></label></>}
      {what !== 'list' && <div className="sl-2">{day('from_date', 'Từ ngày')}{day('to_date', 'Đến ngày')}</div>}
      {row && what !== 'rule' && <label className="tv-sw"><span>Đang dùng</span><Switch checked={v.is_active} onChange={(x) => up({ is_active: x })} /></label>}
    </Sheet>
  )
}
