import { unaccent } from '../../../utils/format'
import { has, place, q4 } from './text'
import type { Lot, Unit } from './wh'

// Tìm trên sơ đồ kho: gõ mã, tên hàng, số lô, serial hoặc vị trí → danh sách chỗ để làm sáng và bay tới.

/** Một chỗ tìm thấy. goods: chỗ đó chứa hàng cần tìm; không thì chính vị trí là thứ được tìm. */
export type Spot = { key: string; unit_id: number; slot_no: number | null; goods: boolean; label: string; sub: string; lot?: Lot }
export type Look = { t: 'word'; kw: string } | { t: 'item'; id: number } | { t: 'lots'; ids: number[]; name: string; /** Hàng của một phiếu: số lượng cần ở từng lô, xếp theo đường đi */ take?: Record<number, number> } | { t: 'unit'; id: number }
export type Hint = { key: string; look: Look; tag: string; label: string; sub: string }

export const spotOfLot = (l: Lot): Spot => ({ key: `l${l.lot_id}`, unit_id: l.unit_id, slot_no: l.slot_no, goods: true, label: place(l.unit_code, l.slot_no), sub: [l.code, l.lot_no && `lô ${l.lot_no}`, q4(l.total, l.unit)].filter(Boolean).join(' · '), lot: l })
export const spotOfUnit = (u: Unit): Spot => ({ key: `u${u.id}`, unit_id: u.id, slot_no: null, goods: false, label: u.code, sub: u.name !== u.code ? u.name : u.lots ? `${u.lots} lô hàng` : 'Trống' })

const same = (a: string | null | undefined, b: string) => unaccent(a ?? '') === unaccent(b)
/** Vị trí khớp chữ gõ. Kệ đã khớp thì không kể thêm từng ô của kệ, vì mã ô bắt đầu bằng mã kệ. */
const placesOf = (kw: string, units: Unit[]) => {
  const exact = units.filter((u) => u.kind !== 'ROOT' && same(u.code, kw))
  if (exact.length) return exact
  const hit = units.filter((u) => u.kind !== 'ROOT' && has(kw, u.code, u.name)), ids = new Set(hit.map((u) => u.id))
  return hit.filter((u) => !ids.has(u.parent_id ?? 0))
}
const lotsOf = (kw: string, lots: Lot[]) => {
  const exact = lots.filter((l) => same(l.code, kw) || same(l.lot_no, kw) || l.serials.some((s) => same(s, kw)))
  return exact.length ? exact : lots.filter((l) => has(kw, l.code, l.name, l.lot_no) || l.serials.some((s) => has(kw, s)))
}
/** Hàng đứng trước theo đúng thứ tự nên lấy (máy chủ đã xếp FIFO / LIFO / FEFO), vị trí đứng sau. */
export function spotsOf(look: Look | null, units: Unit[], lots: Lot[]): Spot[] {
  if (!look) return []
  if (look.t === 'item') return lots.filter((l) => l.item_id === look.id).map(spotOfLot)
  if (look.t === 'lots' && look.take) return lots.filter((l) => look.ids.includes(l.lot_id)).map((l) => ({ ...spotOfLot(l), sub: [l.code, l.lot_no && `lô ${l.lot_no}`, q4(look.take![l.lot_id], l.unit)].filter(Boolean).join(' · ') })).sort((a, b) => a.label.localeCompare(b.label, 'vi', { numeric: true }))
  if (look.t === 'lots') return lots.filter((l) => look.ids.includes(l.lot_id)).map(spotOfLot)
  if (look.t === 'unit') return units.filter((u) => u.id === look.id).map(spotOfUnit)
  const kw = look.kw.trim()
  if (!kw) return []
  const ps = placesOf(kw, units)
  if (ps.some((u) => same(u.code, kw))) return ps.map(spotOfUnit)
  return [...lotsOf(kw, lots).map(spotOfLot), ...ps.map(spotOfUnit)]
}

/** Gợi ý khi đang gõ: tối đa `max` dòng, mặt hàng trước, rồi lô, serial, vị trí. */
export function hintsOf(kw: string, units: Unit[], lots: Lot[], max = 12): Hint[] {
  if (!kw.trim()) return []
  const items = new Map<number, Hint & { n: number }>(), nos: Hint[] = []
  for (const l of lots) {
    if (has(kw, l.code, l.name)) { const h = items.get(l.item_id); if (h) h.n++; else items.set(l.item_id, { key: `i${l.item_id}`, look: { t: 'item', id: l.item_id }, tag: 'Hàng', label: l.code, sub: l.name, n: 1 }) }
    else if (l.lot_no && has(kw, l.lot_no)) { const h = nos.find((x) => x.tag === 'Lô' && x.label === l.lot_no && x.sub.startsWith(l.code)); if (h?.look.t === 'lots') h.look.ids.push(l.lot_id); else nos.push({ key: `l${l.lot_id}`, look: { t: 'lots', ids: [l.lot_id], name: `${l.code} lô ${l.lot_no}` }, tag: 'Lô', label: l.lot_no, sub: `${l.code} · ${l.unit_code}` }) }
    for (const s of l.serials) if (nos.length < max && has(kw, s)) nos.push({ key: `s${l.lot_id}:${s}`, look: { t: 'lots', ids: [l.lot_id], name: `${l.code} serial ${s}` }, tag: 'Serial', label: s, sub: `${l.code} · ${l.unit_code}` })
  }
  const goods = [...items.values()].map(({ n, ...h }) => ({ ...h, sub: `${h.sub} · ${n} chỗ` }))
  return [...goods, ...nos, ...placesOf(kw, units).map((u): Hint => ({ key: `u${u.id}`, look: { t: 'unit', id: u.id }, tag: { RACK: 'Kệ', CELL: 'Ô', AREA: 'Khu', ROOT: '' }[u.kind], label: u.code, sub: u.name !== u.code ? u.name : '' }))].slice(0, max)
}
