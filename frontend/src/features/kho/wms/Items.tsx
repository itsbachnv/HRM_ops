import { Alert, App, AutoComplete, Button, Input, Popconfirm, Segmented, Select, Switch, Tag } from 'antd'
import { DeleteOutlined, PlusOutlined, PrinterOutlined, UploadOutlined } from '@ant-design/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { PhotoInput, Thumb } from '../../../components/Photo'
import { Sheet } from '../../../components/Sheet'
import { Tiles, useView, ViewSwitch } from '../../../components/Tiles'
import { ImportSheet } from './Excel'
import { ItemDetail, itemLabel, itemTag } from './ItemDetail'
import { LabelSheet } from './Print'
import { has, isLot, isSerial, ITEM_KIND, optionsOf, POLICY, q4, TRACKING, useConfig, useItems, type Item } from './wh'
import { useSubs } from '../../../app/history'

/** 1718 Mặt hàng kho. */
export function WhItemsPage() {
  const { can } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const q = useItems()
  const [kw, setKw] = useState('')
  const [kind, setKind] = useState('')
  const [form, setForm] = useState<{ item: Item | null } | null>(null)
  const [excel, setExcel] = useState(false)
  const [print, setPrint] = useState(false)
  const [keys, setKeys] = useState<number[]>([])
  const [view, setView] = useView('1718')
  const [sp] = useSearchParams(), steps = useSubs()
  const id = Number(sp.get('id')) || 0, open = (n: number) => { steps.open({ id: String(n) }, { replace: !!id }); window.scrollTo(0, 0) }
  const rows = useMemo(() => (q.data ?? []).filter((i) => (!kind || (kind === 'LOW' ? i.is_active && !!i.min_stock && i.total < i.min_stock : i.kind === kind)) && (!kw || has(kw, i.code, i.name, i.barcode, i.category, i.prod_name))), [q.data, kind, kw])
  const picked = (q.data ?? []).filter((i) => keys.includes(i.id))
  if (id) return <ItemDetail key={id} id={id} onOpen={open} onBack={() => steps.close()} />
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code="1718" title="Mặt hàng kho" desc="Danh mục hàng cất trong kho: cách theo dõi lô hoặc serial, thứ tự xuất và quy cách để tính chỗ cất." actions={<>
        <Input.Search allowClear placeholder="Tìm mã, tên, mã vạch" value={kw} onChange={(e) => setKw(e.target.value)} style={{ width: mobile ? 'calc(100% - 92px)' : 240 }} />
        <ViewSwitch value={view} onChange={setView} />
        {keys.length > 0 && <Button icon={<PrinterOutlined />} onClick={() => setPrint(true)}>In tem ({keys.length})</Button>}
        {can('1718', 'A') && can('1718', 'E') && <Button icon={<UploadOutlined />} onClick={() => setExcel(true)}>Nhập Excel</Button>}
        {!mobile && can('1718', 'A') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ item: null })}>Thêm mặt hàng</Button>}
      </>} />
      <div className="chips">{[['', 'Tất cả'], ...Object.entries(ITEM_KIND), ['LOW', 'Dưới tối thiểu']].map(([k, t]) => <button key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{t}</button>)}</div>
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      {view === 'grid' ? <Tiles rows={rows.map((i) => ({ id: i.id, pic: i.pic, name: i.name, sub: [i.code, ITEM_KIND[i.kind], i.category].filter(Boolean).join(' · '), main: <><b>{q4(i.total)}</b> {i.unit}</>, tag: itemTag(i) }))} loading={q.isFetching} onOpen={open} keys={keys} setKeys={setKeys} /> : <div className="card">
        <DataTable<Item> rowKey="id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 50, showSizeChanger: false }} rowSelection={{ selectedRowKeys: keys, onChange: (k) => setKeys(k as number[]) }}
          onRow={(r) => ({ onClick: () => open(r.id), style: { cursor: 'pointer' } })} columns={[
            { title: 'Mã hàng', dataIndex: 'code', m: 'sub', render: (v) => <b>{v}</b> },
            { title: 'Tên hàng', dataIndex: 'name', m: 'title', render: (v, r) => <span className="ph-n"><Thumb id={r.pic} /><span>{v}{!r.is_active && <Tag style={{ marginLeft: 6 }}>Ngừng dùng</Tag>}</span></span> },
            { title: 'Loại', dataIndex: 'kind', m: 'sub', render: (v) => ITEM_KIND[v] },
            { title: 'Nhóm', dataIndex: 'category' },
            { title: 'Theo dõi', dataIndex: 'tracking', render: (v) => (v === 'NONE' ? '' : TRACKING[v]) },
            { title: 'Cách xuất', dataIndex: 'policy' },
            { title: 'Tồn tối thiểu', dataIndex: 'min_stock', align: 'right', m: 'more', render: (v) => q4(v) },
            { title: 'Tồn', dataIndex: 'total', align: 'right', m: 'right', render: (v, r) => <b style={{ color: r.min_stock && v < r.min_stock ? 'var(--bad)' : undefined }}>{q4(v, r.unit)}</b> },
          ]} />
      </div>}
      {mobile && can('1718', 'A') && <Dock><button className="m-fab" aria-label="Thêm mặt hàng" onClick={() => setForm({ item: null })}><PlusOutlined /></button></Dock>}
      <Keep>{form && <ItemForm item={form.item} onClose={() => setForm(null)} />}</Keep>
      <Keep>{print && <LabelSheet title="In tem mặt hàng" onClose={() => setPrint(false)} labels={picked.map(itemLabel)} />}</Keep>
      <Keep>{excel && <ImportSheet<{ added: number; updated: number; errors: any[] }> title="Nhập mặt hàng từ Excel" path="/wh/items/import" sample="/wh/items/template" onClose={() => { setExcel(false); qc.invalidateQueries({ queryKey: ['wh'] }) }}
        done={(r) => `Đã thêm ${r.added}, cập nhật ${r.updated} mặt hàng`} note="Mã hàng đã có thì được cập nhật. Cột nào không có trong file thì giữ nguyên." />}</Keep>
    </div>
  )
}

