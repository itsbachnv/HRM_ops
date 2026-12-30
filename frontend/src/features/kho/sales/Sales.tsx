import { Alert, App, Button, DatePicker, Input, Select, Spin } from 'antd'
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { Money, Sheet } from '../../../components/Sheet'
import { fdate, fdatetime, iso, money, unaccent } from '../../../utils/format'
import { priceLine, sumUp, type CartLine, type Product, type Sku } from './calc'
import { BillDetail, useRefresh } from './Detail'
import { newKey } from './OrderForm'
import { RangeChips, RANGES } from './Orders'
import { BILL_STATUS, CustomerPick, fromBill, freeOf, lineBody, LineSheet, mustAsk, newLine, Picker, q3, ShopSelect, StatusTag, useCatalog, useIndex, useShop, useShops, VatPick, type Bill, type BillFull } from './sell'

function useBills(kind: 'ORDER' | 'POS') {
  const [range, setRange] = useState(RANGES[2][1])
  const [shop, setShop] = useState<number>()
  const [kw, setKw] = useState('')
  const p = { kind, from: iso(range[0]), to: iso(range[1]), shop_id: shop }
  const q = useQuery({ queryKey: ['sl', 'bills', p], queryFn: () => api.get<Bill[]>('/sales/bills' + qs(p)) })
  const rows = (q.data ?? []).filter((b) => !kw || unaccent([b.code, b.customer, b.phone, b.goods, b.einvoice_no].join(' ')).includes(unaccent(kw)))
  return { range, setRange, shop, setShop, kw, setKw, p, q, rows }
}
function Tools({ x }: { x: ReturnType<typeof useBills> }) {
  const mobile = useMobile()
  const shops = (useShops().data?.shops ?? []).filter((s) => x.p.kind === 'ORDER' || s.features.includes('quay'))
  return <><Input.Search allowClear placeholder="Tìm số đơn, khách, hàng" value={x.kw} onChange={(e) => x.setKw(e.target.value)} style={{ width: mobile ? '100%' : 230 }} />
    <DatePicker.RangePicker value={x.range} onChange={(r) => r && x.setRange(r as any)} format="DD/MM/YYYY" allowClear={false} inputReadOnly />
    {shops.length > 1 && <Select allowClear placeholder="Mọi điểm bán" value={x.shop} onChange={x.setShop} options={shops.map((s) => ({ value: s.id, label: s.name }))} style={{ minWidth: 150 }} />}</>
}
/** Mở thẳng một đơn từ đường dẫn ?id= (dùng cho 2011 và công nợ). */
function useOpen(): [number | null, (v: number | null) => void] {
  const [sp, setSp] = useSearchParams()
  const [id, setId] = useState<number | null>(Number(sp.get('id')) || null)
  const want = Number(sp.get('id')) || null
  useEffect(() => { if (want) setId(want) }, [want])
  return [id, (v) => { setId(v); if (!v && sp.has('id')) setSp({}, { replace: true }) }]
}

