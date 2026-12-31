import { Alert, App, Button, Input, Segmented, Select, Spin, Tag } from 'antd'
import { ArrowLeftOutlined, ClockCircleOutlined, DeleteOutlined, PrinterOutlined, SwapOutlined, UnorderedListOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useRef, useState } from 'react'
import { api, qs, type ApiError } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { Money, Sheet } from '../../../components/Sheet'
import { fdatetime, money } from '../../../utils/format'
import { priceLine, r4, sumUp, type CartLine, type Product, type Sku } from './calc'
import { useBill, useRefresh } from './Detail'
import { newKey } from './OrderForm'
import { Bill80 } from './Paper80'
import { CustomerPick, fromBill, lineBody, LineSheet, mustAsk, newLine, Picker, ShopSelect, Step, useCatalog, useIndex, useShop, type Shop } from './sell'
import { useBackClose } from '../../../app/history'

type Ticket = { id: number; code: string; rev: number; table_id: number | null; label: string; customer_id: number | null; customer: string | null; promo_id: number | null; discount: number; points_used: number; note: string; total: number; created_at: string; created_by: string; lines: any[] }
type Shift = { id: number; opened_at: string; open_cash: number; cash: number; bank: number; bills: number }
type Cart = { id?: number; rev: number; key: string; table_id: number | null; label: string; customer_id: number | null; promo?: number | null; discount: number; points: number; note: string; lines: CartLine[] }
const empty = (table: number | null = null): Cart => ({ rev: 0, key: newKey(), table_id: table, label: '', customer_id: null, discount: 0, points: 0, note: '', lines: [] })
const stash = (shop: number) => 'sl-cart-' + shop
const restore = (shop: number): Cart => { try { return JSON.parse(sessionStorage.getItem(stash(shop)) ?? '') } catch { return empty() } }
const mins = (t: string) => Math.max(0, dayjs().diff(dayjs(t), 'minute'))

/** 2004 Bán tại quầy: chọn hàng, bàn, gửi pha chế, thu tiền. */
export function PosPage() {
  const sh = useShop('quay')
  if (!sh.shop) return <div><PageHeader code="2004" title="Bán tại quầy" />{sh.q.isLoading ? <Spin /> : sh.q.error ? <Alert type="error" showIcon message={(sh.q.error as any).message} /> : <Alert type="info" showIcon message="Chưa có điểm bán nào bật bán tại quầy" description={<a href="/f/2009">Mở 2009 Thiết lập bán hàng để bật.</a>} />}</div>
  return <Till key={sh.shop.id} shop={sh.shop} list={sh.list} choose={sh.choose} />
}

