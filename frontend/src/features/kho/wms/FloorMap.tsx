import { AimOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { num } from '../../../utils/format'
import { aislesOf, blockedOf, bounds, clamp, drawRack, hit, inside, r1, RACK0, rectOf, rects, stateOf, type Drawing, type Drawn, type Place, type Rect, type State, type Zone, type ZoneKind, ZONE0 } from './map'
import { childrenOf, type Unit } from './wh'

export type Tool = 'select' | 'pan' | { draw: ZoneKind } | { put: string } // put: loại kệ, hoặc AREA
export type Edit = {
  tool: Tool; step: number
  onMove: (keys: string[], dx: number, dy: number) => void
  onSize: (key: string, r: Rect) => void
  onDraw: (kind: ZoneKind, r: Rect) => void
  /** Bấm: đặt cỡ mặc định quanh (x, y). Kéo: kèm hình vừa vẽ. */ onPut: (kind: string, x: number, y: number, drawn?: Rect | Drawn) => void
}
/** Khóa của thứ đang chọn: `u12` là vị trí, `zab` là vùng vẽ. */
export const uKey = (id: number) => `u${id}`
type View = { k: number; x: number; y: number }
type Drag = { mode: 'pan' | 'move' | 'size' | 'draw' | 'box' | 'tap'; sx: number; sy: number; x: number; y: number; key?: string; keys?: string[]; view: View; moved: boolean }
const ZORDER: ZoneKind[] = ['GROUND', 'ROOM', 'ZONE', 'DOCK']
const views = new Map<number, View>() // khung nhìn của từng sơ đồ, giữ tới khi tải lại trang

/** Mặt bằng 2D của một kho hoặc một khu. Có `edit` thì kéo, đổi cỡ, vẽ được; không thì chỉ xem và chọn. */
export function FloorMap({ scope, units, drawing, sel, onSel, onOpen, hot, only, held, bad, edit, height, label = 'Sơ đồ kho', focus, paint }: {
  scope: number; units: Unit[]; drawing: Drawing; sel: string[]; onSel: (keys: string[]) => void; onOpen?: (u: Unit) => void
  /** Vị trí (kể cả ô kệ) cần làm sáng; có thì mọi chỗ khác mờ đi */ hot?: Set<number> | null
  /** Lọc theo trạng thái */ only?: State | 'held' | null; /** Vị trí đang có hàng giữ cho phiếu khác */ held?: Set<number>; bad?: Set<number>; edit?: Edit; height?: string; label?: string
  /** Chỗ đang xem trong kết quả tìm: đưa vào giữa khung và khoanh lại */ focus?: { id: number; key: string } | null; /** Tô màu từng vị trí thay cho mức đầy (màn kiểm kê) */ paint?: Map<number, string>
}) {
  const box = useRef<HTMLDivElement>(null)
  const by = useMemo(() => new Map(units.map((u) => [u.id, u])), [units])
  const kids = useMemo(() => childrenOf(units), [units])
  const aisles = useMemo(() => aislesOf(drawing, by), [drawing, by])
  const blocked = useMemo(() => blockedOf(drawing, by), [drawing, by])
  const all = useMemo(() => [...rects(drawing, by), ...drawing.zones], [drawing, by])
  const vk = edit ? -scope : scope // lúc sửa có thêm bộ công cụ, khung hẹp hơn nên nhớ khung nhìn riêng
  const [v, setV] = useState<View>(() => views.get(vk) ?? { k: 0, x: 0, y: 0 })
  const [drag, setDrag] = useState<Drag | null>(null)
  const [tip, setTip] = useState<{ x: number; y: number; t: string } | null>(null)
  const live = useRef(v); live.current = v
  const touches = useRef(new Map<number, [number, number]>())
  const pinch = useRef<{ d: number; mx: number; my: number; v: View } | null>(null)
  const fit = () => {
    const el = box.current
    if (!el || !el.clientWidth) return
    const b = bounds(all) ?? { x: 0, y: 0, w: 46, h: 26 }
    const k = clamp(Math.min((el.clientWidth - 40) / (b.w + 1), (el.clientHeight - 70) / (b.h + 1)), 2, 60)
    setV({ k, x: (el.clientWidth - b.w * k) / 2 - b.x * k, y: (el.clientHeight - b.h * k) / 2 - b.y * k })
  }
  const fitted = useRef(0)
  useLayoutEffect(() => { // đổi sang sơ đồ khác thì về đúng khung nhìn của nó
    if (fitted.current === scope || !units.length) return
    fitted.current = scope
    const old = views.get(vk)
    if (old?.k) setV(old); else fit()
  })
  useEffect(() => { if (v.k && fitted.current === scope) views.set(vk, v) }, [v, scope, vk])
  const spotted = useMemo(() => { for (let u = focus ? by.get(focus.id) : undefined; u; u = by.get(u.parent_id ?? 0)) { const p = drawing.places.find((x) => x.id === u!.id); if (p) return { id: u.id, ...rectOf(u, p) } } return null }, [focus?.key, by, drawing]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = box.current
    if (!spotted || !el?.clientWidth) return
    setV((o) => { const k = clamp(Math.max(o.k, 16), 2, Math.min((el.clientWidth - 60) / spotted.w, (el.clientHeight - 140) / spotted.h, 60)); return { k, x: el.clientWidth / 2 - (spotted.x + spotted.w / 2) * k, y: el.clientHeight / 2 + 20 - (spotted.y + spotted.h / 2) * k } })
  }, [focus?.key, spotted?.id])
  const zoom = (f: number, cx?: number, cy?: number) => setV((o) => {
    const el = box.current!, x = cx ?? el.clientWidth / 2, y = cy ?? el.clientHeight / 2, k = clamp(o.k * f, 2, 96)
    return { k, x: x - ((x - o.x) * k) / o.k, y: y - ((y - o.y) * k) / o.k }
  })
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => { // chụm hai ngón trên bàn di chuột cũng tới đây
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -120, 120) * 0.0022), e.clientX - r.left, e.clientY - r.top)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  const at = (e: React.PointerEvent | React.MouseEvent) => { const r = box.current!.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top, o = live.current; return { sx, sy, x: (sx - o.x) / o.k, y: (sy - o.y) / o.k } }
  const step = edit?.step ?? 0.1
  const snap = (n: number) => r1(Math.round(n / step) * step)

  const down = (e: React.PointerEvent) => {
    if ((e.target as Element).closest('button')) return
    const p = at(e)
    box.current!.setPointerCapture(e.pointerId)
    setTip(null)
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, [p.sx, p.sy])
      if (touches.current.size === 2) { const [a, b] = [...touches.current.values()]; pinch.current = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2, v: live.current }; setDrag(null); return }
    }
    const el = e.target as Element, key = el.closest('[data-k]')?.getAttribute('data-k') ?? undefined, size = el.closest('[data-size]')?.getAttribute('data-size')
    const base = { ...p, view: live.current, moved: false, key }
    const t = edit?.tool ?? 'select'
    if (e.button === 1 || e.button === 2 || t === 'pan') return setDrag({ ...base, mode: 'pan', key: undefined })
    if (typeof t === 'object') return setDrag({ ...base, mode: 'draw' in t ? 'draw' : 'tap' })
    if (edit && size) return setDrag({ ...base, mode: 'size', key: size })
    if (edit && key) {
      const add = e.shiftKey || e.ctrlKey || e.metaKey
      const keys = add ? (sel.includes(key) ? sel.filter((k) => k !== key) : [...sel, key]) : sel.includes(key) ? sel : [key]
      onSel(keys)
      return setDrag({ ...base, mode: 'move', keys })
    }
    if (edit && !key && e.pointerType === 'mouse') return setDrag({ ...base, mode: 'box', keys: e.shiftKey ? sel : [] })
    setDrag({ ...base, mode: 'pan' })
  }
  const [cur, setCur] = useState({ x: 0, y: 0 })
  const [over, setOver] = useState(false) // chuột đang ở trên sơ đồ: hiện hình xem trước của công cụ
  const move = (e: React.PointerEvent) => {
    const p = at(e)
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, [p.sx, p.sy])
    if (pinch.current && touches.current.size === 2) {
      const [a, b] = [...touches.current.values()], z = pinch.current, k = clamp((z.v.k * Math.hypot(a[0] - b[0], a[1] - b[1])) / z.d, 2, 96), mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2
      return setV({ k, x: mx - ((z.mx - z.v.x) * k) / z.v.k, y: my - ((z.my - z.v.y) * k) / z.v.k })
    }
    setCur({ x: p.x, y: p.y })
    if (e.pointerType === 'mouse' && !over) setOver(true)
    if (!drag) {
      if (e.pointerType === 'mouse') { const t = (e.target as Element).closest('[data-tip]')?.getAttribute('data-tip'); setTip(t ? { x: p.sx, y: p.sy, t } : null) }
      return
    }
    const moved = drag.moved || Math.hypot(p.sx - drag.sx, p.sy - drag.sy) > (e.pointerType === 'touch' ? 8 : 4)
    if (moved && !drag.moved) setDrag({ ...drag, moved })
    if (moved && drag.mode === 'pan') setV({ ...drag.view, x: drag.view.x + p.sx - drag.sx, y: drag.view.y + p.sy - drag.sy })
  }
  const span = (d: Drag): Rect => { const a = snap(Math.max(0, Math.min(d.x, cur.x))), b = snap(Math.max(0, Math.min(d.y, cur.y))); return { x: a, y: b, w: r1(snap(Math.max(d.x, cur.x)) - a), h: r1(snap(Math.max(d.y, cur.y)) - b) } }
  const boxAt = (w: number, h: number, p: { x: number; y: number }, f: (n: number) => number = r1): Rect => ({ x: Math.max(0, f(p.x - w / 2)), y: Math.max(0, f(p.y - h / 2)), w, h })
  /** Kệ hoặc khu đang kéo ra; kéo quá ngắn thì coi như bấm. */
  const pulled = (kind: string, d: Drag): Rect | Drawn | null => { if (Math.hypot(cur.x - d.x, cur.y - d.y) < 0.8) return null; if (kind !== 'AREA') return drawRack(kind, snap(d.x), snap(d.y), cur.x, cur.y); const r = span(d); return { ...r, w: Math.max(1, r.w), h: Math.max(1, r.h) } }
  const sized = (d: Drag): Rect | null => { const r = keyRect(d.key!); return r && { ...r, w: Math.max(1, snap(r.w + cur.x - d.x)), h: Math.max(1, snap(r.h + cur.y - d.y)) } }
  const keyRect = (k: string): Rect | null => { if (k[0] === 'z') { const z = drawing.zones.find((x) => 'z' + x.id === k); return z ?? null } const p = drawing.places.find((x) => uKey(x.id) === k), u = p && by.get(p.id); return p && u ? rectOf(u, p) : null }
  const up = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId)
    if (pinch.current) { if (!touches.current.size) pinch.current = null; return }
    const d = drag
    setDrag(null)
    if (!d) return
    const p = at(e)
    if (d.mode === 'tap') { const kind = (edit!.tool as { put: string }).put, r = d.moved ? pulled(kind, d) : null; return r ? edit!.onPut(kind, r.x, r.y, r) : edit!.onPut(kind, p.x, p.y) }
    if (d.mode === 'draw') { const kind = (edit!.tool as { draw: ZoneKind }).draw, r = d.moved ? span(d) : null; return edit!.onDraw(kind, r && r.w >= 0.5 && r.h >= 0.5 ? r : boxAt(...ZONE0[kind], p, snap)) }
    if (d.mode === 'size' && d.moved) { const r = sized(d); if (r) edit!.onSize(d.key!, r); return }
    if (d.mode === 'move' && d.moved) { const dx = snap(p.x - d.x), dy = snap(p.y - d.y); if (dx || dy) edit!.onMove(d.keys!, dx, dy); return }
    if (d.mode === 'box') { const r = span(d); return onSel(d.moved ? [...new Set([...d.keys!, ...rects(drawing, by).filter((x) => hit(x, r)).map((x) => uKey(x.id))])] : []) }
    if (d.mode === 'pan' && !d.moved && e.button === 0) onSel(d.key?.[0] === 'u' ? [d.key] : [])
  }
  const cancel = (e: React.PointerEvent) => { touches.current.delete(e.pointerId); if (!touches.current.size) pinch.current = null; setDrag(null) }

  const k = v.k || 1, px = (n: number) => n / k
  const shift = drag?.mode === 'move' && drag.moved ? { keys: new Set(drag.keys), dx: snap(cur.x - drag.x), dy: snap(cur.y - drag.y) } : null
  const ghost = shift && new Set(rects(drawing, by).filter((r) => shift.keys.has(uKey(r.id))).filter((r) => { const m = { ...r, x: r.x + shift.dx, y: r.y + shift.dy }; return m.x < 0 || m.y < 0 || rects(drawing, by).some((o) => !shift.keys.has(uKey(o.id)) && hit(m, o)) }).map((r) => r.id))
  const lit = (u: Unit) => (!hot || hot.has(u.id)) && (!only || (only === 'held' ? !!held?.has(u.id) : stateOf(u) === only))
  const unit = (p: Place) => {
    const u = by.get(p.id)
    if (!u) return null
    const r = rectOf(u, p), on = sel.includes(uKey(u.id)), mv = shift?.keys.has(uKey(u.id)), cells = u.kind === 'RACK' ? (kids.get(u.id) ?? []) : []
    const some = [u, ...cells].some(lit), pct = u.room > 0 ? (u.m3 / u.room) * 100 : null, red = bad?.has(u.id) || ghost?.has(u.id)
    const n = u.sections ?? 1, flat = !p.r, sw = (flat ? r.w : r.h) / n
    const tip = `${u.code}${u.name !== u.code ? ` · ${u.name}` : ''}${pct === null ? '' : ` · đầy ${num(pct, pct < 10 ? 1 : 0)}%`}${u.slots ? ` · ${u.used}/${u.slots} chỗ` : ''}${blocked.has(u.id) ? ' · bị chặn lối lấy hàng' : ''}`
    return (
      <g key={u.id} data-k={uKey(u.id)} transform={`translate(${r.x + (mv ? shift!.dx : 0)},${r.y + (mv ? shift!.dy : 0)})`} className={'fm-u' + (on ? ' on' : '') + (some ? '' : ' dim') + (red ? ' bad' : '') + (blocked.has(u.id) ? ' blk' : '') + (spotted?.id === u.id ? ' pin' : '')}
        onDoubleClick={() => onOpen?.(u)} data-tip={tip} role="button" aria-label={tip}>
        {u.kind === 'RACK' && !edit && <rect x={-px(flat ? 0 : 8)} y={-px(flat ? 8 : 0)} width={r.w + px(flat ? 0 : 26)} height={r.h + px(flat ? 26 : 0)} fill="transparent" />}
        {u.kind === 'RACK' ? Array.from({ length: n }, (_, i) => {
          const cs = cells.filter((c) => c.section_no === i + 1), sum = { open: u.open && cs.some((c) => c.open), m3: cs.reduce((a, c) => a + c.m3, 0), room: cs.reduce((a, c) => a + c.room, 0), lots: cs.reduce((a, c) => a + c.lots, 0) }
          const st = !cs.length ? 'none' : cs.some((c) => stateOf(c) === 'over') ? 'over' : stateOf(sum), f = sum.room ? clamp(sum.m3 / sum.room, sum.lots ? 0.12 : 0, 1) : sum.lots ? 1 : 0
          return <g key={i} transform={flat ? `translate(${i * sw},0)` : `translate(0,${i * sw})`} className={`fm-s ${st}` + (some && (hot || only) && !cs.some(lit) ? ' dim' : '')} data-tip={`${tip}\nKhoang ${i + 1}: ${sum.room ? num((sum.m3 / sum.room) * 100, 0) + '%' : sum.lots ? 'có hàng' : 'trống'}`}>
            <rect width={flat ? sw : r.w} height={flat ? r.h : sw} className="b" />
            {paint && cs.map((c) => { const L = u.levels ?? 1, j = L - (c.level_no ?? 1), t = (flat ? r.h : r.w) / L; return <rect key={c.id} x={flat ? 0 : j * t} y={flat ? j * t : 0} width={flat ? sw : t} height={flat ? t : sw} fill={paint.get(c.id) ?? 'none'} stroke="#fff" strokeWidth={px(0.6)} /> })}
            {!paint && f > 0 && <rect x={flat ? 0 : r.w * (1 - f)} y={flat ? r.h * (1 - f) : 0} width={flat ? sw : r.w * f} height={flat ? r.h * f : sw} className="f" />}
            {held && cs.some((c) => held.has(c.id)) && <circle cx={flat ? sw - px(6) : r.w - px(6)} cy={px(6)} r={px(3)} className="h" />}
          </g>
        }) : <g className={`fm-s ${stateOf(u)}`}>
          <rect width={r.w} height={r.h} rx={0.15} className="b" style={paint?.has(u.id) ? { fill: paint.get(u.id) } : undefined} />
          {!paint && pct !== null && u.lots > 0 && <rect y={r.h * (1 - clamp(pct / 100, 0.04, 1))} width={r.w} height={r.h * clamp(pct / 100, 0.04, 1)} className="f" />}
          {held?.has(u.id) && <circle cx={r.w - px(8)} cy={px(8)} r={px(3.5)} className="h" />}
        </g>}
        <rect width={r.w} height={r.h} className="o" />
        {(u.kind === 'RACK' ? (flat ? r.w * k > u.code.length * 7 : r.h * k > 24) : r.w * k > u.code.length * 7 && r.h * k > 14)
          && <text x={r.w / 2} y={u.kind === 'RACK' && flat ? r.h + px(13) : r.h / 2 + px(4)} fontSize={px(12)} textAnchor="middle" transform={u.kind === 'RACK' && !flat ? `rotate(-90 ${r.w / 2} ${r.h / 2}) translate(0 ${r.w / 2 + px(10)})` : undefined}>{u.code}{pct !== null && !paint && (flat ? r.w : r.h) * k > 90 ? ` · ${num(pct, 0)}%` : ''}</text>}
      </g>
    )
  }
  const zone = (z: Zone) => {
    const key = 'z' + z.id, mv = shift?.keys.has(key)
    return (
      <g key={z.id} data-k={edit ? key : undefined} transform={`translate(${z.x + (mv ? shift!.dx : 0)},${z.y + (mv ? shift!.dy : 0)})`} className={`fm-z ${z.kind} c-${z.color || 'gray'}` + (sel.includes(key) ? ' on' : '')}>
        <rect width={z.w} height={z.h} />
        {z.name && z.w * k > 30 && <text x={z.kind === 'DOCK' ? z.w / 2 : px(7)} y={z.kind === 'DOCK' ? z.h / 2 + px(4) : px(15)} fontSize={px(12)} textAnchor={z.kind === 'DOCK' ? 'middle' : 'start'}>{z.name}</text>}
      </g>
    )
  }
  const one = edit && sel.length === 1 && !shift ? keyRect(sel[0]) : null
  const sizable = one && (sel[0][0] === 'z' || by.get(Number(sel[0].slice(1)))?.kind !== 'RACK')
  const ruler = drag?.mode === 'draw' && drag.moved ? span(drag) : drag?.mode === 'size' ? sized(drag) : drag?.mode === 'box' && drag.moved ? span(drag) : null
  const next = ((): (Rect & Partial<Drawn> & { bad: boolean }) | null => { // hình sắp tạo
    const t = edit?.tool
    if (typeof t !== 'object' || (!over && !drag)) return null
    if ('draw' in t) return drag ? null : { ...boxAt(...ZONE0[t.draw], cur, snap), bad: false }
    const [n, w, dp] = RACK0[t.put] ?? [1, 4, 6]
    const r = (drag?.moved && pulled(t.put, drag)) || (t.put === 'AREA' ? boxAt(6, 4, cur) : { ...boxAt(r1(n * w), dp, cur), sections: n, r: false })
    return { ...r, bad: !inside(r) || rects(drawing, by).some((o) => hit(o, r)) }
  })()
  const grid = k >= 14 ? 1 : k >= 5 ? 5 : 10
  const tool = edit?.tool
  return (
    <div ref={box} className={'fm' + (drag?.mode === 'pan' && drag.moved ? ' grab' : '') + (tool === 'pan' ? ' pan' : typeof tool === 'object' ? ' cross' : '')} style={height ? { height } : undefined} data-testid="wh-map" data-k={undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onPointerLeave={() => { setTip(null); setOver(false) }} onContextMenu={(e) => e.preventDefault()}>
      <svg width="100%" height="100%" role="group" aria-label={label}>
        <defs><pattern id={`g${scope}`} width={grid} height={grid} patternUnits="userSpaceOnUse"><path d={`M${grid} 0H0V${grid}`} className="fm-grid" strokeWidth={px(1)} /></pattern></defs>
        <g transform={`translate(${v.x},${v.y}) scale(${k})`} style={{ visibility: v.k ? undefined : 'hidden' }}>
          <rect width={200} height={200} fill={`url(#g${scope})`} />
          {ZORDER.map((t) => drawing.zones.filter((z) => z.kind === t).map(zone))}
          {(shift ? [] : aisles).map((a, i) => <g key={i} className="fm-a"><rect x={a.x} y={a.y} width={a.w} height={a.h} />{a.gap * k > 18 && <text x={a.x + a.w / 2} y={a.y + a.h / 2 + px(4)} fontSize={px(11)} textAnchor="middle">{num(a.gap, 1)} m</text>}</g>)}
          {drawing.places.map(unit)}
          {ruler && <><rect {...{ x: ruler.x, y: ruler.y, width: ruler.w, height: ruler.h }} className="fm-r" /><text x={ruler.x + ruler.w / 2} y={ruler.y - px(6)} fontSize={px(12)} textAnchor="middle" className="fm-rt">{drag!.mode !== 'box' && `${num(ruler.w, 1)} × ${num(ruler.h, 1)} m`}</text></>}
          {next && <g className={'fm-n' + (next.bad ? ' bad' : '')} transform={`translate(${next.x},${next.y})`} data-testid="wm-next-shape">
            <rect width={next.w} height={next.h} />
            {next.sections && Array.from({ length: next.sections - 1 }, (_, i) => { const a = ((i + 1) * (next.r ? next.h : next.w)) / next.sections!; return <path key={i} d={next.r ? `M0 ${a}H${next.w}` : `M${a} 0V${next.h}`} /> })}
            {drag?.moved && <text x={next.w / 2} y={-px(6)} fontSize={px(12)} textAnchor="middle">{next.bad ? 'Đè lên chỗ khác' : `${next.sections ? `${next.sections} khoang · ` : ''}${num(next.w, 1)} × ${num(next.h, 1)} m`}</text>}
          </g>}
          {one && sizable && <rect data-size={sel[0]} x={one.x + one.w - px(7)} y={one.y + one.h - px(7)} width={px(14)} height={px(14)} className="fm-hd" />}
        </g>
      </svg>
      {tip && !drag && <div className="fm-tip" style={{ left: tip.x, top: tip.y }}>{tip.t}</div>}
      <div className="fm-zoom"><button type="button" aria-label="Phóng to" onClick={() => zoom(1.25)}><PlusOutlined /></button><button type="button" aria-label="Thu nhỏ" onClick={() => zoom(0.8)}><MinusOutlined /></button><button type="button" aria-label="Vừa màn hình" onClick={fit}><AimOutlined /></button></div>
    </div>
  )
}
