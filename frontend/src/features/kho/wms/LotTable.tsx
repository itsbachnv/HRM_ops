import { Tag } from 'antd'
import { DataTable } from '../../../components/DataTable'
import { fdate } from '../../../utils/format'
import { isExpired, place, q4, type Lot } from './wh'

/** Bảng các lô đang tồn. */
export function LotTable({ lots, loading, onRow, showSite, pick }: { lots: Lot[]; loading?: boolean; onRow?: (l: Lot) => void; showSite?: boolean; pick?: { keys: number[]; set: (k: number[]) => void } }) {
  return (
    <DataTable<Lot> rowKey="lot_id" size="small" loading={loading} dataSource={lots} pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }}
      onRow={onRow && ((l) => ({ onClick: () => onRow(l), style: { cursor: 'pointer' } }))} rowSelection={pick && { selectedRowKeys: pick.keys, onChange: (k) => pick.set(k as number[]) }} columns={[
        { title: 'Mặt hàng', dataIndex: 'code', m: 'title', render: (_, l) => <><b>{l.code}</b> <span className="muted">{l.name}</span></> },
        { title: 'Lô', dataIndex: 'lot_no', m: 'sub', render: (v) => v && `Lô ${v}` },
        { title: 'Vị trí', m: 'sub', render: (_, l) => (showSite ? `${l.site_code} · ` : '') + place(l.unit_code, l.slot_no) },
        { title: 'Hạn dùng', dataIndex: 'expiry_date', render: (v) => v && <span style={{ color: isExpired(v) ? 'var(--bad)' : undefined }}>{fdate(v)}{isExpired(v) && <Tag color="red" style={{ marginLeft: 6 }}>Hết hạn</Tag>}</span> },
        { title: 'Ngày nhập', dataIndex: 'received_at', render: fdate },
        { title: 'Serial', dataIndex: 'serials', m: 'more', width: 200, render: (v: string[]) => v.length > 0 && <span className="small" title={v.join(', ')}>{v.slice(0, 5).join(', ')}{v.length > 5 && ` … (${v.length})`}</span> },
        { title: 'Đang giữ', dataIndex: 'booked', align: 'right', m: undefined, render: (v) => (v ? q4(v) : '') },
        { title: 'Tồn', dataIndex: 'total', align: 'right', m: 'right', render: (v, l) => <b>{q4(v, l.unit)}</b> },
      ]} />
  )
}
