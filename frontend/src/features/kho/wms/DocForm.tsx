import { Alert, App, AutoComplete, Button, DatePicker, Empty, Input, Popconfirm, Select, Spin } from 'antd'
import { AimOutlined, CopyOutlined, DeleteOutlined, EnvironmentOutlined, PlusOutlined, PrinterOutlined, SplitCellsOutlined, TagOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep } from '../../../app/motion'
import { NumInput } from '../../../components/NumInput'
import { SideDrawer } from '../../../components/Popup'
import { fdate, fdatetime, iso, money } from '../../../utils/format'
import { ItemForm } from './Items'
import { LotPicker } from './LotPicker'
import { PlacePicker } from './Places'
import { goodsLabels, LabelSheet, PrintSlip } from './Print'
import { ScanBar } from './Scan'
import { NEXT, useAsk, useConfirmed, useMay, useSteps } from './steps'
import { CODE, DOC_NAME, isExpired, isLot, isSerial, optionsOf, place, q4, REF, round4, searchLabel, StatusOf, useConfig, useItems, useLots, useSites, useTree, type DocHead, type DocLine, type Item, type Kind, type Lot } from './wh'

type Line = DocLine & { key: number; pool?: string[] }
let seq = 1
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
const lineOf = (i: Item, p: Partial<Line> = {}): Line => ({ key: seq++, item_id: i.id, code: i.code, name: i.name, unit: i.unit, tracking: i.tracking, qty: 1, unit_id: null, unit_code: null, slot_no: null, lot_id: null, lot_no: '', expiry_date: null, warranty_date: null, unit_cost: i.last_cost, serials: [], note: '', from_unit_id: null, from_code: null, available: null, ...p })
const lineOfLot = (l: Lot, qty: number, serials: string[]): Line => ({ key: seq++, item_id: l.item_id, code: l.code, name: l.name, unit: l.unit, tracking: l.tracking, qty, unit_id: null, unit_code: null, slot_no: null, lot_id: l.lot_id, lot_no: l.lot_no, expiry_date: l.expiry_date, warranty_date: null, unit_cost: null, serials: isSerial(l.tracking) ? serials : [], note: '', from_unit_id: l.unit_id, from_code: place(l.unit_code, l.slot_no), available: l.available, pool: l.serials })

/** Lập, sửa, xem phiếu nhập / xuất / chuyển. */
export function DocForm({ kind, id, onClose, onOpen }: { kind: Kind; id: number | null; onClose: () => void; onOpen: (id: number) => void }) {
  const q = useQuery({ queryKey: ['wh', 'doc', id], enabled: !!id, queryFn: () => api.get<{ doc: DocHead; lines: DocLine[] }>(`/wh/docs/${id}`) })
  if (id && !q.data) return <SideDrawer width="min(1000px, 100vw)" title={DOC_NAME[kind]} onClose={onClose}>{q.error ? <Alert type="error" showIcon message={(q.error as any).message} /> : <Spin style={{ display: 'block', margin: 60 }} />}</SideDrawer>
  return <Form key={`${id ?? 'new'}-${q.data?.doc.status ?? ''}`} kind={kind} doc={q.data?.doc ?? null} saved={q.data?.lines ?? []} onClose={onClose} onOpen={onOpen} />
}

