import { Alert, App, Button, Empty, Input, Popconfirm, Segmented, Select, Spin, Tag, Tooltip } from 'antd'
import { AimOutlined, CopyOutlined, DeleteOutlined, DragOutlined, EditOutlined, RedoOutlined, RotateRightOutlined, SelectOutlined, UndoOutlined } from '@ant-design/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { Sheet } from '../../../components/Sheet'
import { fdate, fdatetime, num } from '../../../utils/format'
import { hintsOf, spotsOf, type Look, type Spot } from './find'
import { FloorMap, uKey, type Edit, type Tool } from './FloorMap'
import { arrange, badOf, hit, RACK0, rects, type Drawn, type Rect, blockedOf, drop, inside, itemColor, nextCode, r1, rectOf, STATE, stateOf, type Drawing, type Place, type State, type Zone, type ZoneKind } from './map'
import { MapFind } from './MapFind'
import { Palette } from './Palette'
import { UnitForm } from './Places'
import { BANDS, INK } from './rack3d'
import { ScanBar } from './Scan'
import { useDraft } from './useDraft'
import { childrenOf, docPath, Fill, has, isExpired, pathOf, place, q4, RACK_KIND, RackFace, useDrawing, useItems, useLots, useSites, useTree, type Lot, type Unit } from './wh'

import type { ColorMode } from './Map3D'

const Map3D = lazy(() => import('./Map3D'))
const ZONES: Record<ZoneKind, [string, string]> = { ROOM: ['Phòng', 'blue'], ZONE: ['Khu vực', 'green'], GROUND: ['Nền', 'gray'], DOCK: ['Cửa xuất nhập', 'amber'] }
const COLORS = { blue: 'Xanh dương', green: 'Xanh lá', amber: 'Vàng', red: 'Đỏ', violet: 'Tím', gray: 'Xám' }
const LEGEND: (State | 'held')[] = ['none', 'some', 'full', 'over', 'held', 'off']

