import { useEffect, type ReactNode } from 'react'
import { fdate, fdatetime, money, num } from '../../../utils/format'
import { Paper } from '../wms/Print'
import { METHOD, type BillFull, type Shop } from './sell'

function usePrint(onDone: () => void) {
  useEffect(() => {
    const t = setTimeout(() => { window.print(); onDone() }, 150)
    return () => clearTimeout(t)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
}
const T = ({ k, v, b }: { k: ReactNode; v: ReactNode; b?: boolean }) => <div className={'r2' + (b ? ' b' : '')}><span>{k}</span><span>{v}</span></div>

/** Hóa đơn bán lẻ khổ 80 mm. Chiều dài giấy tính theo số dòng để máy in cuộn không nhả thừa. */
export function Bill80({ b, shop, onDone }: { b: BillFull; shop?: Shop; onDone: () => void }) {
  usePrint(onDone)
  const h = b.head, paid = b.pays.reduce((a, x) => a + x.amount, 0)
  const mm = 78 + b.lines.reduce((a, l) => a + 10 + Math.floor(l.name.length / 34) * 4 + (l.options.length || l.note || l.serials.length ? 4 : 0), 0) + b.pays.length * 4 + (shop?.footer ? 6 : 0)
  return <Paper><style>{`@media print{@page{size:80mm ${mm}mm;margin:2mm 3mm}}`}</style><div className="b80">
    <h1>{shop?.name ?? h.shop}</h1>{shop?.address && <p>{shop.address}</p>}{shop?.phone && <p>ĐT: {shop.phone}</p>}
    <h2>HÓA ĐƠN BÁN HÀNG</h2>
    <T k={h.code} v={fdatetime(h.done_at ?? h.created_at)} />{(h.table_name || h.label) && <T k="Bàn" v={h.table_name ?? h.label} />}{h.customer && <T k="Khách" v={h.customer} />}<T k="Thu ngân" v={h.created_by} />
    <hr />{b.lines.map((l) => <div key={l.id} className="it"><b>{l.name}</b>{l.options.length > 0 && <small>{l.options.map((o) => o.name).join(', ')}</small>}{l.serials.length > 0 && <small>Seri: {l.serials.join(', ')}</small>}<T k={`${num(l.qty, 4)} ${l.unit} × ${money(l.price)}`} v={money(l.amount)} /></div>)}<hr />
    <T k="Tiền hàng" v={money(h.gross)} />{h.promo_amount > 0 && <T k={h.promo_name} v={'-' + money(h.promo_amount)} />}{h.discount > 0 && <T k="Giảm thêm" v={'-' + money(h.discount)} />}{h.points_amount > 0 && <T k={`Dùng ${h.points_used} điểm`} v={'-' + money(h.points_amount)} />}{h.vat_amount > 0 && <T k={`VAT ${num(h.vat_percent)}%`} v={money(h.vat_amount)} />}
    <T b k="TỔNG CỘNG" v={money(h.total) + ' đ'} />{b.pays.map((x) => <T key={x.id} k={x.amount < 0 ? 'Hoàn tiền' : METHOD[x.method]} v={money(x.amount)} />)}{h.total - h.returned - paid > 0 && <T k="Còn nợ" v={money(h.total - h.returned - paid)} />}{h.points_earned > 0 && <T k="Tích điểm" v={'+' + h.points_earned} />}
    {h.einvoice_no && <T k="Số HĐĐT" v={h.einvoice_no} />}<p className="ft">{shop?.footer || 'Cảm ơn quý khách!'}</p>
  </div></Paper>
}

/** Báo giá hoặc phiếu giao hàng khổ A4. `no`: đợt giao cần in. */
export function OrderA4({ b, shop, no, onDone }: { b: BillFull; shop?: Shop; no?: number; onDone: () => void }) {
  usePrint(onDone)
  const h = b.head, d = b.deliveries.find((x) => x.no === no)
  const lines = d ? d.lines.map((l) => ({ ...l, amount: Math.round(l.qty * l.price) })) : b.lines
  const info = [['Khách hàng', h.customer], ['Điện thoại', h.phone], ['Giao đến', h.ship_to], ['Xe', d ? [d.vehicle_plate, d.driver_name].filter(Boolean).join(' · ') : ''], ['Ghi chú', d?.note || h.note]]
  return <Paper><div className="slip">
    <div className="hd"><div><h1>{d ? `Phiếu giao hàng${b.deliveries.length > 1 || h.status === 'OPEN' ? ` · đợt ${d.no}` : ''}` : h.status === 'QUOTE' ? 'Báo giá' : 'Đơn bán hàng'}</h1><div>Số: <b>{h.code}</b> · Ngày {fdate(d?.deliver_on ?? h.sale_date)}</div></div><div style={{ textAlign: 'right' }}><b>{shop?.name ?? h.shop}</b><div>{shop?.address}</div><div>{shop?.phone}</div></div></div>
    <dl>{info.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <table><thead><tr><th>STT</th><th>Tên hàng</th><th>ĐVT</th><th>Số lượng</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead>
      <tbody>{lines.map((l, i) => <tr key={i}><td>{i + 1}</td><td>{l.name}{l.serials.length > 0 && <div>Seri: {l.serials.join(', ')}</div>}</td><td>{l.unit}</td><td className="r">{num(l.qty, 4)}</td><td className="r">{money(l.price)}</td><td className="r">{money(l.amount)}</td></tr>)}</tbody>
      <tfoot>{!d && <>{h.promo_amount + h.discount > 0 && <tr><td colSpan={5}>Giảm giá</td><td className="r">-{money(h.promo_amount + h.discount)}</td></tr>}{h.vat_amount > 0 && <tr><td colSpan={5}>VAT {num(h.vat_percent)}%</td><td className="r">{money(h.vat_amount)}</td></tr>}</>}
        <tr><td colSpan={5}><b>Tổng cộng{d && (h.promo_amount + h.discount > 0 || h.vat_amount > 0) ? ' (đã tính giảm giá, VAT)' : ''}</b></td><td className="r"><b>{money(d?.amount ?? h.total)}</b></td></tr></tfoot></table>
    <div className="sg">{(d ? ['Người lập', 'Người giao', 'Người nhận'] : ['Người lập', 'Khách hàng']).map((s) => <div key={s}><b>{s}</b><span>(Ký, ghi rõ họ tên)</span></div>)}</div>
  </div></Paper>
}
