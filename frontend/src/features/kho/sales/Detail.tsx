import { Alert, App, Button, Checkbox, DatePicker, Input, Segmented, Spin } from 'antd'
import { PrinterOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep } from '../../../app/motion'
import { NumInput } from '../../../components/NumInput'
import { Money, Sheet } from '../../../components/Sheet'
import { fdate, fdatetime, iso, money, num } from '../../../utils/format'
import { r4 } from './calc'
import { newKey } from './OrderForm'
import { Bill80, OrderA4 } from './Paper80'
import { METHOD, q3, Row, Serials, StatusTag, useShops, type BillFull, type BillLine } from './sell'

export const useBill = (id?: number | null) => useQuery({ queryKey: ['sl', 'bill', id], enabled: !!id, queryFn: () => api.get<BillFull>(`/sales/bills/${id}`), staleTime: 0 })
export function useRefresh() {
  const qc = useQueryClient()
  return () => ['sl', 'sl-debts', 'sl-ledger', 'sl-customers', 'wh', 'badges'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }))
}

/** Chi tiết đơn bán (2010) và hóa đơn quầy (2006): giao hàng, thu tiền, trả hàng, in. */
export function BillDetail({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit?: (b: BillFull) => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const refresh = useRefresh()
  const q = useBill(id)
  const shops = useShops()
  const [sub, setSub] = useState<'deliver' | 'pay' | 'return' | null>(null)
  const [ask, setAsk] = useState<'cancel' | 'close' | null>(null)
  const [note, setNote] = useState('')
  const [print, setPrint] = useState<number | null>(null)
  const b = q.data, h = b?.head, shop = shops.data?.shops.find((s) => s.id === h?.shop_id)
  const step = useMutation({
    mutationFn: (v: { do: string; note?: string }) => api.post<any>(`/sales/bills/${id}/step`, v),
    onSuccess: (r, v) => {
      if (r.status === 'WAIT') message.warning(`Vượt hạn mức nợ ${money(r.over)} đ, đơn chờ duyệt`)
      else if (r.missing?.length) message.warning('Đã giữ phần có trong kho. ' + r.missing.join('; '), 6)
      else message.success({ confirm: 'Đã chốt đơn', approve: 'Đã duyệt đơn', hold: 'Đã giữ đủ hàng', close: 'Đã kết thúc đơn', cancel: 'Đã hủy đơn' }[v.do] ?? 'Xong')
      setAsk(null); setNote(''); refresh()
    },
    onError: (e: any) => { message.error(e.message) },
  })
  const [inv, setInv] = useState<string | null>(null)
  const saveInv = useMutation({ mutationFn: () => api.post(`/sales/bills/${id}/einvoice`, { no: inv }), onSuccess: () => { message.success('Đã ghi số hóa đơn điện tử'); setInv(null); refresh() }, onError: (e: any) => { message.error(e.message) } })
  if (!b || !h) return <Sheet title="Đang tải" onClose={onClose}>{q.error ? <Alert type="error" showIcon message={(q.error as any).message} /> : <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>}</Sheet>
  const order = h.kind === 'ORDER', code = order ? '2010' : '2006', edit = can(code, 'E')
  const closed = order && h.status === 'DONE' && b.lines.some((l) => l.delivered < l.qty)
  const due = Math.max(0, (closed ? h.delivered : h.total) - h.returned - h.paid)
  const left = b.lines.some((l) => l.delivered < l.qty)
  const backable = b.lines.some((l) => l.delivered - l.returned > 0) && (order || shop?.features.includes('doitra'))
  const held = b.held.length > 0
  return (
    <Sheet wide title={<>{h.code} <StatusTag v={h.status} /></>} onClose={onClose} footer={ask ? <>
      <Button onClick={() => setAsk(null)}>Không</Button><Button danger type="primary" disabled={ask === 'cancel' && !note.trim()} loading={step.isPending} onClick={() => step.mutate({ do: ask, note })} data-testid="sl-ask-ok">{ask === 'cancel' ? 'Xác nhận hủy' : 'Kết thúc đơn'}</Button></> : <>
      <Button icon={<PrinterOutlined />} onClick={() => setPrint(0)} aria-label="In" style={{ flex: '0 0 56px' }} data-testid="sl-print" />
      {edit && backable && <Button onClick={() => setSub('return')} data-testid="sl-return">Trả hàng</Button>}
      {order && edit && h.status !== 'CANCEL' && h.status !== 'QUOTE' && due > 0 && <Button onClick={() => setSub('pay')} data-testid="sl-pay">Thu tiền</Button>}
      {order && edit && ['QUOTE', 'WAIT', 'OPEN'].includes(h.status) && !h.delivered && onEdit && <Button onClick={() => onEdit(b)}>Sửa</Button>}
      {order && edit && h.status === 'QUOTE' && <Button type="primary" loading={step.isPending} onClick={() => step.mutate({ do: 'confirm' })} data-testid="sl-confirm">Chốt đơn</Button>}
      {order && h.status === 'WAIT' && can('2010', 'P') && <Button type="primary" loading={step.isPending} onClick={() => step.mutate({ do: 'approve' })} data-testid="sl-approve">Duyệt</Button>}
      {order && edit && h.status === 'OPEN' && left && <Button type="primary" onClick={() => setSub('deliver')} data-testid="sl-deliver">Giao hàng</Button>}</>}>
      {ask && <div className="sl-box"><label className="tv-l">{ask === 'cancel' ? 'Lý do hủy đơn' : 'Vì sao không giao phần còn lại (không bắt buộc)'}<Input size="large" autoFocus value={note} onChange={(e) => setNote(e.target.value)} data-testid="sl-ask-note" /></label>
        <span className="small muted">{ask === 'cancel' ? 'Hàng đang giữ được nhả về kho.' : 'Phần chưa giao bị bỏ, công nợ chỉ tính phần đã giao.'}{h.paid > 0 && ` Đơn đã thu ${money(h.paid)} đ, tiền này vẫn tính cho khách ở công nợ.`}</span></div>}
      {h.status === 'WAIT' && <Alert type="warning" showIcon style={{ marginBottom: 10 }} message="Đơn làm khách vượt hạn mức nợ, cần người có quyền Duyệt." description={b.debt !== undefined && b.credit_limit != null ? `Đang nợ ${money(b.debt)} đ · hạn mức ${money(b.credit_limit)} đ · đơn này ${money(h.total)} đ` : undefined} />}
      {h.status === 'CANCEL' && <Alert type="error" message={`Đã hủy: ${h.cancel_note}`} style={{ marginBottom: 10 }} />}
      <Row k="Khách" v={h.customer ? <b>{h.customer}{h.phone && ` · ${h.phone}`}</b> : 'Khách lẻ'} /><Row k="Điểm bán" v={[h.shop, h.table_name, h.label].filter(Boolean).join(' · ')} /><Row k="Ngày" v={order ? fdate(h.sale_date) : fdatetime(h.done_at ?? h.created_at)} /><Row k="Giao đến" v={h.ship_to} /><Row k="Xe" v={[h.vehicle_plate, h.driver_name].filter(Boolean).join(' · ')} /><Row k="Ghi chú" v={h.note} />
      {b.lines.map((l) => <div key={l.id} className="tv-day"><div style={{ flex: 1, minWidth: 0 }}><b>{l.name}</b><div className="small muted">{q3(l.qty)} {l.unit} × {money(l.price)}{l.factor !== 1 && ` · ${q3(r4(l.qty * l.factor))} đơn vị gốc`}{l.options.length > 0 && ` · ${l.options.map((o) => o.name).join(', ')}`}{l.note && ` · ${l.note}`}</div>
        {l.serials.length > 0 && <div className="small">Seri: {l.serials.join(', ')}</div>}
        {order && h.status !== 'QUOTE' && <div className="ps-prog"><i style={{ width: `${Math.min(100, (l.delivered / l.qty) * 100)}%` }} /><span>Đã giao {q3(l.delivered)}/{q3(l.qty)}</span></div>}{l.returned > 0 && <div className="small" style={{ color: 'var(--warn)' }}>Đã trả {q3(l.returned)} {l.unit}</div>}</div><b className="num">{money(l.amount)}</b></div>)}
      <div className="sl-total" style={{ marginTop: 12 }}>
        {h.gross !== h.total && <div><span>Tiền hàng</span><b>{money(h.gross)} đ</b></div>}{h.promo_amount > 0 && <div><span>{h.promo_name}</span><b>−{money(h.promo_amount)} đ</b></div>}{h.discount > 0 && <div><span>Giảm thêm</span><b>−{money(h.discount)} đ</b></div>}{h.points_amount > 0 && <div><span>Dùng {h.points_used} điểm</span><b>−{money(h.points_amount)} đ</b></div>}{h.vat_amount > 0 && <div><span>VAT {num(h.vat_percent)}%</span><b>{money(h.vat_amount)} đ</b></div>}
        <div className="big"><span>Tổng tiền</span><b data-testid="sl-d-total">{money(h.total)} đ</b></div>
        {order && h.delivered > 0 && h.delivered !== h.total && <div><span>Đã giao</span><b>{money(h.delivered)} đ</b></div>}{h.returned > 0 && <div><span>Khách trả lại</span><b>−{money(h.returned)} đ</b></div>}
        {h.paid !== 0 && <div><span>Đã thu theo đơn</span><b>{money(h.paid)} đ</b></div>}{h.status !== 'CANCEL' && h.status !== 'QUOTE' && due > 0 && <div><span>Còn phải thu</span><b style={{ color: 'var(--warn)' }}>{money(due)} đ</b></div>}
        {h.points_earned > 0 && <div><span>Tích điểm</span><b>+{h.points_earned}</b></div>}</div>
      {order && h.status === 'OPEN' && shop?.features.includes('kho') && <p className="small muted">{held ? `Kho đang giữ: ${b.held.map((x) => `${x.name} ${q3(x.qty)} ${x.unit}`).join('; ')}.` : 'Kho chưa giữ được hàng cho đơn này.'} {edit && <Button size="small" type="link" loading={step.isPending} onClick={() => step.mutate({ do: 'hold' })}>Giữ lại theo tồn hiện có</Button>}</p>}
      {b.deliveries.length > 0 && <><h3 className="ps-h">Các đợt giao</h3>{b.deliveries.map((d) => <div key={d.id} className="tv-day"><div style={{ flex: 1, minWidth: 0 }}><b>Đợt {d.no}</b> <span className="small muted">{fdate(d.deliver_on)} · {d.created_by}{d.vehicle_plate && ` · ${d.vehicle_plate}`}{d.docs.length > 0 && ` · phiếu kho ${d.docs.join(', ')}`}</span><div className="small">{d.lines.map((l) => `${l.name} ${q3(l.qty)} ${l.unit}`).join('; ')}</div></div><div style={{ textAlign: 'right' }}><b className="num">{money(d.amount)}</b><div><Button size="small" type="link" style={{ padding: 0 }} onClick={() => setPrint(d.no)}>In phiếu giao</Button></div></div></div>)}</>}
      {b.returns.length > 0 && <><h3 className="ps-h">Trả hàng</h3>{b.returns.map((x) => <div key={x.id} className="tv-day"><div style={{ flex: 1 }}><b>{x.code}</b> <span className="small muted">{fdate(x.return_on)} · {x.created_by} · {x.restock ? 'đã nhập lại kho' : 'không nhập kho'}</span><div className="small">{x.goods} · {x.note}</div></div><b className="num">−{money(x.amount)}</b></div>)}</>}
      {b.pays.length > 0 && <><h3 className="ps-h">Thu, hoàn tiền</h3>{b.pays.map((x) => <div key={x.id} className="tv-day"><span style={{ flex: 1 }}>{fdate(x.paid_on)} · {METHOD[x.method]}{x.note && ` · ${x.note}`} <span className="small muted">{x.created_by}</span></span><b className="num">{money(x.amount)}</b></div>)}</>}
      {shop?.features.includes('hddt') && h.status !== 'CANCEL' && <div className="tv-day"><span className="muted" style={{ flex: '0 0 110px' }}>Số HĐĐT</span>{inv === null ? <span style={{ flex: 1 }}>{h.einvoice_no || 'Chưa có'} {edit && <Button size="small" type="link" onClick={() => setInv(h.einvoice_no)}>Ghi số</Button>}</span> : <span style={{ flex: 1, display: 'flex', gap: 6 }}><Input value={inv} maxLength={50} onChange={(e) => setInv(e.target.value)} aria-label="Số hóa đơn điện tử" /><Button type="primary" loading={saveInv.isPending} onClick={() => saveInv.mutate()}>Lưu</Button></span>}</div>}
      <p className="small muted">Người lập: {h.created_by}{h.approved_by && ` · Duyệt: ${h.approved_by}`}</p>
      {!ask && order && edit && <div style={{ display: 'flex', gap: 8 }}>{h.status === 'OPEN' && h.delivered > 0 && <Button onClick={() => setAsk('close')} data-testid="sl-close">Không giao phần còn lại</Button>}{['QUOTE', 'WAIT', 'OPEN'].includes(h.status) && !h.delivered && <Button danger onClick={() => setAsk('cancel')} data-testid="sl-cancel">Hủy đơn</Button>}</div>}
      <Keep>{sub === 'deliver' && <Deliver b={b} multi={!!shop?.features.includes('giao')} onClose={() => setSub(null)} />}</Keep>
      <Keep>{sub === 'pay' && <Pay b={b} due={due} onClose={() => setSub(null)} />}</Keep>
      <Keep>{sub === 'return' && <GiveBack b={b} onClose={() => setSub(null)} />}</Keep>
      {print !== null && (order ? <OrderA4 b={b} shop={shop} no={print || undefined} onDone={() => setPrint(null)} /> : <Bill80 b={b} shop={shop} onDone={() => setPrint(null)} />)}
    </Sheet>
  )
}

const QtyRow = ({ l, max, v, on, children }: { l: BillLine; max: number; v: number; on: (n: number) => void; children?: React.ReactNode }) => <div className="sl-box"><div className="ps-qr"><div style={{ flex: 1, minWidth: 0 }}><b>{l.name}</b><div className="small muted">Tối đa {q3(max)} {l.unit}</div></div>
  <NumInput size="large" min={0} max={max} value={v} onChange={(x) => on(x ?? 0)} addonAfter={l.unit} style={{ width: 150 }} aria-label={`Số lượng ${l.name}`} data-testid={`sl-n-${l.sku_id}`} /></div>{children}</div>

function Deliver({ b, multi, onClose }: { b: BillFull; multi: boolean; onClose: () => void }) {
  const { message } = App.useApp()
  const refresh = useRefresh()
  const key = useRef(newKey())
  const rest = b.lines.filter((l) => l.delivered < l.qty)
  const [n, setN] = useState<Record<number, number>>(() => Object.fromEntries(rest.map((l) => [l.id, r4(l.qty - l.delivered)])))
  const [sr, setSr] = useState<Record<number, string[]>>({})
  const [v, setV] = useState({ deliver_on: iso(dayjs()), vehicle_plate: b.head.vehicle_plate, driver_name: b.head.driver_name, note: '' })
  const miss = rest.find((l) => l.serial && (sr[l.id]?.length ?? 0) !== r4((n[l.id] ?? 0) * l.factor))
  const save = useMutation({
    mutationFn: () => api.post<any>(`/sales/bills/${b.head.id}/deliver`, { ...v, client_key: key.current, lines: rest.filter((l) => n[l.id] > 0).map((l) => ({ id: l.id, qty: n[l.id], serials: sr[l.id] ?? [] })) }),
    onSuccess: (r) => { if (r.short?.length) message.warning('Đã giao, kho không đủ để trừ: ' + r.short.join('; '), 6); else message.success('Đã ghi giao hàng, công nợ tăng theo đợt này'); refresh(); onClose() },
    onError: (e: any) => { message.error(e.message, 6) },
  })
  return <Sheet title="Giao hàng" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" disabled={!!miss || !rest.some((l) => n[l.id] > 0)} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-deliver-ok">{miss ? 'Chọn đủ số seri' : 'Ghi đã giao'}</Button></>}>
    {rest.map((l) => <QtyRow key={l.id} l={l} max={r4(l.qty - l.delivered)} v={n[l.id]} on={(x) => setN({ ...n, [l.id]: x })}>{l.serial && n[l.id] > 0 && <Serials shop={b.head.shop_id} sku={l.sku_id} sale={b.head.id} need={r4(n[l.id] * l.factor)} value={sr[l.id] ?? []} onChange={(x) => setSr({ ...sr, [l.id]: x })} />}</QtyRow>)}
    {!multi && <p className="small muted">Điểm bán không bật giao nhiều đợt nên phải giao đủ một lần.</p>}
    <div className="sl-2"><label className="tv-l">Ngày giao<DatePicker size="large" style={{ width: '100%' }} value={dayjs(v.deliver_on)} onChange={(d) => d && setV({ ...v, deliver_on: iso(d) })} format="DD/MM/YYYY" allowClear={false} inputReadOnly disabledDate={(d) => d.isAfter(dayjs(), 'day')} /></label><label className="tv-l">Biển số xe<Input size="large" value={v.vehicle_plate} onChange={(e) => setV({ ...v, vehicle_plate: e.target.value })} /></label></div>
    <label className="tv-l">Tài xế<Input size="large" value={v.driver_name} onChange={(e) => setV({ ...v, driver_name: e.target.value })} /></label><label className="tv-l">Ghi chú<Input size="large" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
  </Sheet>
}

