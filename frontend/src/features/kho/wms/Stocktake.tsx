import { Alert, App, Button, Checkbox, DatePicker, Empty, Input, Popconfirm, Radio, Segmented, Select, Spin, Tag } from 'antd'
import { ArrowLeftOutlined, CheckOutlined, CloseOutlined, DeleteOutlined, DownloadOutlined, EditOutlined, LeftOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep, Swap } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { Sheet } from '../../../components/Sheet'
import { fdate, fdatetime, iso, money, num } from '../../../utils/format'
import { COUNT_STATE, diffOf, groupsOf, hitOf, isOff, whereOf, type CountData, type CountHead, type CountLine, type CountState, type Group, type Mark } from './count'
import { FloorMap } from './FloorMap'
import { arrange } from './map'
import { ScanBar } from './Scan'
import { useAsk } from './steps'
import { useCount } from './useCount'
import { childrenOf, has, isLot, isSerial, place, q4, searchLabel, useConfig, useDrawing, useItems, useSites, useTree, type Item, type Lot, type Unit } from './wh'
import { useSubs } from '../../../app/history'

const Map3D = lazy(() => import('./Map3D'))
const CODE = '1715'
const StatusTag = ({ v }: { v: CountHead['status'] }) => <Tag color={v === 'DONE' ? 'green' : 'default'} style={{ margin: 0 }}>{v === 'DONE' ? 'Hoàn tất' : 'Đang đếm'}</Tag>
const Dot = ({ s }: { s: CountState }) => <i className="ck-dot" style={{ background: COUNT_STATE[s].c }} title={COUNT_STATE[s].t} />
const Diff = ({ v, unit }: { v: number; unit?: string }) => (v ? <b style={{ color: v < 0 ? 'var(--bad)' : 'var(--ok)', whiteSpace: 'nowrap' }}>{v > 0 ? '+' : ''}{q4(v, unit)}</b> : <span className="muted">khớp</span>)

/** 1715 Kiểm kê. `?c=<id>` mở một phiếu, `&k=<id>` mở sẵn một kệ. */
export function CountPage() {
  const [sp] = useSearchParams(), steps = useSubs()
  const id = Number(sp.get('c')) || 0
  const open = (c: number | null) => (c ? steps.open({ c: String(c) }) : steps.close())
  return id ? <CountView key={id} id={id} onBack={() => open(null)} /> : <CountList onOpen={open} />
}

/** Hỏi lại rồi hoàn tất một hoặc nhiều phiếu. */
function useFinish(done?: () => void) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const ask = useAsk()
  return useMutation({
    mutationFn: async ({ ids, title, text }: { ids: number[]; title: string; text: string }) => ((await ask(title, text, 'Hoàn tất')) ? api.post<{ count: number; codes: string[]; changed: number }>('/wh/counts/finish', { ids }) : null),
    onSuccess: (r) => { if (!r) return; message.success(`Đã hoàn tất ${r.count > 1 ? `${r.count} phiếu` : r.codes[0]}, ${r.changed ? `điều chỉnh tồn ${r.changed} dòng` : 'không có chênh lệch'}`); qc.invalidateQueries({ queryKey: ['wh'] }); done?.() },
    onError: (e: any) => { message.error(e.message, 7) },
  })
}

function CountList({ onOpen }: { onOpen: (id: number) => void }) {
  const { can } = useAuth()
  const mobile = useMobile()
  const sites = useSites().data ?? []
  const [site, setSite] = useState<number | undefined>()
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs] | null>(null)
  const [status, setStatus] = useState('')
  const [kw, setKw] = useState('')
  const [make, setMake] = useState(false)
  const [keys, setKeys] = useState<number[]>([])
  const p = { site_id: site, from: range && iso(range[0]), to: range && iso(range[1]) }
  const q = useQuery({ queryKey: ['wh', 'counts', p], queryFn: () => api.get<CountHead[]>('/wh/counts' + qs(p)) })
  const all = (q.data ?? []).filter((c) => !kw || has(kw, c.code, c.site, c.site_code, c.person, c.note, c.rack_names)), rows = all.filter((c) => !status || c.status === status)
  const fin = useFinish(() => setKeys([]))
  const add = can(CODE, 'A')
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code={CODE} title="Kiểm kê" desc="Đếm hàng theo từng kệ. Tồn kho chỉ điều chỉnh khi phiếu hoàn tất." actions={!mobile && add && <Button type="primary" icon={<PlusOutlined />} onClick={() => setMake(true)} data-testid="ck-new">Tạo phiếu kiểm kê</Button>} />
      <div className="wh-filter">
        <Input.Search allowClear placeholder="Tìm mã phiếu, kệ, người phụ trách" value={kw} onChange={(e) => setKw(e.target.value)} />
        <Select allowClear placeholder="Tất cả kho" value={site} onChange={setSite} options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        <DatePicker.RangePicker value={range} onChange={(r) => setRange(r as any)} format="DD/MM/YYYY" inputReadOnly placeholder={['Từ ngày', 'Đến ngày']} />
      </div>
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="chips">{[['', 'Tất cả'], ['DRAFT', 'Đang đếm'], ['DONE', 'Hoàn tất']].map(([k, t]) => <button key={k} className={'chip' + (status === k ? ' on' : '')} onClick={() => setStatus(k)}>{t} {all.filter((c) => !k || c.status === k).length}</button>)}</div>
      {keys.length > 0 && <div className="wh-batch"><b>Đã chọn {keys.length}</b><Button size="small" type="primary" loading={fin.isPending} onClick={() => fin.mutate({ ids: keys, title: `Hoàn tất ${keys.length} phiếu kiểm kê?`, text: 'Tồn kho được điều chỉnh theo số đếm. Một phiếu lỗi thì không phiếu nào thay đổi.' })}>Hoàn tất ({keys.length})</Button><Button size="small" type="text" onClick={() => setKeys([])}>Bỏ chọn</Button></div>}
      <div className="card"><DataTable<CountHead> rowKey="id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 30, showSizeChanger: false }} onRow={(c) => ({ onClick: () => onOpen(c.id), style: { cursor: 'pointer' } })}
        rowSelection={can(CODE, 'P') ? { selectedRowKeys: keys, onChange: (k) => setKeys(k as number[]), getCheckboxProps: (c) => ({ disabled: c.status === 'DONE' }) } : undefined} columns={[
          { title: 'Mã phiếu', dataIndex: 'code', m: 'title', render: (v) => <b>{v}</b> },
          { title: 'Ngày', dataIndex: 'count_date', m: 'sub', render: fdate },
          { title: 'Kho', m: 'sub', render: (_, c) => `${c.site_code} · ${c.site}` },
          { title: 'Kệ, khu', dataIndex: 'rack_names', m: 'wide', render: (v: string, c) => { const a = v ? v.split(', ') : []; return a.length ? a.slice(0, 3).join(', ') + ((c.racks ?? 0) > 3 ? ` +${c.racks! - 3}` : '') : <span className="muted">chưa chọn</span> } },
          { title: 'Đã đếm', align: 'right', m: undefined, render: (_, c) => `${c.racks_done}/${c.racks} kệ` },
          { title: 'Phụ trách', dataIndex: 'person', m: 'more' },
          { title: 'Ghi chú', dataIndex: 'note', m: 'more', ellipsis: true },
          { title: 'Trạng thái', dataIndex: 'status', m: 'right', width: 110, render: (v) => <StatusTag v={v} /> },
        ]} /></div>
      {mobile && add && <Dock><button className="m-fab" aria-label="Tạo phiếu kiểm kê" onClick={() => setMake(true)} data-testid="ck-new"><PlusOutlined /></button></Dock>}
      <Keep>{make && <HeadForm sites={sites.filter((s) => s.is_active).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} site={site} drafts={(q.data ?? []).filter((c) => c.status === 'DRAFT')} onClose={() => setMake(false)} onDone={onOpen} />}</Keep>
    </div>
  )
}