/** 1719 Sơ đồ kho: xem tồn và mức đầy trên mặt bằng 2D hoặc 3D, sửa sơ đồ. `?s=` kho, `?at=` khu đang mở, `?u=` chỗ đang chọn, `?m=3d`, `?q=` mã cần tìm ngay khi mở, `?lots=lô:số lượng,…&t=` hàng của phiếu `t`. */
export function WhMapPage() {
  const { can } = useAuth()
  const { message } = App.useApp()
  const mobile = useMobile()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [sp, setSp] = useSearchParams()
  const go = (o: Record<string, string | number | null>) => setSp((p) => { const n = new URLSearchParams(p); Object.entries(o).forEach(([k, v]) => (v === null ? n.delete(k) : n.set(k, String(v)))); return n }, { replace: true })
  const sites = useSites()
  const site = sites.data?.find((s) => s.id === Number(sp.get('s'))) ?? sites.data?.find((s) => s.is_active) ?? sites.data?.[0]
  const tq = useTree(site?.id)
  const lq = useLots({ site_id: site?.id }, !!site)
  const units = useMemo(() => tq.data ?? [], [tq.data]), lots = useMemo(() => lq.data ?? [], [lq.data])
  const by = useMemo(() => new Map(units.map((u) => [u.id, u])), [units])
  const kids = useMemo(() => childrenOf(units), [units])
  const root = units.find((u) => u.kind === 'ROOT')
  const asked = by.get(Number(sp.get('at')))
  const scope = asked?.kind === 'AREA' ? asked : root
  const inner = useMemo(() => (scope ? (kids.get(scope.id) ?? []).filter((u) => u.kind !== 'CELL') : []), [scope, kids])
  const dq = useDrawing(scope?.id)
  const dr = useDraft(scope?.id)
  const mode = (sp.get('m') ?? localStorage.getItem('wh-map') ?? '2d') === '3d' ? '3d' : '2d'
  const editing = !!dr.draft && !mobile && mode === '2d' && can('1719', 'E')
  const shown: Drawing | null = useMemo(() => (editing ? { ...dr.draft!, places: dr.draft!.places.filter((p) => by.has(p.id)) } : dq.data ? arrange(inner, dq.data) : null), [editing, dr.draft, dq.data, inner, by])

  // Số liệu làm mới mỗi phút khi đang xem
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) { qc.invalidateQueries({ queryKey: ['wh', 'tree'] }); qc.invalidateQueries({ queryKey: ['wh', 'lots'] }) } }, 60_000)
    return () => clearInterval(t)
  }, [qc])

  // ===== Chọn, tìm, lọc =====
  const [level, setLevel] = useState(0)
  const [color, setColor] = useState<ColorMode>('fill')
  const [others, setOthers] = useState<'show' | 'dim' | 'hide'>('dim')
  const items = useItems().data
  const [keys, setKeys] = useState<string[]>([]) // chọn khi sửa: nhiều vị trí và vùng vẽ
  const sel = by.get(Number(sp.get('u')))
  const [only, setOnly] = useState<State | 'held' | null>(null)
  const [kw, setKw] = useState('') // chữ trong ô tìm
  const [look, setLook] = useState<Look | null>(null) // thứ đang tìm
  const [at, setAt] = useState(0) // đang xem kết quả thứ mấy
  const typing = useRef<ReturnType<typeof setTimeout>>()
  const see = (l: Look | null, text = '') => { clearTimeout(typing.current); setLook(l); setAt(0); setKw(text); setOnly(null); setLevel(0) }
  const type = (v: string) => { setKw(v); clearTimeout(typing.current); if (!v.trim()) return see(null); typing.current = setTimeout(() => { setLook({ t: 'word', kw: v.trim() }); setAt(0); setLevel(0) }, 350) }
  useEffect(() => () => clearTimeout(typing.current), [])
  useEffect(() => { setKeys([]); setOnly(null) }, [scope?.id])
  const spots = useMemo(() => spotsOf(look, units, lots), [look, units, lots])
  const spot: Spot | undefined = spots[Math.min(at, spots.length - 1)]
  const hinting = useDeferredValue(kw)
  const hints = useMemo(() => (look && look.t !== 'word' ? [] : hintsOf(hinting, units, lots)), [hinting, look, units, lots])
  const item = look?.t === 'item' ? look.id : null
  const up = (ids: Iterable<number>) => { const s = new Set<number>(); for (let id of ids) for (let u = by.get(id); u && !s.has(u.id); u = by.get(u.parent_id ?? 0)) s.add(u.id); return s }
  const hot = useMemo(() => {
    if (!look) return null
    return up([...spots.map((s) => s.unit_id), ...spots.filter((s) => !s.goods).flatMap((s) => (kids.get(s.unit_id) ?? []).map((c) => c.id))])
  }, [look, spots, by, kids]) // eslint-disable-line react-hooks/exhaustive-deps
  const held = useMemo(() => up(lots.filter((l) => l.booked > 0).map((l) => l.unit_id)), [lots, by])
  const pick = (id: number | null) => go({ u: by.has(id ?? 0) ? id : null })
  const open = (u: Unit) => { const t = u.kind === 'AREA' && kids.get(u.id)?.length ? u : null; if (t) { see(null); go({ at: t.id, u: null }) } }
  const show = (u: Unit) => { // đưa sơ đồ tới khu chứa vị trí này rồi chọn nó
    let p: Unit | undefined = by.get(u.parent_id ?? 0)
    if (p?.kind === 'RACK') p = by.get(p.parent_id ?? 0)
    go({ u: u.kind === 'ROOT' ? null : u.id, at: p?.kind === 'AREA' ? p.id : null })
  }
  const [want, setWant] = useState<{ site: number; look: Look; text: string } | null>(null)
  useEffect(() => { // thứ cần tìm nằm ở kho khác: chờ tải xong kho đó
    if (!want || want.site !== site?.id || !root || !lq.data || lq.isPlaceholderData) return
    const u = want.look.t === 'unit' ? by.get(want.look.id) : undefined
    see(want.look, want.text)
    if (u && !mobile) show(u); else go({ at: null, u: null }) // điện thoại: khung chi tiết sẽ che mất sơ đồ
    setWant(null)
    if (mobile) document.querySelector('.wm-stage')?.scrollIntoView({ block: 'center', behavior: 'smooth' }) // ô quét nằm dưới sơ đồ
  }, [want, site?.id, units, lq.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const goto = (to: number, look: Look, text: string) => { if (to !== site?.id) go({ s: to, at: null, u: null }); setWant({ site: to, look, text }) }
  const scan = async (code: string) => {
    const r = await api.get<{ kind: string; data: any; serial: string }>('/wh/scan' + qs({ code }))
    if (r.kind === 'doc') { nav(docPath(r.data)); return `Phiếu ${r.data.code}` }
    if (r.kind === 'unit') { goto(r.data.site_id, { t: 'unit', id: r.data.id }, r.data.code); return `Vị trí ${r.data.code}` }
    const all: Lot[] = r.kind === 'lots' ? r.data : await api.get<Lot[]>('/wh/lots' + qs({ item_id: r.data.item_id }))
    const here = all.filter((l) => l.site_id === site?.id), found = here.length ? here : all.filter((l) => l.site_id === all[0]?.site_id)
    if (!found.length) throw new Error(`${r.data.code ?? 'Mã này'} không còn hàng trong kho`)
    const name = [found[0].code, r.kind === 'lots' && (r.serial || found[0].lot_no)].filter(Boolean).join(' · ')
    goto(found[0].site_id, r.kind === 'lots' ? { t: 'lots', ids: found.map((l) => l.lot_id), name } : { t: 'item', id: found[0].item_id }, name)
    return `${name} · ${found.length} chỗ`
  }
  /** Kho đang mở không có: tìm ở mọi kho, rồi thử hiểu là mã quét. */
  const far = useMutation({
    mutationFn: async () => {
      const t = kw.trim(), all = await api.get<Lot[]>('/wh/lots' + qs({ kw: t }))
      if (all.length) { goto(all[0].site_id, { t: 'word', kw: t }, t); return `Có ở kho ${all[0].site}` }
      return scan(t)
    }, onSuccess: (t) => { message.success(t) }, onError: () => { message.warning(`Không kho nào có “${kw.trim()}”`) },
  })
  const ask = sp.get('q')
  useEffect(() => { if (!ask || !sites.data) return; go({ q: null }); scan(ask).catch((e) => { message.error(e.message) }) }, [ask, !!sites.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = sp.get('lots')
  useEffect(() => {
    if (!list || !site) return
    const take = Object.fromEntries(list.split(',').map((x) => x.split(':').map(Number))), name = sp.get('t') ?? ''
    go({ lots: null, t: null }); goto(site.id, { t: 'lots', ids: Object.keys(take).map(Number), name, take }, name)
  }, [list, site?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ===== Sửa sơ đồ =====
  const [tool, setTool] = useState<Tool>('select')
  const [step, setStep] = useState(1)
  const [form, setForm] = useState<Unit | null>(null)
  const draft = editing ? shown! : null
  const missing = editing ? inner.filter((u) => !draft!.places.some((p) => p.id === u.id)) : []
  const bad = useMemo(() => (draft ? badOf(draft, by) : undefined), [draft, by])
  const blocked = useMemo(() => (shown ? blockedOf(shown, by) : new Set<number>()), [shown, by])
  const begin = () => { if (!scope || !dq.data) return; if (!dr.draft) dr.start(dq.data.rev ? { places: dq.data.places.filter((p) => by.has(p.id)), zones: dq.data.zones } : arrange(inner, dq.data), dq.data.rev, !dq.data.rev); setKeys([]); setTool('select'); go({ m: '2d', u: null }) }
  const fail = (e: any) => { message.error(e.message) } // không trả về lời hứa của message, nếu không thao tác bị coi là đang chạy tới khi thông báo tắt
  const reload = () => qc.invalidateQueries({ queryKey: ['wh'] })
  const save = useMutation({
    mutationFn: () => api.put(`/wh/layouts/${scope!.id}`, { rev: dr.rev, places: draft!.places, zones: draft!.zones }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['wh', 'layout'] }); dr.stop(); setKeys([]); message.success('Đã lưu sơ đồ') }, onError: fail,
  })
  const reset = useMutation({ mutationFn: () => api.del(`/wh/layouts/${scope!.id}`), onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['wh', 'layout'] }); dr.stop(); message.success('Đã bỏ bản vẽ, sơ đồ về tự xếp') }, onError: fail })
  const NO = 'Chỗ này đè lên vị trí khác hoặc ra ngoài sơ đồ'
  /** Áp thay đổi cho các vị trí; làm phát sinh chỗ đè nhau mới thì không nhận. */
  const apply = (next: Drawing) => {
    const now = badOf(next, by)
    if ([...now].some((id) => !bad!.has(id)) || next.zones.some((z) => !inside(z))) { message.warning(NO); return false }
    dr.change(next); return true
  }
  const each = (ks: string[], p: (p: Place) => Place, z: (z: Zone) => Zone) => apply({ places: draft!.places.map((x) => (ks.includes(uKey(x.id)) ? p(x) : x)), zones: draft!.zones.map((x) => (ks.includes('z' + x.id) ? z(x) : x)) })
  const by1 = (ks: string[], dx: number, dy: number) => { const m = <T extends { x: number; y: number }>(o: T) => ({ ...o, x: r1(o.x + dx), y: r1(o.y + dy) }); each(ks, m, m) }
  const turn = (ks: string[]) => each(ks, (p) => (by.get(p.id)?.kind === 'RACK' ? { ...p, r: !p.r } : { ...p, w: p.h, h: p.w }), (z) => ({ ...z, w: z.h, h: z.w }))
  const take = (ks: string[]) => { dr.change({ places: draft!.places.filter((p) => !ks.includes(uKey(p.id))), zones: draft!.zones.filter((z) => !ks.includes('z' + z.id)) }); setKeys([]) }
  const make = useMutation({
    mutationFn: async ({ kind, x, y, drawn }: { kind: string; x: number; y: number; drawn?: Rect | Drawn }) => {
      const area = kind === 'AREA', v = RACK0[kind], rack = drawn && 'sections' in drawn ? drawn : null, sections = rack?.sections ?? v?.[0], section_w = rack?.section_w ?? v?.[1], code = nextCode(units, area ? 'KV' : 'R')
      const shape = { kind: area ? 'AREA' : 'RACK', sections, section_w, depth: v?.[2] } as Unit
      const p: Place | null = !drawn ? drop({ ...shape, id: -1 }, draft!, by, { x, y }) : !inside(drawn) || rects(draft!, by).some((o) => hit(o, drawn)) ? null : { id: -1, x: drawn.x, y: drawn.y, ...(area ? { w: drawn.w, h: drawn.h } : rack!.r ? { r: true } : {}) }
      if (!p) throw new Error(NO)
      const b = { parent_id: scope!.id, code, rack: !area, ...(area ? {} : { rack_kind: kind, sections, section_w, depth: v[2], levels: v[3], rack_h: v[4], per_level: v[5], deep: v[6] }) }
      const r = await api.post<{ id: number }>('/wh/units', b)
      await qc.invalidateQueries({ queryKey: ['wh', 'tree'] })
      return { p: { ...p, id: r.id }, code }
    },
    onSuccess: ({ p, code }) => { dr.change({ ...dr.draft!, places: [...dr.draft!.places, p] }); setKeys([uKey(p.id)]); setTool('select'); message.success(`Đã tạo ${code} trong kho. Bấm Lưu sơ đồ để giữ chỗ đứng.`) }, onError: fail,
  })
  const copy = useMutation({
    mutationFn: async (id: number) => { const r = await api.post<{ id: number; code: string }>(`/wh/units/${id}/copy`); await qc.invalidateQueries({ queryKey: ['wh', 'tree'] }); return { ...r, from: id } },
    onSuccess: ({ id, code, from }) => {
      const o = draft!.places.find((p) => p.id === from)!, u = by.get(from)!, r = rectOf(u, o), m = new Map(by).set(id, { ...u, id })
      const next = [3, 0].flatMap((g) => [{ x: o.r ? r1(r.x + r.w + g) : r.x, y: o.r ? r.y : r1(r.y + r.h + g) }]).map((q) => ({ ...o, ...q, id })).find((q) => !badOf({ ...draft!, places: [...draft!.places, q] }, m).has(id)) ?? drop({ ...u, id }, draft!, by)
      if (next) dr.change({ ...draft!, places: [...draft!.places, next] })
      setKeys([uKey(id)]); message.success(`Đã tạo kệ ${code}`)
    }, onError: fail,
  })
  const kill = useMutation({ mutationFn: (id: number) => api.del(`/wh/units/${id}`), onSuccess: (_, id) => { take([uKey(id)]); reload(); message.success('Đã xóa khỏi kho') }, onError: fail })
  const edit: Edit | undefined = editing ? {
    tool, step, onMove: by1,
    onSize: (k, r) => each([k], (p) => ({ ...p, w: r1(r.w), h: r1(r.h) }), (z) => ({ ...z, w: r1(r.w), h: r1(r.h) })),
    onDraw: (kind, r) => { const z: Zone = { id: Math.random().toString(36).slice(2, 10), kind, name: ZONES[kind][0], color: ZONES[kind][1], ...r }; if (apply({ ...draft!, zones: [...draft!.zones, z] })) { setKeys(['z' + z.id]); setTool('select') } },
    onPut: (kind, x, y, drawn) => { if (!make.isPending) make.mutate({ kind, x, y, drawn }) },
  } : undefined
  useEffect(() => {
    if (!editing) return
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, .ant-select, .m-sheet, .ant-modal-root') || document.querySelector('.m-sheet')) return
      const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), arrow = ({ arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] } as Record<string, number[]>)[k]
      const did = () => e.preventDefault()
      if (c && k === 'z') { did(); e.shiftKey ? dr.redo() : dr.undo() } else if (c && k === 'y') { did(); dr.redo() } else if (c && k === 's') { did(); if (dr.dirty && !bad?.size) save.mutate() }
      else if (c && k === 'a') { did(); setKeys([...draft!.places.map((p) => uKey(p.id)), ...draft!.zones.map((z) => 'z' + z.id)]) }
      else if (c) return
      else if (k === 'escape') { setTool('select'); setKeys([]) } else if (k === 'v') setTool('select'); else if (k === 'h') setTool('pan')
      else if (arrow && keys.length) { did(); const m = e.shiftKey ? 5 : step; by1(keys, arrow[0] * m, arrow[1] * m) } else if (k === 'r' && keys.length) turn(keys); else if ((k === 'delete' || k === 'backspace') && keys.length) { did(); take(keys) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  // ===== Bày ra =====
  const leaves = useMemo(() => { const inScope = new Set<number>(); const walk = (id: number) => (kids.get(id) ?? []).forEach((c) => { if (!kids.get(c.id)?.length) inScope.add(c.id); walk(c.id) }); if (scope) walk(scope.id); return units.filter((u) => inScope.has(u.id)) }, [scope, kids, units])
  const count = (s: State | 'held') => leaves.filter((u) => (s === 'held' ? held.has(u.id) : stateOf(u) === s)).length
  const goods = useMemo(() => {
    const ids = new Set(leaves.map((u) => u.id)), m = new Map<number, { id: number; code: string; name: string; unit: string; total: number; booked: number; at: Set<string> }>()
    lots.filter((l) => ids.has(l.unit_id)).forEach((l) => { const g = m.get(l.item_id) ?? { id: l.item_id, code: l.code, name: l.name, unit: l.unit, total: 0, booked: 0, at: new Set() }; g.total += l.total; g.booked += l.booked; g.at.add(`${l.unit_id}:${l.slot_no ?? ''}`); m.set(l.item_id, g) })
    return [...m.values()]
  }, [leaves, lots])
  const tiers = Math.max(1, ...inner.map((u) => u.levels ?? 1))
  const err = (sites.error || tq.error || dq.error || lq.error) as any
  const crumbs: Unit[] = []; for (let u: Unit | undefined = scope; u; u = by.get(u.parent_id ?? 0)) crumbs.unshift(u)
  const legend = <div className="wm-leg">{LEGEND.map((s) => { const n = count(s); return (n > 0 || s === 'none' || s === 'some') && <button key={s} type="button" className={'chip' + (only === s ? ' on' : '')} aria-pressed={only === s} onClick={() => setOnly(only === s ? null : s)}><i className={s} />{STATE[s]} <b>{n}</b></button> })}</div>
  const overview = scope && <>
    <h3>{scope.kind === 'ROOT' ? site?.name : `${scope.code} · ${scope.name}`}</h3>
    <Fill u={scope} wide />
    {blocked.size > 0 && <div className="wh-note bad small">{[...blocked].map((id) => by.get(id)?.code).join(', ')} bị chặn cả hai mặt, không có lối lấy hàng.</div>}
    {look && spots.length > 0 && <><h4>Tìm thấy ở {spots.length} chỗ</h4>
      <div className="wm-goods" data-testid="wm-spots">{spots.slice(0, 200).map((s, i) => <button key={s.key} type="button" className={s === spot ? 'on' : ''} aria-pressed={s === spot} onClick={() => setAt(i)}><span><b>{s.label}</b><small>{s.sub}</small></span>{s.lot?.expiry_date && <span className="r"><small style={{ color: isExpired(s.lot.expiry_date) ? 'var(--bad)' : undefined }}>{isExpired(s.lot.expiry_date) ? 'Hết hạn' : 'Hạn'} {fdate(s.lot.expiry_date)}</small></span>}</button>)}</div></>}
    <h4>Hàng đang có ({goods.length})</h4>
    <div className="wm-goods">{goods.map((g) => <button key={g.id} type="button" className={item === g.id ? 'on' : ''} aria-pressed={item === g.id} onClick={() => (item === g.id ? see(null) : see({ t: 'item', id: g.id }, g.code))}>{mode === '3d' && color === 'item' && <i style={{ background: itemColor(g.id) }} />}<span><b>{g.code}</b><small>{g.name}</small></span><span className="r"><b>{q4(g.total, g.unit)}</b><small>{g.at.size} chỗ{g.booked > 0 ? ` · giữ ${q4(g.booked)}` : ''}</small></span></button>)}
      {!goods.length && <div className="muted small">Chưa có hàng ở đây.</div>}</div>
  </>
  const detail = sel && sel.kind !== 'ROOT' && <SpotDetail unit={sel} units={units} kids={kids} lots={lots} held={held} onPick={(u) => pick(u.id)} onOpen={open} onItem={(id) => { see({ t: 'item', id }, lots.find((l) => l.item_id === id)?.code); if (mobile) pick(null) }} />

  const one = keys.length === 1 ? keys[0] : null
  const oneP = one?.[0] === 'u' ? draft?.places.find((p) => uKey(p.id) === one) : undefined, oneU = oneP && by.get(oneP.id), oneZ = one?.[0] === 'z' ? draft?.zones.find((z) => 'z' + z.id === one) : undefined
  const N = (label: string, v: number, f: (n: number) => void) => <label className="tv-l">{label}<NumInput min={0} precision={1} addonAfter="m" style={{ width: '100%' }} value={v} onChange={(x) => { if (x !== null && x !== v) f(r1(x)) }} /></label>
  const setZ = (o: Partial<Zone>) => apply({ ...draft!, zones: draft!.zones.map((z) => (z.id === oneZ!.id ? { ...z, ...o } : z)) })
  const setP = (o: Partial<Place>) => apply({ ...draft!, places: draft!.places.map((p) => (p.id === oneP!.id ? { ...p, ...o } : p)) })
  const editor = editing && <>
    {oneU && oneP ? <>
      <h3>{oneU.code}{oneU.name !== oneU.code && <span className="muted"> · {oneU.name}</span>}</h3>
      <div className="small muted">{oneU.kind === 'RACK' ? `${RACK_KIND[oneU.rack_kind ?? '']} · ${num((oneU.sections ?? 1) * (oneU.section_w ?? 1), 1)} × ${num(oneU.depth ?? 0, 1)} × ${num(oneU.rack_h ?? 0, 1)} m · ${oneU.sections} khoang × ${oneU.levels} tầng` : 'Khu chứa hàng'}</div>
      <div className="sl-2" style={{ marginTop: 10 }}>{N('Cách trái', oneP.x, (x) => setP({ x }))}{N('Cách trên', oneP.y, (y) => setP({ y }))}{oneU.kind !== 'RACK' && <>{N('Rộng', oneP.w ?? 4, (w) => setP({ w: Math.max(1, w) }))}{N('Dài', oneP.h ?? 2, (h) => setP({ h: Math.max(1, h) }))}</>}</div>
      <div className="wh-acts">
        <Button icon={<RotateRightOutlined />} onClick={() => turn(keys)}>Xoay</Button>
        {can('1717', 'E') && <Button icon={<EditOutlined />} onClick={() => setForm(oneU)}>Sửa thông số</Button>}
        {oneU.kind === 'RACK' && can('1717', 'A') && <Button icon={<CopyOutlined />} loading={copy.isPending} onClick={() => copy.mutate(oneU.id)}>Nhân đôi</Button>}
        <Button onClick={() => take(keys)}>Gỡ khỏi sơ đồ</Button>
        {can('1717', 'D') && <Popconfirm title={`Xóa ${oneU.code} khỏi kho?`} description="Xóa ngay, không hoàn tác được. Còn hàng hoặc đã từng có hàng thì không xóa được." okText="Xóa" cancelText="Không" onConfirm={() => kill.mutate(oneU.id)}><Button danger icon={<DeleteOutlined />}>Xóa khỏi kho</Button></Popconfirm>}
      </div>
    </> : oneZ ? <>
      <h3>{ZONES[oneZ.kind][0]}</h3>
      <label className="tv-l">Tên<Input maxLength={60} value={oneZ.name} onChange={(e) => setZ({ name: e.target.value })} data-testid="wm-zone-name" /></label>
      <div className="sl-2"><label className="tv-l">Loại<Select style={{ width: '100%' }} value={oneZ.kind} onChange={(kind) => setZ({ kind })} options={Object.entries(ZONES).map(([value, [label]]) => ({ value, label }))} /></label>
        <label className="tv-l">Màu<Select style={{ width: '100%' }} value={oneZ.color || 'gray'} onChange={(c) => setZ({ color: c })} options={Object.entries(COLORS).map(([value, label]) => ({ value, label }))} /></label>
        {N('Cách trái', oneZ.x, (x) => setZ({ x }))}{N('Cách trên', oneZ.y, (y) => setZ({ y }))}{N('Rộng', oneZ.w, (w) => setZ({ w: Math.max(0.5, w) }))}{N('Dài', oneZ.h, (h) => setZ({ h: Math.max(0.5, h) }))}</div>
      <Button danger icon={<DeleteOutlined />} onClick={() => take(keys)}>Xóa vùng vẽ</Button>
    </> : keys.length > 1 ? <>
      <h3>Đang chọn {keys.length} thứ</h3>
      <div className="wh-acts"><Button icon={<RotateRightOutlined />} onClick={() => turn(keys)}>Xoay từng cái</Button><Button onClick={() => take(keys)}>Gỡ khỏi sơ đồ</Button></div>
    </> : <>
      <h3>Sửa sơ đồ</h3>
      <ul className="wm-help"><li>Kéo để dời, kéo ô vuông ở góc để đổi cỡ.</li><li>Kéo ở chỗ trống hoặc giữ Shift để chọn nhiều.</li><li>Phím mũi tên dời từng bước, R để xoay, Ctrl + Z hoàn tác.</li><li>Giữ chuột phải để dời khung nhìn.</li></ul>
    </>}
    {missing.length > 0 && <><h4>Chưa đặt lên sơ đồ ({missing.length})</h4>
      <div className="wm-goods">{missing.map((u) => <button key={u.id} type="button" onClick={() => { const p = drop(u, draft!, by); if (p) { dr.change({ ...draft!, places: [...draft!.places, p] }); setKeys([uKey(u.id)]) } else message.warning('Sơ đồ không còn chỗ trống') }}><span><b>{u.code}</b><small>{u.name}</small></span><span className="r">Đặt vào</span></button>)}</div>
      {missing.length > 1 && <Button block style={{ marginTop: 8 }} onClick={() => dr.change(arrange(inner, draft!))}>Tự xếp tất cả</Button>}</>}
  </>
  const T = (t: Tool, icon: React.ReactNode, label: string) => <Tooltip title={label}><Button type={tool === t ? 'primary' : 'text'} icon={icon} aria-label={label} aria-pressed={tool === t} onClick={() => setTool(t)} /></Tooltip>
  const putting = typeof tool === 'object' ? ('draw' in tool ? `Kéo để vẽ ${ZONES[tool.draw][0].toLowerCase()}, hoặc bấm để đặt cỡ có sẵn` : tool.put === 'AREA' ? 'Kéo để vẽ khu chứa hàng, hoặc bấm để đặt cỡ có sẵn' : `Kéo để vẽ ${RACK_KIND[tool.put].toLowerCase()} theo độ dài, hoặc bấm để đặt kệ có sẵn`) : ''

  return (
    <div className="wm">
      <PageHeader code="1719" title="Sơ đồ kho" desc={mobile ? undefined : 'Tồn kho và mức đầy theo đúng chỗ đứng thật. Bấm kệ để xem hàng bên trong.'} actions={!mobile && shown && (editing ? <>
        <Button icon={<UndoOutlined />} aria-label="Hoàn tác" disabled={!dr.canUndo} onClick={dr.undo} /><Button icon={<RedoOutlined />} aria-label="Làm lại" disabled={!dr.canRedo} onClick={dr.redo} />
        {dr.steps ? <Popconfirm title={`Bỏ ${dr.steps} thay đổi chưa lưu?`} description="Kệ, khu vừa tạo vẫn còn trong kho." okText="Bỏ thay đổi" cancelText="Sửa tiếp" onConfirm={() => { dr.stop(); setKeys([]) }}><Button>Bỏ thay đổi</Button></Popconfirm> : <Button onClick={() => { dr.stop(); setKeys([]) }}>Thoát</Button>}
        <Button type="primary" disabled={!dr.dirty || !!bad?.size} loading={save.isPending} onClick={() => save.mutate()} data-testid="wm-save">{bad?.size ? `Có ${bad.size} chỗ đè nhau` : 'Lưu sơ đồ'}</Button>
      </> : can('1719', 'E') && <Button icon={<EditOutlined />} onClick={begin} data-testid="wm-edit">{dr.draft ? 'Sửa tiếp bản chưa lưu' : 'Sửa sơ đồ'}</Button>)} />
      {err && <Alert type="error" showIcon message={err.message} style={{ marginBottom: 10 }} />}
      {(sites.data?.length ?? 0) > 1 && !editing && <div className="chips">{sites.data!.filter((s) => s.is_active || s.id === site?.id).map((s) => <button key={s.id} className={'chip' + (s.id === site?.id ? ' on' : '')} onClick={() => { see(null); go({ s: s.id, at: null, u: null }) }}>{s.code} · {s.name}</button>)}</div>}
      {!sites.isLoading && !sites.data?.length ? <div className="card pad"><Empty description="Chưa có kho nào. Khai kho và kệ ở màn 1717 trước." /></div> : (
        <div className="wm-split">
          <div className="wm-main">
            <div className="wm-bar">
              {editing ? <>
                {T('select', <SelectOutlined />, 'Chọn (V)')}{T('pan', <DragOutlined />, 'Dời khung nhìn (H)')}
                <Select value={step} onChange={setStep} style={{ width: 118 }} aria-label="Bước dời" options={[{ value: 1, label: 'Bước 1 m' }, { value: 0.5, label: 'Bước 0,5 m' }, { value: 0.1, label: 'Bước 0,1 m' }]} />
                {dq.data!.rev > 0 && can('1719', 'D') && <Popconfirm title="Bỏ bản vẽ, về tự xếp?" description="Phòng, khu vực, cửa và chỗ đứng đã vẽ sẽ mất. Kệ và hàng trong kho giữ nguyên." okText="Bỏ bản vẽ" cancelText="Không" onConfirm={() => reset.mutate()}><Button danger type="text">Bỏ bản vẽ</Button></Popconfirm>}
              </> : <>
                <Segmented value={mode} onChange={(m) => { localStorage.setItem('wh-map', m as string); go({ m: m as string }) }} options={[{ value: '2d', label: '2D' }, { value: '3d', label: '3D' }]} data-testid="wm-mode" />
                {crumbs.length > 1 && <span className="wm-path">{crumbs.map((u, i) => i < crumbs.length - 1 ? <button key={u.id} type="button" className="lk" onClick={() => { see(null); go({ at: u.kind === 'ROOT' ? null : u.id, u: null }) }}>{u.code} ›</button> : <b key={u.id}>{u.code}</b>)}</span>}
                {dq.data?.rev === 0 && <Tooltip title="Kho này chưa có bản vẽ nên các kệ được xếp tạm thành hàng"><Tag>Tự xếp</Tag></Tooltip>}
                {mode === '3d' && <>
                  <Select value={color} onChange={setColor} style={{ width: 150 }} aria-label="Cách tô màu" options={[{ value: 'fill', label: 'Màu: mức đầy' }, { value: 'item', label: 'Màu: mặt hàng' }, { value: 'status', label: 'Màu: đang giữ' }]} />
                  {spots.length > 0 && <Select value={others} onChange={setOthers} style={{ width: 148 }} aria-label="Kệ khác" options={[{ value: 'dim', label: 'Kệ khác: mờ' }, { value: 'hide', label: 'Kệ khác: ẩn' }, { value: 'show', label: 'Kệ khác: rõ' }]} />}
                  {tiers > 1 && <Select value={level} onChange={setLevel} style={{ width: 124 }} aria-label="Tầng" options={[{ value: 0, label: 'Mọi tầng' }, ...Array.from({ length: tiers }, (_, i) => ({ value: i + 1, label: `Tầng ${i + 1}` }))]} />}
                </>}
              </>}
            </div>
            <div className={'wm-stage' + (editing ? ' ed' : '')}>
            {editing && <Palette tool={tool} setTool={setTool} racks={can('1717', 'A')} zones={ZONES} busy={make.isPending} />}
            {!editing && shown && inner.length > 0 && <MapFind kw={kw} onKw={type} hints={hints} onHint={(h) => see(h.look, h.look.t === 'lots' ? h.look.name : h.label)} onEnter={() => { if (kw.trim() && !far.isPending) far.mutate() }} busy={far.isPending} active={!!look} spots={spots} at={spot ? spots.indexOf(spot) : 0} setAt={setAt} onSpot={(s) => pick(s.unit_id)} onClear={() => see(null)} />}
            {!shown || !scope ? <div className="fm fm-load"><Spin spinning={!err} /></div> : !inner.length && !shown.zones.length && !editing ? <div className="fm fm-load"><Empty description={can('1719', 'E') && !mobile ? 'Kho này chưa có kệ. Bấm “Sửa sơ đồ” để đặt kệ đầu tiên.' : 'Kho này chưa có kệ.'} /></div>
              : mode === '3d' ? <Suspense fallback={<div className="fm fm-load"><Spin tip="Đang dựng 3D"><div style={{ padding: 40 }} /></Spin></div>}><Map3D scope={scope.id} units={units} drawing={shown} lots={lots} items={items} sel={sel?.id ?? null} onSel={pick} onOpen={open} spots={spots} at={spot ? spots.indexOf(spot) : 0} others={others} only={only} held={held} level={level} color={color} /></Suspense>
              : <FloorMap key={`${scope.id}${editing ? 's' : ''}`} scope={scope.id} units={units} drawing={shown} sel={editing ? keys : sel ? [uKey(sel.kind === 'CELL' ? sel.parent_id! : sel.id)] : []} onSel={(k) => (editing ? setKeys(k) : pick(k[0] ? Number(k[0].slice(1)) : null))} onOpen={editing ? undefined : open} hot={hot} only={only} held={held} bad={bad} edit={edit} label={`Sơ đồ ${site?.name}`} focus={!editing && spot ? { id: spot.unit_id, key: `${scope.id}/${spot.key}` } : null} />}
            </div>
            {putting && <div className="wm-hint" role="status">{putting} · Esc để thôi</div>}
            {!editing && (mode === '3d' && color === 'status' ? <div className="wm-leg"><span className="chip"><i style={{ background: INK.free }} />Dùng được</span><span className="chip"><i style={{ background: INK.held }} />Đang giữ cho phiếu khác</span></div> : legend)}
            {mode === '3d' && color === 'fill' && <div className="wm-band"><span>Mức đầy từng chỗ</span>{BANDS.map((c, i) => <span key={c}><i style={{ background: c }} />{['dưới 25%', '25%', '50%', '75%', 'từ 90%', 'quá tải'][i]}</span>)}</div>}
          </div>
          <aside className={'wm-side' + (mobile ? ' m' : ' card pad')}>
            {editing ? editor : <><ScanBar once onScan={scan} placeholder="Quét vị trí, hàng, lô" />{!mobile && detail ? <><button type="button" className="lk" style={{ margin: '10px 0 4px' }} onClick={() => pick(null)}>‹ Cả sơ đồ</button>{detail}</> : overview}</>}
            {!editing && dq.data?.updated_at && !sel && <div className="small muted" style={{ marginTop: 12 }}>Bản vẽ lưu {fdatetime(dq.data.updated_at)}{dq.data.updated_by && ` · ${dq.data.updated_by}`}</div>}
          </aside>
        </div>
      )}
      <Keep>{mobile && detail && <Sheet title={sel!.code} onClose={() => pick(null)}>{detail}</Sheet>}</Keep>
      <Keep>{form && <UnitForm unit={form} parent={by.get(form.parent_id!)!} rack={form.kind === 'RACK'} onClose={() => setForm(null)} onSaved={reload} />}</Keep>
    </div>
  )
}

/** Chỗ đang chọn: mức đầy, mặt kệ, hàng bên trong. */
function SpotDetail({ unit: u, units, kids, lots, held, onPick, onOpen, onItem }: { unit: Unit; units: Unit[]; kids: Map<number, Unit[]>; lots: Lot[]; held: Set<number>; onPick: (u: Unit) => void; onOpen: (u: Unit) => void; onItem: (id: number) => void }) {
  const rack = u.kind === 'RACK' ? u : u.kind === 'CELL' ? units.find((x) => x.id === u.parent_id) : undefined
  const cells = rack ? (kids.get(rack.id) ?? []) : []
  const ids = new Set([u.id]); const walk = (id: number) => (kids.get(id) ?? []).forEach((c) => { ids.add(c.id); walk(c.id) }); walk(u.id)
  const here = lots.filter((l) => ids.has(l.unit_id)), st = stateOf(u), empty = u.kind === 'RACK' ? cells.find((c) => c.open && !c.lots) : undefined
  return (
    <div data-testid="wm-spot">
      <h3>{u.code}{u.name !== u.code && <span className="muted"> · {u.name}</span>}</h3>
      <div className="small muted">{u.kind === 'CELL' ? `Kệ ${rack?.code} · khoang ${u.section_no} · tầng ${u.level_no}` : `${pathOf(units, u)}${rack ? ` · ${RACK_KIND[rack.rack_kind ?? '']}` : ''}`}</div>
      <Fill u={u} wide />
      <div>{st !== 'some' && <Tag color={{ none: undefined, full: 'gold', over: 'red', off: 'default' }[st]}>{STATE[st]}</Tag>}{held.has(u.id) && <Tag color="purple">Có hàng đang giữ</Tag>}{u.max_kg ? <Tag color={u.kg > u.max_kg ? 'red' : undefined}>{num(u.kg, 0)} / {num(u.max_kg, 0)} kg</Tag> : u.kg > 0 && <Tag>{num(u.kg, 0)} kg</Tag>}</div>
      <div className="wh-acts" style={{ margin: '8px 0' }}>
        {u.kind === 'CELL' && rack && <Button size="small" onClick={() => onPick(rack)}>Cả kệ {rack.code}</Button>}
        {u.kind === 'AREA' && (kids.get(u.id)?.length ?? 0) > 0 && <Button size="small" type="primary" onClick={() => onOpen(u)}>Mở sơ đồ bên trong</Button>}
        {empty && <Button size="small" icon={<AimOutlined />} onClick={() => onPick(empty)}>Ô trống đầu tiên: {empty.code}</Button>}
      </div>
      {cells.length > 0 && <RackFace cells={cells} on={u.kind === 'CELL' ? u.id : null} onCell={onPick} />}
      <h4>Hàng ở đây ({here.length} lô)</h4>
      <div className="wm-goods">{here.slice(0, 200).map((l) => <button key={l.lot_id} type="button" title={`Làm sáng mọi chỗ có ${l.code}`} onClick={() => onItem(l.item_id)}><span><b>{l.code}</b><small>{[u.kind === 'CELL' ? l.slot_no && `chỗ ${l.slot_no}` : place(l.unit_code, l.slot_no), l.lot_no && `lô ${l.lot_no}`].filter(Boolean).join(' · ') || l.name}</small>{l.expiry_date && <small style={{ color: isExpired(l.expiry_date) ? 'var(--bad)' : undefined }}>{isExpired(l.expiry_date) ? 'Hết hạn' : 'Hạn'} {fdate(l.expiry_date)}</small>}</span><span className="r"><b>{q4(l.total, l.unit)}</b>{l.booked > 0 && <small>giữ {q4(l.booked)}</small>}</span></button>)}
        {!here.length && <div className="muted small">Chưa có hàng.</div>}</div>
    </div>
  )
}
