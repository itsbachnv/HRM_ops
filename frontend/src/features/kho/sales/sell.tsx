import { App, Button, Input, Segmented, Select, Tag } from 'antd'
import { CameraOutlined, DeleteOutlined, MinusOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons'
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { api, fileUrl, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep } from '../../../app/motion'
import { canLiveCamera } from '../../../components/CameraCapture'
import { NumInput } from '../../../components/NumInput'
import { Money, Sheet } from '../../../components/Sheet'
import { money, num, unaccent } from '../../../utils/format'
import { has, isSerial } from '../wms/wh'
import { CameraSheet } from '../wms/Scan'
import { priceLine, r4, unitOf, unitsOf, type CartLine, type Product, type Promo, type Rule, type Sku } from './calc'
import { newKey, useCustomers } from './OrderForm'

export type Shop = {
  id: number; name: string; preset: string; features: string[]; site_ids: number[]; categories: string[]; address: string; phone: string; footer: string; vat_percent: number; earn_per: number; point_value: number; is_active: boolean
  tables: { id: number; area: string; name: string }[]
}
export type Site = { id: number; code: string; name: string }
export type Catalog = { products: Product[]; rules: Rule[]; promos: Promo[]; free: Record<string, number>; stock: boolean; points: number }
export type Bill = {
  id: number; kind: 'ORDER' | 'POS'; status: string; code: string; shop_id: number; shop: string; customer_id: number | null; customer: string; phone: string; table_name: string | null; label: string; sale_date: string
  gross: number; discount: number; promo_id: number | null; promo_name: string | null; promo_amount: number; points_used: number; points_amount: number; points_earned: number; vat_percent: number; vat_amount: number; total: number
  einvoice_no: string; ship_to: string; vehicle_plate: string; driver_name: string; note: string; cancel_note: string; created_at: string; done_at: string | null; created_by: string; approved_by: string | null
  paid: number; returned: number; delivered: number; goods: string
}
export type BillLine = { id: number; sku_id: number; name: string; unit: string; factor: number; qty: number; price: number; amount: number; options: { id: number; grp: string; name: string; price: number }[]; manual: boolean; serials: string[]; note: string; warranty_months: number; delivered: number; returned: number; serial: boolean; back: string[] }
export type BillFull = {
  head: Bill; lines: BillLine[]; debt?: number; credit_limit?: number | null
  deliveries: { id: number; no: number; deliver_on: string; vehicle_plate: string; driver_name: string; note: string; amount: number; created_by: string; docs: string[]; lines: { name: string; unit: string; qty: number; price: number; serials: string[] }[] }[]
  pays: { id: number; paid_on: string; method: string; amount: number; note: string; created_by: string }[]
  returns: { id: number; code: string; return_on: string; amount: number; restock: boolean; note: string; created_by: string; goods: string }[]
  held: { code: string; name: string; unit: string; qty: number }[]
}

export const KIND: Record<string, string> = { GOODS: 'Hàng hóa', RECIPE: 'Món pha chế', COMBO: 'Combo', SERVICE: 'Dịch vụ' }
export const BILL_STATUS: Record<string, { t: string; c: string }> = { QUOTE: { t: 'Báo giá', c: 'default' }, WAIT: { t: 'Chờ duyệt nợ', c: 'gold' }, OPEN: { t: 'Đang giao', c: 'blue' }, TICKET: { t: 'Đang mở', c: 'blue' }, DONE: { t: 'Xong', c: 'green' }, CANCEL: { t: 'Đã hủy', c: 'red' } }
export const StatusTag = ({ v }: { v: string }) => <Tag color={BILL_STATUS[v]?.c} style={{ margin: 0 }}>{BILL_STATUS[v]?.t ?? v}</Tag>
export const METHOD: Record<string, string> = { CASH: 'Tiền mặt', BANK: 'Chuyển khoản' }
export const q3 = (v: number) => num(v, 4)
export const pick = (kw: string, o: any) => unaccent(String(o?.label ?? '')).includes(unaccent(kw))

export const useShops = () => useQuery({ queryKey: ['sl', 'shops'], queryFn: () => api.get<{ shops: Shop[]; sites: Site[]; groups: { name: string }[] }>('/sales/shops') })
export const useCatalog = (shop?: number, customer?: number | null) => useQuery({ queryKey: ['sl', 'catalog', shop, customer ?? 0], enabled: !!shop, placeholderData: keepPreviousData, queryFn: () => api.get<Catalog>('/sales/catalog' + qs({ shop_id: shop, customer_id: customer || undefined })) })
/** Điểm bán đang chọn, nhớ theo máy. `need`: chỉ lấy điểm bán có bật tính năng này. */
export function useShop(need?: string) {
  const q = useShops()
  const list = (q.data?.shops ?? []).filter((s) => s.is_active && (!need || s.features.includes(need)))
  const key = 'sl-shop-' + (need ?? 'all')
  const [id, setId] = useState(() => Number(localStorage.getItem(key)) || 0)
  return { q, list, shop: list.find((s) => s.id === id) ?? list[0], choose: (v: number) => { localStorage.setItem(key, String(v)); setId(v) } }
}
export const useIndex = (cat?: Catalog) => useMemo(() => {
  const m = new Map<number, { p: Product; s: Sku }>()
  cat?.products.forEach((p) => p.skus.forEach((s) => m.set(s.id, { p, s })))
  return m
}, [cat])
export const ShopSelect = ({ list, value, onChange }: { list: Shop[]; value?: number; onChange: (v: number) => void }) => (list.length > 1 ? <Select value={value} onChange={onChange} options={list.map((s) => ({ value: s.id, label: s.name }))} style={{ minWidth: 170 }} aria-label="Điểm bán" data-testid="sl-shop" /> : null)

/** Tồn bán được, theo đơn vị gốc; null = hàng không theo dõi tồn. */
export function freeOf(cat: Catalog, by: Map<number, { p: Product; s: Sku }>, sku: number, deep = true): number | null {
  const x = by.get(sku)
  if (!x || !cat.stock) return null
  if (x.p.kind === 'GOODS') return x.s.item_id ? cat.free[x.s.item_id] ?? 0 : null
  if (!deep || !x.p.parts.length) return null
  const each = x.p.parts.map((t) => { const n = t.item_id ? cat.free[t.item_id] ?? 0 : freeOf(cat, by, t.sku_id!, false); return n === null ? Infinity : Math.floor(n / t.qty + 1e-9) })
  const n = Math.min(...each)
  return n === Infinity ? null : n
}

export const newLine = (p: Product, s: Sku, unit = p.unit): CartLine => ({ k: newKey(), sku_id: s.id, unit, qty: 1, price: null, serials: [], note: '', options: firstOptions(p) })
/** Nhóm chỉ chọn một thì lấy sẵn mục đầu. */
const firstOptions = (p: Product) => [...new Set(p.options.filter((o) => !o.multi).map((o) => o.grp))].map((g) => p.options.find((o) => o.grp === g)!.id)
export const fromBill = (l: BillLine | any, by: Map<number, { p: Product; s: Sku }>): CartLine => {
  const p = by.get(l.sku_id)?.p
  const extra = l.options.reduce((a: number, o: any) => a + o.price, 0)
  return { k: 'l' + l.id, id: l.id, sku_id: l.sku_id, unit: l.unit, qty: l.qty, price: l.manual ? l.price - extra : null, serials: l.serials, note: l.note, sent: l.sent, made: l.made,
    options: p ? l.options.flatMap((o: any) => p.options.find((x) => x.grp === o.grp && x.name === o.name)?.id ?? []) : [] }
}
export const lineBody = (l: CartLine) => ({ id: l.id ?? 0, sku_id: l.sku_id, unit: l.unit, qty: l.qty, price: l.price, option_ids: l.options, serials: l.serials, note: l.note })
/** Cần hỏi thêm trước khi vào giỏ: nhiều cỡ màu, có tùy chọn, có seri. */
export const mustAsk = (p: Product) => p.skus.length > 1 || p.options.length > 0 || p.skus.some((s) => isSerial(s.tracking)) || (p.edit_price && !p.price && !p.skus[0]?.price)

/** Lưới chọn hàng dùng chung cho quầy và đơn sỉ: gõ để lọc, quét mã vạch thì vào thẳng giỏ. */
export function Picker({ cat, by, onPick, onCode, autoFocus }: { cat: Catalog; by: Map<number, { p: Product; s: Sku }>; onPick: (p: Product) => void; onCode: (p: Product, s: Sku, unit: string) => void; autoFocus?: boolean }) {
  const { message } = App.useApp()
  const [kw, setKw] = useState('')
  const [grp, setGrp] = useState('')
  const [cam, setCam] = useState(false)
  const [last, setLast] = useState<{ ok: boolean; t: string } | null>(null)
  const groups = useMemo(() => [...new Set(cat.products.map((p) => p.category).filter(Boolean))], [cat])
  const rows = useMemo(() => cat.products.filter((p) => p.skus.length && (!grp || p.category === grp) && (!kw || has(kw, p.code, p.name, ...p.skus.flatMap((s) => [s.code, s.barcode]), ...p.units.map((u) => u.barcode)))), [cat, grp, kw])
  const find = (code: string) => {
    const c = code.trim().toLowerCase()
    for (const p of cat.products) {
      const u = p.units.find((x) => x.barcode?.toLowerCase() === c)
      if (u && p.skus[0]) return { p, s: p.skus[0], unit: u.name, sure: p.skus.length === 1 }
      const s = p.skus.find((x) => x.barcode.toLowerCase() === c || x.code.toLowerCase() === c)
      if (s) return { p, s, unit: p.unit, sure: true }
    }
  }
  const enter = (code: string, scan = false) => {
    if (!code.trim()) return
    const x = find(code)
    if (x?.sure) { onCode(x.p, x.s, x.unit); setLast({ ok: true, t: x.p.name }); setKw('') }
    else if (x) { onPick(x.p); setKw('') }
    else if (!scan && rows.length === 1) { onPick(rows[0]); setKw('') }
    else { setLast({ ok: false, t: `Không có hàng nào mang mã ${code}` }); message.error(`Không có hàng nào mang mã ${code}`) }
  }
  return (
    <div className="ps-pick">
      <div className="ps-find"><Input size="large" allowClear autoFocus={autoFocus} prefix={<SearchOutlined />} placeholder="Tìm tên, mã hoặc quét mã vạch" value={kw} onChange={(e) => setKw(e.target.value)} onPressEnter={(e) => { e.preventDefault(); enter(kw) }} enterKeyHint="go" data-testid="sl-find" />
        {canLiveCamera() && <Button size="large" icon={<CameraOutlined />} aria-label="Quét bằng camera" onClick={() => { setLast(null); setCam(true) }} />}</div>
      {groups.length > 1 && <div className="chips">{['', ...groups].map((g) => <button key={g} className={'chip' + (g === grp ? ' on' : '')} onClick={() => setGrp(g)}>{g || 'Tất cả'}</button>)}</div>}
      {!cat.products.length && <div className="card" style={{ padding: 20 }}>Chưa có sản phẩm nào. Vào <a href="/f/2003">2003 Sản phẩm</a> để thêm hoặc lấy từ kho.</div>}
      <div className="ps-grid">{rows.slice(0, 200).map((p) => {
        const free = p.skus.map((s) => freeOf(cat, by, s.id)).filter((x): x is number => x !== null)
        const left = free.length ? free.reduce((a, b) => a + b, 0) : null
        const ps = p.skus.map((s) => s.price ?? p.price)
        return <button key={p.id} className={'ps-it' + (left !== null && left <= 0 ? ' out' : '')} onClick={() => onPick(p)} data-testid={`sl-it-${p.code}`}>
          {p.pic && <img src={fileUrl(p.pic)} alt="" loading="lazy" />}<b>{p.name}</b><span className="pr">{Math.min(...ps) === Math.max(...ps) ? money(ps[0]) : `từ ${money(Math.min(...ps))}`}<i>/{p.unit}</i></span>
          <span className="st">{left === null ? KIND[p.kind] : left > 0 ? `Còn ${q3(left)}` : 'Hết hàng'}{p.skus.length > 1 && ` · ${p.skus.length} loại`}</span>
        </button>
      })}</div>
      {rows.length > 200 && <p className="small muted">Còn {rows.length - 200} hàng nữa, gõ để tìm.</p>}
      {!rows.length && !!cat.products.length && <p className="muted">Không có hàng nào khớp.</p>}
      <Keep>{cam && <CameraSheet onClose={() => setCam(false)} onCode={(c) => enter(c, true)} last={last} />}</Keep>
    </div>
  )
}

export function Step({ value, onChange, min = 0, big }: { value: number; onChange: (v: number) => void; min?: number; big?: boolean }) {
  return <span className={'ps-step' + (big ? ' big' : '')}><button type="button" aria-label="Bớt" disabled={value <= min} onClick={() => onChange(Math.max(min, r4(value - 1)))}><MinusOutlined /></button>
    <NumInput value={value} min={0} controls={false} onChange={(v) => onChange(v ?? 0)} style={{ width: 64 }} data-testid="sl-qty" /><button type="button" aria-label="Thêm" onClick={() => onChange(r4(value + 1))}><PlusOutlined /></button></span>
}

/** Sửa một dòng hàng: cỡ màu, đơn vị, tùy chọn, seri, giá, ghi chú. */
export function LineSheet({ cat, by, shop, line, screen, sale, onSave, onRemove, onClose }: { cat: Catalog; by: Map<number, { p: Product; s: Sku }>; shop: Shop; line: CartLine; screen: string; sale?: number; onSave: (l: CartLine) => void; onRemove?: () => void; onClose: () => void }) {
  const { can } = useAuth()
  const [l, setL] = useState(line)
  const up = (x: Partial<CartLine>) => setL((v) => ({ ...v, ...x }))
  const x = by.get(l.sku_id)!
  const p = x.p, pr = priceLine(by, l, cat.rules)!, us = unitsOf(p), free = freeOf(cat, by, l.sku_id)
  const serial = isSerial(x.s.tracking) && cat.stock && screen === '2004'
  const groups = [...new Set(p.options.map((o) => o.grp))]
  const mayPrice = p.edit_price || can(screen, 'P')
  const lack = free !== null && l.qty * pr.u.factor > free + 1e-6
  const need = r4(l.qty * pr.u.factor)
  const bad = !(l.qty > 0) ? 'Nhập số lượng' : serial && l.serials.length !== need ? `Chọn đủ ${q3(need)} số seri` : ''
  return (
    <Sheet title={p.name} onClose={onClose} footer={<>
      {onRemove && <Button danger icon={<DeleteOutlined />} aria-label="Bỏ khỏi đơn" onClick={onRemove} style={{ flex: '0 0 56px' }} />}
      <Button type="primary" disabled={!!bad} onClick={() => onSave(l)} data-testid="sl-line-ok">{bad || `${line.id || onRemove ? 'Lưu' : 'Thêm'} · ${money(pr.amount)} đ`}</Button></>}>
      {p.skus.length > 1 && <div className="tv-l">{p.attrs.join(', ') || 'Cỡ, màu'}<div className="ps-opts">{p.skus.map((s) => { const n = freeOf(cat, by, s.id); return <button key={s.id} type="button" disabled={l.sent} className={'chip' + (s.id === l.sku_id ? ' on' : '')} onClick={() => up({ sku_id: s.id, serials: [] })}>{s.name}{n !== null && <i> · {n > 0 ? q3(n) : 'hết'}</i>}</button> })}</div></div>}
      {us.length > 1 && <div className="tv-l">Bán theo<div className="ps-opts">{us.map((u) => <button key={u.name} type="button" disabled={l.sent} className={'chip' + (u.name === pr.u.name ? ' on' : '')} onClick={() => up({ unit: u.name, price: null })}>{u.name}{u.factor !== 1 && <i> · {q3(u.factor)} {p.unit}</i>}</button>)}</div></div>}
      {groups.map((g) => { const os = p.options.filter((o) => o.grp === g); return <div key={g} className="tv-l">{g}{os[0].multi && <span className="small muted"> · chọn nhiều được</span>}<div className="ps-opts">{os.map((o) => { const on = l.options.includes(o.id); return <button key={o.id} type="button" disabled={l.sent} className={'chip' + (on ? ' on' : '')}
        onClick={() => up({ options: o.multi ? (on ? l.options.filter((i) => i !== o.id) : [...l.options, o.id]) : [...l.options.filter((i) => !os.some((y) => y.id === i)), o.id] })}>{o.name}{o.price > 0 && <i> +{money(o.price)}</i>}</button> })}</div></div> })}
      <div className="tv-l">Số lượng ({pr.u.name})<div style={{ marginTop: 6 }}><Step big value={l.qty} onChange={(v) => up({ qty: v })} /></div>
        {pr.u.factor !== 1 && <span className="small muted">= {q3(need)} {p.unit}</span>}
        {free !== null && <span className="small" style={{ color: lack ? 'var(--bad)' : 'var(--muted)' }}>{lack ? `Kho chỉ còn ${q3(free)} ${p.unit}` : `Trong kho còn ${q3(free)} ${p.unit}`}</span>}</div>
      {serial && <Serials shop={shop.id} sku={l.sku_id} sale={sale} need={need} value={l.serials} onChange={(v) => up({ serials: v, qty: us.length === 1 && v.length > l.qty ? v.length : l.qty })} />}
      {mayPrice ? <label className="tv-l">Đơn giá<Money value={l.price ?? pr.base} onChange={(v) => up({ price: v === null || v === pr.base ? null : v })} suffix={`đ/${pr.u.name}`} testId="sl-line-price" />{l.price !== null && <span className="small muted">Giá theo bảng: {money(pr.base)} đ</span>}</label>
        : <div className="sl-calc" style={{ marginBottom: 12 }}><span>Đơn giá</span><b>{money(pr.price)} đ/{pr.u.name}</b></div>}
      <label className="tv-l">Ghi chú<Input size="large" maxLength={200} value={l.note} onChange={(e) => up({ note: e.target.value })} placeholder={p.kind === 'RECIPE' ? 'VD: ít đá, ít đường' : ''} /></label>
    </Sheet>
  )
}

export function Serials({ shop, sku, sale, need, value, onChange }: { shop: number; sku: number; sale?: number; need: number; value: string[]; onChange: (v: string[]) => void }) {
  const q = useQuery({ queryKey: ['sl', 'serials', shop, sku, sale], queryFn: () => api.get<{ no: string; place: string }[]>('/sales/serials' + qs({ shop_id: shop, sku_id: sku, sale_id: sale })), staleTime: 0 })
  return <div className="tv-l">Số seri ({value.length}/{q3(need)})<Select mode="tags" size="large" style={{ width: '100%', marginTop: 4 }} loading={q.isFetching} value={value} onChange={onChange} placeholder="Quét hoặc chọn số seri" tokenSeparators={[',', ' ', '\n']} data-testid="sl-serials"
    options={(q.data ?? []).map((s) => ({ value: s.no, label: `${s.no} · ${s.place}` }))} optionLabelProp="value" /></div>
}

/** Chọn khách, thêm khách mới ngay tại chỗ. */
export function CustomerPick({ value, onChange, optional, label = 'Khách mua' }: { value: number | null; onChange: (id: number | null, address?: string) => void; optional?: boolean; label?: string }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const cq = useCustomers()
  const [nc, setNc] = useState<{ name: string; phone: string; address: string } | null>(null)
  const cus = cq.data?.find((c) => c.id === value)
  const add = useMutation({
    mutationFn: () => api.post<any>('/sales/customers', nc),
    onSuccess: async (r) => { await cq.refetch(); onChange(r.id, nc!.address); setNc(null) },
    onError: (e: any) => { message.error(e.message) },
  })
  if (nc) return <div className="sl-box"><b>Khách mới</b>
    <label className="tv-l" style={{ marginTop: 8 }}>Tên khách<Input size="large" autoFocus value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} data-testid="sl-nc-name" /></label>
    <div className="sl-2"><label className="tv-l">Điện thoại<Input size="large" inputMode="tel" value={nc.phone} onChange={(e) => setNc({ ...nc, phone: e.target.value })} /></label><label className="tv-l">Địa chỉ<Input size="large" value={nc.address} onChange={(e) => setNc({ ...nc, address: e.target.value })} /></label></div>
    <div style={{ display: 'flex', gap: 8 }}><Button block onClick={() => setNc(null)}>Bỏ</Button><Button block type="primary" disabled={!nc.name.trim()} loading={add.isPending} onClick={() => add.mutate()} data-testid="sl-nc-save">Thêm khách</Button></div></div>
  return <div className="tv-l">{label}<div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
    <Select size="large" showSearch allowClear={optional} style={{ flex: 1, minWidth: 0 }} value={value} placeholder={optional ? 'Khách lẻ' : 'Chọn khách'} onChange={(id) => onChange(id ?? null, cq.data?.find((c) => c.id === id)?.address)} filterOption={pick} data-testid="sl-cus"
      options={(cq.data ?? []).map((c) => ({ value: c.id, label: c.phone ? `${c.name} · ${c.phone}` : c.name }))} />
    {['2001', '2002', '2004', '2010'].some((c) => can(c, 'A')) && <Button size="large" icon={<PlusOutlined />} aria-label="Thêm khách mới" onClick={() => setNc({ name: '', phone: '', address: '' })} data-testid="sl-nc" />}</div>
    {cus?.debt !== undefined && cus.debt !== 0 && <span className="small" style={{ color: cus.debt > 0 ? 'var(--warn)' : 'var(--ok)' }}>{cus.debt > 0 ? `Đang nợ ${money(cus.debt)} đ` : `Đã trả trước ${money(-cus.debt)} đ`}</span>}</div>
}

export const Row = ({ k, v }: { k: ReactNode; v: ReactNode }) => (v || v === 0 ? <div className="tv-day"><span className="muted" style={{ flex: '0 0 110px' }}>{k}</span><span style={{ flex: 1, overflowWrap: 'anywhere' }}>{v}</span></div> : null)
export const VatPick = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => <div className="tv-l">Thuế VAT<Segmented block size="large" style={{ marginTop: 4 }} value={value} onChange={(x) => onChange(Number(x))} options={[...new Set([0, 5, 8, 10, value])].sort((a, b) => a - b).map((x) => ({ value: x, label: x ? `${num(x)}%` : 'Không' }))} /></div>
export { unitOf }
