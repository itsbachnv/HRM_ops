import { AimOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { isStill } from '../../../app/motion'
import { num } from '../../../utils/format'
import type { Spot } from './find'
import { bounds, clamp, itemColor, rectOf, rects, stateOf, type Drawing, type State } from './map'
import { bandOf, cartons, dims, frameOf, INK, palletH, slotOf } from './rack3d'
import { childrenOf, type Item, type Lot, type Unit } from './wh'

const ZONE: Record<string, string> = { blue: '#edf3ff', green: '#e2f5ea', amber: '#fff1d6', red: '#fbe6e3', violet: '#eee9fc', gray: '#edf0f5' }
type Box = { x: number; y: number; z: number; w: number; h: number; d: number; c?: string; e?: string; id?: number }
/** Chỗ camera bay tới: tâm, nóc kệ và hướng mặt lấy hàng. */
type Pos = { x: number; y: number; z: number; top: number; fx: number; fz: number; size: number }
type Fly = { from: number; ms: number; p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3 }
type World = { scene: THREE.Scene; cam: THREE.PerspectiveCamera; ctl: OrbitControls; draw: () => void; body: THREE.Group | null; mark: THREE.Object3D | null; pin: THREE.Object3D | null; pick: THREE.InstancedMesh | null; ids: Box[]; pos: Map<string, Pos>; glow: THREE.MeshBasicMaterial | null; fly: Fly | null }
export type ColorMode = 'fill' | 'item' | 'status'

const UNIT = new THREE.BoxGeometry(1, 1, 1), EDGES = new THREE.EdgesGeometry(UNIT).getAttribute('position')
const NAVY = new THREE.Color('#1e2a4a')
const edgeOf = (() => { const m = new Map<string, string>(); return (c: string) => { let e = m.get(c); if (!e) { e = '#' + new THREE.Color(c).lerp(NAVY, 0.38).getHexString(); m.set(c, e) } return e } })()

function boxes(list: Box[], mat: THREE.Material) {
  const m = new THREE.InstancedMesh(UNIT.clone(), mat, Math.max(list.length, 1))
  m.count = list.length
  const M = new THREE.Matrix4(), C = new THREE.Color()
  list.forEach((b, i) => { M.makeScale(b.w, b.h, b.d); M.setPosition(b.x, b.y, b.z); m.setMatrixAt(i, M); if (b.c) m.setColorAt(i, C.set(b.c)) })
  m.computeBoundingSphere()
  return m
}
function lines(pts: number[], cols: number[] | string, o: THREE.LineBasicMaterialParameters = {}) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  if (typeof cols !== 'string') g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3))
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial(typeof cols === 'string' ? { color: cols, ...o } : { vertexColors: true, ...o }))
}
/** Viền của mọi khối trong một lần vẽ. */
function edges(list: Box[], o?: THREE.LineBasicMaterialParameters) {
  const pts: number[] = [], cols: number[] = [], C = new THREE.Color()
  for (const b of list) { C.set(b.e ?? edgeOf(b.c ?? '#888888')); for (let i = 0; i < EDGES.count; i++) { pts.push(b.x + EDGES.getX(i) * b.w, b.y + EDGES.getY(i) * b.h, b.z + EDGES.getZ(i) * b.d); cols.push(C.r, C.g, C.b) } }
  return lines(pts, cols, o)
}
function board(text: string, look: 'rack' | 'zone' | 'pin' | 'bay') {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, f = `650 ${look === 'bay' ? 40 : 34}px "Inter Variable",Inter,sans-serif`
  g.font = f
  c.width = Math.ceil(g.measureText(text).width) + (look === 'bay' ? 8 : 34); c.height = 54
  g.font = f; g.textBaseline = 'middle'
  if (look !== 'bay') { g.fillStyle = { rack: '#ffffff', zone: '#f3f5f9', pin: INK.pin }[look]; g.beginPath(); g.roundRect(1.5, 1.5, c.width - 3, 51, 13); g.fill(); if (look !== 'pin') { g.lineWidth = 2; g.strokeStyle = INK.empty; g.stroke() } }
  g.fillStyle = { rack: '#1e2a4a', zone: '#5b6780', pin: '#ffffff', bay: '#7c859a' }[look]; g.fillText(text, look === 'bay' ? 4 : 17, 29)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return { t, r: c.width / c.height }
}
function tag(text: string, look: 'rack' | 'zone' | 'pin') {
  const { t, r } = board(text, look), s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, sizeAttenuation: false })), h = { rack: 0.036, zone: 0.03, pin: 0.044 }[look]
  s.scale.set(h * r, h, 1); s.renderOrder = look === 'pin' ? 9 : 5
  return s
}
const free = (o: THREE.Object3D) => o.traverse((x: any) => { x.geometry?.dispose(); (Array.isArray(x.material) ? x.material : [x.material]).forEach((m: any) => { m?.map?.dispose(); m?.dispose?.() }); x.dispose?.() })
const ease = (t: number) => 1 - (1 - t) ** 3

