import type { Lot, Unit } from './wh'
import { unaccent } from '../../../utils/format'

// Kiểm kê (1715): trạng thái đếm, gộp theo kệ và hiểu mã quét. Không phụ thuộc giao diện để kiểm thử được.

export type Serial = { id: number; no: string; known: boolean; found: boolean | null }
export type CountLine = {
  id: number; unit_id: number; unit_code: string; slot_no: number | null; lot_id: number | null; item_id: number; code: string; name: string; unit: string; tracking: string; lot_no: string
  expiry_date: string | null; counted: number | null; counted_at: string | null; system: number; unit_cost: number | null; posted: boolean; serials: Serial[]
}
export type CountHead = {
  id: number; code: string; site_id: number; site_code: string; site: string; count_date: string; person_id: number | null; person: string | null; note: string | null; status: 'DRAFT' | 'DONE'
  created_at: string; created_by: string; posted_at: string | null; posted_by: string | null; racks?: number; racks_done?: number; rack_names?: string; lines?: number
}
export type CountData = { count: CountHead; places: { unit_id: number; is_empty: boolean }[]; lines: CountLine[] }
/** Một lần đếm chưa gửi xong; t là lúc đếm. */
export type Mark = { line_id?: number; serial_id?: number; unit_id?: number; counted?: number | null; found?: boolean | null; empty?: boolean; t: number }
export const markKey = (m: Mark) => (m.line_id ? `l${m.line_id}` : m.serial_id ? `s${m.serial_id}` : `u${m.unit_id}`)

const serialItem = (l: Pick<CountLine, 'tracking'>) => l.tracking === 'SERIAL' || l.tracking === 'LOT_SERIAL'
/** Chồng các số đếm chưa gửi lên dữ liệu máy chủ, để người đếm thấy ngay. */
export function withMarks(d: CountData, marks: Record<string, Mark>): CountData {
  if (!Object.keys(marks).length) return d
  return {
    ...d,
    places: d.places.map((p) => (marks[`u${p.unit_id}`] ? { ...p, is_empty: !!marks[`u${p.unit_id}`].empty } : p)),
    lines: d.lines.map((l) => {
      if (!serialItem(l)) { const m = marks[`l${l.id}`]; return m ? { ...l, counted: m.counted ?? null } : l }
      if (!l.serials.some((s) => marks[`s${s.id}`])) return l
      const serials = l.serials.map((s) => { const m = marks[`s${s.id}`]; return m ? { ...s, found: m.found ?? null } : s }).filter((s) => s.known || s.found)
      return { ...l, serials, counted: serials.length && serials.every((s) => s.found !== null) ? serials.filter((s) => s.found).length : null }
    }),
  }
}

/** off: chưa chọn · todo: chưa đếm · doing: đang đếm · done: đếm khớp · diff: có lệch */
export type CountState = 'off' | 'todo' | 'doing' | 'done' | 'diff'
export const COUNT_STATE: Record<CountState, { t: string; c: string }> = {
  off: { t: 'Chưa chọn', c: '#eef1f6' }, todo: { t: 'Chưa đếm', c: '#c3d3fc' }, doing: { t: 'Đang đếm', c: '#fad08a' }, done: { t: 'Đã đếm, khớp', c: '#86cfa0' }, diff: { t: 'Có lệch', c: '#f29a90' },
}
export const diffOf = (l: CountLine) => (l.counted === null ? 0 : Math.round((l.counted - l.system) * 1e4) / 1e4)
/** Lệch thật của dòng: hàng theo serial có thể thiếu một, thừa một mà tổng vẫn bằng. */
export const isOff = (l: CountLine) => l.counted !== null && (diffOf(l) !== 0 || l.serials.some((s) => s.found !== null && s.found !== s.known))
export function cellState(lines: CountLine[], empty: boolean): CountState {
  if (!lines.length) return empty ? 'done' : 'todo'
  const n = lines.filter((l) => l.counted !== null).length
  if (n === lines.length) return lines.some(isOff) ? 'diff' : 'done'
  return n || lines.some((l) => l.serials.some((s) => s.found !== null)) ? 'doing' : 'todo'
}
/** Trạng thái của kệ từ các ô đã chọn. */
export const rollUp = (ss: CountState[]): CountState => { const on = ss.filter((s) => s !== 'off'); return !on.length ? 'off' : on.every((s) => s === 'done' || s === 'diff') ? (on.includes('diff') ? 'diff' : 'done') : on.every((s) => s === 'todo') ? 'todo' : 'doing' }

