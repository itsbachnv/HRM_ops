import { Alert, App, Button, Input, Segmented, Select, Spin, Tag } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep, Swap } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { Sheet } from '../../../components/Sheet'
import { fdate, fdatetime, money, num } from '../../../utils/format'
import { LotTable } from './LotTable'
import { PlaceDetail } from './Places'
import { ScanBar } from './Scan'
import { childrenOf, docCode, docPath, has, isExpired, ITEM_KIND, q4, useLots, useSites, useTree } from './wh'
import { useSubs } from '../../../app/history'

type Row = { id: number; code: string; name: string; unit: string; kind: string; category: string | null; min_stock: number | null; max_stock: number | null; total: number; booked: number; available: number; value: number; lots: number; places: string; expiry_date: string | null }
type Move = { id: number; at: string; kind: string; qty: number; unit_code: string; site: string; lot_no: string; doc_id: number | null; count_id: number | null; doc_code: string | null; partner: string | null; user: string; balance: number; unit: string }
const low = (r: Row) => !!r.min_stock && r.total < r.min_stock

/** 1711 Tồn kho. `?u=<id>` là mã QR dán ở vị trí: mở thẳng vị trí đó. */
export function StockPage() {
  const { can } = useAuth()
  const { message } = App.useApp()
  const mobile = useMobile()
  const nav = useNavigate()
  const [sp] = useSearchParams(), steps = useSubs()
  const [view, setView] = useState('item')
  const [site, setSite] = useState<number | undefined>()
  const [kw, setKw] = useState('')
  const [f, setF] = useState('')
  const [item, setItem] = useState<Pick<Row, 'id' | 'code' | 'name' | 'unit'> | null>(null)
  const sites = useSites().data ?? []
  const q = useQuery({ queryKey: ['wh', 'stock', site], queryFn: () => api.get<Row[]>('/wh/stock' + qs({ site_id: site })) })
  const [find, setFind] = useState('')
  useEffect(() => { const t = setTimeout(() => setFind(kw.trim()), 250); return () => clearTimeout(t) }, [kw])
  const lots = useLots({ site_id: site, kw: find, expiry: f === 'low' ? '' : f }, view === 'lot')
  const rows = (q.data ?? []).filter((r) => (!kw || has(kw, r.code, r.name, r.category, r.places)) && (f !== 'low' || low(r)) && (f !== 'expired' || isExpired(r.expiry_date)))
  const u = Number(sp.get('u')) || 0
  const setU = (id: number | null) => (id ? steps.open({ u: String(id) }, { replace: !!u }) : steps.close())
  const scan = async (code: string) => {
    const r = await api.get<{ kind: string; data: any }>('/wh/scan' + qs({ code, site_id: site }))
    if (r.kind === 'unit') { setU(r.data.id); return `Vị trí ${r.data.code}` }
    if (r.kind === 'doc') { nav(docPath(r.data)); return `Phiếu ${r.data.code}` }
    const d = r.kind === 'lots' ? r.data[0] : r.data
    setItem({ id: d.item_id, code: d.code, name: d.name, unit: d.unit })
    return `${d.code} · ${d.name}`
  }
  const sum = (k: 'value') => (q.data ?? []).reduce((a, r) => a + r[k], 0)
  return (
    <div>
      <PageHeader code="1711" title="Tồn kho" desc="Hàng đang có ở các kho: theo mặt hàng, theo lô và theo vị trí. Quét mã bất kỳ để tra nhanh." actions={<>
        <Select allowClear placeholder="Tất cả kho" value={site} onChange={setSite} style={{ width: mobile ? '100%' : 200 }} options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        {can('1711', 'X') && <Button icon={<DownloadOutlined />} onClick={() => download('/wh/stock' + qs({ site_id: site, format: 'xlsx' })).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
      </>} />
      <ScanBar once onScan={scan} placeholder="Quét hàng, lô, serial, vị trí, phiếu" />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ margin: '10px 0' }} />}
      <div className="grid-stats" style={{ margin: '12px 0' }}>
        <div className="stat"><div className="l">Mặt hàng đang có</div><div className="v">{num((q.data ?? []).filter((r) => r.total > 0).length, 0)}</div></div>
        <div className="stat"><div className="l">Giá trị tồn</div><div className="v">{money(sum('value'))}</div></div>
        <div className="stat"><div className="l">Dưới tồn tối thiểu</div><div className="v">{num((q.data ?? []).filter(low).length, 0)}</div></div>
        <div className="stat"><div className="l">Có hàng hết hạn</div><div className="v">{num((q.data ?? []).filter((r) => isExpired(r.expiry_date)).length, 0)}</div></div>
      </div>
      <Segmented block value={view} onChange={(v) => { setView(String(v)); setF('') }} style={{ marginBottom: 10 }} options={[{ value: 'item', label: 'Theo mặt hàng' }, { value: 'lot', label: 'Theo lô và vị trí' }]} />
      <Input.Search allowClear placeholder={view === 'item' ? 'Tìm mã, tên, nhóm hàng' : 'Tìm hàng, lô, serial, vị trí'} value={kw} onChange={(e) => setKw(e.target.value)} style={{ marginBottom: 8 }} />
      <div className="chips">{(view === 'item' ? [['', 'Tất cả'], ['low', 'Dưới tối thiểu'], ['expired', 'Có hàng hết hạn']] : [['', 'Tất cả'], ['expired', 'Hết hạn'], ['soon', 'Hết hạn trong 30 ngày']]).map(([k, t]) => <button key={k} className={'chip' + (f === k ? ' on' : '')} onClick={() => setF(k)}>{t}</button>)}</div>
      <Swap k={view} i={view === 'item' ? 0 : 1}><div className="card">
        {view === 'lot' ? <LotTable lots={lots.data ?? []} loading={lots.isFetching} showSite onRow={(l) => setU(l.unit_id)} /> : (
          <DataTable<Row> rowKey="id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 50, showSizeChanger: false }} onRow={(r) => ({ onClick: () => setItem(r), style: { cursor: 'pointer' } })} columns={[
            { title: 'Mã hàng', dataIndex: 'code', m: 'sub', render: (v) => <b>{v}</b> },
            { title: 'Tên hàng', dataIndex: 'name', m: 'title', render: (v, r) => <>{v}{low(r) && <Tag color="red" style={{ marginLeft: 6 }}>Dưới tối thiểu</Tag>}</> },
            { title: 'Loại', dataIndex: 'kind', m: 'sub', render: (v) => ITEM_KIND[v] },
            { title: 'Vị trí', dataIndex: 'places', m: 'wide', ellipsis: true },
            { title: 'Hạn gần nhất', dataIndex: 'expiry_date', render: (v) => v && <span style={{ color: isExpired(v) ? 'var(--bad)' : undefined }}>{fdate(v)}</span> },
            { title: 'Đang giữ', dataIndex: 'booked', align: 'right', m: undefined, render: (v) => (v ? q4(v) : '') },
            { title: 'Dùng được', dataIndex: 'available', align: 'right', m: undefined, render: (v) => q4(v) },
            { title: 'Giá trị', dataIndex: 'value', align: 'right', m: 'more', render: (v) => (v ? money(v) : '') },
            { title: 'Tồn', dataIndex: 'total', align: 'right', m: 'right', render: (v, r) => <b>{q4(v, r.unit)}</b> },
          ]} />
        )}
      </div></Swap>
      <Keep>{item && <ItemStock key={item.id} item={item} site={site} onClose={() => setItem(null)} />}</Keep>
      <Keep>{u > 0 && <PlaceSheet id={u} onPick={setU} onClose={() => setU(null)} />}</Keep>
    </div>
  )
}

