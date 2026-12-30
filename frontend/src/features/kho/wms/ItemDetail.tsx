import { Alert, Button, Spin } from 'antd'
import { EditOutlined, EnvironmentOutlined, ExportOutlined, ImportOutlined, LeftOutlined, PrinterOutlined, ShopOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep } from '../../../app/motion'
import { DataTable } from '../../../components/DataTable'
import { BigPhoto, Specs, TileTag, type Tile } from '../../../components/Tiles'
import { fdatetime, money } from '../../../utils/format'
import { ItemForm } from './Items'
import { LotTable } from './LotTable'
import { LabelSheet } from './Print'
import { docCode, docPath, ITEM_KIND, POLICY, q4, TRACKING, useItems, useLots, type Item } from './wh'

type Move = { id: number; at: string; kind: string; qty: number; unit_code: string; lot_no: string; doc_id: number | null; count_id: number | null; doc_code: string | null; partner: string | null; balance: number }
export const itemTag = (i: Item): Tile['tag'] => (!i.is_active ? { t: 'Ngừng dùng', c: 'off' } : i.total <= 0 ? { t: 'Hết hàng', c: 'out' } : i.min_stock && i.total < i.min_stock ? { t: 'Dưới tối thiểu', c: 'low' } : null)
export const itemLabel = (i: Item) => ({ key: String(i.id), qr: i.code, bar: i.barcode || i.code, title: i.code, sub: i.name, note: [i.unit, i.category].filter(Boolean).join(' · ') })

