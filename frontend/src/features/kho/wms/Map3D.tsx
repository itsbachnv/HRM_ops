import { AimOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { num } from '../../../utils/format'
import { bounds, clamp, itemColor, rectOf, rects, stateOf, type Drawing, type State } from './map'
import { childrenOf, type Lot, type Unit } from './wh'

const FILL: Record<State, string> = { none: '#dfe6f1', some: '#6fa0f5', full: '#e59a1f', over: '#d23a2d', off: '#9aa5b8' }
const DIM = '#e3e8f0'
const ZONE: Record<string, string> = { blue: '#cfe0ff', green: '#cdeeda', amber: '#ffe6b8', red: '#f9d2cd', violet: '#e0d6fa', gray: '#dde3ec' }
type World = { scene: THREE.Scene; cam: THREE.PerspectiveCamera; ctl: OrbitControls; draw: () => void; body: THREE.Group | null; mark: THREE.Object3D | null; pick: THREE.InstancedMesh | null; ids: Box[] }
type Box = { x: number; y: number; z: number; w: number; h: number; d: number; c?: string; id?: number }

function boxes(list: Box[], mat: THREE.Material) {
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, Math.max(list.length, 1))
  m.count = list.length
  const M = new THREE.Matrix4(), C = new THREE.Color()
  list.forEach((b, i) => { M.makeScale(b.w, b.h, b.d); M.setPosition(b.x, b.y, b.z); m.setMatrixAt(i, M); if (b.c) m.setColorAt(i, C.set(b.c)) })
  m.computeBoundingSphere()
  return m
}
function tag(text: string, big: boolean) {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, f = '600 34px "Inter Variable",Inter,sans-serif'
  g.font = f
  c.width = Math.ceil(g.measureText(text).width) + 32; c.height = 52
  g.font = f; g.fillStyle = '#0f1e3a'; g.beginPath(); g.roundRect(0, 0, c.width, 52, 14); g.fill(); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(text, 16, 28)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, sizeAttenuation: false }))
  const h = big ? 0.04 : 0.034
  s.scale.set((h * c.width) / 52, h, 1); s.renderOrder = 5
  return s
}
const free = (o: THREE.Object3D) => o.traverse((x: any) => { x.geometry?.dispose(); (Array.isArray(x.material) ? x.material : [x.material]).forEach((m: any) => { m?.map?.dispose(); m?.dispose?.() }); x.dispose?.() })