function Till({ shop, list, choose }: { shop: Shop; list: Shop[]; choose: (v: number) => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const mobile = useMobile()
  const refresh = useRefresh()
  const on = (f: string) => shop.features.includes(f)
  const [c, setC] = useState<Cart>(() => restore(shop.id))
  useEffect(() => { if (c.lines.length || c.id) sessionStorage.setItem(stash(shop.id), JSON.stringify(c)); else sessionStorage.removeItem(stash(shop.id)) }, [c, shop.id])
  const up = (x: Partial<Cart>) => setC((o) => ({ ...o, ...x }))
  const cq = useCatalog(shop.id, c.customer_id), cat = cq.data, by = useIndex(cat)
  const pq = useQuery({ queryKey: ['sl', 'pos', shop.id], queryFn: () => api.get<{ tickets: Ticket[]; shift: Shift[] }>('/sales/pos' + qs({ shop_id: shop.id })), refetchInterval: 6000, staleTime: 0 })
  const tickets = pq.data?.tickets ?? [], shift = pq.data?.shift[0]
  const [view, setView] = useState<'tables' | 'sell'>(on('ban') && !c.lines.length ? 'tables' : 'sell')
  const [cur, setCur] = useState<{ l: CartLine; old: boolean } | null>(null)
  const [sheet, setSheet] = useState<'cart' | 'pay' | 'open' | 'shift' | 'move' | 'void' | null>(null)
  const [why, setWhy] = useState<{ do: string; note: string; pays?: any[] } | null>(null)
  const [done, setDone] = useState<{ id: number; total: number; change: number } | null>(null)

  const pr = cat ? c.lines.map((l) => priceLine(by, l, cat.rules)) : []
  const t = sumUp(pr.flatMap((x, i) => (x ? [{ product: x.p.id, qty: c.lines[i].qty, amount: x.amount }] : [])), cat?.promos ?? [], { promo: c.promo, discount: c.discount, points: c.points, pointValue: shop.point_value, vat: shop.vat_percent })
  const count = c.lines.reduce((a, l) => a + (Number.isInteger(l.qty) ? l.qty : 1), 0)
  const table = shop.tables.find((x) => x.id === c.table_id)
  const fresh = c.lines.some((l) => !l.sent && by.get(l.sku_id)?.p.kind === 'RECIPE')
  const load = (k: Ticket, extra: CartLine[] = []) => { setC({ id: k.id, rev: k.rev, key: newKey(), table_id: k.table_id, label: k.label, customer_id: k.customer_id, promo: k.promo_id ?? undefined, discount: k.discount, points: k.points_used, note: k.note, lines: [...k.lines.map((l) => fromBill(l, by)), ...extra] }); setView('sell') }
  const clear = () => { setC(empty()); setSheet(null); setView(on('ban') ? 'tables' : 'sell') }
  const put = (l: CartLine) => { setC((o) => ({ ...o, lines: o.lines.some((y) => y.k === l.k) ? o.lines.map((y) => (y.k === l.k ? l : y)) : [...o.lines, l] })); setCur(null) }
  const choosePr = (p: Product, s?: Sku, unit?: string) => {
    if (!s && mustAsk(p)) return setCur({ l: newLine(p, p.skus[0]), old: false })
    const sku = s ?? p.skus[0], u = unit ?? p.unit
    if (s && (p.options.length || mustAsk({ ...p, skus: [s] }))) return setCur({ l: newLine(p, s, u), old: false })
    const same = c.lines.find((l) => l.sku_id === sku.id && l.unit === u && !l.sent && l.price === null && !l.options.length && !l.note)
    put(same ? { ...same, qty: r4(same.qty + 1) } : newLine(p, sku, u))
  }
  const drop = (l: CartLine) => { up({ lines: c.lines.filter((y) => y.k !== l.k) }); setCur(null) }

  const send = useMutation({
    mutationFn: (v: { do: string; pays?: any[]; why?: string; change?: number }) => api.post<any>('/sales/pos' + (c.id ? `?id=${c.id}` : ''), { client_key: c.key, shop_id: shop.id, rev: c.rev, table_id: c.table_id, label: c.label, customer_id: c.customer_id, promo_id: t.promo?.id ?? null, discount: c.discount, points_used: c.points, note: c.note, lines: c.lines.map(lineBody), do: v.do, pays: v.pays ?? [], total: t.total, why: v.why ?? '' }),
    onSuccess: (r, v) => {
      setWhy(null); refresh()
      if (v.do === 'pay') { setDone({ id: r.id, total: t.total, change: v.change ?? 0 }); if (r.short?.length) message.warning('Đã bán, kho không đủ để trừ: ' + r.short.join('; '), 6) } else message.success(v.do === 'send' ? 'Đã gửi pha chế' : 'Đã lưu đơn')
      clear()
    },
    onError: async (e: ApiError, v) => {
      if (e.code === 'NEED_REASON') return setWhy({ do: v.do, note: '', pays: v.pays })
      message.error(e.message, 5)
      if (e.code !== 'STALE') return
      const k = (await pq.refetch()).data?.tickets.find((x) => (c.id ? x.id === c.id : !!c.table_id && x.table_id === c.table_id))
      const mine = c.lines.filter((l) => !l.id)
      if (k) load(k, mine)
      else setC({ ...empty(c.table_id), lines: mine })
      setSheet(null)
    },
  })
  const move = useMutation({ mutationFn: (id: number) => api.post<any>(`/sales/pos/${c.id}/move`, { table_id: id }), onSuccess: async (r) => { message.success(r.id === c.id ? 'Đã chuyển bàn' : 'Đã gộp bàn'); const k = (await pq.refetch()).data?.tickets.find((x) => x.id === r.id); setSheet(null); if (k) load(k) }, onError: (e: any) => { message.error(e.message) } })
  const [note, setNote] = useState('')
  const kill = useMutation({ mutationFn: () => api.post(`/sales/pos/${c.id}/void`, { note }), onSuccess: () => { message.success('Đã hủy đơn'); setNote(''); refresh(); clear() }, onError: (e: any) => { message.error(e.message) } })

  const changed = !c.id || JSON.stringify(c.lines.map(lineBody)) !== JSON.stringify((tickets.find((x) => x.id === c.id)?.lines ?? []).map((l) => lineBody(fromBill(l, by))))
  const toTables = () => { if (c.id && !changed) setC(empty()); setView('tables') }
  useBackClose(on('ban') && view === 'sell', toTables)
  const pay = () => (on('ca') && !shift ? setSheet('open') : setSheet('pay'))
  const busy = send.isPending
  const cart = <div className="ps-cart">
    <div className="ps-ch"><b>{table ? `${table.area ? table.area + ' · ' : ''}${table.name}` : c.id && c.label ? c.label : 'Đơn mới'}</b>{c.id && <Button size="small" icon={<SwapOutlined />} disabled={!on('ban')} onClick={() => setSheet('move')} style={{ display: on('ban') ? undefined : 'none' }}>Chuyển, gộp bàn</Button>}
      {(c.id || c.lines.length > 0) && <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label="Hủy đơn" onClick={() => (c.id ? setSheet('void') : clear())} data-testid="ps-clear" />}</div>
    <div className="ps-ls">{!c.lines.length && <p className="muted" style={{ textAlign: 'center', padding: '28px 0' }}>Chọn hàng hoặc quét mã vạch</p>}
      {c.lines.map((l, i) => { const x = pr[i]; return <div key={l.k} className="ps-cl"><button type="button" onClick={() => x && setCur({ l, old: true })}><b>{x?.name ?? 'Hàng đã ngừng bán'}</b><small>{x && `${money(x.price)}/${x.u.name}`}{x && x.opts.length > 0 && ` · ${x.opts.map((o) => o.name).join(', ')}`}{l.note && ` · ${l.note}`}{l.serials.length > 0 && ` · seri ${l.serials.join(', ')}`}</small>{l.sent && <Tag color={l.made ? 'green' : 'blue'}>{l.made ? 'Đã pha' : 'Đang pha'}</Tag>}</button>
        <div className="qt">{l.sent || !x ? <span className="fix">× {l.qty}</span> : <Step value={l.qty} onChange={(q) => (q > 0 ? put({ ...l, qty: q }) : drop(l))} />}<b className="num">{money(x?.amount)}</b>{!x && <Button size="small" danger onClick={() => drop(l)}>Bỏ</Button>}</div></div> })}</div>
    <div className="ps-ft">{t.off > 0 && <div className="r"><span>{t.promo!.name}</span><span>−{money(t.off)}</span></div>}{c.discount > 0 && <div className="r"><span>Giảm thêm</span><span>−{money(c.discount)}</span></div>}{t.pts > 0 && <div className="r"><span>Dùng {c.points} điểm</span><span>−{money(t.pts)}</span></div>}{t.vat > 0 && <div className="r"><span>VAT {shop.vat_percent}%</span><span>{money(t.vat)}</span></div>}
      <div className="r big"><span>Tổng</span><b data-testid="ps-total">{money(t.total)} đ</b></div>
      <div className="bt">{c.lines.length > 0 && (on('bep') && fresh ? <Button size="large" loading={busy && send.variables?.do === 'send'} onClick={() => send.mutate({ do: 'send' })} data-testid="ps-send">Gửi pha chế</Button> : changed && <Button size="large" loading={busy && send.variables?.do === 'save'} onClick={() => send.mutate({ do: 'save' })} data-testid="ps-hold">{on('ban') && c.table_id ? 'Lưu' : 'Treo đơn'}</Button>)}
        <Button size="large" type="primary" disabled={!c.lines.length || pr.some((x) => !x)} onClick={pay} data-testid="ps-pay">{on('ca') && !shift && c.lines.length ? 'Mở ca để thu' : 'Thu tiền'}</Button></div></div></div>

  const areas = [...new Set(shop.tables.map((x) => x.area))], loose = tickets.filter((k) => !k.table_id)
  const openTable = (id: number) => { const k = tickets.find((x) => x.table_id === id); if (k) load(k); else { setC({ ...empty(id), lines: c.id ? [] : c.lines }); setView('sell') } }
  const tile = (k: Ticket, name: string) => { const wait = k.lines.some((l) => l.sent && !l.made), made = k.lines.some((l) => l.made) && !wait; return <button key={k.id} className={'ps-tb ' + (wait ? 'wait' : made ? 'made' : 'busy')} onClick={() => load(k)}><b>{name}</b><span>{money(k.total)} đ</span><small>{mins(k.created_at)} phút · {wait ? 'chờ pha' : made ? 'đã ra món' : 'đang gọi'}</small></button> }
  return (
    <div className={'ps' + (mobile ? ' m' : '')}>
      <PageHeader code="2004" title="Bán tại quầy" actions={<><ShopSelect list={list} value={shop.id} onChange={choose} />
        {on('ban') && view === 'sell' && <Button icon={<ArrowLeftOutlined />} onClick={toTables} data-testid="ps-tables">Sơ đồ bàn</Button>}
        {!on('ban') && loose.length > 0 && <Button icon={<UnorderedListOutlined />} onClick={() => setView(view === 'sell' ? 'tables' : 'sell')} data-testid="ps-held">Đơn treo ({loose.length})</Button>}
        {on('ca') && <Button icon={<ClockCircleOutlined />} type={shift ? 'default' : 'primary'} onClick={() => setSheet(shift ? 'shift' : 'open')} data-testid="ps-shift">{shift ? `Ca từ ${dayjs(shift.opened_at).format('HH:mm')}` : 'Mở ca'}</Button>}</>} />
      {(cq.error || pq.error) && <Alert type="error" showIcon message={((cq.error ?? pq.error) as any).message} style={{ marginBottom: 10 }} />}
      {view === 'tables' ? <div>
        {on('ban') && areas.map((a) => <section key={a}><h3 className="ps-h">{a || 'Bàn'}</h3><div className="ps-tbls">{shop.tables.filter((x) => x.area === a).map((x) => { const k = tickets.find((y) => y.table_id === x.id); return k ? tile(k, x.name) : <button key={x.id} className="ps-tb" onClick={() => openTable(x.id)}><b>{x.name}</b><small>Trống</small></button> })}</div></section>)}
        <h3 className="ps-h">{on('ban') ? 'Mang về, đơn treo' : 'Đơn treo'}</h3><div className="ps-tbls">{loose.map((k) => tile(k, k.label || k.customer || k.code))}<button className="ps-tb new" onClick={() => { setC(c.id ? empty() : { ...c, table_id: null }); setView('sell') }} data-testid="ps-new"><b>+ Đơn mới</b></button></div>
      </div> : <div className="ps-main">{cat ? <Picker cat={cat} by={by} onPick={(p) => choosePr(p)} onCode={choosePr} autoFocus={!mobile} /> : <Spin />}{!mobile && cart}</div>}
      {mobile && view === 'sell' && c.lines.length > 0 && <Dock><div className="m-bar"><Button type="primary" onClick={() => setSheet('cart')} data-testid="ps-cart">{table ? table.name + ' · ' : ''}{count} món · {money(t.total)} đ</Button></div></Dock>}
      <Keep>{sheet === 'cart' && <Sheet title="Đơn đang bán" onClose={() => setSheet(null)} footer={<Button onClick={() => setSheet(null)}>Chọn thêm hàng</Button>}>{cart}</Sheet>}</Keep>
      <Keep>{cur && cat && <LineSheet key={cur.l.k} cat={cat} by={by} shop={shop} screen="2004" line={cur.l} onClose={() => setCur(null)} onSave={put} onRemove={cur.old ? () => drop(cur.l) : undefined} />}</Keep>
      <Keep>{sheet === 'pay' && cat && <PaySheet shop={shop} c={c} t={t} points={cat.points} up={up} busy={busy} onClose={() => setSheet(null)} onPay={(pays, change) => send.mutate({ do: 'pay', pays, change })} />}</Keep>
      <Keep>{sheet === 'open' && <OpenShift shop={shop.id} onClose={() => setSheet(null)} />}</Keep>
      <Keep>{sheet === 'shift' && shift && <ShiftSheet s={shift} onClose={() => setSheet(null)} />}</Keep>
      <Keep>{sheet === 'move' && <Sheet title="Chuyển hoặc gộp bàn" onClose={() => setSheet(null)}><p className="muted">Bàn trống: chuyển sang. Bàn đang có khách: gộp chung một đơn.</p>{changed && <Alert type="warning" message="Đơn có thay đổi chưa lưu, hãy lưu hoặc gửi pha chế trước." style={{ marginBottom: 10 }} />}<div className="ps-tbls">{shop.tables.filter((x) => x.id !== c.table_id).map((x) => { const k = tickets.find((y) => y.table_id === x.id); return <button key={x.id} className={'ps-tb' + (k ? ' busy' : '')} disabled={move.isPending || changed} onClick={() => move.mutate(x.id)}><b>{x.name}</b><small>{x.area}{k ? ` · gộp ${money(k.total)} đ` : ''}</small></button> })}</div></Sheet>}</Keep>
      <Keep>{sheet === 'void' && <Sheet title="Hủy đơn này?" onClose={() => setSheet(null)} footer={<><Button onClick={() => setSheet(null)}>Không</Button><Button danger type="primary" disabled={!note.trim()} loading={kill.isPending} onClick={() => kill.mutate()} data-testid="ps-void-ok">Hủy đơn</Button></>}><label className="tv-l">Lý do<Input size="large" autoFocus value={note} onChange={(e) => setNote(e.target.value)} data-testid="ps-void-note" /></label></Sheet>}</Keep>
      <Keep>{why && <Sheet title="Bớt món đã gửi pha chế" onClose={() => setWhy(null)} footer={<><Button onClick={() => setWhy(null)}>Không bớt</Button><Button type="primary" danger disabled={!why.note.trim()} loading={busy} onClick={() => send.mutate({ do: why.do, pays: why.pays, why: why.note })} data-testid="ps-why-ok">Đồng ý bớt</Button></>}><label className="tv-l">Lý do<Input size="large" autoFocus value={why.note} onChange={(e) => setWhy({ ...why, note: e.target.value })} data-testid="ps-why" /></label></Sheet>}</Keep>
      <Keep>{done && <Done d={done} shop={shop} canPrint={can('2004', 'V')} onClose={() => setDone(null)} />}</Keep>
    </div>
  )
}

function PaySheet({ shop, c, t, points, up, busy, onClose, onPay }: { shop: Shop; c: Cart; t: ReturnType<typeof sumUp>; points: number; up: (x: Partial<Cart>) => void; busy: boolean; onClose: () => void; onPay: (pays: { method: string; amount: number }[], change: number) => void }) {
  const { can } = useAuth()
  const [how, setHow] = useState('CASH')
  const [cash, setCash] = useState<number | null>(null)
  const debt = shop.features.includes('congno'), boss = can('2004', 'P')
  const given = cash ?? 0
  const quick = [...new Set([t.total, ...[10_000, 20_000, 50_000, 100_000, 200_000, 500_000].map((n) => Math.ceil(t.total / n) * n)])].filter((n) => n > 0).slice(0, 6)
  let pays: { method: string; amount: number }[] = [], change = 0, bad = ''
  if (t.net < 0) bad = 'Giảm quá tiền hàng'
  else if (how === 'CASH') { if (cash !== null && given < t.total) bad = `Còn thiếu ${money(t.total - given)} đ`; pays = [{ method: 'CASH', amount: t.total }]; change = Math.max(0, given - t.total) }
  else if (how === 'BANK') pays = [{ method: 'BANK', amount: t.total }]
  else if (how === 'MIX') { if (!given || given >= t.total) bad = 'Nhập phần tiền mặt'; pays = [{ method: 'CASH', amount: given }, { method: 'BANK', amount: t.total - given }] }
  else { if (!c.customer_id) bad = 'Chọn khách để ghi nợ'; else if (given >= t.total) bad = 'Khách trả đủ, chọn Tiền mặt'; pays = [{ method: 'CASH', amount: given }] }
  pays = pays.filter((x) => x.amount > 0)
  return <Sheet title="Thu tiền" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Quay lại</Button><Button type="primary" disabled={!!bad} loading={busy} onClick={() => onPay(pays, change)} data-testid="ps-pay-ok">{bad || (how === 'DEBT' ? `Ghi nợ ${money(t.total - given)} đ` : `Xong · ${money(t.total)} đ`)}</Button></>}>
    <div className="sl-total" style={{ marginBottom: 12 }}><div><span>Tiền hàng</span><b>{money(t.gross)} đ</b></div>{t.off > 0 && <div><span>{t.promo!.name}</span><b>−{money(t.off)} đ</b></div>}{c.discount > 0 && <div><span>Giảm thêm</span><b>−{money(c.discount)} đ</b></div>}{t.pts > 0 && <div><span>Dùng {c.points} điểm</span><b>−{money(t.pts)} đ</b></div>}{t.vat > 0 && <div><span>VAT {shop.vat_percent}%</span><b>{money(t.vat)} đ</b></div>}<div className="big"><span>Phải thu</span><b data-testid="ps-due">{money(t.total)} đ</b></div></div>
    <Segmented block size="large" value={how} onChange={(x) => { setHow(String(x)); setCash(null) }} style={{ marginBottom: 12 }} options={[{ value: 'CASH', label: 'Tiền mặt' }, { value: 'BANK', label: 'Chuyển khoản' }, { value: 'MIX', label: 'Cả hai' }, ...(debt ? [{ value: 'DEBT', label: 'Ghi nợ' }] : [])]} />
    {how !== 'BANK' && <label className="tv-l">{how === 'CASH' ? 'Khách đưa' : how === 'MIX' ? 'Phần tiền mặt' : 'Trả trước (tiền mặt)'}<Money value={cash} onChange={setCash} testId="ps-given" /></label>}
    {how === 'CASH' && <><div className="ps-opts" style={{ marginBottom: 12 }}>{quick.map((n) => <button key={n} type="button" className={'chip' + (n === cash ? ' on' : '')} onClick={() => setCash(n)}>{money(n)}</button>)}</div>{change > 0 && <div className="sl-calc" style={{ marginBottom: 12 }}><span>Trả lại khách</span><b style={{ fontSize: 20 }} data-testid="ps-change">{money(change)} đ</b></div>}</>}
    {how === 'MIX' && given > 0 && given < t.total && <div className="sl-calc" style={{ marginBottom: 12 }}><span>Chuyển khoản</span><b>{money(t.total - given)} đ</b></div>}
    <CustomerPick optional label="Khách" value={c.customer_id} onChange={(id) => up({ customer_id: id, points: 0 })} />
    {t.offs.length > 0 && <div className="tv-l">Khuyến mãi<Select size="large" allowClear style={{ width: '100%', marginTop: 4 }} value={t.promo?.id ?? null} onChange={(x) => up({ promo: x ?? null })} placeholder="Không áp dụng" options={t.offs.map((o) => ({ value: o.m.id, label: `${o.m.name} · giảm ${money(o.off)} đ` }))} /></div>}
    {shop.features.includes('diem') && c.customer_id && points > 0 && <label className="tv-l">Dùng điểm (khách có {points})<NumInput size="large" min={0} max={points} precision={0} value={c.points} onChange={(x) => up({ points: x ?? 0 })} addonAfter={`điểm = ${money(c.points * shop.point_value)} đ`} style={{ width: '100%' }} /></label>}
    {(boss || c.discount > 0) && <label className="tv-l">Giảm thêm<Money value={c.discount} onChange={(x) => up({ discount: x ?? 0 })} disabled={!boss} /></label>}
    <label className="tv-l">Ghi chú<Input size="large" maxLength={500} value={c.note} onChange={(e) => up({ note: e.target.value })} /></label>
  </Sheet>
}

