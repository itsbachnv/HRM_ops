import type { Unit } from './wh'

// Hình học của sơ đồ kho (1719). 1 đơn vị = 1 m; trục y đi xuống. Không phụ thuộc giao diện để kiểm thử được.

export type Place = { id: number; x: number; y: number; r?: boolean; w?: number; h?: number }
export type ZoneKind = 'ROOM' | 'ZONE' | 'GROUND' | 'DOCK'
export type Zone = { id: string; kind: ZoneKind; name: string; color: string; x: number; y: number; w: number; h: number }
export type Drawing = { places: Place[]; zones: Zone[] }
export type Rect = { x: number; y: number; w: number; h: number }
type Rack = Pick<Unit, 'kind' | 'sections' | 'section_w' | 'depth' | 'length' | 'width'>

export const MAX = 200
const E = 1e-6
export const r1 = (v: number) => Math.round(v * 10) / 10
const ceil1 = (v: number) => Math.max(0.1, Math.ceil(v * 10 - E) / 10)
export const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)
/** Kệ luôn đúng cỡ thật (dài × sâu, làm tròn lên 0,1 m); khu thì theo cỡ đã vẽ. */
export function rectOf(u: Rack, p: Place): Rect {
  if (u.kind !== 'RACK') return { x: p.x, y: p.y, w: p.w ?? 4, h: p.h ?? 2 }
  const l = ceil1((u.sections ?? 1) * (u.section_w ?? 1)), d = ceil1(u.depth ?? 1)
  return { x: p.x, y: p.y, w: p.r ? d : l, h: p.r ? l : d }
}
export const hit = (a: Rect, b: Rect) => a.x < b.x + b.w - E && b.x < a.x + a.w - E && a.y < b.y + b.h - E && b.y < a.y + a.h - E
export const inside = (a: Rect) => a.x >= -E && a.y >= -E && a.x + a.w <= MAX + E && a.y + a.h <= MAX + E
export function bounds(rs: Rect[]): Rect | null {
  if (!rs.length) return null
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y))
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }
}
type Units = Map<number, Unit>
export const rects = (d: Drawing, by: Units) => d.places.filter((p) => by.has(p.id)).map((p) => ({ id: p.id, ...rectOf(by.get(p.id)!, p) }))
/** Các vị trí đè nhau hoặc ra ngoài khung: phải kéo lại mới lưu được. */
export function badOf(d: Drawing, by: Units): Set<number> {
  const rs = rects(d, by), bad = new Set<number>()
  rs.forEach((a, i) => { if (!inside(a)) bad.add(a.id); for (let j = 0; j < i; j++) if (hit(a, rs[j])) { bad.add(a.id); bad.add(rs[j].id) } })
  return bad
}