const num_ = ['min_stock', 'max_stock', 'volume', 'weight', 'per_carton', 'per_pallet', 'length', 'width', 'height', 'per_lot'] as const
const NEW: Partial<Item> = { code: '', name: '', kind: 'RAW', category: '', unit: '', barcode: '', tracking: 'NONE', policy: 'FIFO', code_source: '', note: '', is_active: true }

/** Thêm, sửa mặt hàng; `code` để thêm nhanh từ mã vừa quét. */
export function ItemForm({ item, start, onClose, onSaved, onDeleted }: { onDeleted?: () => void; item: Item | null; start?: Partial<Item>; onClose: () => void; onSaved?: (id: number) => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const cfg = useConfig().data
  const [v, setV] = useState<Partial<Item>>(item ?? { ...NEW, ...start })
  const [busy, setBusy] = useState(false)
  const up = (p: Partial<Item>) => setV((x) => ({ ...x, ...p }))
  const ro = !can('1718', item ? 'E' : 'A')
  const miss = item && !v.code?.trim() ? 'Nhập mã hàng' : !v.name?.trim() ? 'Nhập tên hàng' : ''
  const done = () => { qc.invalidateQueries({ queryKey: ['sl'] }); return qc.invalidateQueries({ queryKey: ['wh'] }) }
  const save = useMutation({
    mutationFn: () => { const b = { ...v, category: v.category ?? '', barcode: v.barcode ?? '', note: v.note ?? '', code_source: v.code_source ?? '', photo_id: v.photo_id ?? 0 }; return item ? api.put(`/wh/items/${item.id}`, b) : api.post('/wh/items', b) },
    onSuccess: (r: any) => { message.success('Đã lưu mặt hàng'); done(); onSaved?.(r.id); onClose() },
    onError: (e: any) => { message.error(e.message) },
  })
  const del = useMutation({ mutationFn: () => api.del(`/wh/items/${item!.id}`), onSuccess: () => { message.success('Đã xóa mặt hàng'); done(); onClose(); onDeleted?.() }, onError: (e: any) => { message.error(e.message) } })
  const N = (k: (typeof num_)[number], label: string, unit?: string) => <label className="tv-l">{label}<NumInput size="large" min={0} disabled={ro} value={v[k] ?? null} onChange={(x) => up({ [k]: x })} addonAfter={unit} style={{ width: '100%' }} data-testid={`wh-${k}`} /></label>
  const perPlace = (v.per_carton || 1) * (v.per_pallet ?? 0)
  return (
    <Sheet title={item ? item.code : 'Thêm mặt hàng'} onClose={onClose} footer={ro ? undefined : <>
      {item && can('1718', 'D') ? <Popconfirm title="Xóa mặt hàng này?" description="Hàng đã có phiếu thì không xóa được, hãy tắt “Đang dùng”." onConfirm={() => del.mutate()} okText="Xóa" cancelText="Không"><Button danger icon={<DeleteOutlined />} style={{ flex: '0 0 56px' }} aria-label="Xóa mặt hàng" loading={del.isPending} /></Popconfirm> : <Button onClick={onClose} style={{ flex: '0 0 84px' }}>Hủy</Button>}
      <Button type="primary" disabled={!!miss || busy} loading={save.isPending} onClick={() => save.mutate()} data-testid="wh-item-save">{miss || 'Lưu mặt hàng'}</Button></>}>
      <PhotoInput value={v.photo_id ?? null} shared={item && !item.photo_id ? item.pic : null} disabled={ro} onBusy={setBusy} onChange={(photo_id) => up({ photo_id })} />
      <div className="sl-2">
        <label className="tv-l">Mã hàng<Input size="large" disabled={ro} maxLength={50} value={v.code} onChange={(e) => up({ code: e.target.value })} placeholder={item ? '' : 'Để trống thì tự đặt mã'} data-testid="wh-item-code" /></label>
        <label className="tv-l">Đơn vị<AutoComplete size="large" disabled={ro} style={{ width: '100%' }} value={v.unit} onChange={(x) => up({ unit: x ?? '' })} options={(cfg?.lists.units ?? []).map((x) => ({ value: x }))} filterOption placeholder="cái, kg, tấm" /></label>
      </div>
      <label className="tv-l">Tên hàng<Input size="large" disabled={ro} maxLength={250} value={v.name} onChange={(e) => up({ name: e.target.value })} data-testid="wh-item-name" /></label>
      <div className="sl-2">
        <label className="tv-l">Loại hàng<Select size="large" disabled={ro} style={{ width: '100%' }} value={v.kind} onChange={(x) => up({ kind: x })} options={optionsOf(ITEM_KIND)} /></label>
        <label className="tv-l">Nhóm<AutoComplete size="large" disabled={ro} style={{ width: '100%' }} value={v.category ?? ''} onChange={(x) => up({ category: x ?? '' })} options={(cfg?.lists.categories ?? []).map((x) => ({ value: x }))} filterOption /></label>
      </div>
      <label className="tv-l">Mã vạch trên bao bì<Input size="large" disabled={ro} maxLength={50} value={v.barcode ?? ''} onChange={(e) => up({ barcode: e.target.value })} placeholder="Để trống nếu không có" /></label>
      <div className="sl-box">
        <label className="tv-l">Theo dõi<Select size="large" disabled={ro} style={{ width: '100%' }} value={v.tracking} onChange={(x) => up({ tracking: x })} options={optionsOf(TRACKING)} data-testid="wh-tracking" /></label>
        {v.tracking !== 'NONE' && <div className="tv-l">Số {isSerial(v.tracking!) && !isLot(v.tracking!) ? 'serial' : 'lô'} lấy từ đâu<Segmented block disabled={ro} style={{ marginTop: 4 }} value={v.code_source ?? ''} onChange={(x) => up({ code_source: x as string })} options={[{ value: '', label: `Theo cài đặt (${cfg?.source === 'INTERNAL' ? 'tự sinh' : 'nhà CC'})` }, { value: 'SUPPLIER', label: 'Nhà CC' }, { value: 'INTERNAL', label: 'Tự sinh' }]} /></div>}
        <label className="tv-l">Thứ tự xuất<Select size="large" disabled={ro} style={{ width: '100%' }} value={v.policy} onChange={(x) => up({ policy: x })} options={optionsOf(POLICY)} /></label>
      </div>
      <div className="sl-2">{N('min_stock', 'Tồn tối thiểu', v.unit || undefined)}{N('max_stock', 'Tồn tối đa', v.unit || undefined)}</div>
      <div className="sl-box">
        <b>Quy cách để tính chỗ cất</b>
        <div className="sl-2" style={{ marginTop: 8 }}>
          {N('per_carton', 'Số lượng một thùng')}{N('per_pallet', 'Số thùng một chỗ')}{N('weight', 'Nặng một đơn vị', 'kg')}{N('volume', 'Thể tích một đơn vị', 'm³')}
        </div>
        <div className="wh-3">{N('length', 'Dài', 'm')}{N('width', 'Rộng', 'm')}{N('height', 'Cao', 'm')}</div>
        <div className="small muted">{perPlace > 0 ? <>Một chỗ (pallet) chứa tối đa <b>{q4(perPlace, v.unit)}</b>.</> : 'Chưa khai thì hàng vẫn nhập được, nhưng không kiểm tra được ô có đủ chỗ hay không.'}</div>
      </div>
      <label className="tv-l">Ghi chú<Input.TextArea disabled={ro} autoSize={{ minRows: 2 }} maxLength={500} value={v.note ?? ''} onChange={(e) => up({ note: e.target.value })} /></label>
      {item && <label className="wh-sw"><Switch disabled={ro} checked={v.is_active} onChange={(x) => up({ is_active: x })} /> Đang dùng</label>}
    </Sheet>
  )
}