function Pay({ b, due, onClose }: { b: BillFull; due: number; onClose: () => void }) {
  const { message } = App.useApp()
  const refresh = useRefresh()
  const key = useRef(newKey())
  const [amount, setAmount] = useState<number | null>(due)
  const [method, setMethod] = useState('BANK')
  const [note, setNote] = useState('')
  const save = useMutation({ mutationFn: () => api.post(`/sales/bills/${b.head.id}/pay`, { client_key: key.current, amount, method, note }), onSuccess: () => { message.success(`Đã thu ${money(amount)} đ`); refresh(); onClose() }, onError: (e: any) => { message.error(e.message) } })
  return <Sheet title="Thu tiền theo đơn" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" disabled={!amount} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-pay-ok">Thu {money(amount)} đ</Button></>}>
    <label className="tv-l">Số tiền<Money value={amount} onChange={setAmount} testId="sl-pay-amount" /><span className="small muted">Còn phải thu {money(due)} đ. Khách trả gộp nhiều đơn thì thu ở 2002.</span></label>
    <div className="tv-l"><Segmented block size="large" value={method} onChange={(x) => setMethod(String(x))} options={[{ value: 'BANK', label: 'Chuyển khoản' }, { value: 'CASH', label: 'Tiền mặt' }]} /></div>
    <label className="tv-l">Ghi chú<Input size="large" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={b.head.delivered ? '' : 'VD: đặt cọc'} /></label>
  </Sheet>
}

