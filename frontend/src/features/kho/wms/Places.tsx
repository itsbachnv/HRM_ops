import { Alert, App, Button, Empty, Input, Popconfirm, Select, Spin, Switch, Tag, Tree } from 'antd'
import { CopyOutlined, DeleteOutlined, EditOutlined, EnvironmentOutlined, PlusOutlined, PrinterOutlined } from '@ant-design/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { Sheet } from '../../../components/Sheet'
import { num, unaccent } from '../../../utils/format'
import { LotTable } from './LotTable'
import { FloorMap, uKey } from './FloorMap'
import { arrange } from './map'
import { PlaceLabels } from './Print'
import { childrenOf, Fill, ITEM_KIND, optionsOf, pathOf, RACK_KIND, RackFace, searchLabel, useConfig, useDrawing, useLots, useSites, useTree, type Site, type Unit } from './wh'

const natural = (a: Unit, b: Unit) => a.code.localeCompare(b.code, 'vi', { numeric: true })

/** 1717 Kho và vị trí: cây khu – kệ – ô, mặt kệ, sức chứa, tem QR. */
export function WhPlacesPage() {
  const { can } = useAuth()
  const { message } = App.useApp()
  const mobile = useMobile()
  const qc = useQueryClient()
  const sites = useSites()
  const [siteId, setSite] = useState<number | null>(null)
  const site = sites.data?.find((s) => s.id === siteId) ?? sites.data?.[0]
  const tq = useTree(site?.id)
  const units = useMemo(() => [...(tq.data ?? [])].sort(natural), [tq.data])
  const kids = useMemo(() => childrenOf(units), [units])
  const root = units.find((u) => u.kind === 'ROOT')
  const [sel, setSel] = useState<number | null>(null)
  const cur = units.find((u) => u.id === sel) ?? (mobile ? undefined : root)
  const [form, setForm] = useState<{ unit?: Unit; parent: Unit; rack: boolean } | null>(null)
  const [siteForm, setSiteForm] = useState<{ site: Site | null } | null>(null)
  const [print, setPrint] = useState<Unit | null>(null)
  const [open, setOpen] = useState<number[]>([])
  useEffect(() => { setSel(null); setOpen(root ? [root.id] : []) }, [root?.id])
  const done = () => qc.invalidateQueries({ queryKey: ['wh'] })
  const act = useMutation({ mutationFn: (f: () => Promise<any>) => f(), onSuccess: done, onError: (e: any) => { message.error(e.message) } })
  const node = (u: Unit): any => ({ key: u.id, title: <span className={'wh-node' + (u.open ? '' : ' off')}><b>{u.code}</b>{u.name !== u.code && <span className="muted"> {u.name}</span>}<Fill u={u} /></span>, children: u.kind === 'RACK' ? [] : (kids.get(u.id) ?? []).map(node) })
  const add = can('1717', 'A')
  const detail = cur && (
    <PlaceDetail key={cur.id} unit={cur} units={units} kids={kids.get(cur.id) ?? []} onPick={(u) => setSel(u.id)} actions={<>
      {add && cur.kind !== 'CELL' && cur.kind !== 'RACK' && <><Button icon={<PlusOutlined />} onClick={() => setForm({ parent: cur, rack: false })} data-testid="wh-add-area">Thêm khu</Button><Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ parent: cur, rack: true })} data-testid="wh-add-rack">Thêm kệ</Button></>}
      {can('1717', 'E') && cur.kind !== 'ROOT' && <Button icon={<EditOutlined />} onClick={() => setForm({ unit: cur, parent: units.find((u) => u.id === cur.parent_id)!, rack: cur.kind === 'RACK' })}>Sửa</Button>}
      {can('1717', 'E') && cur.kind === 'ROOT' && site && <Button icon={<EditOutlined />} onClick={() => setSiteForm({ site })}>Sửa kho</Button>}
      {add && cur.kind === 'RACK' && <Button icon={<CopyOutlined />} loading={act.isPending} onClick={() => act.mutate(() => api.post<{ id: number; code: string }>(`/wh/units/${cur.id}/copy`).then((r) => { message.success(`Đã tạo kệ ${r.code}`); setSel(r.id) }))}>Nhân đôi</Button>}
      <Button icon={<PrinterOutlined />} onClick={() => setPrint(cur)}>In tem</Button>
      {can('1717', 'D') && (cur.kind === 'AREA' || cur.kind === 'RACK') && <Popconfirm title={`Xóa ${cur.code}?`} okText="Xóa" cancelText="Không" onConfirm={() => act.mutate(() => api.del(`/wh/units/${cur.id}`).then(() => { message.success(`Đã xóa ${cur.code}`); setSel(null) }))}><Button danger icon={<DeleteOutlined />}>Xóa</Button></Popconfirm>}
    </>} />
  )
  return (
    <div>
      <PageHeader code="1717" title="Kho và vị trí" desc="Mỗi kho chia thành khu, kệ và ô. Tem QR dán ở từng vị trí để quét khi nhập, xuất, chuyển hàng." actions={add && <Button type={sites.data?.length ? 'default' : 'primary'} icon={<PlusOutlined />} onClick={() => setSiteForm({ site: null })} data-testid="wh-add-site">Thêm kho</Button>} />
      {(sites.error || tq.error) && <Alert type="error" showIcon message={((sites.error || tq.error) as any).message} style={{ marginBottom: 10 }} />}
      <div className="chips">{(sites.data ?? []).map((s) => <button key={s.id} className={'chip' + (s.id === site?.id ? ' on' : '')} onClick={() => setSite(s.id)}>{s.code} · {s.name}{!s.is_active && ' (ngừng)'}</button>)}</div>
      {!sites.isLoading && !sites.data?.length ? <div className="card pad"><Empty description={add ? 'Chưa có kho nào. Bấm “Thêm kho” để bắt đầu.' : 'Chưa có kho nào.'} /></div> : (
        <Spin spinning={tq.isLoading}>
          <div className="wh-split">
            <div className="card pad">{root && <Tree blockNode showLine={{ showLeafIcon: false }} treeData={[node(root)]} selectedKeys={cur ? [cur.kind === 'CELL' ? cur.parent_id! : cur.id] : []} expandedKeys={open} onExpand={(k) => setOpen(k as number[])}
              onSelect={(_, e) => setSel(Number(e.node.key))} virtual={false} data-testid="wh-tree" />}</div>
            {!mobile && <div className="card pad">{detail}</div>}
          </div>
        </Spin>
      )}
      <Keep>{mobile && cur && <Sheet title={cur.code} onClose={() => setSel(null)}>{detail}</Sheet>}</Keep>
      <Keep>{form && <UnitForm {...form} onClose={() => setForm(null)} onSaved={(id) => { done(); setSel(id); setOpen((o) => [...o, form.parent.id]) }} />}</Keep>
      <Keep>{siteForm && <SiteForm site={siteForm.site} onClose={() => setSiteForm(null)} onSaved={(id) => { done(); setSite(id) }} />}</Keep>
      <Keep>{print && <PlaceLabels units={units} from={print} onClose={() => setPrint(null)} />}</Keep>
    </div>
  )
}