function ItemStock({ item, site, onClose }: { item: Pick<Row, 'id' | 'code' | 'name' | 'unit'>; site?: number; onClose: () => void }) {
  const nav = useNavigate()
  const { can } = useAuth()
  const [tab, setTab] = useState('lots')
  const lots = useLots({ item_id: item.id, site_id: site })
  const mv = useQuery({ queryKey: ['wh', 'moves', item.id, site], enabled: tab === 'moves', queryFn: () => api.get<Move[]>('/wh/moves' + qs({ item_id: item.id, site_id: site })) })
  const goDoc = (m: Move) => { const id = m.doc_id ?? m.count_id; if (id && can(docCode(m.kind))) nav(docPath({ id, kind: m.kind })) }
  return (
    <Sheet wide title={`${item.code} · ${item.name}`} onClose={onClose}>
      <Segmented block value={tab} onChange={(v) => setTab(String(v))} options={[{ value: 'lots', label: 'Đang ở đâu' }, { value: 'moves', label: 'Lịch sử nhập xuất' }]} style={{ marginBottom: 12 }} />
      <Swap k={tab} i={tab === 'lots' ? 0 : 1}>{tab === 'lots' ? <LotTable lots={lots.data ?? []} loading={lots.isFetching} showSite /> : (
        <DataTable<Move> rowKey="id" size="small" loading={mv.isFetching} dataSource={mv.data ?? []} pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} onRow={(m) => ({ onClick: () => goDoc(m) })} columns={[
          { title: 'Lúc', dataIndex: 'at', m: 'sub', render: fdatetime },
          { title: 'Phiếu', dataIndex: 'doc_code', m: 'title', render: (v, m) => <><b>{v}</b>{(m.partner || m.kind === 'COUNT') && <span className="muted"> {m.partner || 'Kiểm kê'}</span>}</> },
          { title: 'Vị trí', dataIndex: 'unit_code', m: 'sub', render: (v, m) => [v, m.lot_no && `lô ${m.lot_no}`].filter(Boolean).join(' · ') },
          { title: 'Số lượng', dataIndex: 'qty', align: 'right', m: 'right', render: (v) => <b style={{ color: v < 0 ? 'var(--bad)' : 'var(--ok)' }}>{v > 0 ? '+' : ''}{q4(v)}</b> },
          { title: 'Tồn sau', dataIndex: 'balance', align: 'right', m: undefined, render: (v) => q4(v) },
        ]} />
      )}</Swap>
    </Sheet>
  )
}

function PlaceSheet({ id, onPick, onClose }: { id: number; onPick: (id: number) => void; onClose: () => void }) {
  const at = useQuery({ queryKey: ['wh', 'unit', id], queryFn: () => api.get<{ data: { site_id: number; site: string } }>('/wh/scan' + qs({ code: `HRMWH:U:${id}` })), placeholderData: (p) => p })
  const tq = useTree(at.data?.data.site_id)
  const units = tq.data ?? []
  const u = units.find((x) => x.id === id)
  return (
    <Sheet wide title={at.data ? `Kho ${at.data.data.site}` : 'Vị trí'} onClose={onClose}>
      {at.error ? <Alert type="error" showIcon message="Không tìm thấy vị trí này. Tem có thể đã cũ." /> : !u ? <Spin style={{ display: 'block', margin: 40 }} />
        : <PlaceDetail key={u.id} unit={u} units={units} kids={childrenOf(units).get(u.id) ?? []} onPick={(x) => onPick(x.id)} />}
    </Sheet>
  )
}