export type Group = { id: number; unit: Unit; cells: Unit[]; on: number; done: number; state: CountState }
/** Các nhóm để đếm: mỗi kệ một nhóm, khu không chia nhỏ là nhóm một chỗ. */
export function groupsOf(units: Unit[], d: CountData) {
  const kids = new Map<number, Unit[]>(), by = new Map(units.map((u) => [u.id, u]))
  units.forEach((u) => { if (u.parent_id) { const k = kids.get(u.parent_id); if (k) k.push(u); else kids.set(u.parent_id, [u]) } })
  const empty = new Map(d.places.map((p) => [p.unit_id, p.is_empty])), of = new Map<number, CountLine[]>()
  d.lines.forEach((l) => { const v = of.get(l.unit_id); if (v) v.push(l); else of.set(l.unit_id, [l]) })
  const state = new Map<number, CountState>()
  const at = (u: Unit): CountState => { const s = empty.has(u.id) ? cellState(of.get(u.id) ?? [], empty.get(u.id)!) : 'off'; state.set(u.id, s); return s }
  const groups: Group[] = []
  for (const u of units) {
    if (u.kind === 'CELL') continue
    const inner = kids.get(u.id) ?? []
    if (u.kind === 'ROOT' && inner.length && !u.own && !empty.has(u.id)) continue // kho chưa chia nhỏ, hoặc còn hàng chưa lên kệ, thì chính kho là một chỗ đếm
    if (u.kind === 'AREA' && inner.length) continue
    const cells = (u.kind === 'RACK' ? inner.filter((c) => !kids.get(c.id)?.length) : [u]).filter((c) => c.open || c.lots || empty.has(c.id))
    if (!cells.length) continue
    const ss = cells.map(at), s = rollUp(ss)
    if (u.kind === 'RACK') state.set(u.id, s)
    groups.push({ id: u.id, unit: u, cells, on: ss.filter((x) => x !== 'off').length, done: ss.filter((x) => x === 'done' || x === 'diff').length, state: s })
  }
  // khu có chia nhỏ: tổng hợp từ bên trong, để tô màu sơ đồ
  for (const u of [...units].reverse()) if (u.kind === 'AREA' && kids.get(u.id)?.length) { const all: CountState[] = [], walk = (id: number) => (kids.get(id) ?? []).forEach((c) => { const s = state.get(c.id); if (s && !(kids.get(c.id)?.length)) all.push(s); walk(c.id) }); walk(u.id); state.set(u.id, rollUp(all)) }
  groups.sort((a, b) => a.unit.code.localeCompare(b.unit.code, 'vi', { numeric: true }))
  return { groups, state, lines: of, empty, by }
}

/** Hiểu mã quét ngay trên máy (mất mạng vẫn đếm được): tem vị trí, tem hàng, còn lại là chữ. Khớp parseScan ở máy chủ. */
export function readCode(raw: string): { unit?: number; item?: string; no?: string; plain: string } {
  const plain = raw.trim(), u = /(?:[?&]u=|HRMWH:U:)(\d+)/i.exec(plain)
  if (u) return { unit: Number(u[1]), plain }
  const m = /^[^:;]{1,40}:\s*(.+?);\s*[^:;]{1,40}:\s*(.+?);\s*[^:;]{1,40}:\s*([\d.,]+)\s*$/.exec(plain)
  return m ? { item: m[1], no: m[2], plain } : { plain }
}
export type ScanHit = { t: 'place'; unit: Unit } | { t: 'serial'; line: CountLine; serial: Serial } | { t: 'lines'; lines: CountLine[] } | { t: 'none' }
const eq = (a: string, b: string) => unaccent(a) === unaccent(b)
/** Tìm mã trên phiếu. Dòng ở kệ đang mở được ưu tiên trước dòng ở kệ khác. */
export function hitOf(raw: string, d: CountData, units: Unit[], open: Set<number>): ScanHit {
  const c = readCode(raw), near = (ls: CountLine[]) => { const h = ls.filter((l) => open.has(l.unit_id)); return h.length ? h : ls }
  if (c.unit) { const u = units.find((x) => x.id === c.unit); return u ? { t: 'place', unit: u } : { t: 'none' } }
  const pool = c.item ? d.lines.filter((l) => eq(l.code, c.item!)) : d.lines, no = c.no ?? c.plain
  const sn = near(pool.filter((l) => l.serials.some((s) => eq(s.no, no))))[0]
  if (sn) return { t: 'serial', line: sn, serial: sn.serials.find((s) => eq(s.no, no))! }
  const lot = near(pool.filter((l) => l.lot_no && eq(l.lot_no, no)))
  if (lot.length) return { t: 'lines', lines: lot }
  if (!c.item) {
    const at = units.filter((u) => u.kind !== 'ROOT' && eq(u.code, c.plain))
    if (at.length === 1) return { t: 'place', unit: at[0] }
  }
  const item = near(d.lines.filter((l) => eq(l.code, c.item ?? c.plain) && (!c.item || !l.lot_no)))
  return item.length ? { t: 'lines', lines: item } : { t: 'none' }
}
/** Hàng quét được mà phiếu không có: sổ ghi nó ở đâu. */
export const whereOf = (lots: Lot[]) => [...new Set(lots.map((l) => l.unit_code))].slice(0, 3).join(', ')