const firstSize = (u: Unit): Place => ({ id: u.id, x: 0, y: 0, ...(u.kind === 'RACK' ? {} : { w: clamp(r1(u.length ?? 6), 1, 60), h: clamp(r1(u.width ?? 4), 1, 60) }) })
/** Tự xếp các vị trí chưa đặt: kệ thành hàng, lối đi 3 m; khu xếp dưới cùng. Chỗ đã đặt giữ nguyên. */
export function arrange(kids: Unit[], d: Drawing): Drawing {
  const by: Units = new Map(kids.map((u) => [u.id, u]))
  const kept = d.places.filter((p) => by.has(p.id)), done = new Set(kept.map((p) => p.id))
  const left = kids.filter((u) => !done.has(u.id))
  if (!left.length) return { places: kept, zones: d.zones }
  const b = bounds([...rects({ places: kept, zones: [] }, by), ...d.zones])
  const left0 = b ? b.x : 10 // chừa lề để còn chỗ vẽ phòng, cửa bao quanh
  let y = b ? b.y + b.h + 3 : 10
  const out = [...kept]
  for (const group of [left.filter((u) => u.kind === 'RACK'), left.filter((u) => u.kind !== 'RACK')]) {
    let x = left0, tall = 0
    for (const u of group) {
      const p = firstSize(u), r = rectOf(u, p)
      if (x > left0 && x + r.w > left0 + 42) { x = left0; y += tall + 3; tall = 0 }
      out.push({ ...p, x: r1(x), y: r1(y) }); x += r.w + 1.5; tall = Math.max(tall, r.h)
    }
    if (group.length) y += tall + 3
  }
  return { places: out, zones: d.zones }
}
/** Đặt một vị trí vào chỗ trống đầu tiên, dò từ trái qua phải, trên xuống dưới, cách kệ khác ít nhất `gap` m nếu được. */
export function drop(u: Unit, d: Drawing, by: Units, at?: { x: number; y: number }): Place | null {
  const p = firstSize(u), rs = rects(d, by), fit = (x: number, y: number, gap: number) => { const r = rectOf(u, { ...p, x, y }); return inside(r) && !rs.some((o) => hit({ x: r.x - gap, y: r.y - gap, w: r.w + gap * 2, h: r.h + gap * 2 }, o)) }
  if (at) { const r = rectOf(u, p), x = Math.max(0, r1(at.x - r.w / 2)), y = Math.max(0, r1(at.y - r.h / 2)); return fit(x, y, 0) ? { ...p, x, y } : null }
  const area = bounds([...rs, ...d.zones]) ?? { x: 0, y: 0, w: 40, h: 20 }
  for (const [gap, w, h] of [[2, area.x + area.w, area.y + area.h], [2, MAX, MAX], [0, MAX, MAX]]) for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) if (fit(x, y, gap)) return { ...p, x, y }
  return null
}

/** Thông số kệ mới theo loại: số khoang, rộng khoang, sâu, số tầng, cao, chỗ một tầng, chỗ theo chiều sâu. */
export const RACK0: Record<string, [number, number, number, number, number, number, number]> = { PALLET: [4, 2.7, 1.1, 4, 6, 3, 1], SHELF: [5, 1, 0.6, 6, 2.4, 4, 1], CASSETTE: [1, 10.8, 1.1, 1, 6, 1, 2], CANTILEVER: [1, 10.8, 1.1, 1, 6, 1, 2], FLOOR: [4, 2.4, 2.4, 3, 4.5, 2, 2] }
export type Drawn = Rect & { r: boolean; sections: number; section_w: number }
/**
 * Kệ vẽ bằng cách kéo từ (ax, ay) tới (bx, by): hướng theo chiều kéo dài hơn, độ dài kéo quyết định số khoang.
 * Kệ cassette, tay đỡ thường chỉ có một khoang dài nên bề rộng khoang co giãn theo độ dài kéo.
 */
export function drawRack(kind: string, ax: number, ay: number, bx: number, by: number): Drawn {
  const [, w0, depth] = RACK0[kind], dx = bx - ax, dy = by - ay, r = Math.abs(dy) > Math.abs(dx), len = Math.max(Math.abs(dx), Math.abs(dy))
  const sections = clamp(Math.round(len / w0), 1, 40), loose = kind === 'CASSETTE' || kind === 'CANTILEVER', section_w = loose ? clamp(r1(len / sections), 1, 12) : w0
  const l = ceil1(sections * section_w), t = ceil1(depth), w = r ? t : l, h = r ? l : t
  return { x: Math.max(0, r1(dx < 0 ? ax - w : ax)), y: Math.max(0, r1(dy < 0 ? ay - h : ay)), w, h, r, sections, section_w }
}
/** Cỡ mặc định khi bấm một lần thay vì kéo. */
export const ZONE0: Record<ZoneKind, [number, number]> = { ROOM: [12, 8], ZONE: [6, 4], GROUND: [16, 10], DOCK: [3, 1] }