export function PlaceDetail({ unit: u, units, kids, onPick, actions }: { unit: Unit; units: Unit[]; kids: Unit[]; onPick: (u: Unit) => void; actions?: React.ReactNode }) {
  const lots = useLots({ unit_id: u.id })
  const rack = u.kind === 'RACK' ? u : u.kind === 'CELL' ? units.find((x) => x.id === u.parent_id) : null
  const cells = rack ? units.filter((x) => x.parent_id === rack.id && x.kind === 'CELL') : []
  const facts: [string, string | null][] = [
    ['Sức chứa', u.room > 0 ? `${num(u.m3, 2)} / ${num(u.room, 2)} m³` : null], ['Tải trọng', u.max_kg ? `${num(u.kg, 1)} / ${num(u.max_kg, 1)} kg` : u.kg ? `${num(u.kg, 1)} kg đang chứa` : null],
    ['Kích thước', u.length || u.width || u.height ? [u.length, u.width, u.height].map((x) => (x ? num(x, 2) : '?')).join(' × ') + ' m' : null],
    ['Kệ', u.kind === 'RACK' ? `${RACK_KIND[u.rack_kind ?? ''] ?? ''} · ${u.sections} khoang × ${u.levels} tầng × ${u.per_level} chỗ${(u.deep ?? 1) > 1 ? ` × sâu ${u.deep}` : ''}` : null], ['Ghi chú', u.note],
  ]
  return (
    <div>
      <div className="wh-h"><div><h3>{u.code}{u.name !== u.code && <span className="muted"> · {u.name}</span>}{!u.is_active && <Tag style={{ marginLeft: 8 }}>Ngừng dùng</Tag>}</h3><div className="small muted">{pathOf(units, u)}</div></div></div>
      <Fill u={u} wide />
      {actions && <div className="wh-acts">{actions}</div>}
      <dl className="wh-facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {cells.length > 0 && <RackFace cells={cells} on={u.kind === 'CELL' ? u.id : null} onCell={onPick} />}
      {!rack && kids.length > 0 && <div className="wh-kids">{kids.map((k) => <button key={k.id} type="button" onClick={() => onPick(k)}><b>{k.code}</b><Fill u={k} /></button>)}</div>}
      {u.kind === 'ROOT' && (u.leaf ? <div className="small muted">Kho chưa chia khu, kệ: hàng nhập được cất thẳng vào kho.</div> : !!u.own && <Alert type="info" showIcon style={{ marginTop: 10 }} message={`${u.own} lô còn nằm thẳng trong kho, chưa lên kệ. Lập phiếu chuyển ở 1714 để đưa vào khu, kệ.`} />)}
      <h4 style={{ margin: '16px 0 8px' }}>Hàng ở đây {lots.data ? `(${lots.data.length} lô)` : ''}</h4>
      <LotTable lots={lots.data ?? []} loading={lots.isFetching} />
    </div>
  )
}