function Done({ d, shop, canPrint, onClose }: { d: { id: number; total: number; change: number }; shop: Shop; canPrint: boolean; onClose: () => void }) {
  const [print, setPrint] = useState(false)
  const q = useBill(d.id)
  const ok = useRef<HTMLButtonElement>(null)
  useEffect(() => { const t = setTimeout(() => ok.current?.focus(), 300); return () => clearTimeout(t) }, [])
  return <Sheet title="Đã thu tiền" onClose={onClose} footer={<>{canPrint && <Button icon={<PrinterOutlined />} loading={!q.data} onClick={() => setPrint(true)} data-testid="ps-print">In hóa đơn</Button>}<Button ref={ok} type="primary" onClick={onClose} data-testid="ps-next">Đơn mới</Button></>}>
    <div className="ps-done"><span>{q.data?.head.code}</span><b>{money(d.total)} đ</b>{d.change > 0 && <p>Trả lại khách <b>{money(d.change)} đ</b></p>}</div>{print && q.data && <Bill80 b={q.data} shop={shop} onDone={() => setPrint(false)} />}</Sheet>
}

function OpenShift({ shop, onClose }: { shop: number; onClose: () => void }) {
  const { message } = App.useApp()
  const refresh = useRefresh()
  const [v, setV] = useState<number | null>(null)
  const save = useMutation({ mutationFn: () => api.post('/sales/shifts', { shop_id: shop, open_cash: v ?? 0 }), onSuccess: () => { message.success('Đã mở ca'); refresh(); onClose() }, onError: (e: any) => { message.error(e.message) } })
  return <Sheet title="Mở ca bán" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="ps-open-ok">Mở ca</Button></>}><label className="tv-l">Tiền lẻ có sẵn trong két<Money value={v} onChange={setV} testId="ps-open-cash" /><span className="small muted">Đếm tiền trong két trước khi bán. Cuối ca máy cộng tiền mặt đã thu để so.</span></label></Sheet>
}

