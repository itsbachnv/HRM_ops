import { Button } from 'antd'
import { EditOutlined, InboxOutlined, LeftOutlined, PrinterOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../../app/auth'
import { DataTable } from '../../../components/DataTable'
import { Thumb } from '../../../components/Photo'
import { BigPhoto, Specs, TileTag, type Tile } from '../../../components/Tiles'
import { money, num } from '../../../utils/format'
import type { Product, Sku } from './calc'
import { KIND, q3 } from './sell'
import { axesOf, pickSku, valueAt } from './variant'

export const stockOf = (p: Product) => (p.skus.some((s) => s.item_id) ? p.skus.reduce((a, s) => a + (s.item_id ? s.total : 0), 0) : null)
export const priceText = (p: Product) => { const v = p.skus.map((s) => s.price ?? p.price), a = v.length ? Math.min(...v) : p.price, b = v.length ? Math.max(...v) : p.price; return !b && p.edit_price ? 'Nhập giá khi bán' : a === b ? `${money(a)} đ` : `${money(a)} – ${money(b)} đ` }
export const noPrice = (p: Product) => p.is_active && !p.price && !p.skus.some((s) => s.price) && !p.edit_price
export const productTag = (p: Product): Tile['tag'] => { const t = stockOf(p); return !p.is_active ? { t: 'Ngừng bán', c: 'off' } : noPrice(p) ? { t: 'Chưa có giá', c: 'low' } : t !== null && t <= 0 ? { t: 'Hết hàng', c: 'out' } : null }

/** Chi tiết một sản phẩm: chọn biến thể để xem SKU, giá, tồn, ảnh của đúng biến thể đó. */
export function ProductDetail({ p, onBack, onEdit, onPrint }: { p: Product; onBack: () => void; onEdit?: () => void; onPrint: () => void }) {
  const { can } = useAuth()
  const nav = useNavigate()
  const [id, setId] = useState(p.skus.find((s) => s.is_active && s.total > 0)?.id ?? p.skus[0]?.id)
  const s = p.skus.find((x) => x.id === id) ?? p.skus[0] as Sku | undefined
  const axes = axesOf(p), many = axes.length > 0, t = stockOf(p)
  const pics = [...new Map(p.skus.filter((x) => x.pic).map((x) => [x.pic!, { id: x.id, pic: x.pic!, name: x.name }])).values()]
  const price = s?.price ?? p.price
  return (
    <div className="pd" data-testid="sl-detail">
      <button type="button" className="pd-back" onClick={onBack}><LeftOutlined /> Sản phẩm</button>
      <div className="card pd-top">
        <BigPhoto pic={s?.pic ?? p.photo_id} more={pics} onPick={setId} />
        <div className="pd-h">
          <div><h2>{p.name}</h2><p className="muted">{[p.code, KIND[p.kind], p.category].filter(Boolean).join(' · ')}</p></div>
          <div className="pd-pr">{!price && p.edit_price ? <b data-testid="sl-d-price">Nhập giá khi bán</b> : <><b data-testid="sl-d-price">{money(price)} đ</b><span className="muted"> / {p.unit}</span></>} <TileTag tag={productTag(p)} /></div>
          {s && axes.map((a, i) => <div key={a.name} className="pd-ax"><span className="muted">{a.name}</span><div className="ps-opts">{a.values.map((v) => <button key={v} type="button" className={'chip' + (valueAt(axes, s, i) === v ? ' on' : '')} aria-pressed={valueAt(axes, s, i) === v} onClick={() => setId(pickSku(axes, p.skus, s, i, v).id)}>{v}</button>)}</div></div>)}
          {s && <div className="pd-n">
            <div><span>SKU</span><b data-testid="sl-d-sku">{s.code}</b></div>{s.barcode && <div><span>Mã vạch</span><b>{s.barcode}</b></div>}
            {s.item_id && <div><span>{many ? `Còn ${s.name}` : 'Còn trong kho'}</span><b data-testid="sl-d-left">{q3(s.total)} {p.unit}</b></div>}{many && t !== null && <div><span>Còn tất cả</span><b>{q3(t)} {p.unit}</b></div>}
          </div>}
          <div className="pd-a">
            {onEdit && <Button type="primary" icon={<EditOutlined />} onClick={onEdit} data-testid="sl-edit">Sửa sản phẩm</Button>}
            <Button icon={<PrinterOutlined />} onClick={onPrint}>In tem giá</Button>
            {s?.item_id && can('1718') && <Button icon={<InboxOutlined />} onClick={() => nav(`/f/1718?id=${s.item_id}`)}>Xem trong kho</Button>}
          </div>
        </div>
      </div>
      <div className="pd-2">
        <div>
          {many && <section className="card"><header><h3>Biến thể</h3><span className="muted">{p.skus.length} SKU</span></header>
            <DataTable<Sku> rowKey="id" size="small" dataSource={p.skus} pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} rowClassName={(x) => (x.id === s?.id ? 'pd-on' : '')} onRow={(x) => ({ onClick: () => setId(x.id), style: { cursor: 'pointer' } })} columns={[
              { title: 'Biến thể', dataIndex: 'name', m: 'title', render: (v, x) => <span className="ph-n"><Thumb id={x.pic ?? p.photo_id} /><b>{v}</b></span> },
              { title: 'SKU', dataIndex: 'code', m: 'sub' }, { title: 'Mã vạch', dataIndex: 'barcode', m: 'sub' },
              { title: 'Giá bán', align: 'right', render: (_, x) => money(x.price ?? p.price) },
              { title: 'Còn', align: 'right', m: 'right', render: (_, x) => (x.item_id ? <b style={{ color: x.total > 0 ? undefined : 'var(--bad)' }}>{x.total > 0 ? `${q3(x.total)} ${p.unit}` : 'Hết'}</b> : '') },
            ]} /></section>}
          {p.parts.length > 0 && <section className="card"><header><h3>{p.kind === 'COMBO' ? 'Các món trong combo' : `Định lượng cho một ${p.unit}`}</h3></header><Specs rows={p.parts.map((x) => [x.name, `${q3(x.qty)} ${x.unit}`] as const)} /></section>}
          {p.options.length > 0 && <section className="card"><header><h3>Tùy chọn</h3></header><Specs rows={[...new Set(p.options.map((o) => o.grp))].map((g) => [g, p.options.filter((o) => o.grp === g).map((o) => o.name + (o.price ? ` +${money(o.price)}` : '')).join(', ')] as const)} /></section>}
          {!many && !p.parts.length && !p.options.length && p.kind === 'GOODS' && <section className="card"><header><h3>Biến thể</h3></header><p className="muted" style={{ margin: 0, padding: '0 16px 16px' }}>Hàng này chỉ có một loại. Bấm “Sửa sản phẩm” để thêm màu, cỡ, quy cách.</p></section>}
        </div>
        <section className="card"><header><h3>Thông tin</h3></header><Specs rows={[
          [`Giá một ${p.unit}`, price || !p.edit_price ? `${money(price)} đ` : 'Nhập khi bán'], ...p.units.map((u) => [`${u.name} (${num(u.factor, 4)} ${p.unit})`, `${money(u.price ?? price * u.factor)} đ`] as const),
          ['Sửa giá khi bán', p.edit_price ? 'Cho phép' : 'Cần quyền duyệt'], p.kind === 'GOODS' && ['Bảo hành', p.warranty_months ? `${p.warranty_months} tháng` : 'Không'], ['Trạng thái', p.is_active ? 'Đang bán' : 'Ngừng bán'], ['Ghi chú', p.note]]} /></section>
      </div>
    </div>
  )
}