function SiteForm({ site, onClose, onSaved }: { site: Site | null; onClose: () => void; onSaved: (id: number | null) => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const cfg = useConfig().data
  const [v, setV] = useState({ code: site?.code ?? '', name: site?.name ?? '', kind: site?.kind ?? 'RAW', manager_id: site?.manager_id ?? null, address: site?.address ?? '', note: site?.note ?? '', capacity: site?.capacity ?? null, is_active: site?.is_active ?? true })
  const save = useMutation({ mutationFn: () => (site ? api.put(`/wh/sites/${site.id}`, v) : api.post('/wh/sites', v)), onSuccess: (r: any) => { message.success('Đã lưu kho'); onSaved(r.id); onClose() }, onError: (e: any) => { message.error(e.message) } })
  const del = useMutation({ mutationFn: () => api.del(`/wh/sites/${site!.id}`), onSuccess: () => { message.success('Đã xóa kho'); onSaved(null); onClose() }, onError: (e: any) => { message.error(e.message) } })
  const miss = site && !v.code.trim() ? 'Nhập mã kho' : !v.name.trim() ? 'Nhập tên kho' : ''
  return (
    <Sheet title={site ? `Sửa kho ${site.code}` : 'Thêm kho'} onClose={onClose} footer={<>
      {site && can('1717', 'D') ? <Popconfirm title={`Xóa kho ${site.code}?`} okText="Xóa" cancelText="Không" onConfirm={() => del.mutate()}><Button danger icon={<DeleteOutlined />} aria-label="Xóa kho" style={{ flex: '0 0 56px' }} /></Popconfirm> : <Button onClick={onClose} style={{ flex: '0 0 84px' }}>Hủy</Button>}
      <Button type="primary" disabled={!!miss} loading={save.isPending} onClick={() => save.mutate()} data-testid="wh-site-save">{miss || 'Lưu kho'}</Button></>}>
      <div className="sl-2">
        <label className="tv-l">Mã kho<Input size="large" maxLength={20} value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} placeholder={site ? '' : 'Tự đặt mã'} data-testid="wh-site-code" /></label>
        <label className="tv-l">Loại hàng chứa<Select size="large" style={{ width: '100%' }} value={v.kind} onChange={(x) => setV({ ...v, kind: x })} options={optionsOf(ITEM_KIND)} /></label>
      </div>
      <label className="tv-l">Tên kho<Input size="large" maxLength={200} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="wh-site-name" /></label>
      <div className="small muted" style={{ marginBottom: 12 }}>Phiếu nhập chỉ nhận mặt hàng đúng loại này.</div>
      <label className="tv-l">Thủ kho<Select size="large" allowClear showSearch style={{ width: '100%' }} value={v.manager_id} onChange={(x) => setV({ ...v, manager_id: x ?? null })} filterOption={searchLabel} options={(cfg?.lists.people ?? []).map((p) => ({ value: p.id, label: p.name }))} /></label>
      <label className="tv-l">Sức chứa cả kho<NumInput size="large" min={0} addonAfter="m³" style={{ width: '100%' }} value={v.capacity} onChange={(x) => setV({ ...v, capacity: x })} /></label>
      <label className="tv-l">Địa chỉ<Input size="large" maxLength={300} value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} /></label>
      <label className="tv-l">Ghi chú<Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
      {site && <label className="wh-sw"><Switch checked={v.is_active} onChange={(x) => setV({ ...v, is_active: x })} /> Đang dùng</label>}
    </Sheet>
  )
}