/** Cảnh 3D của một kho: kệ theo đúng số đo, hàng ở từng chỗ. Chỉ vẽ lại khi góc nhìn hoặc số liệu đổi nên không tốn pin. */
export default function Map3D({ scope, units, drawing, lots, sel, onSel, onOpen, hot, only, held, level, color }: {
  scope: number; units: Unit[]; drawing: Drawing; lots: Lot[]; sel: number | null; onSel: (id: number | null) => void; onOpen?: (u: Unit) => void
  hot?: Set<number> | null; only?: State | 'held' | null; held?: Set<number>; level: number; color: 'fill' | 'item'
}) {
  const host = useRef<HTMLDivElement>(null)
  const [err, setErr] = useState('')
  const [tip, setTip] = useState<{ x: number; y: number; t: string } | null>(null)
  const G = useRef<World | null>(null)
  const by = useMemo(() => new Map(units.map((u) => [u.id, u])), [units])
  const cb = useRef({ onSel, onOpen, by }); cb.current = { onSel, onOpen, by }

  useEffect(() => {
    const el = host.current!
    let gl: THREE.WebGLRenderer
    try { gl = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' }) } catch { setErr('Máy này không bật được đồ họa 3D (WebGL). Xem ở chế độ 2D.'); return }
    gl.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    gl.setClearColor('#eef2f8')
    gl.domElement.setAttribute('aria-hidden', 'true')
    el.prepend(gl.domElement)
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 0.1, 2000), ctl = new OrbitControls(cam, gl.domElement)
    scene.add(new THREE.HemisphereLight('#ffffff', '#c9d2e0', 2.2))
    const sun = new THREE.DirectionalLight('#ffffff', 1.6); sun.position.set(-30, 60, 25); scene.add(sun)
    ctl.enableDamping = true; ctl.dampingFactor = 0.12; ctl.maxPolarAngle = Math.PI / 2 - 0.03; ctl.minDistance = 2; ctl.maxDistance = 500; ctl.zoomToCursor = true; ctl.screenSpacePanning = false
    ctl.listenToKeyEvents(el)
    let raf = 0
    const frame = () => { raf = 0; const more = ctl.update(); gl.render(scene, cam); if (more) draw() }
    const draw = () => { if (!raf) raf = requestAnimationFrame(frame) }
    ctl.addEventListener('change', draw)
    const g: World = { scene, cam, ctl, draw, body: null, mark: null, pick: null, ids: [] }
    G.current = g
    const size = new ResizeObserver(() => { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return; gl.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); draw() })
    size.observe(el)
    const ray = new THREE.Raycaster(), at = new THREE.Vector2()
    const under = (e: PointerEvent | MouseEvent) => { const r = gl.domElement.getBoundingClientRect(); at.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2); ray.setFromCamera(at, cam); const h = g.pick?.count ? ray.intersectObject(g.pick, false)[0] : undefined; return h ? cb.current.by.get(g.ids[h.instanceId!].id!) : undefined }
    let from: [number, number] | null = null
    const down = (e: PointerEvent) => { from = e.isPrimary ? [e.clientX, e.clientY] : null; setTip(null) }
    const up = (e: PointerEvent) => { if (from && e.button === 0 && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 6) cb.current.onSel(under(e)?.id ?? null); from = null }
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const u = under(e), r = el.getBoundingClientRect()
      gl.domElement.style.cursor = u ? 'pointer' : 'grab'
      setTip(u ? { x: e.clientX - r.left, y: e.clientY - r.top, t: `${u.code} · ${u.room > 0 ? `đầy ${num((u.m3 / u.room) * 100, 0)}%` : u.lots ? 'có hàng' : 'trống'}${u.slots ? ` · ${u.used}/${u.slots} chỗ` : ''}` } : null)
    }
    const dbl = (e: MouseEvent) => { const u = under(e); if (u) cb.current.onOpen?.(u) }
    const c = gl.domElement
    c.addEventListener('pointerdown', down); c.addEventListener('pointerup', up); c.addEventListener('pointermove', over); c.addEventListener('dblclick', dbl); c.addEventListener('pointerleave', () => setTip(null))
    const lost = () => setErr('Đồ họa 3D vừa bị ngắt. Chuyển sang 2D rồi mở lại 3D.')
    c.addEventListener('webglcontextlost', lost)
    setErr('')
    return () => { c.removeEventListener('webglcontextlost', lost); size.disconnect(); cancelAnimationFrame(raf); ctl.dispose(); free(scene); gl.dispose(); gl.forceContextLoss(); c.remove(); G.current = null }
  }, [])

  // ===== Dựng kho =====
  useEffect(() => {
    const g = G.current
    if (!g) return
    if (g.body) { g.scene.remove(g.body); free(g.body) }
    const body = (g.body = new THREE.Group()), kids = childrenOf(units)
    const at = new Map<string, Lot>(), cellLots = new Map<number, Lot[]>()
    lots.forEach((l) => { cellLots.set(l.unit_id, [...(cellLots.get(l.unit_id) ?? []), l]); if (l.slot_no) at.set(`${l.unit_id}:${l.slot_no}`, l) })
    const lit = (u: Unit) => (!hot || hot.has(u.id)) && (!only || (only === 'held' ? !!held?.has(u.id) : stateOf(u) === only))
    const b = bounds([...rects(drawing, by), ...drawing.zones]) ?? { x: 0, y: 0, w: 40, h: 20 }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(b.w + 6, b.h + 6), new THREE.MeshLambertMaterial({ color: '#ffffff' }))
    floor.rotation.x = -Math.PI / 2; floor.position.set(b.x + b.w / 2, -0.03, b.y + b.h / 2); body.add(floor)
    const frame: Box[] = [], shelf: Box[] = [], goods: Box[] = [], pick: Box[] = [], flat: Box[] = [], wall: Box[] = [], shell: Box[] = []
    drawing.zones.forEach((z, i) => {
      flat.push({ x: z.x + z.w / 2, y: 0.002 * (i + 1), z: z.y + z.h / 2, w: z.w, h: 0.01, d: z.h, c: ZONE[z.color || 'gray'] })
      if (z.kind === 'ROOM') for (const [x, y, w, d] of [[z.x + z.w / 2, z.y, z.w, 0.12], [z.x + z.w / 2, z.y + z.h, z.w, 0.12], [z.x, z.y + z.h / 2, 0.12, z.h], [z.x + z.w, z.y + z.h / 2, 0.12, z.h]]) wall.push({ x, y: 0.6, z: y, w, h: 1.2, d })
      if (z.name) { const s = tag(z.name, false); s.position.set(z.x + (z.kind === 'DOCK' ? z.w / 2 : Math.min(2, z.w / 2)), z.kind === 'ROOM' ? 1.8 : 0.5, z.y + (z.kind === 'DOCK' ? z.h / 2 : z.h)); body.add(s) }
    })
    const areas = drawing.places.map((p) => ({ p, u: by.get(p.id) })).filter((x) => x.u && x.u.kind !== 'RACK').map(({ p }) => Math.min(p.w ?? 4, p.h ?? 2)).sort((m, n) => m - n)
    const areaH = clamp(0.45 * (areas[areas.length >> 1] ?? 4), 1, 3)
    for (const p of drawing.places) {
      const u = by.get(p.id)
      if (!u) continue
      const r = rectOf(u, p)
      if (u.kind !== 'RACK') {
        const f = u.room > 0 ? clamp(u.m3 / u.room, 0, 1) : u.lots ? 0.3 : 0, cx = r.x + r.w / 2, cz = r.y + r.h / 2
        shell.push({ x: cx, y: areaH / 2, z: cz, w: r.w, h: areaH, d: r.h })
        if (u.lots) { const h = Math.max(0.12, areaH * f); goods.push({ x: cx, y: h / 2, z: cz, w: r.w - 0.2, h, d: r.h - 0.2, c: lit(u) ? (color === 'item' && u.items.length === 1 ? itemColor(u.items[0]) : FILL[stateOf(u)]) : DIM }) }
        pick.push({ x: cx, y: areaH / 2, z: cz, w: r.w, h: areaH, d: r.h, id: u.id })
        const s = tag(u.code, true); s.position.set(cx, areaH + 0.6, cz); body.add(s)
        continue
      }
      const n = u.sections ?? 1, L = u.levels ?? 1, sw = u.section_w ?? 1, D = u.depth ?? 1, H = u.rack_h ?? 2, lh = H / L, per = u.per_level ?? 1, deep = u.deep ?? 1, onFloor = u.rack_kind === 'FLOOR'
      // toạ độ trong kệ: a dọc theo chiều dài, t theo chiều sâu
      const put = (a: number, y: number, t: number, la: number, h: number, lt: number, o: Partial<Box> = {}): Box => (p.r ? { x: r.x + t, y, z: r.y + a, w: lt, h, d: la, ...o } : { x: r.x + a, y, z: r.y + t, w: la, h, d: lt, ...o })
      if (!onFloor) {
        for (let i = 0; i <= n; i++) for (const t of [0.05, D - 0.05]) frame.push(put(i * sw, H / 2, t, 0.09, H, 0.09, { c: '#2b4c86' }))
        for (let l = 1; l < L; l++) { for (const t of [0.05, D - 0.05]) frame.push(put((n * sw) / 2, l * lh, t, n * sw, 0.1, 0.07, { c: '#e07b2a' })); shelf.push(put((n * sw) / 2, l * lh, D / 2, n * sw, 0.03, D - 0.1)) }
      } else { // sàn xếp chồng không có khung: vạch sơn trên sàn
        for (let i = 0; i <= n; i++) flat.push(put(i * sw, 0.02, D / 2, 0.08, 0.02, D, { c: '#e0a52a' }))
        for (const t of [0, D]) flat.push(put((n * sw) / 2, 0.02, t, n * sw, 0.02, 0.08, { c: '#e0a52a' }))
      }
      for (const c of kids.get(u.id) ?? []) {
        const s = (c.section_no ?? 1) - 1, l = (c.level_no ?? 1) - 1, base = l * lh + (l && !onFloor ? 0.06 : 0.01)
        if (level && l + 1 !== level) continue
        pick.push(put((s + 0.5) * sw, (l + 0.5) * lh, D / 2, sw, lh, D, { id: c.id }))
        if (!c.lots) continue
        const ok = lit(c), of = cellLots.get(c.id) ?? [], cw = sw / per, cd = D / deep, st = stateOf(c)
        const taken = c.taken.length ? c.taken : Array.from({ length: Math.max(1, Math.min(per * deep, Math.ceil((c.room ? c.m3 / c.room : 1) * per * deep))) }, (_, i) => i + 1)
        const h = clamp(((c.room ? c.m3 / c.room : 0.6) * per * deep) / taken.length, 0.18, 1) * (lh - 0.2)
        for (const k of taken) {
          const i = (k - 1) % per, j = Math.floor((k - 1) / per), item = (at.get(`${c.id}:${k}`) ?? of[0])?.item_id
          goods.push(put(s * sw + (i + 0.5) * cw, base + h / 2, (j + 0.5) * cd, cw * 0.84, h, cd * 0.84, { c: !ok ? DIM : color === 'item' && item ? itemColor(item) : FILL[st] }))
        }
      }
      const s = tag(u.code, true), c = put((n * sw) / 2, H + 0.6, D / 2, 0, 0, 0); s.position.set(c.x, c.y, c.z); body.add(s)
    }
    const solid = () => new THREE.MeshLambertMaterial()
    const wire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#8fa3c4' })), pts: number[] = []
    const e = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)).getAttribute('position')
    shell.forEach((s) => { for (let i = 0; i < e.count; i++) pts.push(s.x + e.getX(i) * s.w, s.y + e.getY(i) * s.h, s.z + e.getZ(i) * s.d) })
    wire.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    g.pick = boxes(pick, new THREE.MeshBasicMaterial({ visible: false })); g.ids = pick
    body.add(boxes(flat, solid()), boxes(frame, solid()), boxes(shelf, new THREE.MeshLambertMaterial({ color: '#c7cfdc' })), boxes(goods, solid()), boxes(wall, new THREE.MeshLambertMaterial({ color: '#a9b8d0', transparent: true, opacity: 0.45 })), wire, g.pick)
    g.scene.add(body)
    g.draw()
  }, [units, by, drawing, lots, hot, only, held, level, color])

  const box = useMemo(() => bounds([...rects(drawing, by), ...drawing.zones]) ?? { x: 0, y: 0, w: 40, h: 20 }, [drawing, by])
  const look = (dir: [number, number, number]) => {
    const g = G.current
    if (!g) return
    const c = new THREE.Vector3(box.x + box.w / 2, 1, box.y + box.h / 2), half = Math.tan((g.cam.fov * Math.PI) / 360)
    const dist = Math.max((box.h * 0.5 + 3) / half, (box.w * 0.5 + 1.5) / (half * (g.cam.aspect || 1.5)))
    g.ctl.target.copy(c); g.cam.position.copy(c).addScaledVector(new THREE.Vector3(...dir).normalize(), dist); g.ctl.update(); g.draw()
  }
  const seen = useRef(0)
  useEffect(() => { if (units.length && seen.current !== scope) { seen.current = scope; requestAnimationFrame(() => look([0.28, 0.62, 1])) } }, [scope, units.length])
  const near = (f: number) => { const g = G.current; if (g) { g.cam.position.sub(g.ctl.target).multiplyScalar(f).add(g.ctl.target); g.ctl.update(); g.draw() } }

  // ===== Viền chỗ đang chọn =====
  useEffect(() => {
    const g = G.current
    if (!g) return
    if (g.mark) { g.scene.remove(g.mark); free(g.mark); g.mark = null }
    const ids = sel ? g.ids.filter((b) => b.id === sel || by.get(b.id!)?.parent_id === sel) : []
    if (ids.length) {
      const B = new THREE.Box3()
      ids.forEach((b) => B.union(new THREE.Box3(new THREE.Vector3(b.x - b.w / 2, b.y - b.h / 2, b.z - b.d / 2), new THREE.Vector3(b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2))))
      const m = new THREE.Box3Helper(B, new THREE.Color('#f26a00')); (m.material as THREE.LineBasicMaterial).depthTest = false; m.renderOrder = 4
      g.scene.add((g.mark = m))
    }
    g.draw()
  }, [sel, by, level, drawing])

  return (
    <div ref={host} className="fm m3" tabIndex={0} role="img" aria-label="Kho dạng 3D. Kéo để xoay, lăn để phóng, phím mũi tên để dời." data-testid="wh-3d">
      {err && <div className="fm-err">{err}</div>}
      {tip && <div className="fm-tip" style={{ left: tip.x, top: tip.y }}>{tip.t}</div>}
      <div className="fm-views">{([['Nghiêng', [0.28, 0.62, 1]], ['Từ trên', [0, 1, 0.001]], ['Phía trước', [0, 0.18, 1]], ['Bên hông', [1, 0.18, 0]]] as [string, [number, number, number]][]).map(([t, d]) => <button key={t} type="button" onClick={() => look(d)}>{t}</button>)}</div>
      <div className="fm-zoom"><button type="button" aria-label="Phóng to" onClick={() => near(0.8)}><PlusOutlined /></button><button type="button" aria-label="Thu nhỏ" onClick={() => near(1.25)}><MinusOutlined /></button><button type="button" aria-label="Vừa màn hình" onClick={() => look([0.28, 0.62, 1])}><AimOutlined /></button></div>
    </div>
  )
}
