import type { Unit } from './wh'

// Hình dáng và màu của kệ trong cảnh 3D, theo bản gốc nfactory-web (DigitalTwin). Toạ độ trong kệ, đơn vị mét:
// a dọc theo chiều dài, y chiều cao, t theo chiều sâu (t = depth là mặt lấy hàng). Mỗi khối ghi tâm và ba cạnh la × h × lt.

export type Part = { a: number; y: number; t: number; la: number; h: number; lt: number; s: 'post' | 'beam' }
type Rack = Pick<Unit, 'rack_kind' | 'sections' | 'section_w' | 'depth' | 'levels' | 'rack_h' | 'per_level' | 'deep'>

export const POST = 0.1, BEAM = 0.09
export const INK = { post: '#55555b', beam: '#3a3a3f', field: '#f2c200', wood: '#c9a06a', woodDim: '#e6e1d8', dim: '#ebecf1', dimEdge: '#d3d6de', empty: '#aeb3c2', hit: '#ea580c', hitEdge: '#9a3412', pin: '#d6336c', over: '#d92d20', none: '#d5d9e2', free: '#5b7fe8', held: '#8a9bb8' }
/** Nấc màu theo mức đầy: dưới 25, 50, 75, 90%, gần đầy, vượt sức chứa. */
export const BANDS = ['#e1e8fd', '#c3d3fc', '#9db5f8', '#6f8fef', '#fad08a', '#f6b9ae']
export const bandOf = (p: number | null) => (p === null ? INK.none : BANDS[p > 100.05 ? 5 : p >= 90 ? 4 : p >= 75 ? 3 : p >= 50 ? 2 : p >= 25 ? 1 : 0])

export const dims = (u: Rack) => {
  const n = u.sections ?? 1, L = u.levels ?? 1, sw = u.section_w ?? 1, D = u.depth ?? 1, H = u.rack_h ?? 2
  return { n, L, sw, D, H, lh: H / L, per: u.per_level ?? 1, deep: u.deep ?? 1, W: n * sw }
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

/** Khung kệ. Pallet: hai xà mỗi tầng · trung tải: mâm kín · cassette: khay có gờ · tay đỡ: cột giữa và các tay · sàn xếp chồng: không có khung. */
export function frameOf(u: Rack): Part[] {
  const { n, L, sw, D, H, lh, deep, W } = dims(u), out: Part[] = [], kind = u.rack_kind
  if (kind === 'FLOOR') return out
  if (kind === 'CANTILEVER') {
    const spans = Math.max(1, Math.ceil(sw / 3)), t = deep > 1 ? D / 2 : POST / 2 // cột cách nhau tối đa 3 m
    for (const i of range(n * spans + 1)) {
      const a = (i * sw) / spans
      out.push({ a, y: H / 2, t, la: POST, h: H, lt: POST, s: 'post' })
      for (const l of range(L)) out.push({ a, y: l * lh + BEAM / 2, t: D / 2, la: POST, h: BEAM, lt: D, s: 'beam' })
    }
    return out
  }
  for (const i of range(n + 1)) for (const t of [POST / 2, D - POST / 2]) out.push({ a: i * sw, y: H / 2, t, la: POST, h: H, lt: POST, s: 'post' })
  if (kind === 'CASSETTE') {
    const d = D / deep - 0.04, rim = Math.min(0.25, lh / 3)
    for (const l of range(L)) for (const b of range(n)) for (const j of range(deep)) {
      const o = { a: (b + 0.5) * sw, la: sw - POST, s: 'beam' as const }, t = (j + 0.5) * (D / deep)
      out.push({ ...o, y: l * lh + BEAM / 2, t, h: BEAM, lt: d }, ...[-1, 1].map((k) => ({ ...o, y: l * lh + rim / 2, t: t + k * (d / 2 - 0.02), h: rim, lt: 0.04 })))
    }
    return out
  }
  for (const l of range(L).slice(1)) { // tầng 1 đặt trên sàn; nóc kệ không có xà vì không để hàng
    if (kind === 'SHELF') out.push({ a: W / 2, y: l * lh, t: D / 2, la: W, h: BEAM * 0.6, lt: D, s: 'beam' })
    else for (const t of [0.03, D - 0.03]) out.push({ a: W / 2, y: l * lh, t, la: W, h: BEAM, lt: 0.06, s: 'beam' })
  }
  return out
}

/** Chỗ đặt hàng thứ k (từ 1) của ô khoang s, tầng l (từ 0): tâm, bề mặt để hàng và khoảng cao còn lại. */
export function slotOf(u: Rack, s: number, l: number, k: number) {
  const { sw, D, lh, per, deep } = dims(u), i = (k - 1) % per, j = Math.floor((k - 1) / per)
  const inner = sw - POST, cw = inner / per, cd = D / deep, tray = u.rack_kind === 'CASSETTE' || u.rack_kind === 'CANTILEVER'
  const base = l * lh + (tray ? BEAM : l && u.rack_kind !== 'FLOOR' ? BEAM / 2 : 0) + 0.005
  return { a: s * sw + POST / 2 + (i + 0.5) * cw, t: (j + 0.5) * cd, base, la: cw - Math.min(0.12, cw * 0.16), lt: cd - Math.min(0.12, cd * 0.16), room: Math.max(0.1, (l + 1) * lh - base - (u.rack_kind === 'FLOOR' ? 0.02 : 0.12)) }
}
/** Pallet gỗ dưới hàng: kệ pallet và sàn xếp chồng. */
export const palletH = (u: Rack, room: number) => (u.rack_kind === 'PALLET' || u.rack_kind === 'FLOOR' ? Math.min(0.14, room * 0.25) : 0)

/** Xếp n thùng dài × rộng × cao vào mặt w × d, cao tối đa h. Trả tâm từng thùng so với tâm mặt đáy; null khi thùng không vừa hoặc quá nhiều để vẽ. */
export function cartons(w: number, d: number, h: number, n: number, size: { l: number; w: number; h: number }, max = 150) {
  const fit = (x: number, z: number) => Math.floor(w / x + 1e-6) * Math.floor(d / z + 1e-6)
  const [x, z] = fit(size.l, size.w) >= fit(size.w, size.l) ? [size.l, size.w] : [size.w, size.l]
  const nx = Math.floor(w / x + 1e-6), nz = Math.floor(d / z + 1e-6), layer = nx * nz
  if (!layer || n < 1 || n > max || !(size.h > 0)) return null
  const tiers = Math.ceil(n / layer), k = Math.min(1, h / (tiers * size.h)), sh = size.h * k
  return range(n).map((i) => { const c = i % layer; return { a: ((c % nx) - (nx - 1) / 2) * x, y: (Math.floor(i / layer) + 0.5) * sh, t: (Math.floor(c / nx) - (nz - 1) / 2) * z, la: x * 0.97, h: sh * 0.97, lt: z * 0.97 } })
}