// Số mặc định theo loại kệ: khoang, rộng khoang, sâu, tầng, cao, chỗ một tầng, chỗ theo chiều sâu
const RACK: Record<string, [number, number, number, number, number, number, number]> = { PALLET: [4, 2.7, 1.1, 4, 6, 3, 1], SHELF: [5, 1, 0.6, 6, 2.4, 4, 1], CASSETTE: [1, 10.8, 1.1, 1, 6, 1, 2], CANTILEVER: [1, 10.8, 1.1, 1, 6, 1, 2], FLOOR: [4, 2.4, 2.4, 3, 4.5, 2, 2] }
const KEYS = ['sections', 'section_w', 'depth', 'levels', 'rack_h', 'per_level', 'deep'] as const
type RackV = Record<(typeof KEYS)[number], number | null>
const rackOf = (k: string) => Object.fromEntries(KEYS.map((x, i) => [x, RACK[k][i]])) as RackV
const r3 = (v: number) => Math.round(v * 1000) / 1000

export function UnitForm({ unit, parent, rack, onClose, onSaved }: { unit?: Unit; parent: Unit; rack: boolean; onClose: () => void; onSaved: (id: number) => void }) {
  const { message } = App.useApp()
  const [v, setV] = useState({ code: unit?.code ?? '', name: unit && unit.name !== unit.code ? unit.name : '', capacity: unit?.capacity ?? null, max_kg: unit?.max_kg ?? null, length: unit?.length ?? null, width: unit?.width ?? null, height: unit?.height ?? null, note: unit?.note ?? '', is_active: unit?.is_active ?? true, rack_kind: unit?.rack_kind ?? 'PALLET' })
  const [r, setR] = useState<RackV>(() => (unit?.rack_kind ? (Object.fromEntries(KEYS.map((k) => [k, unit[k]])) as RackV) : rackOf('PALLET')))
  const [touched, setTouched] = useState(!!unit)
  const cell = unit?.kind === 'CELL'
  const setNum = (k: (typeof KEYS)[number], x: number | null) => {
    setTouched(true)
    setR((o) => { // đổi số tầng giữ chiều cao một tầng; đổi số chỗ sâu giữ độ sâu một chỗ
      const n = { ...o, [k]: x }
      if (k === 'levels' && x && o.levels && o.rack_h) n.rack_h = r3((o.rack_h / o.levels) * x)
      if (k === 'deep' && x && o.deep && o.depth) n.depth = r3((o.depth / o.deep) * x)
      return n
    })
  }
  const setKind = (k: string) => { setV({ ...v, rack_kind: k }); if (!touched) setR(rackOf(k)) }
  const holes = rack && KEYS.some((k) => !r[k])
  const m3 = rack && !holes ? r.sections! * r.section_w! * r.depth! * r.rack_h! : 0
  const places = rack && !holes ? r.sections! * r.levels! * r.per_level! * r.deep! : 0
  const miss = !v.code.trim() ? `Nhập mã ${rack ? 'kệ' : 'vị trí'}` : holes ? 'Điền đủ số đo của kệ' : ''
  const save = useMutation({
    mutationFn: () => { const b = { ...v, ...(rack ? r : {}), rack, parent_id: parent.id }; return unit ? api.put(`/wh/units/${unit.id}`, b) : api.post('/wh/units', b) },
    onSuccess: (x: any) => { message.success(`Đã lưu ${v.code}`); onSaved(x.id); onClose() }, onError: (e: any) => { message.error(e.message) },
  })
  const N = (k: (typeof KEYS)[number], label: string, unitName?: string, int?: boolean) => <label className="tv-l">{label}<NumInput size="large" min={0} precision={int ? 0 : 3} addonAfter={unitName} style={{ width: '100%' }} value={r[k]} onChange={(x) => setNum(k, x)} data-testid={`wh-r-${k}`} /></label>
  const S = (k: 'capacity' | 'max_kg' | 'length' | 'width' | 'height', label: string, unitName: string) => <label className="tv-l">{label}<NumInput size="large" min={0} addonAfter={unitName} style={{ width: '100%' }} value={v[k]} onChange={(x) => setV({ ...v, [k]: x })} /></label>
  const preview: Unit[] = rack && !holes && r.sections! * r.levels! <= 200 ? Array.from({ length: r.sections! * r.levels! }, (_, i) => { const s = (i % r.sections!) + 1, l = Math.floor(i / r.sections!) + 1; return { id: i, code: `${v.code || 'A01'}-${String(s).padStart(2, '0')}-${l}`, section_no: s, level_no: l, slots: r.per_level! * r.deep!, used: 0, room: 1, m3: 0, open: true, items: [] } as unknown as Unit }) : []
  return (
    <Sheet title={unit ? `Sửa ${unit.code}` : rack ? 'Thêm kệ' : 'Thêm khu / vị trí'} onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Hủy</Button><Button type="primary" disabled={!!miss} loading={save.isPending} onClick={() => save.mutate()} data-testid="wh-unit-save">{miss || 'Lưu'}</Button></>}>
      <div className="small muted" style={{ marginBottom: 10 }}>Nằm trong <b>{parent.code}</b></div>
      {!cell && <div className="sl-2">
        <label className="tv-l">{rack ? 'Mã kệ' : 'Mã vị trí'}<Input size="large" maxLength={40} value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} placeholder={rack ? 'A01' : 'NHAN'} data-testid="wh-unit-code" /></label>
        <label className="tv-l">Tên<Input size="large" maxLength={200} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Để trống thì lấy theo mã" /></label>
      </div>}
      {rack ? <>
        <label className="tv-l">Loại kệ<Select size="large" style={{ width: '100%' }} value={v.rack_kind} onChange={setKind} options={optionsOf(RACK_KIND)} data-testid="wh-rack-kind" /></label>
        <div className="sl-2">{N('sections', 'Số khoang', undefined, true)}{N('levels', 'Số tầng', undefined, true)}{N('section_w', 'Rộng một khoang', 'm')}{N('rack_h', 'Cao cả kệ', 'm')}{N('depth', 'Sâu cả kệ', 'm')}{N('per_level', 'Chỗ một tầng', undefined, true)}{N('deep', 'Chỗ theo chiều sâu', undefined, true)}{S('max_kg', 'Tải cả kệ', 'kg')}</div>
        {!holes && <div className="wh-note">{num(r.sections! * r.levels!, 0)} ô · {num(places, 0)} chỗ · {num(m3, 2)} m³. Ô được đặt mã tự động, ví dụ <b>{(v.code || 'A01') + '-01-1'}</b> là khoang 1, tầng 1.</div>}
        {preview.length > 0 && <RackFace cells={preview} onCell={() => {}} />}
      </> : <>
        <div className="sl-2">{!cell && S('capacity', 'Sức chứa', 'm³')}{S('max_kg', 'Tải trọng', 'kg')}</div>
        {!cell && <div className="wh-3">{S('length', 'Dài', 'm')}{S('width', 'Rộng', 'm')}{S('height', 'Cao', 'm')}</div>}
      </>}
      <label className="tv-l">Ghi chú<Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
      {unit && <label className="wh-sw"><Switch checked={v.is_active} onChange={(x) => setV({ ...v, is_active: x })} /> Đang dùng</label>}
    </Sheet>
  )
}