const spans = (r: Rect, horizontal: boolean) => (horizontal ? { a: r.x, b: r.x + r.w, lo: r.y, hi: r.y + r.h } : { a: r.y, b: r.y + r.h, lo: r.x, hi: r.x + r.w })
export type Aisle = Rect & { gap: number; vertical: boolean }
/** Lối đi giữa hai kệ cùng hướng: rộng 0,5–6 m, dài ít nhất 1 m, không bị kệ khác cắt ngang (R13). */
export function aislesOf(d: Drawing, by: Units): Aisle[] {
  const rs = rects(d, by).filter((r) => by.get(r.id)!.kind === 'RACK').map((r) => ({ ...r, flat: !d.places.find((p) => p.id === r.id)!.r })), out: Aisle[] = []
  for (const p of rs) for (const q of rs) {
    if (p.id === q.id || p.flat !== q.flat) continue
    const A = spans(p, p.flat), B = spans(q, p.flat), gap = r1(B.lo - A.hi), a = Math.max(A.a, B.a), b = Math.min(A.b, B.b)
    if (gap < 0.5 || gap > 6 || b - a < 1) continue
    const box: Rect = p.flat ? { x: a, y: A.hi, w: b - a, h: B.lo - A.hi } : { x: A.hi, y: a, w: B.lo - A.hi, h: b - a }
    if (!rs.some((o) => o.id !== p.id && o.id !== q.id && hit(o, box))) out.push({ ...box, gap, vertical: !p.flat })
  }
  return out
}
/** Kệ bị chặn lối: cả hai mặt dài đều không có đoạn trống nào sâu 0,5 m, dài 1 m để lấy hàng (R14, bản gọn). */
export function blockedOf(d: Drawing, by: Units): Set<number> {
  const rs = rects(d, by), out = new Set<number>()
  for (const r of rs) {
    if (by.get(r.id)!.kind !== 'RACK') continue
    const flat = !d.places.find((p) => p.id === r.id)!.r, s = spans(r, flat), need = Math.min(1, s.b - s.a)
    const free = [s.lo - 0.5, s.hi].some((edge) => {
      const box: Rect = flat ? { x: r.x, y: edge, w: r.w, h: 0.5 } : { x: edge, y: r.y, w: 0.5, h: r.h }
      let at = s.a
      for (const o of rs.filter((o) => o.id !== r.id && hit(o, box)).map((o) => spans(o, flat)).sort((m, n) => m.a - n.a)) { if (o.a - at >= need - E) return true; at = Math.max(at, o.b) }
      return s.b - at >= need - E
    })
    if (!free) out.add(r.id)
  }
  return out
}
/** Mã kế tiếp theo số lớn nhất đang có: R01, R02… (R39). */
export const nextCode = (units: Unit[], head: string) => head + String(Math.max(0, ...units.map((u) => Number(new RegExp(`^${head}(\\d{1,6})$`, 'i').exec(u.code)?.[1] ?? 0))) + 1).padStart(2, '0')

/** Trạng thái một vị trí (R2). */
export type State = 'off' | 'none' | 'over' | 'full' | 'some'
export const STATE: Record<State | 'held', string> = { none: 'Trống', some: 'Đang chứa', full: 'Gần đầy (từ 90%)', over: 'Quá tải', held: 'Có hàng đang giữ', off: 'Ngừng dùng' }
export const stateOf = (u: Pick<Unit, 'open' | 'room' | 'm3' | 'lots'>): State => { const p = u.room > 0 ? (u.m3 / u.room) * 100 : 0; return !u.open ? 'off' : !u.lots ? 'none' : p > 100.05 ? 'over' : p >= 90 ? 'full' : 'some' }
/** Màu theo mặt hàng: bền theo id, không đổi khi lọc. */
const HUES = ['#2f6fed', '#e0762f', '#1b9e77', '#b0449b', '#c9a400', '#5b5bd6', '#d1495b', '#3a9fbf', '#7a9e1b', '#8c6246']
export const itemColor = (id: number) => HUES[id % HUES.length]