/** 2010 Đơn bán: báo giá, chốt đơn, giao nhiều đợt. */
export function SalesPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const mobile = useMobile()
  const x = useBills('ORDER')
  const [st, setSt] = useState('')
  const [id, setId] = useOpen()
  const [form, setForm] = useState<{ b: BillFull | null } | null>(null)
  const rows = x.rows.filter((b) => !st || b.status === st)
  const n = (s: string) => x.rows.filter((b) => b.status === s).length
  const live = x.rows.filter((b) => b.status !== 'CANCEL' && b.status !== 'QUOTE')
  const add = can('2010', 'A')
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code="2010" title="Đơn bán" desc="Báo giá, chốt đơn để giữ hàng, giao một hay nhiều đợt. Kho trừ và công nợ tăng khi giao." actions={<><Tools x={x} />{!mobile && add && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ b: null })} data-testid="sl-o-add">Tạo đơn</Button>}</>} />
      <RangeChips value={x.range} onChange={x.setRange} />
      {x.q.error && <Alert type="error" showIcon message={(x.q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="grid-stats" style={{ marginBottom: 12 }}>
        <div className="stat"><div className="l">Giá trị đơn đã chốt</div><div className="v">{money(live.reduce((a, b) => a + b.total, 0))}</div></div>
        <div className="stat"><div className="l">Chưa giao</div><div className="v">{money(live.filter((b) => b.status === 'OPEN').reduce((a, b) => a + b.total - b.delivered, 0))}</div></div>
        <div className="stat"><div className="l">Chờ duyệt nợ</div><div className="v">{n('WAIT')}</div></div>
        <div className="stat"><div className="l">Đang giao</div><div className="v">{n('OPEN')}</div></div></div>
      <div className="chips">{['', 'QUOTE', 'WAIT', 'OPEN', 'DONE', 'CANCEL'].map((s) => <button key={s} className={'chip' + (st === s ? ' on' : '')} onClick={() => setSt(s)}>{s ? `${BILL_STATUS[s].t} (${n(s)})` : 'Tất cả'}</button>)}</div>
      <div className="card"><DataTable<Bill> rowKey="id" loading={x.q.isFetching} dataSource={rows} pagination={{ pageSize: 30, showSizeChanger: false }} onRow={(r) => ({ onClick: () => setId(r.id), style: { cursor: 'pointer' } })} columns={[
        { title: 'Số đơn', dataIndex: 'code', m: 'sub', render: (v) => <b>{v}</b> }, { title: 'Ngày', dataIndex: 'sale_date', m: 'sub', render: fdate }, { title: 'Khách', dataIndex: 'customer', m: 'title' }, { title: 'Hàng', dataIndex: 'goods', m: 'wide' },
        { title: 'Đã giao', align: 'right', render: (_, r) => (r.status === 'OPEN' || r.status === 'DONE' ? `${r.total ? Math.round((r.delivered / r.total) * 100) : 0}%` : '') },
        { title: 'Đã thu', align: 'right', render: (_, r) => (r.paid ? money(r.paid) : '') },
        { title: 'Tổng tiền', dataIndex: 'total', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> }, { title: 'Trạng thái', dataIndex: 'status', m: 'tag', render: (v) => <StatusTag v={v} /> }]} /></div>
      {can('2010', 'X') && rows.length > 0 && <Button block size="large" icon={<DownloadOutlined />} style={{ marginTop: 12 }} onClick={() => download('/sales/bills' + qs({ ...x.p, format: 'xlsx' })).catch((e) => { message.error(e.message) })}>Xuất Excel</Button>}
      {mobile && add && <Dock><button className="m-fab" aria-label="Tạo đơn" onClick={() => setForm({ b: null })}><PlusOutlined /></button></Dock>}
      <Keep>{id && <BillDetail id={id} onClose={() => setId(null)} onEdit={(b) => { setId(null); setForm({ b }) }} />}</Keep>
      <Keep>{form && <OrderEditor b={form.b} onClose={() => setForm(null)} onSaved={(i) => { setForm(null); setId(i) }} />}</Keep>
    </div>
  )
}

/** 2006 Hóa đơn bán tại quầy và đổi trả. */
export function BillsPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const x = useBills('POS')
  const [id, setId] = useOpen()
  const live = x.rows.filter((b) => b.status === 'DONE')
  return (
    <div>
      <PageHeader code="2006" title="Hóa đơn và đổi trả" desc="Hóa đơn bán tại quầy. Mở hóa đơn để in lại, nhận hàng trả, hoàn tiền." actions={<Tools x={x} />} />
      <RangeChips value={x.range} onChange={x.setRange} />
      {x.q.error && <Alert type="error" showIcon message={(x.q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="grid-stats" style={{ marginBottom: 12 }}><div className="stat"><div className="l">Tiền bán</div><div className="v">{money(live.reduce((a, b) => a + b.total, 0))}</div></div><div className="stat"><div className="l">Khách trả lại</div><div className="v">{money(live.reduce((a, b) => a + b.returned, 0))}</div></div><div className="stat"><div className="l">Số hóa đơn</div><div className="v">{live.length}</div></div></div>
      <div className="card"><DataTable<Bill> rowKey="id" loading={x.q.isFetching} dataSource={x.rows} pagination={{ pageSize: 30, showSizeChanger: false }} onRow={(r) => ({ onClick: () => setId(r.id), style: { cursor: 'pointer' } })} columns={[
        { title: 'Số', dataIndex: 'code', m: 'sub', render: (v) => <b>{v}</b> }, { title: 'Giờ', m: 'sub', render: (_, r) => fdatetime(r.done_at ?? r.created_at) }, { title: 'Khách', m: 'title', render: (_, r) => r.customer || r.table_name || 'Khách lẻ' }, { title: 'Hàng', dataIndex: 'goods', m: 'wide' }, { title: 'Thu ngân', dataIndex: 'created_by', m: 'more' },
        { title: 'Tổng tiền', dataIndex: 'total', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> }, { title: '', m: 'tag', render: (_, r) => (r.status === 'CANCEL' ? <StatusTag v="CANCEL" /> : r.returned > 0 ? <span style={{ color: 'var(--warn)' }}>Trả {money(r.returned)}</span> : r.paid < r.total ? <span style={{ color: 'var(--warn)' }}>Nợ {money(r.total - r.paid)}</span> : null) }]} /></div>
      {can('2006', 'X') && x.rows.length > 0 && <Button block size="large" icon={<DownloadOutlined />} style={{ marginTop: 12 }} onClick={() => download('/sales/bills' + qs({ ...x.p, format: 'xlsx' })).catch((e) => { message.error(e.message) })}>Xuất Excel</Button>}
      <Keep>{id && <BillDetail id={id} onClose={() => setId(null)} />}</Keep>
    </div>
  )
}

function OrderEditor({ b, onClose, onSaved }: { b: BillFull | null; onClose: () => void; onSaved: (id: number) => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const refresh = useRefresh()
  const key = useRef(newKey())
  const sh = useShop()
  const [shopId, setShopId] = useState(b?.head.shop_id)
  const shop = sh.list.find((s) => s.id === shopId) ?? sh.shop
  const h = b?.head
  const [v, setV] = useState({ customer_id: h?.customer_id ?? null as number | null, sale_date: h?.sale_date ?? iso(dayjs()), ship_to: h?.ship_to ?? '', vehicle_plate: h?.vehicle_plate ?? '', driver_name: h?.driver_name ?? '', note: h?.note ?? '', discount: h?.discount ?? 0, vat: h?.vat_percent, promo: h ? h.promo_id : undefined as number | null | undefined })
  const cq = useCatalog(shop?.id, v.customer_id), cat = cq.data, by = useIndex(cat)
  const [lines, setLines] = useState<CartLine[] | null>(b ? null : [])
  useEffect(() => { if (b && cat && !lines) setLines(b.lines.map((l) => fromBill(l, by))) }, [b, cat, by, lines])
  const [pickOn, setPickOn] = useState(false)
  const [cur, setCur] = useState<{ l: CartLine; old: boolean } | null>(null)
  const up = (x: Partial<typeof v>) => setV((o) => ({ ...o, ...x }))
  const vat = v.vat ?? shop?.vat_percent ?? 0
  const ls = lines ?? []
  const pr = cat ? ls.map((l) => priceLine(by, l, cat.rules)) : []
  const t = sumUp(pr.flatMap((x, i) => (x ? [{ product: x.p.id, qty: ls[i].qty, amount: x.amount }] : [])), cat?.promos ?? [], { promo: v.promo, discount: v.discount, points: 0, pointValue: 0, vat })
  const gone = pr.some((x) => !x)
  const miss = !v.customer_id ? 'Chọn khách' : !ls.length ? 'Thêm hàng' : gone ? 'Có hàng đã ngừng bán' : t.net < 0 ? 'Giảm quá tiền hàng' : ''
  const put = (l: CartLine) => { setLines((o) => { const a = o ?? []; return a.some((y) => y.k === l.k) ? a.map((y) => (y.k === l.k ? l : y)) : [...a, l] }); setCur(null) }
  const choose = (p: Product, s: Sku = p.skus[0], unit?: string) => {
    const l = newLine(p, s, unit)
    if (mustAsk(p) || p.units.length || p.edit_price) setCur({ l, old: false })
    else put(l)
    setPickOn(false)
  }
  const save = useMutation({
    mutationFn: (quote: boolean) => api.post<any>('/sales/bills' + (b ? `?id=${b.head.id}` : ''), { client_key: key.current, shop_id: shop!.id, ...v, vat_percent: vat, promo_id: t.promo?.id ?? null, quote, lines: ls.map(lineBody) }),
    onSuccess: (r) => {
      if (r.status === 'WAIT') message.warning(`Khách vượt hạn mức nợ ${money(r.over)} đ, đơn chờ duyệt`, 5)
      else if (r.missing?.length) message.warning('Đã chốt, kho chưa đủ hàng để giữ: ' + r.missing.join('; '), 6)
      else message.success(r.status === 'QUOTE' ? 'Đã lưu báo giá' : 'Đã chốt đơn')
      refresh(); onSaved(r.id)
    },
    onError: (e: any) => { message.error(e.message, 5) },
  })
  if (!shop) return <Sheet title="Đơn bán" onClose={onClose}>{sh.q.isFetching ? <Spin /> : 'Chưa có điểm bán đang dùng, tạo ở màn 2009.'}</Sheet>
  const quote = shop.features.includes('baogia')
  return (
    <Sheet wide title={b ? `Sửa ${b.head.code}` : 'Tạo đơn bán'} onClose={onClose} footer={<>
      {quote ? <Button disabled={!!miss} loading={save.isPending && save.variables === true} onClick={() => save.mutate(true)} data-testid="sl-o-quote">Lưu báo giá</Button> : <Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button>}
      <Button type="primary" disabled={!!miss} loading={save.isPending && save.variables === false} onClick={() => save.mutate(false)} data-testid="sl-o-save">{miss || `Chốt đơn · ${money(t.total)} đ`}</Button></>}>
      {sh.list.length > 1 && <div className="tv-l">Điểm bán<div style={{ marginTop: 4 }}><ShopSelect list={sh.list} value={shop.id} onChange={(x) => { setShopId(x); sh.choose(x) }} /></div></div>}
      <CustomerPick value={v.customer_id} onChange={(id, address) => up({ customer_id: id, ship_to: v.ship_to || address || '' })} />
      <div className="tv-l">Hàng bán</div>
      {b && !lines && <Spin />}
      {ls.map((l, i) => { const x = pr[i]; if (!x || !cat) return <div key={l.k} className="tv-day"><span style={{ flex: 1 }}>{cat ? 'Hàng đã ngừng bán' : '…'}</span><Button size="small" danger onClick={() => setLines(ls.filter((y) => y.k !== l.k))}>Bỏ</Button></div>
        const free = freeOf(cat, by, l.sku_id), lack = free !== null && l.qty * x.u.factor > free
        return <button key={l.k} type="button" className="ps-ln" onClick={() => setCur({ l, old: true })}><span className="g"><b>{x.name}</b><small>{q3(l.qty)} {x.u.name} × {money(x.price)}{x.u.factor !== 1 && ` = ${q3(l.qty * x.u.factor)} ${x.p.unit}`}{x.opts.length > 0 && ` · ${x.opts.map((o) => o.name).join(', ')}`}{l.note && ` · ${l.note}`}</small>{lack && <small style={{ color: 'var(--warn)' }}>Kho còn {q3(free!)} {x.p.unit}</small>}</span><b className="num">{money(x.amount)}</b></button> })}
      <Button block size="large" icon={<PlusOutlined />} style={{ margin: '10px 0 14px' }} disabled={!cat} onClick={() => setPickOn(true)} data-testid="sl-o-goods">Thêm hàng</Button>
      <div className="sl-2"><label className="tv-l">Ngày đặt<DatePicker size="large" style={{ width: '100%' }} value={dayjs(v.sale_date)} onChange={(d) => d && up({ sale_date: iso(d) })} format="DD/MM/YYYY" allowClear={false} inputReadOnly /></label><label className="tv-l">Biển số xe<Input size="large" value={v.vehicle_plate} onChange={(e) => up({ vehicle_plate: e.target.value })} /></label></div>
      <label className="tv-l">Giao đến<Input size="large" value={v.ship_to} onChange={(e) => up({ ship_to: e.target.value })} /></label>
      <VatPick value={vat} onChange={(x) => up({ vat: x })} />
      {t.offs.length > 0 && <div className="tv-l">Khuyến mãi<Select size="large" allowClear style={{ width: '100%', marginTop: 4 }} value={t.promo?.id ?? null} onChange={(x) => up({ promo: x ?? null })} placeholder="Không áp dụng" options={t.offs.map((o) => ({ value: o.m.id, label: `${o.m.name} · giảm ${money(o.off)} đ` }))} /></div>}
      {(can('2010', 'P') || v.discount > 0) && <label className="tv-l">Giảm thêm<Money value={v.discount} onChange={(x) => up({ discount: x ?? 0 })} disabled={!can('2010', 'P')} /></label>}
      <label className="tv-l">Ghi chú<Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} value={v.note} onChange={(e) => up({ note: e.target.value })} /></label>
      <div className="sl-total"><div><span>Tiền hàng</span><b>{money(t.gross)} đ</b></div>{t.off > 0 && <div><span>{t.promo!.name}</span><b>−{money(t.off)} đ</b></div>}{v.discount > 0 && <div><span>Giảm thêm</span><b>−{money(v.discount)} đ</b></div>}{t.vat > 0 && <div><span>VAT {vat}%</span><b>{money(t.vat)} đ</b></div>}<div className="big"><span>Tổng tiền</span><b data-testid="sl-o-total">{money(t.total)} đ</b></div></div>
      <Keep>{pickOn && cat && <Sheet wide title="Chọn hàng" onClose={() => setPickOn(false)}><Picker cat={cat} by={by} onPick={choose} onCode={choose} /></Sheet>}</Keep>
      <Keep>{cur && cat && <LineSheet key={cur.l.k} cat={cat} by={by} shop={shop} screen="2010" sale={h?.id} line={cur.l} onClose={() => setCur(null)} onSave={put} onRemove={cur.old ? () => { setLines(ls.filter((y) => y.k !== cur.l.k)); setCur(null) } : undefined} />}</Keep>
    </Sheet>
  )
}
