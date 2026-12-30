import { Alert, Button, Checkbox, QRCode, Segmented } from 'antd'
import { PrinterOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Sheet } from '../../../components/Sheet'
import { fdate, money, num } from '../../../utils/format'
import { code128 } from './code128'
import { childrenOf, DOC_NAME, goodsCode, pathOf, place, placeUrl, q4, REF, type DocHead, type DocLine, type Unit } from './wh'

export type Label = { key: string; qr: string; bar?: string; title: string; sub?: string; note?: string }
const SIZES = { S: { t: 'Nhỏ · 40 tem/trang', cols: 4, rows: 10, qr: 64 }, M: { t: 'Vừa · 24 tem/trang', cols: 3, rows: 8, qr: 92 }, L: { t: 'Lớn · 10 tem/trang', cols: 2, rows: 5, qr: 150 } }
type Size = keyof typeof SIZES

function Bars({ text }: { text: string }) {
  const bars = useMemo(() => code128(text), [text])
  if (!bars) return null
  let x = 10
  const w = bars.reduce((a, b) => a + b, 0) + 20
  return <svg className="bars" viewBox={`0 0 ${w} 30`} preserveAspectRatio="none" shapeRendering="crispEdges" aria-hidden>{bars.map((b, i) => { const at = x; x += b; return i % 2 ? null : <rect key={i} x={at} y={0} width={b} height={30} /> })}</svg>
}
const QR = ({ v, size }: { v: string; size: number }) => <QRCode value={v} size={size} type="svg" bordered={false} errorLevel="M" color="#000" bgColor="#fff" style={{ padding: 0 }} />

/** Phần chỉ hiện trên giấy: gắn thẳng vào body, khi in mọi thứ khác bị ẩn (global.css, @media print). */
export const Paper = ({ children }: { children: ReactNode }) => createPortal(<div className="wh-paper" aria-hidden>{children}</div>, document.body)
const One = ({ l, qr }: { l: Label; qr: number }) => <div className="lb"><QR v={l.qr} size={qr} /><div className="tx"><b>{l.title}</b>{l.sub && <span>{l.sub}</span>}{l.note && <em>{l.note}</em>}{l.bar && <Bars text={l.bar} />}</div></div>

export function LabelSheet({ title, labels, onClose, options }: { title: string; labels: Label[]; onClose: () => void; options?: ReactNode }) {
  const [size, setSize] = useState<Size>('M')
  const s = SIZES[size], per = s.cols * s.rows
  const pages = Array.from({ length: Math.ceil(labels.length / per) }, (_, i) => labels.slice(i * per, (i + 1) * per))
  const many = labels.length > 1000
  return (
    <Sheet title={title} onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button>
      <Button type="primary" icon={<PrinterOutlined />} disabled={!labels.length || many} onClick={() => window.print()} data-testid="wh-print">In {labels.length} tem · {pages.length} trang</Button></>}>
      <Segmented block vertical={window.innerWidth < 480} value={size} onChange={(v) => setSize(v as Size)} options={Object.entries(SIZES).map(([value, x]) => ({ value, label: x.t }))} style={{ marginBottom: 12 }} />
      {options}
      {many && <Alert type="warning" showIcon message="Mỗi lần in tối đa 1.000 tem, hãy chọn ít vị trí hơn." style={{ marginBottom: 10 }} />}
      <div className="wh-prev">{labels.slice(0, 6).map((l) => <One key={l.key} l={l} qr={84} />)}</div>
      {labels.length > 6 && <div className="small muted">và {num(labels.length - 6, 0)} tem nữa</div>}
      <p className="small muted">Giấy A4 đứng. Trong hộp thoại in, chọn tỷ lệ 100% và lề mặc định để tem không bị lệch.</p>
      {!many && <Paper>{pages.map((p, i) => <div key={i} className={`pg pg-${size}`} style={{ gridTemplateColumns: `repeat(${s.cols}, 1fr)`, gridTemplateRows: `repeat(${s.rows}, 1fr)` }}>{p.map((l) => <One key={l.key} l={l} qr={s.qr} />)}</div>)}</Paper>}
    </Sheet>
  )
}

/** Tem vị trí: từ một kho, khu hoặc kệ, kèm các vị trí bên dưới. */
export function PlaceLabels({ units, from, onClose }: { units: Unit[]; from: Unit; onClose: () => void }) {
  const [below, setBelow] = useState(true)
  const [cells, setCells] = useState(from.kind === 'RACK')
  const [off, setOff] = useState(false)
  const labels = useMemo(() => {
    const kids = childrenOf(units)
    const out: Unit[] = []
    const walk = (u: Unit) => { out.push(u); if (below) (kids.get(u.id) ?? []).forEach(walk) }
    walk(from)
    return out.filter((u) => (u.kind !== 'CELL' || cells || u.id === from.id) && (u.kind !== 'ROOT' || u.id === from.id) && (off || u.open))
      .map((u) => ({ key: String(u.id), qr: placeUrl(u), bar: u.code, title: u.code, sub: u.name !== u.code ? u.name : undefined, note: pathOf(units, u) }))
  }, [units, from, below, cells, off])
  return <LabelSheet title={`In tem vị trí · ${from.code}`} labels={labels} onClose={onClose} options={<div className="wh-opts">
    <Checkbox checked={below} onChange={(e) => setBelow(e.target.checked)}>Cả vị trí bên dưới</Checkbox>
    <Checkbox checked={cells} disabled={!below} onChange={(e) => setCells(e.target.checked)}>Ô trong kệ</Checkbox>
    <Checkbox checked={off} onChange={(e) => setOff(e.target.checked)}>Vị trí ngừng dùng</Checkbox></div>} />
}