function Form({ kind, doc, saved, onClose, onOpen }: { kind: Kind; doc: DocHead | null; saved: DocLine[]; onClose: () => void; onOpen: (id: number) => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const nav = useNavigate()
  const ask = useAsk()
  const confirmed = useConfirmed()
  const may = useMay(kind)
  const steps = useSteps(kind)
  const code = CODE[kind]
  const cfg = useConfig().data
  const sites = (useSites().data ?? []).filter((s) => s.is_active || s.id === doc?.site_id || s.id === doc?.to_site_id)
  const items = useItems().data ?? []
  const key = useRef(newKey())
  const head = !doc ? can(code, 'A') : doc.status !== 'DONE' && can(code, 'E')
  const edit = head && (!doc || doc.status === 'DRAFT')
  const [v, setV] = useState(() => ({ code: '', site_id: doc?.site_id ?? null as number | null, to_site_id: doc?.to_site_id ?? null as number | null, doc_date: doc?.doc_date ?? iso(dayjs()), ref_type: doc?.ref_type ?? Object.keys(REF[kind])[0] ?? '', ref_no: doc?.ref_no ?? '', partner: doc?.partner ?? '', person_id: doc?.person_id ?? null as number | null, note: doc?.note ?? '' }))
  const [lines, setLines] = useState<Line[]>(() => saved.map((l) => ({ ...l, key: seq++, from_code: l.from_code })))
  const now = useRef(lines) // quét liên tiếp: mã sau phải thấy kết quả của mã trước
  now.current = lines
  const put = (f: (ls: Line[]) => Line[]) => { now.current = f(now.current); setLines(now.current); setDirty(true) }
  const [dirty, setDirty] = useState(false)
  const set = (p: Partial<typeof v>) => { setV((x) => ({ ...x, ...p })); setDirty(true) }
  const up = (k: number, p: Partial<Line>) => put((ls) => ls.map((l) => (l.key === k ? { ...l, ...p } : l)))
  const [pick, setPick] = useState<Line | null>(null)
  const [lots, setLots] = useState(false)
  const [labels, setLabels] = useState(false)
  const [slip, setSlip] = useState(false)
  const [newItem, setNewItem] = useState(false)
  const [warn, setWarn] = useState<string[]>([])
  useEffect(() => { if (!v.site_id && sites.length === 1) setV((x) => ({ ...x, site_id: sites[0].id, to_site_id: x.to_site_id ?? sites[0].id })) }, [sites.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const site = sites.find((s) => s.id === v.site_id)
  const target = kind === 'MOVE' ? v.to_site_id : v.site_id // kho có chỗ cất
  // Serial còn trong kho của các lô trên phiếu đang sửa
  const stock = useLots({ site_id: v.site_id }, edit && kind !== 'IN' && !!v.site_id && lines.some((l) => isSerial(l.tracking) && !l.pool))
  const poolOf = (l: Line) => [...new Set([...(l.pool ?? stock.data?.find((x) => x.lot_id === l.lot_id)?.serials ?? []), ...l.serials])]
  const itemOf = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const auto = (l: Line) => (itemOf.get(l.item_id)?.code_source || cfg?.source) === 'INTERNAL'
  const total = lines.reduce((a, l) => a + (l.qty ?? 0) * (l.unit_cost ?? 0), 0)

  const problem = !v.site_id ? 'Chọn kho' : kind === 'MOVE' && !v.to_site_id ? 'Chọn kho đến' : !lines.length ? 'Thêm mặt hàng'
    : (() => { for (const [i, l] of lines.entries()) {
      const at = `Dòng ${i + 1}: `
      if (!l.qty || l.qty <= 0) return at + 'nhập số lượng'
      if (kind === 'IN' && !l.unit_id) return at + 'chọn chỗ cất'
      if (kind === 'IN' && isLot(l.tracking) && !l.lot_no.trim() && !auto(l)) return at + 'nhập số lô'
      if (isSerial(l.tracking) && !(kind === 'IN' && auto(l)) && l.serials.length !== l.qty) return at + `chọn đủ serial (${l.serials.length}/${q4(l.qty)})`
      if (kind !== 'IN' && l.available !== null && l.qty > l.available + 1e-6) return at + `chỉ còn ${q4(l.available)}`
    } return '' })()

  const changeSite = async (p: { site_id?: number; to_site_id?: number }) => {
    if (p.site_id && p.site_id !== v.site_id) {
      if (lines.length && !(await ask('Đổi kho?', 'Các dòng hàng đang có trên phiếu sẽ bị xóa.', 'Đổi kho'))) return
      put(() => [])
    }
    if (p.to_site_id && p.to_site_id !== v.to_site_id) put((ls) => ls.map((l) => ({ ...l, unit_id: null, unit_code: null, slot_no: null })))
    set(kind === 'MOVE' && p.site_id && !v.to_site_id ? { ...p, to_site_id: p.site_id } : p)
  }

  const tree = useTree(edit && kind !== 'OUT' ? target : null, { open: 1, doc: doc?.id }).data ?? []
  // Kho chưa chia khu, kệ: chính kho là chỗ cất, dòng nào chưa có chỗ thì tự đặt vào kho
  const bare = tree.find((u) => u.kind === 'ROOT' && u.leaf && u.open)
  useEffect(() => {
    if (bare && (kind === 'IN' || target !== v.site_id) && lines.some((l) => !l.unit_id)) put((ls) => ls.map((l) => (l.unit_id ? l : { ...l, unit_id: bare.id, unit_code: bare.code, slot_no: null })))
  }, [bare?.id, lines, target]) // eslint-disable-line react-hooks/exhaustive-deps
  const spots = tree.filter((u) => u.open && (u.kind === 'RACK' || u.kind === 'AREA'))
  /** Đề xuất chỗ cất cho các dòng chưa có vị trí. Chỉ định `root` (kệ, khu) mà dòng nào cũng có chỗ rồi thì xếp lại cả phiếu vào đó. */
  const auto_ = useMutation({
    mutationFn: async (root: number | undefined) => {
      const ls = now.current
      let want = ls.map((l, i) => (!l.unit_id && l.qty ? i : -1)).filter((i) => i >= 0)
      if (!want.length && root) want = ls.map((l, i) => (l.qty ? i : -1)).filter((i) => i >= 0)
      if (!want.length) throw new Error('Dòng nào cũng đã có chỗ cất')
      const r = await api.post<{ placed: { line: number; unit_id: number; unit_code: string; slot_no: number }[]; left: number[]; warnings: string[] }>('/wh/putaway', { site_id: target, doc_id: doc?.id ?? 0, root_id: root ?? 0, place: want, lines: ls.map((l) => ({ item_id: l.item_id, qty: l.qty ?? 0, lot_no: l.lot_no, expiry_date: l.expiry_date, unit_id: l.unit_id, slot_no: l.slot_no, from_unit_id: l.from_unit_id })) })
      const at = new Map(r.placed.map((p) => [ls[p.line].key, p]))
      put((x) => x.map((l) => { const p = at.get(l.key); return p ? { ...l, unit_id: p.unit_id, unit_code: p.unit_code, slot_no: p.slot_no || null } : l }))
      return r
    },
    onSuccess: (r) => { setWarn(r.warnings); if (r.placed.length) message.success(`Đã xếp chỗ cho ${r.placed.length} dòng`); if (r.left.length) message.warning(`${r.left.length} dòng chưa tìm được chỗ, hãy chọn tay hoặc tách dòng`) },
    onError: (e: any) => { message.error(e.message) },
  })

  /** Số lượng nhiều hơn một chỗ (pallet) chứa được: tách thành nhiều dòng, mỗi dòng một chỗ. */
  const perPlace = (l: Line) => { const i = itemOf.get(l.item_id); return i?.per_pallet ? (i.per_carton || 1) * i.per_pallet : 0 }
  const canSplit = (l: Line) => kind === 'IN' && !isSerial(l.tracking) && perPlace(l) > 0 && (l.qty ?? 0) > perPlace(l) && (l.qty ?? 0) / perPlace(l) <= 200
  const split = (l: Line) => {
    const n = perPlace(l), out: Line[] = []
    for (let left = l.qty ?? 0; left > 1e-6; left = round4(left - n)) out.push({ ...l, id: undefined, key: seq++, qty: round4(Math.min(n, left)), unit_id: null, unit_code: null, slot_no: null })
    put((ls) => ls.flatMap((x) => (x.key === l.key ? out : [x])))
  }

  /** Chọn lại hàng đã có trên phiếu thì cộng số lượng. Dòng đã ghi số lô thì giữ nguyên, vì có thể là lô khác. */
  const addItem = (i: Item) => {
    const at = now.current.find((l) => l.item_id === i.id && !l.lot_no.trim())
    if (!at) return put((ls) => [...ls, lineOf(i)])
    const qty = round4((at.qty ?? 0) + 1)
    up(at.key, { qty })
    message.success(`${i.code}: +1, thành ${q4(qty, i.unit)}`)
  }

  const addLots = (xs: { lot: Lot; qty: number; serials: string[] }[]) => put((ls) => {
    const out = [...ls]
    for (const x of xs) {
      const i = out.findIndex((l) => l.lot_id === x.lot.lot_id)
      if (i < 0) { out.push(lineOfLot(x.lot, x.qty, x.serials)); continue }
      const o = out[i], ser = [...new Set([...o.serials, ...x.serials])]
      out[i] = { ...o, serials: ser, pool: x.lot.serials, qty: isSerial(o.tracking) ? ser.length : Math.min(x.lot.available, round4((o.qty ?? 0) + x.qty)) }
    }
    return out
  })

  const scan = async (raw: string) => {
    if (!v.site_id) throw new Error('Chọn kho trước khi quét')
    const r = await api.get<{ kind: string; data: any; lot_no: string; serial: string; qty: number }>('/wh/scan' + qs({ code: raw, for: kind, site_id: v.site_id }))
    if (kind === 'IN') {
      const it = itemOf.get(r.data.item_id) ?? (await qc.fetchQuery<Item[]>({ queryKey: ['wh', 'items'], queryFn: () => api.get('/wh/items') })).find((i) => i.id === r.data.item_id)
      if (!it) throw new Error('Không tải được mặt hàng')
      if (!it.is_active) throw new Error(`${it.code} đã ngừng dùng`)
      if (site && it.kind !== site.kind) throw new Error(`${it.code} không thuộc loại hàng của kho ${site.code}`)
      if (r.serial && now.current.some((l) => l.item_id === it.id && l.serials.some((s) => s.toLowerCase() === r.serial.toLowerCase()))) throw new Error(`Serial ${r.serial} đã có trên phiếu`)
      const add = isSerial(it.tracking) ? 1 : r.qty || 1
      const at = now.current.find((l) => l.item_id === it.id && (!r.lot_no || !l.lot_no || l.lot_no.toLowerCase() === r.lot_no.toLowerCase()))
      const ser = r.serial ? [r.serial] : []
      if (at) up(at.key, { lot_no: at.lot_no || r.lot_no, serials: [...at.serials, ...ser], qty: isSerial(it.tracking) && ser.length ? Math.max(at.serials.length + 1, at.serials.length === at.qty ? (at.qty ?? 0) + 1 : at.qty ?? 0) : round4((at.qty ?? 0) + add) })
      else put((ls) => [...ls, lineOf(it, { qty: add, lot_no: isLot(it.tracking) ? r.lot_no : '', serials: ser })])
      return `${it.code}: +${q4(add, it.unit)}`
    }
    const usedOf = (l: Lot) => now.current.filter((x) => x.lot_id === l.lot_id).reduce((a, x) => a + (x.qty ?? 0), 0)
    if (r.kind === 'place') {
      const all = (r.data as Lot[]), good = all.filter((l) => !isExpired(l.expiry_date) && usedOf(l) < l.available)
      const old = all.filter((l) => isExpired(l.expiry_date))
      if (!good.length) throw new Error(old.length ? 'Vị trí này chỉ còn hàng hết hạn' : 'Hàng ở vị trí này đã có đủ trên phiếu')
      addLots(good.map((lot) => ({ lot, qty: round4(lot.available - usedOf(lot)), serials: lot.serials })))
      return `Đã lấy ${good.length} lô${old.length ? `, bỏ qua ${old.length} lô hết hạn` : ''}`
    }
    const ls = r.data as Lot[]
    const taken = new Set(now.current.flatMap((l) => l.serials))
    if (r.serial && taken.has(r.serial)) throw new Error(`Serial ${r.serial} đã có trên phiếu`)
    const lot = ls.find((l) => (r.serial ? l.serials.includes(r.serial) : usedOf(l) + 1e-6 < l.available))
    if (!lot) throw new Error(`${ls[0].code} đã lấy hết số còn dùng được`)
    const one = isSerial(lot.tracking) ? r.serial || lot.serials.find((s) => !taken.has(s)) : undefined
    if (isSerial(lot.tracking) && !one) throw new Error(`${lot.code} không còn serial trống`)
    const n = Math.min(1, round4(lot.available - usedOf(lot)))
    addLots([{ lot, qty: n, serials: one ? [one] : [] }])
    return `${lot.code}${one ? ` · ${one}` : lot.lot_no ? ` · lô ${lot.lot_no}` : ''}: +${q4(n, lot.unit)}`
  }

  const send = async (then?: 'submit') => {
    if (then && kind === 'MOVE' && lines.some((l) => !l.unit_id) && !(await ask('Có dòng chưa chọn vị trí đến', 'Hàng của các dòng này sẽ ở lại chỗ cũ.'))) return null
    const body = { kind, ...v, client_key: key.current, lines: edit ? lines.map((l) => ({ item_id: l.item_id, qty: l.qty ?? 0, unit_id: l.unit_id, slot_no: l.slot_no, lot_id: l.lot_id, lot_no: l.lot_no, expiry_date: l.expiry_date, warranty_date: l.warranty_date, unit_cost: l.unit_cost, serials: l.serials, note: l.note })) : undefined }
    const r = await confirmed((confirm) => (doc ? api.put<{ id: number; code: string; warnings: string[] | null }>(`/wh/docs/${doc.id}`, { ...body, confirm }) : api.post('/wh/docs', { ...body, confirm })))
    if (!r) return null
    if (then) await api.post('/wh/docs/step', { ids: [r.id], kind, step: then }).catch((e) => { message.error(`Đã lưu ${r.code} nhưng chưa gửi duyệt được: ${e.message}`, 8); then = undefined })
    return { ...r, then }
  }
  const save = useMutation({
    mutationFn: send,
    onSuccess: (r) => {
      if (!r) return
      message.success(r.then ? `Đã lưu và gửi duyệt ${r.code}` : `Đã lưu ${r.code}`)
      if (r.warnings?.length) message.warning(r.warnings.join('\n'), 8)
      setDirty(false); qc.invalidateQueries({ queryKey: ['wh'] })
      if (doc || r.then) onClose(); else onOpen(r.id)
    },
    onError: (e: any) => { message.error(e.message, 6) },
  })
  const del = useMutation({ mutationFn: () => api.del(`/wh/docs/${doc!.id}`), onSuccess: () => { message.success(`Đã xóa ${doc!.code}`); qc.invalidateQueries({ queryKey: ['wh'] }); onClose() }, onError: (e: any) => { message.error(e.message) } })
  const close = async () => { if (!dirty || (await ask('Đóng phiếu?', 'Những thay đổi chưa lưu sẽ mất.', 'Đóng, không lưu'))) onClose() }

  const next = doc && NEXT[doc.status]
  const footer = <div className="wh-foot">
    {doc?.status === 'DRAFT' && can(code, 'D') && <Popconfirm title={`Xóa ${doc.code}?`} okText="Xóa" cancelText="Không" onConfirm={() => del.mutate()}><Button danger size="large" icon={<DeleteOutlined />} aria-label="Xóa phiếu" /></Popconfirm>}
    {doc && (doc.status === 'PENDING' || doc.status === 'READY') && may('back') && <Button size="large" loading={steps.isPending} onClick={() => steps.mutate({ step: 'back', docs: [doc] })}>Trả về {doc.status === 'READY' ? 'chờ duyệt' : 'nháp'}</Button>}
    {head && (edit || dirty) && <Button size="large" disabled={edit && !!problem} loading={save.isPending} onClick={() => save.mutate(undefined)} data-testid="wh-doc-save">{edit ? 'Lưu nháp' : 'Lưu phần đầu phiếu'}</Button>}
    {edit ? may('submit') && <Button size="large" type="primary" disabled={!!problem} loading={save.isPending} onClick={() => save.mutate('submit')} data-testid="wh-doc-submit">{problem || 'Lưu và gửi duyệt'}</Button>
      : next && may(next.step) && <Button size="large" type="primary" disabled={dirty} loading={steps.isPending} onClick={() => steps.mutate({ step: next.step, docs: [{ ...doc!, stay: saved.filter((l) => !l.unit_id).length }] })} data-testid="wh-doc-next">{next.t}</Button>}
  </div>

  const siteOpts = sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))
  // Hàng của phiếu trên sơ đồ: phiếu xuất, chuyển thì là chỗ cần tới lấy; phiếu nhập thì sau khi hoàn tất mới có lô
  const onMap = doc && (kind === 'IN') === (doc.status === 'DONE') ? saved.filter((l) => l.lot_id) : []
  const goods = kind === 'IN' && doc ? goodsLabels(saved) : []
  return (
    <SideDrawer width="min(1000px, 100vw)" onClose={close} className="wh-doc" title={<span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>{doc?.code ?? `${DOC_NAME[kind]} mới`}{doc && <StatusOf v={doc.status} />}</span>} footer={footer}
      extra={doc && <span style={{ display: 'inline-flex', gap: 6 }}>{goods.length > 0 && <Button icon={<TagOutlined />} disabled={dirty} onClick={() => setLabels(true)}>In tem</Button>}{onMap.length > 0 && can('1719') && <Button icon={<EnvironmentOutlined />} disabled={dirty} onClick={() => nav('/f/1719' + qs({ s: kind === 'IN' ? target : v.site_id, m: '3d', lots: onMap.map((l) => `${l.lot_id}:${l.qty}`).join(','), t: doc.code }))} data-testid="wh-doc-map">Sơ đồ</Button>}<Button icon={<PrinterOutlined />} disabled={dirty} onClick={() => setSlip(true)} aria-label="In phiếu" /></span>}>
      <div className="wh-head">
        <label className="tv-l">{kind === 'MOVE' ? 'Từ kho' : 'Kho'}<Select size="large" disabled={!edit} style={{ width: '100%' }} value={v.site_id} onChange={(x) => changeSite({ site_id: x })} options={siteOpts} placeholder="Chọn kho" data-testid="wh-doc-site" /></label>
        {kind === 'MOVE' ? <label className="tv-l">Đến kho<Select size="large" disabled={!edit} style={{ width: '100%' }} value={v.to_site_id} onChange={(x) => changeSite({ to_site_id: x })} options={siteOpts} placeholder="Chọn kho" data-testid="wh-doc-to" /></label>
          : <label className="tv-l">{kind === 'IN' ? 'Loại nhập' : 'Loại xuất'}<Select size="large" disabled={!head} style={{ width: '100%' }} value={v.ref_type} onChange={(x) => set({ ref_type: x })} options={optionsOf(REF[kind])} /></label>}
        <label className="tv-l">Ngày<DatePicker size="large" disabled={!head} style={{ width: '100%' }} format="DD/MM/YYYY" allowClear={false} inputReadOnly value={dayjs(v.doc_date)} onChange={(d) => d && set({ doc_date: iso(d) })} /></label>
        {!doc && <label className="tv-l">Mã phiếu<Input size="large" maxLength={50} value={v.code} onChange={(e) => set({ code: e.target.value })} placeholder="Tự đánh số" /></label>}
        {kind !== 'MOVE' && <label className="tv-l">{kind === 'IN' ? 'Nhà cung cấp' : 'Bộ phận / khách nhận'}<AutoComplete size="large" disabled={!head} style={{ width: '100%' }} value={v.partner} onChange={(x) => set({ partner: x ?? '' })} options={(cfg?.lists.partners ?? []).map((x) => ({ value: x }))} filterOption={searchLabel} /></label>}
        <label className="tv-l">Số tham chiếu<Input size="large" disabled={!head} maxLength={100} value={v.ref_no} onChange={(e) => set({ ref_no: e.target.value })} placeholder="Số đơn, số hóa đơn" /></label>
        <label className="tv-l">Người phụ trách<Select size="large" allowClear showSearch disabled={!head} style={{ width: '100%' }} value={v.person_id} onChange={(x) => set({ person_id: x ?? null })} filterOption={searchLabel} options={(cfg?.lists.people ?? []).map((p) => ({ value: p.id, label: p.name }))} /></label>
        <label className="tv-l">Ghi chú<Input size="large" disabled={!head} maxLength={1000} value={v.note} onChange={(e) => set({ note: e.target.value })} /></label>
      </div>

      {edit && <div className="wh-tools">
        <ScanBar onScan={scan} placeholder={kind === 'IN' ? 'Quét mã hàng, tem lô' : 'Quét hàng, lô, serial hoặc vị trí'} />
        <div className="row">
          {kind === 'IN' ? <div className="add">
            <Select size="large" showSearch value={null} placeholder="Thêm mặt hàng" style={{ flex: 1, minWidth: 0 }} filterOption={searchLabel} data-testid="wh-add-item" disabled={!v.site_id}
              onChange={(x: number | null) => { const i = x && itemOf.get(x); if (i) addItem(i) }} notFoundContent={<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có mặt hàng phù hợp với kho này" />}
              options={items.filter((i) => i.is_active && (!site || i.kind === site.kind)).map((i) => ({ value: i.id, label: `${i.code} · ${i.name}`, search: `${i.code} ${i.name} ${i.barcode ?? ''}` }))} />
            {can('1718', 'A') && <Button size="large" icon={<PlusOutlined />} aria-label="Tạo mặt hàng mới" onClick={() => setNewItem(true)} />}
          </div> : <Button size="large" type="primary" ghost icon={<PlusOutlined />} disabled={!v.site_id} onClick={() => setLots(true)} data-testid="wh-add-lots">Chọn hàng trong kho</Button>}
          {bare && <span className="small muted" style={{ alignSelf: 'center' }} data-testid="wh-bare">Kho chưa chia kệ, hàng được cất thẳng vào kho.</span>}
          {kind !== 'OUT' && !bare && <Button size="large" icon={<AimOutlined />} disabled={!lines.some((l) => !l.unit_id && l.qty) || !target} loading={auto_.isPending} onClick={() => auto_.mutate(undefined)} data-testid="wh-auto">Tự xếp chỗ</Button>}
          {kind !== 'OUT' && spots.length > 0 && <Select size="large" showSearch value={null} placeholder="Xếp vào kệ, khu" style={{ flex: '1 1 150px', minWidth: 0 }} filterOption={searchLabel} disabled={!lines.some((l) => l.qty) || auto_.isPending} onChange={(x: number | null) => x && auto_.mutate(x)} data-testid="wh-into"
            options={spots.map((u) => ({ value: u.id, label: u.name !== u.code ? `${u.code} · ${u.name}` : u.code }))} />}
        </div>
      </div>}
      <Keep>{warn.length > 0 && <Alert type="warning" showIcon closable onClose={() => setWarn([])} style={{ marginBottom: 12 }} message={warn.map((w, i) => <div key={i}>{w}</div>)} />}</Keep>

      {!lines.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={edit ? 'Quét mã hoặc thêm mặt hàng để bắt đầu' : 'Phiếu không có dòng nào'} />}
      <div className="wh-lines">{lines.map((l, i) => {
        const ser = isSerial(l.tracking), lot = isLot(l.tracking)
        return (
          <div key={l.key} className="wh-line" data-testid="wh-line">
            <div className="h"><span className="n">{i + 1}</span><div className="t"><b>{l.code}</b> {l.name}
              {kind !== 'IN' && <div className="small muted">{[l.lot_no && `Lô ${l.lot_no}`, l.expiry_date && `HSD ${fdate(l.expiry_date)}`, l.from_code && `ở ${l.from_code}`, l.available !== null && doc?.status !== 'DONE' && `dùng được ${q4(l.available, l.unit)}`].filter(Boolean).join(' · ')}{isExpired(l.expiry_date) && <b style={{ color: 'var(--bad)' }}> · Hết hạn</b>}</div>}</div>
              {edit && kind === 'IN' && <Button type="text" icon={<CopyOutlined />} title="Thêm dòng cùng hàng: lô khác, chỗ khác" aria-label={`Thêm dòng cùng hàng với dòng ${i + 1}`} onClick={() => { const it = itemOf.get(l.item_id); if (it) put((ls) => ls.flatMap((x) => (x.key === l.key ? [x, lineOf(it, { unit_cost: l.unit_cost })] : [x]))) }} data-testid="wh-dup" />}
              {edit && <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Xóa dòng ${i + 1}`} onClick={() => put((ls) => ls.filter((x) => x.key !== l.key))} />}</div>
            <div className="g">
              <label className="tv-l">Số lượng<NumInput disabled={!edit || (ser && kind !== 'IN')} min={0} precision={ser ? 0 : 4} addonAfter={l.unit} style={{ width: '100%' }} value={l.qty} onChange={(x) => up(l.key, { qty: x })} data-testid="wh-qty" /></label>
              {kind !== 'OUT' && <div className="tv-l">{kind === 'IN' ? 'Chỗ cất' : 'Vị trí đến'}<Button block className="wh-at" disabled={!edit || !target} icon={<EnvironmentOutlined />} onClick={() => setPick(l)} data-testid="wh-at">{place(l.unit_code, l.slot_no) || (edit ? 'Chọn' : 'Ở lại chỗ cũ')}</Button></div>}
              {kind === 'IN' && lot && <label className="tv-l">Số lô<Input disabled={!edit} maxLength={100} value={l.lot_no} onChange={(e) => up(l.key, { lot_no: e.target.value })} placeholder={auto(l) ? 'Tự sinh khi lưu' : 'Theo nhà CC'} data-testid="wh-lotno" /></label>}
              {kind === 'IN' && <>
                <label className="tv-l">Hạn dùng<DatePicker disabled={!edit} style={{ width: '100%' }} format="DD/MM/YYYY" placeholder="Không có" value={l.expiry_date ? dayjs(l.expiry_date) : null} onChange={(d) => up(l.key, { expiry_date: d ? iso(d) : null })} /></label>
                <label className="tv-l">Đơn giá<NumInput disabled={!edit} min={0} money addonAfter="đ" style={{ width: '100%' }} value={l.unit_cost} onChange={(x) => up(l.key, { unit_cost: x })} /></label>
              </>}
              <label className="tv-l">Ghi chú<Input disabled={!edit} maxLength={500} value={l.note} onChange={(e) => up(l.key, { note: e.target.value })} /></label>
            </div>
            {ser && <label className="tv-l">Serial ({l.serials.length}{l.qty ? `/${q4(l.qty)}` : ''})<Select mode={kind === 'IN' ? 'tags' : 'multiple'} disabled={!edit} style={{ width: '100%' }} value={l.serials} tokenSeparators={[',', ';', ' ', '\n']} maxTagCount={30} placeholder={kind === 'IN' ? (auto(l) ? 'Để trống thì tự sinh khi lưu' : 'Gõ hoặc dán nhiều serial, cách nhau dấu phẩy') : 'Chọn serial'} open={kind === 'IN' ? false : undefined} data-testid="wh-serials"
              options={kind === 'IN' ? [] : poolOf(l).map((s) => ({ value: s }))} onChange={(x: string[]) => { const s = [...new Set(x.map((t) => t.trim()).filter(Boolean))]; up(l.key, { serials: s, ...(s.length || kind !== 'IN' ? { qty: s.length || null } : {}) }) }} /></label>}
            {edit && canSplit(l) && <Button size="small" icon={<SplitCellsOutlined />} onClick={() => split(l)}>Một chỗ chứa {q4(perPlace(l), l.unit)}: tách thành {Math.ceil((l.qty ?? 0) / perPlace(l))} dòng</Button>}
          </div>
        )
      })}</div>
      {lines.length > 0 && <div className="sl-total"><div><span>Số dòng</span><b>{lines.length}</b></div>{kind === 'IN' && total > 0 && <div className="big"><span>Tổng tiền</span><b>{money(total)} đ</b></div>}</div>}
      {doc && <div className="small muted" style={{ marginTop: 12 }}>Lập: {doc.created_by}, {fdatetime(doc.created_at)}{doc.ready_at && ` · Duyệt: ${doc.ready_by}, ${fdatetime(doc.ready_at)}`}{doc.posted_at && ` · Hoàn tất: ${doc.posted_by}, ${fdatetime(doc.posted_at)}`}</div>}

      <Keep>{pick && target && <PlacePicker site={target} doc={doc?.id} item={pick.item_id} not={kind === 'MOVE' ? pick.from_unit_id : null} onClose={() => setPick(null)} onPick={(u, slot) => { up(pick.key, { unit_id: u.id, unit_code: u.code, slot_no: slot }); setPick(null) }} />}</Keep>
      <Keep>{lots && v.site_id && <LotPicker site={v.site_id} auto={kind === 'OUT'} used={new Set(lines.flatMap((l) => l.lot_id ?? []))} onAdd={addLots} onClose={() => setLots(false)} />}</Keep>
      <Keep>{newItem && <ItemForm item={null} start={{ kind: site?.kind }} onClose={() => setNewItem(false)} onSaved={async (n) => { const i = (await api.get<Item[]>('/wh/items')).find((x) => x.id === n); if (i && i.kind === site?.kind) put((ls) => [...ls, lineOf(i)]) }} />}</Keep>
      <Keep>{labels && <LabelSheet title={`In tem hàng · ${doc!.code}`} labels={goods} onClose={() => setLabels(false)} />}</Keep>
      {slip && doc && <PrintSlip doc={doc} lines={saved} onDone={() => setSlip(false)} />}
    </SideDrawer>
  )
}