function ShiftSheet({ s, onClose }: { s: Shift; onClose: () => void }) {
  const { message } = App.useApp()
  const refresh = useRefresh()
  const [v, setV] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const want = s.open_cash + s.cash, diff = (v ?? 0) - want
  const save = useMutation({ mutationFn: () => api.post(`/sales/shifts/${s.id}/close`, { count_cash: v ?? 0, note }), onSuccess: () => { message.success('Đã đóng ca'); refresh(); onClose() }, onError: (e: any) => { message.error(e.message) } })
  return <Sheet title="Ca đang bán" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" danger disabled={v === null || (diff !== 0 && !note.trim())} loading={save.isPending} onClick={() => save.mutate()} data-testid="ps-close-ok">{v === null ? 'Đếm tiền để đóng ca' : diff && !note.trim() ? 'Ghi lý do lệch' : 'Đóng ca'}</Button></>}>
    <div className="sl-total" style={{ marginBottom: 12 }}><div><span>Mở lúc</span><b>{fdatetime(s.opened_at)}</b></div><div><span>Số đơn</span><b>{s.bills}</b></div><div><span>Tiền đầu ca</span><b>{money(s.open_cash)} đ</b></div><div><span>Thu tiền mặt (đã trừ hoàn)</span><b>{money(s.cash)} đ</b></div><div><span>Chuyển khoản</span><b>{money(s.bank)} đ</b></div><div className="big"><span>Két phải có</span><b>{money(want)} đ</b></div></div>
    <label className="tv-l">Tiền đếm được trong két<Money value={v} onChange={setV} testId="ps-count" /></label>{v !== null && diff !== 0 && <><p style={{ color: 'var(--bad)' }}>{diff > 0 ? 'Thừa' : 'Thiếu'} {money(Math.abs(diff))} đ</p><label className="tv-l">Lý do<Input size="large" value={note} onChange={(e) => setNote(e.target.value)} data-testid="ps-close-note" /></label></>}</Sheet>
}