/** Chi tiết một mặt hàng kho: tồn, chỗ để, nhập xuất, quy cách và các biến thể cùng sản phẩm. */
export function ItemDetail({ id, onBack, onOpen }: { id: number; onBack: () => void; onOpen: (id: number) => void }) {
  const { can } = useAuth()
  const nav = useNavigate()
  const q = useItems(), i = q.data?.find((x) => x.id === id)
  const lots = useLots({ item_id: id })
  const mv = useQuery({ queryKey: ['wh', 'moves', id, undefined], enabled: can('1711'), queryFn: () => api.get<Move[]>('/wh/moves' + qs({ item_id: id })) })
  const [edit, setEdit] = useState(false)
  const [print, setPrint] = useState(false)
  if (!i) return q.isLoading ? <Spin style={{ display: 'block', margin: 60 }} /> : <Alert type="error" showIcon message="Không tìm thấy mặt hàng này. Có thể đã bị xóa." action={<Button onClick={onBack}>Về danh sách</Button>} />
  const all = lots.data ?? [], value = all.reduce((a, l) => a + l.total * (l.unit_cost ?? 0), 0), places = new Set(all.map((l) => l.unit_id)).size
  const kin = i.prod_id ? q.data!.filter((x) => x.prod_id === i.prod_id).sort((a, b) => (a.sku_seq ?? 0) - (b.sku_seq ?? 0)) : []
  const go = (m: Move) => { const d = m.doc_id ?? m.count_id; if (d && can(docCode(m.kind))) nav(docPath({ id: d, kind: m.kind })) }
  const size = [i.length, i.width, i.height].every(Boolean) ? [i.length, i.width, i.height].map((x) => q4(x!)).join(' × ') + ' m' : null
  return (
    <div className="pd" data-testid="wh-detail">
      <button type="button" className="pd-back" onClick={onBack}><LeftOutlined /> Mặt hàng kho</button>
      <div className="card pd-top">
        <BigPhoto pic={i.pic} />
        <div className="pd-h">
          <div><h2>{i.name}</h2><p className="muted">{[i.code, ITEM_KIND[i.kind], i.category, i.barcode && `mã vạch ${i.barcode}`].filter(Boolean).join(' · ')}</p></div>
          <div><TileTag tag={itemTag(i)} /></div>
          <div className="pd-n">
            <div><span>Tồn kho</span><b>{q4(i.total, i.unit)}</b></div><div><span>Đang giữ cho phiếu</span><b>{q4(i.total - i.available, i.unit)}</b></div><div><span>Dùng được</span><b>{q4(i.available, i.unit)}</b></div>
            {value > 0 && <div><span>Giá trị tồn</span><b>{money(value)} đ</b></div>}
          </div>
          {kin.length > 1 && <div><div className="small muted" style={{ marginBottom: 6 }}>Các biến thể của {i.prod_name}</div><div className="ps-opts">{kin.map((x) => <button key={x.id} type="button" className={'chip' + (x.id === id ? ' on' : '')} onClick={() => onOpen(x.id)}>{x.sku_name || x.name}<i> · {x.total > 0 ? q4(x.total) : 'hết'}</i></button>)}</div></div>}
          <div className="pd-a">
            {can('1718', 'E') && <Button type="primary" icon={<EditOutlined />} onClick={() => setEdit(true)} data-testid="wh-edit">Sửa thông tin</Button>}
            {can('1712', 'A') && <Button icon={<ImportOutlined />} onClick={() => nav('/f/1712?doc=new')}>Lập phiếu nhập</Button>}
            {can('1713', 'A') && <Button icon={<ExportOutlined />} onClick={() => nav('/f/1713?doc=new')}>Lập phiếu xuất</Button>}
            {can('1719') && i.total > 0 && <Button icon={<EnvironmentOutlined />} onClick={() => nav('/f/1719' + qs({ m: '3d', q: i.code }))}>Xem trên sơ đồ</Button>}
            {i.prod_id && can('2003') && <Button icon={<ShopOutlined />} onClick={() => nav(`/f/2003?id=${i.prod_id}`)}>Sản phẩm bán</Button>}
            <Button icon={<PrinterOutlined />} onClick={() => setPrint(true)}>In tem</Button>
          </div>
        </div>
      </div>
      <div className="pd-2">
        <div>
          <section className="card"><header><h3>Đang để ở đâu</h3>{places > 0 && <span className="muted">{places} chỗ</span>}</header><LotTable lots={all} loading={lots.isFetching} showSite /></section>
          {can('1711') && <section className="card"><header><h3>Nhập, xuất gần đây</h3></header>
            <DataTable<Move> rowKey="id" size="small" loading={mv.isFetching} dataSource={mv.data ?? []} pagination={{ pageSize: 10, showSizeChanger: false, hideOnSinglePage: true }} onRow={(m) => ({ onClick: () => go(m), style: { cursor: 'pointer' } })} columns={[
              { title: 'Lúc', dataIndex: 'at', m: 'sub', render: fdatetime },
              { title: 'Phiếu', dataIndex: 'doc_code', m: 'title', render: (v, m) => <><b>{v}</b>{(m.partner || m.kind === 'COUNT') && <span className="muted"> {m.partner || 'Kiểm kê'}</span>}</> },
              { title: 'Vị trí', dataIndex: 'unit_code', m: 'sub', render: (v, m) => [v, m.lot_no && `lô ${m.lot_no}`].filter(Boolean).join(' · ') },
              { title: 'Số lượng', dataIndex: 'qty', align: 'right', m: 'right', render: (v) => <b style={{ color: v < 0 ? 'var(--bad)' : 'var(--ok)' }}>{v > 0 ? '+' : ''}{q4(v)}</b> },
              { title: 'Còn lại', dataIndex: 'balance', align: 'right', render: (v) => q4(v) },
            ]} /></section>}
        </div>
        <section className="card"><header><h3>Thông tin</h3></header><Specs rows={[
          ['Tồn tối thiểu', i.min_stock ? q4(i.min_stock, i.unit) : 'Chưa đặt'], !!i.max_stock && ['Tồn tối đa', q4(i.max_stock, i.unit)], ['Theo dõi', TRACKING[i.tracking]], ['Thứ tự xuất', POLICY[i.policy]],
          !!i.last_cost && ['Giá nhập gần nhất', `${money(i.last_cost)} đ/${i.unit}`], !!i.per_carton && ['Một thùng', q4(i.per_carton, i.unit)], !!i.per_pallet && ['Một chỗ (pallet)', q4((i.per_carton || 1) * i.per_pallet, i.unit)],
          !!i.weight && ['Nặng một đơn vị', `${q4(i.weight)} kg`], !!i.volume && ['Thể tích một đơn vị', `${q4(i.volume)} m³`], ['Dài × rộng × cao', size], ['Ghi chú', i.note]]} /></section>
      </div>
      <Keep>{edit && <ItemForm item={i} onClose={() => setEdit(false)} onDeleted={onBack} />}</Keep>
      <Keep>{print && <LabelSheet title="In tem mặt hàng" onClose={() => setPrint(false)} labels={[itemLabel(i)]} />}</Keep>
    </div>
  )
}