/** Tem hàng của phiếu nhập đã lưu: mỗi lô một tem, mỗi serial một tem. */
export const goodsLabels = (lines: DocLine[]): Label[] => lines.flatMap((l, i) => {
  const at = place(l.unit_code, l.slot_no)
  if (l.serials.length) return l.serials.map((s) => ({ key: `${i}-${s}`, qr: goodsCode(l.code, s, 1), bar: s, title: l.code, sub: l.name, note: [`Serial ${s}`, at].filter(Boolean).join(' · ') }))
  if (!l.lot_no) return []
  return [{ key: String(i), qr: goodsCode(l.code, l.lot_no, l.qty ?? 0), bar: l.lot_no, title: l.code, sub: l.name, note: [`Lô ${l.lot_no}`, q4(l.qty, l.unit), l.expiry_date && `HSD ${fdate(l.expiry_date)}`, at].filter(Boolean).join(' · ') }]
})

/** In phiếu: gắn phần giấy, mở hộp thoại in rồi tự gỡ. */
export function PrintSlip({ doc: d, lines, onDone }: { doc: DocHead; lines: DocLine[]; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(() => { window.print(); onDone() }, 150)
    return () => clearTimeout(t)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const cost = d.kind === 'IN' && lines.some((l) => l.unit_cost !== null)
  const total = lines.reduce((a, l) => a + (l.qty ?? 0) * (l.unit_cost ?? 0), 0)
  const signs = { IN: ['Người lập', 'Người giao', 'Thủ kho', 'Kế toán trưởng'], OUT: ['Người lập', 'Người nhận', 'Thủ kho', 'Kế toán trưởng'], MOVE: ['Người lập', 'Kho giao', 'Kho nhận'] }[d.kind]
  const info: [string, ReactNode][] = [['Kho', `${d.site_code} · ${d.site}`], ...(d.kind === 'MOVE' ? [['Đến kho', `${d.to_site_code} · ${d.to_site}`] as [string, ReactNode]] : [['Loại', REF[d.kind][d.ref_type ?? '']] as [string, ReactNode], [d.kind === 'IN' ? 'Nhà cung cấp' : 'Bộ phận / khách nhận', d.partner] as [string, ReactNode]]), ['Số tham chiếu', d.ref_no], ['Người phụ trách', d.person], ['Ghi chú', d.note]]
  return (
    <Paper><div className="slip">
      <div className="hd"><div><h1>{DOC_NAME[d.kind]}{d.kind === 'MOVE' ? '' : ' kho'}</h1><div>Số: <b>{d.code}</b> · Ngày {fdate(d.doc_date)}{d.status !== 'DONE' && ' · CHƯA HOÀN TẤT'}</div></div><QR v={d.code} size={76} /></div>
      <dl>{info.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <table><thead><tr><th>STT</th><th>Mã hàng</th><th>Tên hàng</th><th>Lô / serial</th><th>Hạn dùng</th>{d.kind !== 'IN' && <th>Từ vị trí</th>}{d.kind !== 'OUT' && <th>{d.kind === 'IN' ? 'Vị trí' : 'Đến vị trí'}</th>}<th>ĐVT</th><th>Số lượng</th>{cost && <><th>Đơn giá</th><th>Thành tiền</th></>}</tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i}><td>{i + 1}</td><td>{l.code}</td><td>{l.name}</td><td>{[l.lot_no, l.serials.join(', ')].filter(Boolean).join(' / ')}</td><td>{fdate(l.expiry_date)}</td>{d.kind !== 'IN' && <td>{l.from_code}</td>}{d.kind !== 'OUT' && <td>{place(l.unit_code, l.slot_no) || (d.kind === 'MOVE' ? 'Ở lại chỗ cũ' : '')}</td>}<td>{l.unit}</td><td className="r">{q4(l.qty)}</td>{cost && <><td className="r">{money(l.unit_cost)}</td><td className="r">{money((l.qty ?? 0) * (l.unit_cost ?? 0))}</td></>}</tr>)}</tbody>
        {cost && <tfoot><tr><td colSpan={9}>Tổng cộng</td><td className="r">{money(total)}</td></tr></tfoot>}</table>
      <div className="sg">{signs.map((s) => <div key={s}><b>{s}</b><span>(Ký, ghi rõ họ tên)</span></div>)}</div>
    </div></Paper>
  )
}