function HeadForm({ head, sites, site, drafts, onClose, onDone }: { head?: CountHead; sites?: { value: number; label: string }[]; site?: number; drafts?: CountHead[]; onClose: () => void; onDone: (id: number) => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const people = useConfig().data?.lists.people ?? []
  const key = useRef(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)
  const [v, setV] = useState({ site_id: head?.site_id ?? site ?? (sites?.length === 1 ? sites[0].value : undefined), count_date: head?.count_date ?? iso(dayjs()), person_id: head?.person_id ?? undefined as number | undefined, note: head?.note ?? '', whole: false })
  const tree = useTree(v.whole ? v.site_id : null)
  const open = drafts?.filter((d) => d.site_id === v.site_id) ?? []
  const save = useMutation({
    mutationFn: async () => {
      const b = { count_date: v.count_date, person_id: v.person_id ?? null, note: v.note, client_key: key.current, site_id: v.site_id }
      if (head) return api.put<{ id: number; code: string }>(`/wh/counts/${head.id}`, b)
      const units = v.whole ? groupsOf(tree.data!, { count: {} as any, places: [], lines: [] }).groups.flatMap((g) => g.cells.map((c) => c.id)) : []
      return api.post<{ id: number; code: string }>('/wh/counts', { ...b, units })
    },
    onSuccess: (r) => { message.success(head ? 'Đã lưu' : `Đã tạo ${r.code}`); qc.invalidateQueries({ queryKey: ['wh', 'count'] }); qc.invalidateQueries({ queryKey: ['wh', 'counts'] }); onClose(); onDone(r.id) }, onError: (e: any) => { message.error(e.message) },
  })
  return (
    <Sheet title={head ? `Sửa ${head.code}` : 'Tạo phiếu kiểm kê'} onClose={onClose} footer={<><Button onClick={onClose}>Hủy</Button><Button type="primary" disabled={!v.site_id || (v.whole && !tree.data)} loading={save.isPending} onClick={() => save.mutate()} data-testid="ck-save">{head ? 'Lưu' : 'Bắt đầu đếm'}</Button></>}>
      {!head && <label className="tv-l">Kho<Select size="large" style={{ width: '100%' }} placeholder="Chọn kho" value={v.site_id} onChange={(site_id) => setV({ ...v, site_id })} options={sites} data-testid="ck-site" /></label>}
      {open.length > 0 && <div className="wh-note small">Kho này đang có phiếu đếm dở: {open.slice(0, 4).map((d) => <button key={d.id} type="button" className="lk" style={{ marginRight: 10 }} onClick={() => { onClose(); onDone(d.id) }}>{d.code} ({d.racks_done}/{d.racks} kệ)</button>)}</div>}
      <label className="tv-l">Ngày kiểm kê<DatePicker size="large" style={{ width: '100%' }} format="DD/MM/YYYY" allowClear={false} inputReadOnly value={dayjs(v.count_date)} disabledDate={(d) => d.isAfter(dayjs(), 'day')} onChange={(d) => d && setV({ ...v, count_date: iso(d) })} /></label>
      {v.count_date < iso(dayjs()) && <div className="wh-note small">Số đếm được so với tồn cuối ngày {fdate(v.count_date)}. Hàng nhập, xuất từ hôm sau được cộng trừ riêng.</div>}
      <label className="tv-l">Người phụ trách<Select size="large" allowClear showSearch filterOption={searchLabel} style={{ width: '100%' }} placeholder="Không bắt buộc" value={v.person_id} onChange={(person_id) => setV({ ...v, person_id })} options={people.map((p) => ({ value: p.id, label: p.name }))} /></label>
      <label className="tv-l">Ghi chú<Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
      {!head && <div className="tv-l">Phạm vi<Radio.Group style={{ display: 'grid', gap: 10, marginTop: 8, fontWeight: 400 }} value={v.whole} onChange={(e) => setV({ ...v, whole: e.target.value })} options={[{ value: false, label: 'Chọn từng kệ ở bước sau' }, { value: true, label: 'Cả kho' }]} /></div>}
    </Sheet>
  )
}

// ===== Một phiếu =====
function CountView({ id, onBack }: { id: number; onBack: () => void }) {
  const { can } = useAuth()
  const { message } = App.useApp()
  const mobile = useMobile()
  const qc = useQueryClient()
  const [sp] = useSearchParams(), steps = useSubs()
  const c = useCount(id), d = c.data
  const tree = useTree(d?.count.site_id).data
  const units = useMemo(() => tree ?? [], [tree])
  const by = useMemo(() => new Map(units.map((u) => [u.id, u])), [units])
  const G = useMemo(() => (d && units.length ? groupsOf(units, d) : null), [d, units])
  const draft = d?.count.status === 'DRAFT', edit = !!draft && (can(CODE, 'E') || can(CODE, 'A'))
  const [tab, setTab] = useState('racks')
  const [info, setInfo] = useState(false)
  const [cell, setCell] = useState<number | null>(null)
  const [flash, setFlash] = useState<number[]>([]) // dòng vừa quét
  const [extra, setExtra] = useState<{ unit: Unit; item?: number; lot?: string; line?: CountLine } | null>(null)
  const g = G?.groups.find((x) => x.id === Number(sp.get('k')))
  const openRack = (k: number | null, at: number | null = null) => { setCell(at); const n = new URLSearchParams(sp); if (k) { n.set('k', String(k)); steps.open(n, { replace: !!g }) } else { n.delete('k'); steps.close(n) } }
  const groupOf = (u: number) => G?.groups.find((x) => x.id === u || x.cells.some((y) => y.id === u))
  const places = (add: number[], remove: number[] = []) => c.act.mutateAsync(() => api.post<CountData>(`/wh/counts/${id}/places`, { add, remove }))
  const fin = useFinish()
  const del = useMutation({ mutationFn: () => api.del(`/wh/counts/${id}`), onSuccess: () => { localStorage.removeItem(`wh.count.${id}`); message.success('Đã xóa phiếu'); qc.invalidateQueries({ queryKey: ['wh', 'counts'] }); onBack() }, onError: (e: any) => { message.error(e.message) } })
  const onG = G?.groups.filter((x) => x.on) ?? [], ready = onG.filter((x) => x.state === 'done' || x.state === 'diff').length
  const off = useMemo(() => (d?.lines ?? []).filter(isOff).sort((a, b) => Number(diffOf(a) < 0) - Number(diffOf(b) < 0) || a.unit_code.localeCompare(b.unit_code, 'vi', { numeric: true }) || a.code.localeCompare(b.code)), [d])
  const worth = off.reduce((a, l) => a + diffOf(l) * (l.unit_cost ?? 0), 0)

  const finish = async () => {
    if (!(await c.flush())) return message.error('Còn số đếm chưa gửi được. Kiểm tra mạng rồi thử lại.')
    fin.mutate({ ids: [id], title: `Hoàn tất ${d!.count.code}?`, text: `${off.length ? `${off.length} dòng lệch, giá trị ${worth > 0 ? '+' : ''}${money(worth)}.\nTồn kho được điều chỉnh theo số đếm.` : 'Số đếm khớp sổ, tồn kho không đổi.'}\nPhiếu không sửa lại được nữa.` })
  }
  const show = (ids: number[]) => { setFlash(ids); setTimeout(() => document.querySelector(`[data-line="${ids[0]}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80) }
  const scan = async (raw: string): Promise<string> => {
    if (!d || !G) throw new Error('Đang tải phiếu')
    const near = new Set(g?.cells.map((x) => x.id)), h = hitOf(raw, d, units, near), inHere = (l: CountLine) => near.has(l.unit_id)
    if (h.t === 'place') {
      const to = groupOf(h.unit.id)
      if (!to) throw new Error(`${h.unit.code} chia thành nhiều vị trí, quét tem của kệ hoặc ô bên trong`)
      const want = (h.unit.id === to.id ? to.cells.map((x) => x.id) : [h.unit.id]).filter((x) => !G.empty.has(x))
      if (want.length && edit) await places(want)
      openRack(to.id, h.unit.id === to.id ? null : h.unit.id)
      return `Mở ${h.unit.code}`
    }
    if (h.t === 'serial') {
      if (g && !inHere(h.line)) throw new Error(`Serial ${h.serial.no} theo sổ nằm ở ${h.line.unit_code}, không phải ${g.unit.code}`)
      if (!g) openRack(groupOf(h.line.unit_id)!.id)
      show([h.line.id])
      if (h.serial.found) return `${h.serial.no} đã đánh dấu rồi`
      if (edit) c.put({ serial_id: h.serial.id, found: true })
      return `Thấy ${h.serial.no}`
    }
    if (h.t === 'lines') {
      const l = h.lines[0]
      if (g && !inHere(l)) throw new Error(`${l.code}${l.lot_no && ` lô ${l.lot_no}`} theo sổ nằm ở ${h.lines.map((x) => x.unit_code).slice(0, 3).join(', ')}, không phải ${g.unit.code}`)
      if (!g) openRack(groupOf(l.unit_id)!.id)
      setCell(null); show(h.lines.map((x) => x.id))
      if (isSerial(l.tracking)) return `${l.code}: quét hoặc bấm từng serial`
      if (h.lines.length > 1) return `${l.code}: có ${h.lines.length} dòng, chọn đúng lô`
      if (l.counted !== null) return `${l.code}: đã đếm ${q4(l.counted, l.unit)}`
      if (edit) c.put({ line_id: l.id, counted: l.system })
      return `${l.code}: ghi đủ ${q4(l.system, l.unit)}, sửa lại nếu khác`
    }
    const r = await api.get<{ kind: string; data: any; serial: string }>('/wh/scan' + qs({ code: raw, site_id: d.count.site_id }))
    if (r.kind === 'item' || r.kind === 'lots') {
      const it = r.kind === 'item' ? r.data : (r.data as Lot[])[0], where = r.kind === 'lots' ? ` Sổ ghi ở ${whereOf(r.data)}.` : ''
      const lines = r.kind === 'item' ? d.lines.filter((l) => l.item_id === it.item_id && (!g || inHere(l))) : []
      if (lines.length) { setCell(null); if (!g) openRack(groupOf(lines[0].unit_id)!.id); show(lines.map((l) => l.id)); return `${it.code}: ${lines.length} dòng` }
      const at = g && (by.get(cell ?? 0) ?? (g.cells.length === 1 ? g.cells[0] : undefined))
      if (edit && at && G.empty.has(at.id)) { setExtra({ unit: at, item: it.item_id, lot: it.lot_no }); return `${it.code} không có trên phiếu, nhập số thấy được` }
      throw new Error(`${it.code} không có trên phiếu.${where}${g ? ' Chọn một ô rồi quét lại để ghi là hàng ngoài sổ.' : ' Mở kệ đang đếm trước.'}`)
    }
    throw new Error('Mã này không phải hàng hay vị trí của kho đang kiểm')
  }

  if (c.q.error && !d) return <div><Button type="text" icon={<ArrowLeftOutlined />} onClick={onBack}>Danh sách</Button><Alert type="error" showIcon message={(c.q.error as any).message} /></div>
  if (!d || !G) return <Spin style={{ display: 'block', margin: 80 }} />
  const h = d.count
  const panel = g && <RackPanel key={g.id} g={g} d={d} state={G.state} empty={G.empty} edit={edit} busy={c.act.isPending} cell={cell} setCell={setCell} flash={flash} put={c.put} places={places} onExtra={setExtra}
    onDrop={(l) => c.act.mutate(() => api.del<CountData>(`/wh/counts/${id}/lines/${l.id}`))} next={(s) => { const l = onG.length ? onG : G.groups, i = l.findIndex((x) => x.id === g.id); openRack(l[(i + s + l.length) % l.length].id) }} />
  const bar = edit && <ScanBar say once={!g} onScan={scan} placeholder={g ? `Quét hàng ở ${g.unit.code}` : 'Quét tem kệ, ô hoặc hàng'} />
  return (
    <div className="ck" style={{ paddingBottom: mobile && draft ? 76 : 0 }}>
      <PageHeader code={CODE} title={h.code} desc={`${h.site_code} · ${h.site} · ngày ${fdate(h.count_date)}${h.person ? ` · ${h.person}` : ''}`} actions={<>
        <Button icon={<ArrowLeftOutlined />} onClick={onBack}>Danh sách</Button>
        {edit && <Button icon={<EditOutlined />} onClick={() => setInfo(true)}>Thông tin</Button>}
        {draft && can(CODE, 'D') && <Popconfirm title={`Xóa ${h.code}?`} description="Mọi số đã đếm trên phiếu sẽ mất." okText="Xóa" cancelText="Không" onConfirm={() => del.mutate()}><Button danger icon={<DeleteOutlined />} aria-label="Xóa phiếu" /></Popconfirm>}
        {draft && can(CODE, 'P') && !mobile && <Button type="primary" icon={<CheckOutlined />} disabled={!onG.length || ready < onG.length} loading={fin.isPending} onClick={finish} data-testid="ck-finish">Hoàn tất</Button>}
      </>} />
      <div className="ck-sum card pad">
        <div>{mobile && <b className="ck-code">{h.code} · {h.site_code} · {fdate(h.count_date)}</b>}<StatusTag v={h.status} /><b>{ready}/{onG.length} kệ</b><span className="muted">{num(d.lines.filter((l) => l.counted !== null).length, 0)}/{num(d.lines.length, 0)} dòng</span>{off.length > 0 && <span style={{ color: 'var(--bad)' }}>{off.length} dòng lệch</span>}
          {c.waiting > 0 && <Tag color={c.offline ? 'orange' : 'blue'} style={{ margin: 0 }}>{c.offline ? `Mất kết nối, giữ ${c.waiting} số đếm trên máy` : 'Đang lưu…'}</Tag>}</div>
        <div className="ck-bar"><i style={{ width: `${onG.length ? (ready / onG.length) * 100 : 0}%` }} /></div>
        {h.note && <div className="small muted">{h.note}</div>}
        {h.posted_at && <div className="small muted">Hoàn tất {fdatetime(h.posted_at)} · {h.posted_by}</div>}
      </div>
      <Segmented block value={tab} onChange={(v) => setTab(String(v))} style={{ margin: '12px 0' }} data-testid="ck-tabs" options={[{ value: 'racks', label: 'Kệ' }, { value: 'items', label: 'Hàng' }, { value: 'map', label: 'Sơ đồ' }, { value: 'diff', label: `Lệch${off.length ? ` (${off.length})` : ''}` }]} />
      <div className={'ck-split' + (g && !mobile ? ' two' : '')}>
        <Swap k={tab} i={['racks', 'items', 'map', 'diff'].indexOf(tab)}>
          {tab === 'racks' ? <>{!g && bar}<RackList groups={G.groups} edit={edit} on={g?.id} busy={c.act.isPending} onOpen={(x) => openRack(x)} places={places} /></>
            : tab === 'items' ? <LineTable lines={d.lines} onOpen={(l) => { openRack(groupOf(l.unit_id)!.id); show([l.id]) }} />
            : tab === 'map' ? <CountMap site={h.site_id} units={units} state={G.state} sel={g?.id ?? null} onSel={(u) => { const x = u ? groupOf(u) : undefined; openRack(x?.id ?? null, x && u !== x.id ? u : null) }} />
            : <DiffTable id={id} rows={off} worth={worth} exp={can(CODE, 'X')} draft={!!draft} onOpen={(l) => { openRack(groupOf(l.unit_id)!.id); show([l.id]) }} />}
        </Swap>
        {!mobile && panel && <aside className="card pad ck-side"><button type="button" className="mf-x" style={{ float: 'right' }} aria-label="Đóng kệ" onClick={() => openRack(null)}><CloseOutlined /></button>{bar}{panel}</aside>}
      </div>
      {mobile && draft && can(CODE, 'P') && onG.length > 0 && ready === onG.length && !g && <Dock><div className="ck-dock"><Button type="primary" size="large" block loading={fin.isPending} onClick={finish} data-testid="ck-finish">Hoàn tất kiểm kê</Button></div></Dock>}
      <Keep>{mobile && panel && <Sheet title={`Kệ ${g!.unit.code}`} onClose={() => openRack(null)}>{bar}{panel}</Sheet>}</Keep>
      <Keep>{info && <HeadForm head={h} onClose={() => setInfo(false)} onDone={() => c.q.refetch()} />}</Keep>
      <Keep>{extra && <ExtraForm {...extra} busy={c.act.isPending} onClose={() => setExtra(null)} onSave={async (b) => { await c.act.mutateAsync(() => api.post<CountData>(`/wh/counts/${id}/lines`, b)); setExtra(null) }} />}</Keep>
    </div>
  )
}

function RackList({ groups, edit, on, busy, onOpen, places }: { groups: Group[]; edit: boolean; on?: number; busy: boolean; onOpen: (id: number) => void; places: (add: number[], remove?: number[]) => Promise<unknown> }) {
  const [kw, setKw] = useState('')
  const [only, setOnly] = useState<CountState | 'on' | ''>(edit ? '' : 'on')
  const [work, setWork] = useState<number | 'all' | null>(null)
  const of = (k: typeof only) => groups.filter((g) => !k || (k === 'on' ? g.on > 0 : g.state === k))
  const rows = of(only).filter((g) => !kw || has(kw, g.unit.code, g.unit.name)), free = rows.flatMap((g) => g.cells).length - rows.reduce((a, g) => a + g.on, 0)
  const set = async (w: number | 'all', add: number[], remove: number[] = []) => { setWork(w); try { await places(add, remove) } catch { /* đã báo ở useCount */ } finally { setWork(null) } }
  const ids = (gs: Group[]) => gs.filter((g) => g.on < g.cells.length).flatMap((g) => g.cells.map((c) => c.id))
  return (
    <div>
      <Input.Search allowClear placeholder="Tìm kệ, khu" value={kw} onChange={(e) => setKw(e.target.value)} style={{ margin: '10px 0 8px' }} />
      <div className="chips">{([['', 'Tất cả'], ['on', 'Đã chọn'], ['todo', 'Chưa đếm'], ['doing', 'Đang đếm'], ['diff', 'Có lệch'], ['done', 'Khớp']] as [typeof only, string][]).map(([k, t]) => { const n = of(k).length; return (n > 0 || !k || k === 'on') && <button key={k} type="button" className={'chip' + (only === k ? ' on' : '')} onClick={() => setOnly(k)}>{t} {n}</button> })}</div>
      {edit && free > 0 && <Button style={{ marginBottom: 8 }} loading={work === 'all'} disabled={busy} onClick={() => set('all', ids(rows))} data-testid="ck-all">{rows.length === groups.length ? 'Chọn cả kho' : `Chọn ${rows.length} kệ đang hiện`}</Button>}
      <div className="ck-racks">{rows.map((g) => (
        <div key={g.id} className={'ck-rack' + (on === g.id ? ' on' : '')}>
          {edit && <Checkbox aria-label={`Chọn ${g.unit.code}`} checked={g.on === g.cells.length} indeterminate={g.on > 0 && g.on < g.cells.length} disabled={busy || (g.on === g.cells.length && g.state !== 'todo')} onChange={(e) => set(g.id, e.target.checked ? g.cells.map((c) => c.id) : [], e.target.checked ? [] : g.cells.map((c) => c.id))} />}
          <button type="button" onClick={() => onOpen(g.id)}><Dot s={g.state} /><span><b>{g.unit.code}</b><small>{g.unit.name !== g.unit.code ? g.unit.name + ' · ' : ''}{COUNT_STATE[g.state].t}</small></span><span className="r">{work === g.id ? <Spin size="small" /> : g.on ? `${g.done}/${g.on} ô` : `${g.cells.length} ô`}</span><RightOutlined /></button>
        </div>))}
        {!rows.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={groups.length ? 'Không có kệ khớp' : 'Kho này chưa có kệ hay khu nào'} />}</div>
    </div>
  )
}

/** Đếm một kệ: mặt trước của kệ, rồi hàng ở từng ô. */
function RackPanel({ g, d, state, empty, edit, busy, cell, setCell, flash, put, places, onExtra, onDrop, next }: {
  g: Group; d: CountData; state: Map<number, CountState>; empty: Map<number, boolean>; edit: boolean; busy: boolean; cell: number | null; setCell: (id: number | null) => void; flash: number[]
  put: (...m: Omit<Mark, 't'>[]) => void; places: (add: number[], remove?: number[]) => Promise<unknown>
  onExtra: (x: { unit: Unit; line?: CountLine }) => void; onDrop: (l: CountLine) => void; next: (step: number) => void
}) {
  const cells = g.cells.filter((c) => empty.has(c.id)).sort((a, b) => (a.section_no ?? 0) - (b.section_no ?? 0) || (a.level_no ?? 0) - (b.level_no ?? 0)), shown = cell && empty.has(cell) ? cells.filter((c) => c.id === cell) : cells
  const linesOf = (u: number) => d.lines.filter((l) => l.unit_id === u)
  // Xem cả kệ thì các ô sổ ghi trống gom vào một chỗ, bấm từng ô để xác nhận
  const all = shown.length > 1, full = all ? shown.filter((c) => linesOf(c.id).length) : shown, bare = all ? shown.filter((c) => !linesOf(c.id).length) : []
  const rest = cells.flatMap((c) => linesOf(c.id)).filter((l) => l.counted === null), blanks = cells.filter((c) => !linesOf(c.id).length && !empty.get(c.id))
  const zero = () => put(...rest.flatMap((l): Omit<Mark, 't'>[] => (isSerial(l.tracking) ? l.serials.filter((s) => s.found === null).map((s) => ({ serial_id: s.id, found: false })) : [{ line_id: l.id, counted: 0 }])))
  const tap = (c: Unit) => { if (!empty.has(c.id)) { if (edit && !busy) places([c.id]).then(() => setCell(c.id), () => {}) } else setCell(cell === c.id ? null : c.id) }
  const cols = Math.max(1, ...g.cells.map((c) => c.section_no ?? 1)), levels = [...new Set(g.cells.map((c) => c.level_no ?? 1))].sort((a, b) => b - a)
  return (
    <div data-testid="ck-rack">
      <div className="ck-h"><Button type="text" icon={<LeftOutlined />} aria-label="Kệ trước" onClick={() => next(-1)} /><div><b>{g.unit.code}</b><span className="small muted">{g.on ? `${g.done}/${g.on} ô đã đếm` : 'Chưa chọn để đếm'}</span></div><Button type="text" icon={<RightOutlined />} aria-label="Kệ sau" onClick={() => next(1)} data-testid="ck-next" /></div>
      {g.unit.kind === 'RACK' && <div className="wh-rack ck-face">{levels.map((l) => (
        <div key={l} className="lv" style={{ gridTemplateColumns: `22px repeat(${cols}, minmax(0, 1fr))` }}><span className="n">T{l}</span>
          {g.cells.filter((c) => c.level_no === l).map((c) => { const s = state.get(c.id) ?? 'off'; return <button key={c.id} type="button" className={'c ' + s + (cell === c.id ? ' on' : '')} style={{ gridColumn: (c.section_no ?? 1) + 1, background: COUNT_STATE[s].c }} aria-label={`Ô ${c.code}: ${COUNT_STATE[s].t}`} title={`${c.code} · ${COUNT_STATE[s].t}`} onClick={() => tap(c)}><b>{cols > 10 ? '' : c.code.split('-').slice(-2).join('-')}</b></button> })}
        </div>))}</div>}
      {edit && g.on < g.cells.length && <Button type={g.on ? 'default' : 'primary'} block loading={busy} onClick={() => places(g.cells.map((c) => c.id)).catch(() => {})} data-testid="ck-pick" style={{ margin: '4px 0 10px' }}>{g.on ? `Chọn thêm ${g.cells.length - g.on} ô còn lại` : g.unit.kind === 'RACK' ? 'Chọn cả kệ để đếm' : 'Chọn khu này để đếm'}</Button>}
      {cell && shown.length === 1 && cells.length > 1 && <button type="button" className="lk" onClick={() => setCell(null)}>‹ Mọi ô của kệ</button>}
      {full.map((c) => {
        const ls = linesOf(c.id), s = state.get(c.id) ?? 'todo'
        return (
          <section key={c.id} className="ck-cell" data-testid="ck-cell">
            <h4><Dot s={s} />{c.code}<span className="small muted">{COUNT_STATE[s].t}</span>{edit && <Button size="small" type="text" icon={<PlusOutlined />} onClick={() => onExtra({ unit: c })} style={{ marginLeft: 'auto' }}>Hàng ngoài sổ</Button>}</h4>
            {ls.map((l) => <LineRow key={l.id} l={l} edit={edit} hot={flash.includes(l.id)} put={put} onSerial={() => onExtra({ unit: c, line: l })} onDrop={() => onDrop(l)} />)}
            {!ls.length && <div className="ck-none">{empty.get(c.id) ? <><CheckOutlined style={{ color: 'var(--ok)' }} /> Đã xác nhận trống{edit && <Button size="small" type="text" onClick={() => put({ unit_id: c.id, empty: false })}>Hoàn tác</Button>}</> : <>Sổ ghi ô này trống{edit && <Button size="small" onClick={() => put({ unit_id: c.id, empty: true })} data-testid="ck-empty">Đúng, không có hàng</Button>}</>}</div>}
          </section>)
      })}
      {bare.length > 0 && <section className="ck-cell" data-testid="ck-bare">
        <h4>Ô sổ ghi trống<span className="small muted">{bare.length - blanks.length}/{bare.length} đã xác nhận</span></h4>
        <div className="ck-bare">{bare.map((c) => <button key={c.id} type="button" disabled={!edit} className={empty.get(c.id) ? 'ok' : ''} aria-pressed={!!empty.get(c.id)} onClick={() => put({ unit_id: c.id, empty: !empty.get(c.id) })}>{empty.get(c.id) ? '✓ ' : ''}{c.code}</button>)}</div>
        {edit && <div className="small muted" style={{ marginTop: 6 }}>Bấm ô đúng là không có hàng. Ô có hàng thật thì chọn trên mặt kệ rồi thêm hàng ngoài sổ.</div>}
      </section>}
      {edit && (rest.length > 0 || blanks.length > 0) && <div className="wh-acts">
        {blanks.length > 1 && <Button onClick={() => put(...blanks.map((c) => ({ unit_id: c.id, empty: true })))} data-testid="ck-blanks">{blanks.length} ô trống đều đúng</Button>}
        {rest.length > 0 && <Popconfirm title={`Ghi 0 cho ${rest.length} dòng chưa đếm?`} description="Dùng khi đã tìm hết kệ mà không thấy các hàng này." okText="Ghi 0" cancelText="Không" onConfirm={zero}><Button data-testid="ck-zero">Phần chưa đếm = 0 ({rest.length})</Button></Popconfirm>}
      </div>}
    </div>
  )
}

function LineRow({ l, edit, hot, put, onSerial, onDrop }: { l: CountLine; edit: boolean; hot: boolean; put: (...m: Omit<Mark, 't'>[]) => void; onSerial: () => void; onDrop: () => void }) {
  const serial = isSerial(l.tracking), left = l.serials.filter((s) => s.found === null)
  return (
    <div className={'ck-line' + (hot ? ' hot' : '')} data-line={l.id} data-testid="ck-line">
      <div className="t"><b>{l.code}</b> <span className="muted">{l.name}</span><small>{[l.lot_no && `lô ${l.lot_no}`, l.slot_no && `chỗ ${l.slot_no}`, l.lot_id === null && 'ngoài sổ', l.expiry_date && `hạn ${fdate(l.expiry_date)}`].filter(Boolean).join(' · ')}</small></div>
      <div className="q">
        <span className="small muted">Sổ {q4(l.system, l.unit)}</span>
        {!serial && edit ? <span className="i"><NumInput min={0} precision={4} style={{ width: 118 }} size="large" placeholder="Đếm được" value={l.counted} onChange={(v) => { if (v !== l.counted) put({ line_id: l.id, counted: v }) }} data-testid="ck-qty" />
          {l.lot_id !== null ? <Button size="large" type={l.counted === l.system ? 'primary' : 'default'} ghost={l.counted === l.system} onClick={() => put({ line_id: l.id, counted: l.counted === l.system ? null : l.system })} data-testid="ck-full">Đủ</Button> : <Button size="large" icon={<DeleteOutlined />} aria-label="Xóa dòng" onClick={onDrop} />}</span>
          : <b>{l.counted === null ? (serial ? `${l.serials.length - left.length}/${l.serials.length} serial` : 'chưa đếm') : q4(l.counted, l.unit)}</b>}
        {l.counted !== null && <Diff v={diffOf(l)} unit={l.unit} />}
      </div>
      {serial && <div className="s">
        {l.serials.map((s) => <button key={s.id} type="button" disabled={!edit} className={s.found === null ? '' : s.found ? (s.known ? 'ok' : 'new') : 'no'} title={s.found === null ? 'Chưa đếm' : s.found ? (s.known ? 'Thấy' : 'Thấy ngoài sổ') : 'Không thấy'} onClick={() => put({ serial_id: s.id, found: s.found === null ? true : s.found && s.known ? false : null })}>{s.found === true ? '✓ ' : s.found === false ? '✕ ' : ''}{s.no}</button>)}
        {edit && left.length > 0 && <button type="button" className="lk" onClick={() => put(...left.map((s) => ({ serial_id: s.id, found: true })))}>Thấy đủ</button>}
        {edit && <button type="button" className="lk" onClick={onSerial}>+ Serial khác</button>}
        {edit && l.lot_id === null && <button type="button" className="lk" onClick={onDrop}>Xóa dòng</button>}
      </div>}
    </div>
  )
}

/** Hàng thấy ở kệ mà sổ không ghi; có `line` thì chỉ thêm serial vào dòng đó. */
function ExtraForm({ unit, item, lot, line, busy, onClose, onSave }: { unit: Unit; item?: number; lot?: string; line?: CountLine; busy: boolean; onClose: () => void; onSave: (b: any) => Promise<void> }) {
  const items = useItems().data ?? []
  const [v, setV] = useState({ item: line?.item_id ?? item, lot_no: lot ?? '', slot_no: undefined as number | undefined, qty: null as number | null, serials: [] as string[] })
  const it: Item | undefined = items.find((i) => i.id === v.item), serial = !!it && isSerial(it.tracking)
  const ok = !!it && (serial ? v.serials.length > 0 : !!v.qty) && (!!line || !isLot(it.tracking) || !!v.lot_no.trim())
  return (
    <Sheet title={line ? `Serial thấy thêm · ${line.code}` : `Hàng ngoài sổ ở ${unit.code}`} onClose={onClose} footer={<><Button onClick={onClose}>Hủy</Button><Button type="primary" disabled={!ok} loading={busy} onClick={() => onSave({ line_id: line?.id ?? 0, unit_id: unit.id, item_id: v.item, lot_no: v.lot_no, slot_no: v.slot_no ?? null, counted: v.qty ?? 0, serials: v.serials }).catch(() => {})} data-testid="ck-extra-save">Thêm vào phiếu</Button></>}>
      {!line && <label className="tv-l">Mặt hàng<Select size="large" showSearch filterOption={searchLabel} style={{ width: '100%' }} placeholder="Tìm mã, tên hàng" value={v.item} onChange={(x) => setV({ ...v, item: x })} options={items.filter((i) => i.is_active || i.id === item).map((i) => ({ value: i.id, label: `${i.code} · ${i.name}` }))} data-testid="ck-item" /></label>}
      {!line && it && isLot(it.tracking) && <label className="tv-l">Số lô<Input size="large" maxLength={100} value={v.lot_no} onChange={(e) => setV({ ...v, lot_no: e.target.value })} data-testid="ck-lot" /></label>}
      {!line && unit.slots > 1 && <label className="tv-l">Chỗ trong ô<Select size="large" allowClear style={{ width: '100%' }} placeholder="Không bắt buộc" value={v.slot_no} onChange={(x) => setV({ ...v, slot_no: x })} options={Array.from({ length: unit.slots }, (_, i) => ({ value: i + 1, label: `Chỗ ${i + 1}` }))} /></label>}
      {serial ? <label className="tv-l">Serial<Select size="large" mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', ';', '\n', ' ']} style={{ width: '100%' }} placeholder="Gõ hoặc quét, Enter để thêm" value={v.serials} onChange={(x) => setV({ ...v, serials: x })} data-testid="ck-serials" /></label>
        : it && <label className="tv-l">Số lượng thấy<NumInput size="large" min={0} precision={4} style={{ width: '100%' }} addonAfter={it.unit} value={v.qty} onChange={(x) => setV({ ...v, qty: x })} data-testid="ck-extra-qty" /></label>}
      <div className="wh-note small">Hoàn tất phiếu thì hàng này được cộng vào tồn ở {unit.code}. Nếu chỉ là để nhầm chỗ, hãy đếm cả chỗ cũ hoặc lập phiếu chuyển kho.</div>
    </Sheet>
  )
}

const lineCols = [
  { title: 'Mặt hàng', dataIndex: 'code', m: 'title' as const, render: (_: any, l: CountLine) => <><b>{l.code}</b> <span className="muted">{l.name}</span>{l.lot_id === null && <Tag style={{ marginLeft: 6 }}>ngoài sổ</Tag>}</> },
  { title: 'Lô', dataIndex: 'lot_no', m: 'sub' as const, render: (v: string) => v && `Lô ${v}` },
  { title: 'Vị trí', m: 'sub' as const, render: (_: any, l: CountLine) => place(l.unit_code, l.slot_no) },
  { title: 'Sổ', dataIndex: 'system', align: 'right' as const, m: undefined, render: (v: number, l: CountLine) => q4(v, l.unit) },
  { title: 'Đếm', dataIndex: 'counted', align: 'right' as const, m: undefined, render: (v: number | null, l: CountLine) => (v === null ? <span className="muted">chưa đếm</span> : <b>{q4(v, l.unit)}</b>) },
  { title: 'Lệch', align: 'right' as const, m: 'right' as const, render: (_: any, l: CountLine) => l.counted !== null && <Diff v={diffOf(l)} unit={l.unit} /> },
]
function LineTable({ lines, onOpen }: { lines: CountLine[]; onOpen: (l: CountLine) => void }) {
  const [kw, setKw] = useState('')
  const [left, setLeft] = useState(false)
  const rows = lines.filter((l) => (!left || l.counted === null) && (!kw || has(kw, l.code, l.name, l.lot_no, l.unit_code) || l.serials.some((s) => has(kw, s.no))))
  return <><div className="ck-find"><Input.Search allowClear placeholder="Tìm hàng, lô, serial, vị trí" value={kw} onChange={(e) => setKw(e.target.value)} /><Checkbox checked={left} onChange={(e) => setLeft(e.target.checked)}>Chưa đếm</Checkbox></div>
    <div className="card"><DataTable<CountLine> rowKey="id" size="small" dataSource={rows} pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} onRow={(l) => ({ onClick: () => onOpen(l), style: { cursor: 'pointer' } })} columns={lineCols} /></div></>
}
function DiffTable({ id, rows, worth, exp, draft, onOpen }: { id: number; rows: CountLine[]; worth: number; exp: boolean; draft: boolean; onOpen: (l: CountLine) => void }) {
  const { message } = App.useApp()
  const cost = (l: CountLine) => diffOf(l) * (l.unit_cost ?? 0), up = rows.reduce((a, l) => a + Math.max(0, cost(l)), 0)
  return <>
    <div className="grid-stats" style={{ marginBottom: 12 }}><div className="stat"><div className="l">Giá trị thừa</div><div className="v">{money(up)}</div></div><div className="stat"><div className="l">Giá trị thiếu</div><div className="v">{money(worth - up)}</div></div><div className="stat"><div className="l">Chênh lệch</div><div className="v">{money(worth)}</div></div></div>
    {exp && rows.length > 0 && <Button icon={<DownloadOutlined />} style={{ marginBottom: 10 }} onClick={() => download(`/wh/counts/${id}/diff`).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
    {draft && <div className="small muted" style={{ marginBottom: 8 }}>Số tạm tính, tồn kho chưa đổi cho tới khi hoàn tất.</div>}
    <div className="card"><DataTable<CountLine> rowKey="id" size="small" dataSource={rows} pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} onRow={(l) => ({ onClick: () => onOpen(l), style: { cursor: 'pointer' } })} columns={[...lineCols,
      { title: 'Serial', m: 'wide', render: (_, l) => l.serials.filter((s) => s.found !== null && s.found !== s.known).map((s) => (s.known ? 'thiếu ' : 'thừa ') + s.no).join(', ') },
      { title: 'Đơn giá', dataIndex: 'unit_cost', align: 'right', m: 'more', render: (v) => (v ? money(v) : '') }, { title: 'Giá trị lệch', align: 'right', m: undefined, render: (_, l) => (l.unit_cost ? money(cost(l)) : '') }]} /></div>
  </>
}

/** Sơ đồ kho tô theo tiến độ đếm. Bấm kệ để mở. */
function CountMap({ site, units, state, sel, onSel }: { site: number; units: Unit[]; state: Map<number, CountState>; sel: number | null; onSel: (u: number | null) => void }) {
  const root = units.find((u) => u.kind === 'ROOT')
  const dq = useDrawing(root?.id)
  const [mode, setMode] = useState(() => (localStorage.getItem('wh-map') === '3d' ? '3d' : '2d'))
  const inner = useMemo(() => (childrenOf(units).get(root?.id ?? 0) ?? []).filter((u) => u.kind !== 'CELL'), [units, root])
  const drawing = useMemo(() => dq.data && arrange(inner, dq.data), [dq.data, inner])
  const mark = JSON.stringify([...state]) // số liệu tải lại mà trạng thái không đổi thì không dựng lại cảnh
  const paint = useMemo(() => new Map([...state].map(([k, s]) => [k, COUNT_STATE[s].c])), [mark]) // eslint-disable-line react-hooks/exhaustive-deps
  const none = useMemo<Lot[]>(() => [], [])
  useEffect(() => { localStorage.setItem('wh-map', mode) }, [mode])
  if (!drawing || !root) return <div className="fm fm-load"><Spin /></div>
  return (
    <div>
      <Segmented value={mode} onChange={(v) => setMode(String(v))} options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]} style={{ marginBottom: 8 }} data-testid="ck-mode" />
      {mode === '3d' ? <Suspense fallback={<div className="fm fm-load"><Spin /></div>}><Map3D scope={root.id} units={units} drawing={drawing} lots={none} sel={sel} onSel={onSel} level={0} color="fill" paint={paint} /></Suspense>
        : <FloorMap scope={root.id} units={units} drawing={drawing} sel={sel ? [`u${sel}`] : []} onSel={(k) => onSel(k[0] ? Number(k[0].slice(1)) : null)} paint={paint} label={`Tiến độ kiểm kê kho ${site}`} />}
      <div className="wm-leg">{(Object.keys(COUNT_STATE) as CountState[]).map((s) => <span key={s} className="chip"><i style={{ background: COUNT_STATE[s].c }} />{COUNT_STATE[s].t}</span>)}</div>
    </div>
  )
}