/** Chọn chỗ cất: tìm theo mã hoặc bấm trên mặt kệ. Trả vị trí và số chỗ (nếu ô chia chỗ). */
export function PlacePicker({ site, doc, item, not, onPick, onClose }: { site: number; doc?: number; item?: number; not?: number | null; onPick: (u: Unit, slot: number | null) => void; onClose: () => void }) {
  const tq = useTree(site, { open: 1, doc })
  const units = useMemo(() => [...(tq.data ?? [])].sort(natural), [tq.data])
  const [kw, setKw] = useState('')
  const kids = useMemo(() => childrenOf(units), [units])
  const areas = units.filter((u) => (u.kind === 'AREA' || u.kind === 'ROOT') && u.leaf && u.open)
  const racks = units.filter((u) => u.kind === 'RACK' && u.open)
  const [tab, setTab] = useState<number | 'area' | 'map' | null>(null)
  const [scope, setScope] = useState<number | null>(null) // khu đang mở trên sơ đồ, trống = cả kho
  const root = units.find((u) => u.kind === 'ROOT')
  const on = scope ?? root?.id
  const dq = useDrawing(tab === 'map' ? on : null)
  const drawing = useMemo(() => (on && dq.data ? arrange(kids.get(on) ?? [], dq.data) : null), [on, dq.data, kids])
  const same = useMemo(() => (item ? new Set(units.filter((u) => u.items.includes(item)).flatMap((u) => [u.id, u.parent_id ?? 0])) : undefined), [units, item])
  const onMap = (id?: number) => { const u = units.find((x) => x.id === id); if (!u?.open) return; if (u.kind === 'RACK') setTab(u.id); else if (u.leaf) pick(u); else setScope(u.id) }
  const at = tab ?? racks[0]?.id ?? 'area'
  const [cell, setCell] = useState<Unit | null>(null)
  const pick = (u: Unit) => (u.id === not ? undefined : u.kind === 'CELL' && u.slots > 1 ? setCell(u) : onPick(u, null))
  const t = unaccent(kw.trim())
  const hits = t ? units.filter((u) => u.open && (u.kind === 'CELL' || u.leaf) && unaccent(`${u.code} ${u.name}`).includes(t)).slice(0, 40) : []
  const List = ({ of }: { of: Unit[] }) => <div className="wh-kids">{of.map((u) => <button key={u.id} type="button" disabled={u.id === not} className={cell?.id === u.id ? 'on' : ''} onClick={() => pick(u)}><b>{u.code}</b>{item && u.items.includes(item) ? <Tag color="blue">Cùng mặt hàng</Tag> : null}<Fill u={u} /></button>)}{!of.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có vị trí phù hợp" />}</div>
  return (
    <Sheet title="Chọn chỗ cất" onClose={onClose} footer={cell ? <><Button style={{ flex: '0 0 110px' }} onClick={() => setCell(null)}>Ô khác</Button><Button type="primary" onClick={() => onPick(cell, null)} data-testid="wh-auto-slot">{cell.code} · tự chọn chỗ</Button></> : undefined}>
      <Input size="large" allowClear placeholder="Tìm mã vị trí" value={kw} onChange={(e) => { setKw(e.target.value); setCell(null) }} style={{ marginBottom: 12 }} data-testid="wh-place-kw" />
      <Spin spinning={tq.isLoading}>
        {t ? <List of={hits} /> : <>
          <div className="chips"><button className={'chip' + (at === 'map' ? ' on' : '')} onClick={() => { setTab('map'); setScope(null); setCell(null) }} data-testid="wh-on-map"><EnvironmentOutlined /> Sơ đồ</button>{racks.map((r) => <button key={r.id} className={'chip' + (at === r.id ? ' on' : '')} onClick={() => { setTab(r.id); setCell(null) }}>{r.code}</button>)}{areas.length > 0 && <button className={'chip' + (at === 'area' ? ' on' : '')} onClick={() => { setTab('area'); setCell(null) }}>Khu vực</button>}</div>
          {at === 'map' ? <>
            {scope && <Button size="small" style={{ marginBottom: 8 }} onClick={() => setScope(null)}>Về cả kho</Button>}
            {drawing && on ? <FloorMap key={on} scope={on} units={units} drawing={drawing} sel={[]} height="min(46vh, 380px)" onSel={(k) => k[0] && onMap(Number(k[0].slice(uKey(0).length - 1)))} /> : <Spin />}
            <div className="small muted" style={{ marginTop: 6 }}>Bấm một kệ để chọn ô, bấm một khu để cất vào đó.{same && same.size > 0 ? ` Đang có cùng mặt hàng ở: ${units.filter((u) => u.kind !== 'CELL' && same.has(u.id)).map((u) => u.code).join(', ')}.` : ''}</div>
          </> : at === 'area' ? <List of={areas} /> : <RackFace cells={(kids.get(at) ?? []).map((c) => (c.id === not ? { ...c, open: false } : c))} on={cell?.id} item={item} onCell={pick} />}
        </>}
      </Spin>
      {cell && <div className="sl-box" style={{ marginTop: 12 }}><b>Chỗ trong ô {cell.code}</b>
        <div className="wh-slots">{Array.from({ length: cell.slots }, (_, i) => <button key={i} type="button" className={cell.taken.includes(i + 1) ? 'busy' : ''} onClick={() => onPick(cell, i + 1)}>{i + 1}<small>{cell.taken.includes(i + 1) ? 'có hàng' : 'trống'}</small></button>)}</div></div>}
      <div className="small muted" style={{ marginTop: 10 }}>Màu càng đậm là càng đầy{item ? '; viền xanh là ô đang có cùng mặt hàng' : ''}. Mức đầy đã gồm hàng của các phiếu đang chờ.</div>
    </Sheet>
  )
}