/** Cảnh 3D của một kho: kệ đúng số đo và đúng loại khung, hàng ở từng chỗ. Chỉ vẽ lại khi góc nhìn, số liệu đổi hoặc đang có chỗ phát sáng nên không tốn pin. */
export default function Map3D({ scope, units, drawing, lots, items, sel, onSel, onOpen, spots, at, only, held, level, color, others = 'dim', paint }: {
  scope: number; units: Unit[]; drawing: Drawing; lots: Lot[]; items?: Item[]; sel: number | null; onSel: (id: number | null) => void; onOpen?: (u: Unit) => void
  /** Các chỗ tìm thấy: phát sáng, phần còn lại mờ đi. */ spots?: Spot[]; /** Chỗ đang xem trong `spots`: camera bay tới và cắm ghim. */ at?: number
  only?: State | 'held' | null; held?: Set<number>; level: number; color: ColorMode
  /** Kệ không có hàng đang tìm */ others?: 'show' | 'dim' | 'hide'; /** Tô màu theo từng vị trí thay cho mức đầy (màn kiểm kê) */ paint?: Map<number, string>
}) {
  const host = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState('')
  const [tip, setTip] = useState<{ x: number; y: number; t: string } | null>(null)
  const G = useRef<World | null>(null)
  const by = useMemo(() => new Map(units.map((u) => [u.id, u])), [units])
  const seen = useRef(0), flown = useRef('') // kho đã canh khung nhìn; chỗ đã bay tới
  const cb = useRef({ onSel, onOpen, by }); cb.current = { onSel, onOpen, by }

  useEffect(() => {
    const el = host.current!
    let gl: THREE.WebGLRenderer
    try { gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' }) } catch { setErr('Máy này không bật được đồ họa 3D (WebGL). Xem ở chế độ 2D.'); return }
    gl.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    gl.setClearColor('#ffffff', 0) // trong suốt: nền theo khung .fm, đổi được theo giao diện
    gl.domElement.setAttribute('aria-hidden', 'true')
    el.prepend(gl.domElement)
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 0.1, 2000), ctl = new OrbitControls(cam, gl.domElement)
    scene.add(new THREE.AmbientLight('#ffffff', 1.9))
    const sun = new THREE.DirectionalLight('#ffffff', 1.4); sun.position.set(-30, 60, 40); scene.add(sun)
    ctl.enableDamping = true; ctl.dampingFactor = 0.12; ctl.maxPolarAngle = Math.PI / 2 - 0.03; ctl.minDistance = 2; ctl.maxDistance = 500; ctl.zoomToCursor = true; ctl.screenSpacePanning = false
    ctl.listenToKeyEvents(el)
    let raf = 0, beat: ReturnType<typeof setTimeout> | undefined
    const g: World = { scene, cam, ctl, draw: () => { if (!raf) raf = requestAnimationFrame(frame) }, body: null, mark: null, pin: null, pick: null, ids: [], pos: new Map(), glow: null, fly: null }
    const frame = (now: number) => {
      raf = 0
      if (g.fly) {
        const f = g.fly, k = ease(clamp((now - f.from) / f.ms, 0, 1))
        cam.position.lerpVectors(f.p0, f.p1, k); ctl.target.lerpVectors(f.t0, f.t1, k)
        if (k >= 1) g.fly = null
      }
      if (g.glow && !isStill()) { g.glow.opacity = 0.2 + 0.14 * Math.sin(now / 320); if (!beat) beat = setTimeout(() => { beat = undefined; g.draw() }, 40) }
      const more = ctl.update()
      gl.render(scene, cam)
      if (more || g.fly) g.draw()
    }
    ctl.addEventListener('change', g.draw)
    G.current = g
    const size = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; gl.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); g.draw() })
    size.observe(el)
    const ray = new THREE.Raycaster(), p2 = new THREE.Vector2()
    const under = (e: PointerEvent | MouseEvent) => { const r = gl.domElement.getBoundingClientRect(); p2.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2); ray.setFromCamera(p2, cam); const h = g.pick?.count ? ray.intersectObject(g.pick, false)[0] : undefined; return h ? cb.current.by.get(g.ids[h.instanceId!].id!) : undefined }
    let from: [number, number] | null = null
    const down = (e: PointerEvent) => { g.fly = null; from = e.isPrimary ? [e.clientX, e.clientY] : null; setTip(null) }
    const up = (e: PointerEvent) => { if (from && e.button === 0 && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 6) cb.current.onSel(under(e)?.id ?? null); from = null }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const u = under(e), r = el.getBoundingClientRect()
      gl.domElement.style.cursor = u ? 'pointer' : 'grab'
      setTip(u ? { x: e.clientX - r.left, y: e.clientY - r.top, t: `${u.code} · ${u.room > 0 ? `đầy ${num((u.m3 / u.room) * 100, 0)}%` : u.lots ? 'có hàng' : 'trống'}${u.slots ? ` · ${u.used}/${u.slots} chỗ` : ''}` } : null)
    }
    const dbl = (e: MouseEvent) => { const u = under(e); if (u) cb.current.onOpen?.(u) }
    const c = gl.domElement, stop = () => { g.fly = null }, leave = () => setTip(null)
    c.addEventListener('pointerdown', down); c.addEventListener('pointerup', up); c.addEventListener('pointermove', over); c.addEventListener('dblclick', dbl); c.addEventListener('pointerleave', leave); c.addEventListener('wheel', stop, { passive: true })
    const lost = () => setErr('Đồ họa 3D vừa bị ngắt. Chuyển sang 2D rồi mở lại 3D.')
    c.addEventListener('webglcontextlost', lost)
    setErr('')
    return () => { c.removeEventListener('webglcontextlost', lost); size.disconnect(); cancelAnimationFrame(raf); clearTimeout(beat); ctl.dispose(); free(scene); gl.dispose(); gl.forceContextLoss(); c.remove(); G.current = null; seen.current = 0; flown.current = '' }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const spec = useMemo(() => new Map((items ?? []).map((i) => [i.id, i])), [items])
  // ===== Dựng kho =====
  useEffect(() => {
    const g = G.current
    if (!g) return
    if (g.body) { g.scene.remove(g.body); free(g.body) }
    const body = (g.body = new THREE.Group()), kids = childrenOf(units), pos = (g.pos = new Map<string, Pos>())
    const slotLots = new Map<string, Lot[]>(), cellLots = new Map<number, Lot[]>()
    const add = <K,>(m: Map<K, Lot[]>, k: K, l: Lot) => { const v = m.get(k); if (v) v.push(l); else m.set(k, [l]) }
    lots.forEach((l) => { add(cellLots, l.unit_id, l); if (l.slot_no) add(slotLots, `${l.unit_id}:${l.slot_no}`, l) })
    // Hàng tìm thấy theo lô; vị trí tìm thấy theo mã. Cha của chúng (kệ, khu) không bị mờ.
    const finding = !!spots?.length, hitLots = new Set<number>(), hitUnits = new Set<number>(), warm = new Set<number>()
    spots?.forEach((s) => { if (s.lot) hitLots.add(s.lot.lot_id); else hitUnits.add(s.unit_id); for (let u = by.get(s.unit_id); u; u = by.get(u.parent_id ?? 0)) warm.add(u.id) })
    const lit = (u: Unit) => !only || (only === 'held' ? !!held?.has(u.id) : stateOf(u) === only)
    const tone = (u: Unit, ls: Lot[], pct: number | null) => {
      if (finding) return INK.dim
      if (!lit(u)) return INK.dim
      if (paint) return paint.get(u.id) ?? INK.dim
      if (color === 'item' && ls.length) return itemColor(ls[0].item_id)
      if (color === 'status') return ls.some((l) => l.booked > 0) || (!ls.length && held?.has(u.id)) ? INK.held : INK.free
      return bandOf(pct)
    }
    const b = bounds([...rects(drawing, by), ...drawing.zones]) ?? { x: 0, y: 0, w: 40, h: 20 }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(b.w + 6, b.h + 6), new THREE.MeshBasicMaterial({ color: '#fbfbfd' }))
    floor.rotation.x = -Math.PI / 2; floor.position.set(b.x + b.w / 2, -0.03, b.y + b.h / 2); body.add(floor)
    const x0 = b.x - 3, x1 = b.x + b.w + 3, z0 = b.y - 3, z1 = b.y + b.h + 3, grid: number[] = []
    for (let x = Math.ceil(x0); x < x1; x++) grid.push(x, -0.02, z0, x, -0.02, z1)
    for (let z = Math.ceil(z0); z < z1; z++) grid.push(x0, -0.02, z, x1, -0.02, z)
    body.add(lines(grid, '#e5e7ee'), lines([x0, -0.015, z0, x1, -0.015, z0, x1, -0.015, z0, x1, -0.015, z1, x1, -0.015, z1, x0, -0.015, z1, x0, -0.015, z1, x0, -0.015, z0], INK.empty))

    type Set3 = { frame: Box[]; goods: Box[]; empty: number[] }
    const near: Set3 = { frame: [], goods: [], empty: [] }, far: Set3 = { frame: [], goods: [], empty: [] } // far: kệ không có hàng đang tìm
    const pick: Box[] = [], flat: Box[] = [], wall: Box[] = [], hits: Box[] = [], glow: Box[] = [], alarm: Box[] = []
    drawing.zones.forEach((z, i) => {
      flat.push({ x: z.x + z.w / 2, y: 0.002 * (i + 1), z: z.y + z.h / 2, w: z.w, h: 0.01, d: z.h, c: ZONE[z.color || 'gray'] })
      if (z.kind === 'ROOM') for (const [x, y, w, d] of [[z.x + z.w / 2, z.y, z.w, 0.12], [z.x + z.w / 2, z.y + z.h, z.w, 0.12], [z.x, z.y + z.h / 2, 0.12, z.h], [z.x + z.w, z.y + z.h / 2, 0.12, z.h]]) wall.push({ x, y: 0.6, z: y, w, h: 1.2, d })
      if (z.name) { const s = tag(z.name, 'zone'); s.position.set(z.x + (z.kind === 'DOCK' ? z.w / 2 : Math.min(2, z.w / 2)), z.kind === 'ROOM' ? 1.8 : 0.5, z.y + (z.kind === 'DOCK' ? z.h / 2 : z.h)); body.add(s) }
    })
    const areas = drawing.places.map((p) => ({ p, u: by.get(p.id) })).filter((x) => x.u && x.u.kind !== 'RACK').map(({ p }) => Math.min(p.w ?? 4, p.h ?? 2)).sort((m, n) => m - n)
    const areaH = clamp(0.45 * (areas[areas.length >> 1] ?? 4), 1, 3)
    const hit = (b: Box) => { hits.push({ ...b, c: INK.hit, e: INK.hitEdge }); glow.push({ ...b, w: b.w + 0.22, h: b.h + 0.22, d: b.d + 0.22 }) }
    const veil = (b: Box) => glow.push({ ...b, w: b.w + 0.04, h: b.h + 0.04, d: b.d + 0.04 })
    const bays = drawing.places.reduce((n, p) => n + (by.get(p.id)?.kind === 'RACK' ? (by.get(p.id)!.sections ?? 1) : 0), 0)
    const bayTex = new Map<number, ReturnType<typeof board>>()
    let drawn = 0 // tổng số thùng đã vẽ rời
    for (const p of drawing.places) {
      const u = by.get(p.id)
      if (!u) continue
      const r = rectOf(u, p), away = finding && !warm.has(u.id) && others !== 'show', to = away ? far : near
      if (away && others === 'hide') continue
      if (u.kind !== 'RACK') {
        const cx = r.x + r.w / 2, cz = r.y + r.h / 2, share = u.room > 0 ? u.m3 / u.room : null, f = share === null ? (u.lots ? 0.3 : 0) : clamp(share, 0, 1)
        const whole: Box = { x: cx, y: areaH / 2, z: cz, w: r.w, h: areaH, d: r.h }
        pick.push({ ...whole, id: u.id }); pos.set(`${u.id}:0`, { x: cx, y: areaH / 2, z: cz, top: areaH, fx: 0, fz: 1, size: Math.max(r.w, r.h) })
        flat.push({ x: cx, y: 0.03, z: cz, w: r.w, h: 0.01, d: r.h, c: paint ? paint.get(u.id) ?? '#f3f5f9' : '#f3f5f9' })
        alarm.push({ ...whole, e: share !== null && share > 1.0005 ? INK.over : INK.empty })
        if (u.lots) {
          const h = Math.max(0.12, areaH * f), box: Box = { x: cx, y: h / 2 + 0.03, z: cz, w: r.w - 0.2, h, d: r.h - 0.2 }
          if (finding && warm.has(u.id) && !hitUnits.has(u.id)) hit(box); else to.goods.push({ ...box, c: tone(u, cellLots.get(u.id) ?? [], share === null ? null : share * 100) })
        }
        if (hitUnits.has(u.id)) veil(whole)
        const s = tag(u.code, 'rack'); s.position.set(cx, areaH + 0.6, cz); if (!away) body.add(s)
        continue
      }
      const { n, sw, D, H, lh, per, deep, W } = dims(u), onFloor = u.rack_kind === 'FLOOR'
      const put = (a: number, y: number, t: number, la: number, h: number, lt: number, o: Partial<Box> = {}): Box => (p.r ? { x: r.x + t, y, z: r.y + a, w: lt, h, d: la, ...o } : { x: r.x + a, y, z: r.y + t, w: la, h, d: lt, ...o })
      const face = p.r ? { fx: 1, fz: 0 } : { fx: 0, fz: 1 }
      const mid = put(W / 2, H / 2, D / 2, 0, 0, 0)
      pos.set(`${u.id}:0`, { x: mid.x, y: mid.y, z: mid.z, top: H, ...face, size: W })
      if (onFloor) for (let i = 0; i < n; i++) flat.push(put((i + 0.5) * sw, 0.025, D / 2, sw - 0.12, 0.01, D - 0.04, { c: finding && !warm.has(u.id) ? INK.dim : INK.field }))
      else for (const f of frameOf(u)) to.frame.push(put(f.a, f.y, f.t, f.la, f.h, f.lt, { c: INK[f.s] }))
      if (hitUnits.has(u.id)) veil(put(W / 2, H / 2, D / 2, W, H, D))
      for (const c of kids.get(u.id) ?? []) {
        const s = (c.section_no ?? 1) - 1, l = (c.level_no ?? 1) - 1
        if (level && l + 1 !== level) continue
        const room = put((s + 0.5) * sw, (l + 0.5) * lh, D / 2, sw, lh, D)
        pick.push({ ...room, id: c.id }); pos.set(`${c.id}:0`, { x: room.x, y: room.y, z: room.z, top: H, ...face, size: sw })
        if (hitUnits.has(c.id)) veil(room)
        const of = cellLots.get(c.id) ?? [], all = per * deep, pct = c.room > 0 ? (c.m3 / c.room) * 100 : c.lots ? null : 0
        if (pct !== null && pct > 100.05) alarm.push({ ...room, e: INK.over })
        // Sổ không ghi số chỗ thì hàng được bày lần lượt từ chỗ đầu tiên
        const taken = !c.lots ? [] : c.taken.length ? c.taken : Array.from({ length: clamp(Math.ceil(((pct ?? 60) / 100) * all), 1, all) }, (_, i) => i + 1)
        for (let k = 1; k <= all; k++) {
          const q = slotOf(u, s, l, k), ph = palletH(u, q.room), full = taken.includes(k)
          if (!full) {
            if (onFloor && l && !level) continue // sàn trống thì không vẽ khung lơ lửng ở lớp trên
            if (paint?.has(c.id)) flat.push(put(q.a, q.base + 0.01, q.t, q.la, 0.01, q.lt, { c: paint.get(c.id) }))
            const A = put(q.a, q.base + 0.012, q.t, q.la, 0, q.lt), X0 = A.x - A.w / 2, X1 = A.x + A.w / 2, Z0 = A.z - A.d / 2, Z1 = A.z + A.d / 2
            to.empty.push(X0, A.y, Z0, X1, A.y, Z0, X1, A.y, Z0, X1, A.y, Z1, X1, A.y, Z1, X0, A.y, Z1, X0, A.y, Z1, X0, A.y, Z0)
            continue
          }
          const known = slotLots.get(`${c.id}:${k}`), here = known ?? of.filter((x) => !x.slot_no), it = here.length ? spec.get(here[0].item_id) : undefined
          const cap = it?.per_pallet ? it.per_pallet * Math.max(it.per_carton ?? 1, 1) : 0, qty = here.reduce((a, x) => a + x.total, 0)
          const share = known && cap ? (qty / cap) * 100 : pct === null ? null : Math.max(pct, (pct * all) / taken.length)
          const h = Math.max(0.08, (q.room - ph) * (share === null ? 0.7 : clamp(share / 100, 0.06, 1))), found = here.some((x) => hitLots.has(x.lot_id)), col = tone(c, here, share)
          pos.set(`${c.id}:${k}`, { ...(({ x, y, z }) => ({ x, y, z }))(put(q.a, q.base + ph + h / 2, q.t, 0, 0, 0)), top: H, ...face, size: sw })
          if (ph) to.goods.push(put(q.a, q.base + ph / 2, q.t, q.la, ph, q.lt, { c: finding && !found ? INK.woodDim : INK.wood }))
          const whole = put(q.a, q.base + ph + h / 2, q.t, q.la, h, q.lt)
          const box = known?.length === 1 && it?.length && it.width && it.height && drawn < 6000 ? cartons(q.la, q.lt, q.room - ph, Math.ceil(qty / Math.max(it.per_carton ?? 1, 1)), { l: it.length, w: it.width, h: it.height }) : null
          if (box) drawn += box.length
          const parts = box ? box.map((x) => put(q.a + x.a, q.base + ph + x.y, q.t + x.t, x.la, x.h, x.lt)) : [whole]
          if (found) { parts.forEach((x) => hits.push({ ...x, c: INK.hit, e: INK.hitEdge })); glow.push({ ...whole, w: whole.w + 0.22, h: whole.h + 0.22, d: whole.d + 0.22 }) } else parts.forEach((x) => to.goods.push({ ...x, c: col, e: col === INK.dim ? INK.dimEdge : undefined }))
        }
      }
      if (away) continue
      const s = tag(u.code, 'rack'), top = put(W / 2, H + 0.6, D / 2, 0, 0, 0); s.position.set(top.x, top.y, top.z); body.add(s)
      if (bays <= 400) for (let i = 1; i <= n; i++) { // số khoang trên sàn, trước mặt lấy hàng
        const t = bayTex.get(i) ?? board(String(i).padStart(2, '0'), 'bay'); bayTex.set(i, t)
        const hh = Math.min(0.5, sw * 0.4), m = new THREE.Mesh(new THREE.PlaneGeometry(hh * t.r, hh), new THREE.MeshBasicMaterial({ map: t.t, transparent: true, depthWrite: false })), o = put((i - 0.5) * sw, 0.03, D + 0.42, 0, 0, 0)
        m.rotation.set(-Math.PI / 2, 0, p.r ? Math.PI / 2 : 0); m.position.set(o.x, o.y, o.z); body.add(m)
      }
    }
    const solid = (o: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial(o), ghost = { transparent: true, opacity: 0.16, depthWrite: false }
    g.pick = boxes(pick, new THREE.MeshBasicMaterial({ visible: false })); g.ids = pick
    body.add(boxes(flat, solid()), boxes(near.frame, solid()), boxes(near.goods, solid({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })), edges(near.goods), lines(near.empty, INK.empty),
      boxes(far.frame, solid(ghost)), boxes(far.goods, solid(ghost)), edges(alarm), boxes(wall, solid({ color: '#c3cbdb', transparent: true, opacity: 0.4 })), g.pick)
    g.glow = null
    if (hits.length) body.add(boxes(hits, solid({ emissive: INK.hit, emissiveIntensity: 0.25, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })), edges(hits))
    if (glow.length) { g.glow = new THREE.MeshBasicMaterial({ color: '#fb923c', transparent: true, opacity: 0.26, depthWrite: false }); const m = boxes(glow, g.glow); m.renderOrder = 3; body.add(m) }
    g.scene.add(body)
    g.draw()
  }, [units, by, drawing, lots, spec, spots, only, held, level, color, others, paint])

  const box = useMemo(() => bounds([...rects(drawing, by), ...drawing.zones]) ?? { x: 0, y: 0, w: 40, h: 20 }, [drawing, by])
  /** Đưa camera tới chỗ mới; máy bật "Giảm chuyển động" thì nhảy thẳng. */
  const move = (p1: THREE.Vector3, t1: THREE.Vector3, ms: number) => {
    const g = G.current
    if (!g) return
    if (!ms || isStill()) { g.fly = null; g.cam.position.copy(p1); g.ctl.target.copy(t1); g.ctl.update() } else g.fly = { from: performance.now(), ms, p0: g.cam.position.clone(), t0: g.ctl.target.clone(), p1, t1 }
    g.draw()
  }
  const look = (dir: [number, number, number], ms = 450) => {
    const g = G.current
    if (!g) return
    const c = new THREE.Vector3(box.x + box.w / 2, 1, box.y + box.h / 2), half = Math.tan((g.cam.fov * Math.PI) / 360)
    const dist = Math.max((box.h * 0.5 + 3) / half, (box.w * 0.5 + 1.5) / (half * (g.cam.aspect || 1.5)))
    move(c.clone().addScaledVector(new THREE.Vector3(...dir).normalize(), dist), c, ms)
  }
  useEffect(() => { if (units.length && seen.current !== scope) { seen.current = scope; requestAnimationFrame(() => { if (!flown.current) look([0.28, 0.62, 1], 0) }) } }, [scope, units.length])
  const near = (f: number) => { const g = G.current; if (g) { g.fly = null; g.cam.position.sub(g.ctl.target).multiplyScalar(f).add(g.ctl.target); g.ctl.update(); g.draw() } }

  // ===== Bay tới và cắm ghim ở chỗ đang xem =====
  const spot = spots?.[at ?? 0]
  const posOf = (s: Spot) => { const m = G.current!.pos; for (let u = by.get(s.unit_id); u; u = by.get(u.parent_id ?? 0)) { const p = (u.id === s.unit_id && s.slot_no && m.get(`${u.id}:${s.slot_no}`)) || m.get(`${u.id}:0`); if (p) return p } }
  useEffect(() => {
    const g = G.current
    if (!g) return
    if (g.pin) { g.scene.remove(g.pin); free(g.pin); g.pin = null }
    const p = spot && posOf(spot)
    if (p) {
      const top = p.top + 1.5, pin = (g.pin = new THREE.Group())
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, top - p.y, 8), new THREE.MeshBasicMaterial({ color: INK.pin, depthTest: false })); mast.position.set(p.x, (top + p.y) / 2, p.z); mast.renderOrder = 8
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), new THREE.MeshBasicMaterial({ color: INK.pin, depthTest: false })); dot.position.set(p.x, p.y, p.z); dot.renderOrder = 8
      const t = tag(spot!.label, 'pin'); t.position.set(p.x, top, p.z); pin.add(mast, dot, t); g.scene.add(pin)
      const key = `${scope}/${spot!.key}`
      if (flown.current !== key) { // số liệu làm mới mỗi phút thì không bay lại
        flown.current = key; seen.current = scope
        const d = clamp(Math.max(p.top * 2.5, p.size * 1.5), 8, 30) * Math.max(1, 1.15 / (g.cam.aspect || 1.5)), t1 = new THREE.Vector3(p.x, p.y * 0.35 + p.top * 0.4, p.z)
        t1.y += d * (g.cam.aspect < 1.2 ? 0.13 : 0.05) // chừa chỗ cho ô tìm ở mép trên
        move(t1.clone().addScaledVector(new THREE.Vector3(p.fx + p.fz * 0.42, 0.42, p.fz - p.fx * 0.42).normalize(), d), t1, 700)
      }
    } else flown.current = ''
    g.draw()
  }, [spot?.key, spot?.label, units, drawing, level, others, scope])

  // ===== Viền chỗ đang chọn =====
  useEffect(() => {
    const g = G.current
    if (!g) return
    if (g.mark) { g.scene.remove(g.mark); free(g.mark); g.mark = null }
    const ids = sel ? g.ids.filter((b) => b.id === sel || by.get(b.id!)?.parent_id === sel) : []
    if (ids.length) {
      const B = new THREE.Box3()
      ids.forEach((b) => B.union(new THREE.Box3(new THREE.Vector3(b.x - b.w / 2, b.y - b.h / 2, b.z - b.d / 2), new THREE.Vector3(b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2))))
      const m = new THREE.Box3Helper(B, new THREE.Color(INK.hit)); (m.material as THREE.LineBasicMaterial).depthTest = false; m.renderOrder = 4
      g.scene.add((g.mark = m))
    }
    g.draw()
  }, [sel, by, level, drawing, spots, others])

  return (
    <div ref={host} className="fm m3" tabIndex={0} role="img" aria-label="Kho dạng 3D. Kéo để xoay, lăn để phóng, phím mũi tên để dời." data-testid="wh-3d" data-spot={spot?.label}>
      {err && <div className="fm-err">{err}</div>}
      {tip && <div className="fm-tip" style={{ left: tip.x, top: tip.y }}>{tip.t}</div>}
      <div className="fm-views">{([['Nghiêng', [0.28, 0.62, 1]], ['Từ trên', [0, 1, 0.001]], ['Phía trước', [0, 0.18, 1]], ['Bên hông', [1, 0.18, 0]]] as [string, [number, number, number]][]).map(([t, d]) => <button key={t} type="button" onClick={() => look(d)}>{t}</button>)}</div>
      <div className="fm-zoom"><button type="button" aria-label="Phóng to" onClick={() => near(0.8)}><PlusOutlined /></button><button type="button" aria-label="Thu nhỏ" onClick={() => near(1.25)}><MinusOutlined /></button><button type="button" aria-label="Vừa màn hình" onClick={() => look([0.28, 0.62, 1])}><AimOutlined /></button></div>
    </div>
  )
}