function GiveBack({ b, onClose }: { b: BillFull; onClose: () => void }) {
  const { message } = App.useApp()
  const refresh = useRefresh()
  const key = useRef(newKey())
  const rows = b.lines.filter((l) => l.delivered - l.returned > 0)
  const [n, setN] = useState<Record<number, number>>({})
  const [sr, setSr] = useState<Record<number, string[]>>({})
  const [restock, setRestock] = useState(true)
  const [method, setMethod] = useState(b.head.customer_id && b.head.paid < b.head.total ? 'DEBT' : 'CASH')
  const [note, setNote] = useState('')
  const val = rows.reduce((a, l) => a + (n[l.id] ?? 0) * l.price, 0), back = b.head.gross ? Math.round((b.head.total * val) / b.head.gross) : 0
  const save = useMutation({
    mutationFn: () => api.post<any>(`/sales/bills/${b.head.id}/return`, { client_key: key.current, method, restock, note, lines: rows.filter((l) => n[l.id] > 0).map((l) => ({ id: l.id, qty: n[l.id], serials: sr[l.id] ?? [] })) }),
    onSuccess: (r) => { message.success(r.refund ? `Phiếu ${r.code}: hoàn khách ${money(r.refund)} đ${r.refund < r.amount ? `, trừ nợ ${money(r.amount - r.refund)} đ` : ''}` : `Phiếu ${r.code}: đã trừ công nợ ${money(r.amount)} đ`, 5); refresh(); onClose() },
    onError: (e: any) => { message.error(e.message, 6) },
  })
  const pick = (l: BillLine, v: string[]) => { setSr({ ...sr, [l.id]: v }); setN({ ...n, [l.id]: r4(v.length / l.factor) }) }
  return <Sheet title="Khách trả hàng" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" disabled={!val || !note.trim()} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-return-ok">{!val ? 'Chọn hàng trả' : !note.trim() ? 'Ghi lý do' : `Nhận trả · ${money(back)} đ`}</Button></>}>
    {rows.map((l) => (l.serials.length ? <div key={l.id} className="sl-box"><b>{l.name}</b><Checkbox.Group style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 8 }} value={sr[l.id] ?? []} onChange={(v) => pick(l, v as string[])} options={l.serials.filter((s) => !l.back.includes(s))} /></div>
      : <QtyRow key={l.id} l={l} max={r4(l.delivered - l.returned)} v={n[l.id] ?? 0} on={(x) => setN({ ...n, [l.id]: x })} />))}
    <label className="tv-sw"><Checkbox checked={restock} onChange={(e) => setRestock(e.target.checked)}>Nhập lại kho để bán tiếp</Checkbox></label><p className="small muted">Bỏ chọn nếu hàng hỏng. Món pha chế không nhập lại nguyên liệu.</p>
    <div className="tv-l">Trả tiền cho khách<Segmented block size="large" style={{ marginTop: 4 }} value={method} onChange={(x) => setMethod(String(x))} options={[{ value: 'CASH', label: 'Tiền mặt' }, { value: 'BANK', label: 'Chuyển khoản' }, ...(b.head.customer_id ? [{ value: 'DEBT', label: 'Trừ vào nợ' }] : [])]} /></div>
    <label className="tv-l">Lý do<Input size="large" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} data-testid="sl-return-note" /></label>
  </Sheet>
}
