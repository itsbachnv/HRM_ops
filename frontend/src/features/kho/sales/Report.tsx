import { Alert, App, Button, DatePicker, Select } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Swap } from '../../../app/motion'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { fdate, fdatetime, iso, money } from '../../../utils/format'
import { RangeChips, RANGES } from './Orders'
import { METHOD, q3, useShops } from './sell'

type Part = { name: string; rev: number; bills: number }
type R = {
  total: { rev: number; bills: number; returned: number; cost: number; no_cost: number; stock_lines: number; quick: number }
  products: (Part & { code: string; category: string; unit: string; qty: number })[]; days: { d: string; rev: number; bills: number }[]; shops: Part[]; staff: Part[]; pays: { method: string; amount: number }[]
  shifts: { id: number; name: string; shop: string; opened_at: string; closed_at: string | null; open_cash: number; expect_cash: number | null; count_cash: number | null; note: string }[]
}
const TABS = [['products', 'Mặt hàng'], ['days', 'Theo ngày'], ['staff', 'Người bán'], ['shops', 'Điểm bán'], ['shifts', 'Ca bán']] as const

/** 2008 Báo cáo bán hàng: gộp đơn sỉ đã giao và hóa đơn quầy, đã trừ hàng trả. */
export function ReportPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [range, setRange] = useState(RANGES[2][1])
  const [shop, setShop] = useState<number>()
  const [tab, setTab] = useState<string>('products')
  const p = { from: iso(range[0]), to: iso(range[1]), shop_id: shop }
  const q = useQuery({ queryKey: ['sl', 'report', p], queryFn: () => api.get<R>('/sales/report' + qs(p)) })
  const shops = useShops().data?.shops ?? [], d = q.data, t = d?.total
  const part = (rows?: Part[], label = 'Tên') => <DataTable<Part> rowKey="name" loading={q.isFetching} dataSource={rows ?? []} pagination={false} columns={[{ title: label, dataIndex: 'name', m: 'title' }, { title: 'Số đơn', dataIndex: 'bills', align: 'right', m: 'sub', mRender: (v) => `${v} đơn` }, { title: 'Doanh thu', dataIndex: 'rev', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> }]} />
  return (
    <div>
      <PageHeader code="2008" title="Báo cáo bán hàng" desc="Doanh thu tính khi giao hàng (đơn bán) hoặc khi thu tiền (quầy), gồm VAT, đã trừ giảm giá và hàng trả." actions={<><DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as any)} format="DD/MM/YYYY" allowClear={false} inputReadOnly />{shops.length > 1 && <Select allowClear placeholder="Mọi điểm bán" value={shop} onChange={setShop} options={shops.map((s) => ({ value: s.id, label: s.name }))} style={{ minWidth: 160 }} />}</>} />
      <RangeChips value={range} onChange={setRange} />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="grid-stats" style={{ marginBottom: 12 }}>
        <div className="stat"><div className="l">Doanh thu</div><div className="v">{money(t?.rev)}</div></div><div className="stat"><div className="l">Số đơn, hóa đơn</div><div className="v">{t?.bills}</div></div>
        <div className="stat"><div className="l">Khách trả lại</div><div className="v">{money(t?.returned)}</div></div>{!!t?.stock_lines && <div className="stat"><div className="l">Giá vốn hàng đã xuất</div><div className="v">{money(t.cost)}</div></div>}
        {d?.pays.map((x) => <div key={x.method} className="stat"><div className="l">Đã thu, {METHOD[x.method].toLowerCase()}</div><div className="v">{money(x.amount)}</div></div>)}</div>
      {!!t?.no_cost && <p className="small muted">Giá vốn còn thiếu {t.no_cost}/{t.stock_lines} dòng xuất kho vì phiếu nhập không ghi đơn giá, nên chưa tính lãi được chính xác.</p>}
      {!!t?.quick && <p className="small muted">Chưa gồm {money(t.quick)} đ của phiếu xuất bán lập ở màn 2001.</p>}
      <div className="chips">{TABS.map(([k, t]) => <button key={k} className={'chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{t}</button>)}</div>
      <Swap k={tab} i={TABS.findIndex((x) => x[0] === tab)}><div className="card">
        {tab === 'products' ? <DataTable rowKey={(r: any) => r.code + r.name} loading={q.isFetching} dataSource={d?.products ?? []} pagination={{ pageSize: 50, showSizeChanger: false }} columns={[{ title: 'Mã', dataIndex: 'code', m: 'sub' }, { title: 'Mặt hàng', dataIndex: 'name', m: 'title' }, { title: 'Nhóm', dataIndex: 'category', m: 'more' }, { title: 'Số lượng', align: 'right', m: 'sub', render: (_, r) => `${q3(r.qty)} ${r.unit}` }, { title: 'Số đơn', dataIndex: 'bills', align: 'right', m: 'more' }, { title: 'Doanh thu', dataIndex: 'rev', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> }]} />
          : tab === 'days' ? <DataTable rowKey="d" loading={q.isFetching} dataSource={(d?.days ?? []).filter((x) => x.bills).reverse()} pagination={false} columns={[{ title: 'Ngày', dataIndex: 'd', m: 'title', render: fdate }, { title: 'Số đơn', dataIndex: 'bills', align: 'right', m: 'sub', mRender: (v) => `${v} đơn` }, { title: 'Doanh thu', dataIndex: 'rev', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> }]} />
            : tab === 'staff' ? part(d?.staff, 'Người bán') : tab === 'shops' ? part(d?.shops, 'Điểm bán')
              : <DataTable rowKey="id" loading={q.isFetching} dataSource={d?.shifts ?? []} pagination={{ pageSize: 30, showSizeChanger: false }} columns={[{ title: 'Thu ngân', dataIndex: 'name', m: 'title' }, { title: 'Điểm bán', dataIndex: 'shop', m: 'sub' }, { title: 'Mở ca', dataIndex: 'opened_at', render: fdatetime }, { title: 'Đóng ca', dataIndex: 'closed_at', render: (v) => (v ? fdatetime(v) : 'Đang bán') }, { title: 'Két phải có', dataIndex: 'expect_cash', align: 'right', render: money }, { title: 'Đếm được', dataIndex: 'count_cash', align: 'right', render: money },
                { title: 'Lệch', align: 'right', m: 'right', render: (_, r) => (r.closed_at ? <b style={{ color: r.count_cash !== r.expect_cash ? 'var(--bad)' : 'var(--ok)' }}>{money((r.count_cash ?? 0) - (r.expect_cash ?? 0))}</b> : '') }, { title: 'Ghi chú', dataIndex: 'note', m: 'wide' }]} />}
      </div></Swap>
      {can('2008', 'X') && !!d?.products.length && <Button block size="large" icon={<DownloadOutlined />} style={{ marginTop: 12 }} onClick={() => download('/sales/report' + qs({ ...p, format: 'xlsx' })).catch((e) => { message.error(e.message) })}>Xuất Excel theo mặt hàng</Button>}
    </div>
  )
}
