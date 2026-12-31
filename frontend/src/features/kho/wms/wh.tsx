import { Tag } from 'antd'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api, qs } from '../../../api/client'
import { num } from '../../../utils/format'
import { has } from './text'
import type { Drawing } from './map'

export { has, place, q4 } from './text'

// Kiểu dữ liệu và phần dùng chung của các màn kho (1711–1718).

export type Kind = 'IN' | 'OUT' | 'MOVE'
export type Status = 'DRAFT' | 'PENDING' | 'READY' | 'DONE'
export type Item = {
  id: number; code: string; name: string; kind: string; category: string | null; unit: string; barcode: string | null; tracking: string; policy: string; code_source: string | null; per_lot: number | null
  min_stock: number | null; max_stock: number | null; volume: number | null; weight: number | null; per_carton: number | null; per_pallet: number | null
  length: number | null; width: number | null; height: number | null; note: string | null; is_active: boolean; total: number; available: number; last_cost: number | null
  photo_id: number | null; /** Ảnh để hiện: ảnh riêng, chưa có thì ảnh của sản phẩm đang nối */ pic: number | null
  /** Sản phẩm bán đang nối và tên biến thể */ prod_id: number | null; prod_name: string | null; sku_name: string | null; sku_seq: number | null
}
export type Site = { id: number; code: string; name: string; kind: string; manager_id: number | null; manager: string | null; address: string | null; note: string | null; is_active: boolean; root_id: number; capacity: number | null; cells: number; skus: number }
export type Unit = {
  id: number; parent_id: number | null; kind: 'ROOT' | 'AREA' | 'RACK' | 'CELL'; code: string; name: string; capacity: number | null; max_kg: number | null; length: number | null; width: number | null; height: number | null
  rack_kind: string | null; sections: number | null; section_w: number | null; depth: number | null; levels: number | null; rack_h: number | null; per_level: number | null; deep: number | null
  section_no: number | null; level_no: number | null; slots: number; note: string | null; is_active: boolean; leaf: boolean; open: boolean; room: number; m3: number; kg: number; used: number; lots: number; /** Số lô nằm ngay ở đây, không tính bên trong */ own?: number; unknown: number
  items: number[]; taken: number[]
}
export type Lot = {
  lot_id: number; item_id: number; code: string; name: string; unit: string; kind: string; tracking: string; policy: string; lot_no: string; unit_id: number; unit_code: string; slot_no: number | null
  site_id: number; site_code: string; site: string; total: number; booked: number; available: number; expiry_date: string | null; warranty_date: string | null; received_at: string; unit_cost: number | null; serials: string[]
}
export type DocHead = {
  id: number; kind: Kind; code: string; site_id: number; site_code: string; site: string; to_site_id: number | null; to_site_code: string | null; to_site: string | null; doc_date: string; ref_type: string | null; ref_no: string | null
  partner: string | null; person_id: number | null; person: string | null; note: string | null; status: Status; created_at: string; created_by: string; ready_at: string | null; ready_by: string | null; posted_at: string | null; posted_by: string | null
  lines?: number; items?: string; stay?: number
}
export type DocLine = {
  id?: number; item_id: number; code: string; name: string; unit: string; tracking: string; qty: number | null; unit_id: number | null; unit_code: string | null; slot_no: number | null; lot_id: number | null; lot_no: string
  expiry_date: string | null; warranty_date: string | null; unit_cost: number | null; serials: string[]; note: string; from_unit_id: number | null; from_code: string | null; available: number | null
}
export type Config = { volume: string; weight: string; size: string; order: string; source: string; lists: { people: { id: number; name: string }[]; categories: string[]; units: string[]; partners: string[] } }

export const CODE: Record<Kind, string> = { IN: '1712', OUT: '1713', MOVE: '1714' }
/** Đường mở một phiếu tìm được bằng mã quét; COUNT là phiếu kiểm kê. */
export const docPath = (d: { id: number; kind: string }) => (d.kind === 'COUNT' ? `/f/1715?c=${d.id}` : `/f/${CODE[d.kind as Kind]}?doc=${d.id}`)
export const docCode = (kind: string) => (kind === 'COUNT' ? '1715' : CODE[kind as Kind])
export const DOC_NAME: Record<Kind, string> = { IN: 'Phiếu nhập', OUT: 'Phiếu xuất', MOVE: 'Phiếu chuyển' }
export const ITEM_KIND: Record<string, string> = { RAW: 'Vật tư', WIP: 'Bán thành phẩm', FG: 'Thành phẩm', SPARE: 'Phụ tùng' }
export const TRACKING: Record<string, string> = { NONE: 'Không theo dõi', LOT: 'Theo lô', SERIAL: 'Theo serial', LOT_SERIAL: 'Lô và serial' }
export const POLICY: Record<string, string> = { FIFO: 'Nhập trước xuất trước (FIFO)', LIFO: 'Nhập sau xuất trước (LIFO)', FEFO: 'Hết hạn trước xuất trước (FEFO)' }
export const RACK_KIND: Record<string, string> = { PALLET: 'Kệ pallet', SHELF: 'Kệ trung tải', CASSETTE: 'Kệ cassette', CANTILEVER: 'Kệ tay đỡ', FLOOR: 'Sàn xếp chồng' }
export const REF: Record<Kind, Record<string, string>> = {
  IN: { PURCHASE: 'Nhập mua hàng', FG: 'Nhập thành phẩm sản xuất', RETURN: 'Trả vật tư từ sản xuất', OPENING: 'Tồn đầu kỳ' },
  OUT: { PRODUCTION: 'Cấp vật tư sản xuất', MAINT: 'Cấp phụ tùng bảo trì', DELIVERY: 'Xuất giao hàng', REQUEST: 'Theo yêu cầu vật tư' }, MOVE: {},
}
export const STATUS: Record<Status, { t: string; c: string }> = { DRAFT: { t: 'Nháp', c: 'default' }, PENDING: { t: 'Chờ duyệt', c: 'gold' }, READY: { t: 'Sẵn sàng', c: 'blue' }, DONE: { t: 'Hoàn tất', c: 'green' } }
export const StatusOf = ({ v }: { v: Status }) => <Tag color={STATUS[v].c} style={{ margin: 0 }}>{STATUS[v].t}</Tag>
export const optionsOf = (m: Record<string, string>) => Object.entries(m).map(([value, label]) => ({ value, label }))

export const useItems = () => useQuery({ queryKey: ['wh', 'items'], queryFn: () => api.get<Item[]>('/wh/items') })
export const useSites = () => useQuery({ queryKey: ['wh', 'sites'], queryFn: () => api.get<Site[]>('/wh/sites') })
export const useConfig = () => useQuery({ queryKey: ['wh', 'config'], queryFn: () => api.get<Config>('/wh/config'), staleTime: 60_000 })
export const useTree = (site?: number | null, p: { open?: 1; doc?: number } = {}) => useQuery({ queryKey: ['wh', 'tree', site, p], enabled: !!site, queryFn: () => api.get<Unit[]>(`/wh/sites/${site}/units` + qs(p)) })
export type SavedDrawing = Drawing & { unit_id: number; rev: number; updated_at: string | null; updated_by: string | null }
/** Bản vẽ của một kho hoặc khu; rev = 0 là chưa lưu lần nào. */
export const useDrawing = (unit?: number | null) => useQuery({ queryKey: ['wh', 'layout', unit], enabled: !!unit, queryFn: () => api.get<SavedDrawing>(`/wh/layouts/${unit}`) })
export const useLots = (p: Record<string, any>, enabled = true) => useQuery({ queryKey: ['wh', 'lots', p], enabled, queryFn: () => api.get<Lot[]>('/wh/lots' + qs(p)) })

export const searchLabel = (kw: string, o: any) => has(kw, String(o?.search ?? o?.label ?? ''))
export const isExpired = (d: string | null) => !!d && dayjs(d).isBefore(dayjs(), 'day')
export const isSerial = (tracking: string) => tracking === 'SERIAL' || tracking === 'LOT_SERIAL'
export const isLot = (tracking: string) => tracking === 'LOT' || tracking === 'LOT_SERIAL'
export const round4 = (v: number) => Math.round(v * 1e4) / 1e4
/** Đường dẫn trong mã QR của tem vị trí: camera điện thoại mở thẳng màn Tồn kho tại vị trí đó; id không đổi khi đổi mã, đổi tên. */
export const placeUrl = (u: { id: number }) => `${window.location.origin}/f/1711?u=${u.id}`
/** Nội dung QR trên tem lô, serial. Máy đọc theo thứ tự ba phần. */
export const goodsCode = (code: string, no: string, qty: number) => `Mã hàng: ${code}; Lô/Serial: ${no}; Số lượng: ${qty}`

export const fillOf = (u: Pick<Unit, 'room' | 'm3'>) => (u.room > 0 ? (u.m3 / u.room) * 100 : null)
export const fillTone = (p: number | null, used = 0) => (p === null ? (used ? 'some' : 'none') : p > 100.05 ? 'over' : p >= 90 ? 'full' : p > 0 || used ? 'some' : 'none')
/** Mức lấp đầy: % theo m³, kèm số chỗ. Hàng chưa khai số đo không vào %, nên phải nói rõ. */
export function Fill({ u, wide }: { u: Pick<Unit, 'room' | 'm3' | 'used' | 'slots' | 'unknown'>; wide?: boolean }) {
  const p = fillOf(u)
  return (
    <div className={'wh-fill' + (wide ? ' wide' : '')} title={u.unknown ? `${u.unknown} lô chưa khai quy cách hoặc m³ nên chưa tính vào %` : undefined}>
      <div className={'bar ' + fillTone(p, u.used)}><i style={{ width: `${Math.min(p ?? 0, 100)}%` }} /></div>
      <span>{p === null ? 'chưa khai m³' : `${num(p, p < 10 ? 1 : 0)}%${u.unknown ? '*' : ''}`}{u.slots > 0 && ` · ${u.used}/${u.slots} chỗ`}</span>
    </div>
  )
}

export const childrenOf = (units: Unit[]) => { const m = new Map<number, Unit[]>(); units.forEach((u) => { if (u.parent_id) m.set(u.parent_id, [...(m.get(u.parent_id) ?? []), u]) }); return m }
export function pathOf(units: Unit[], u: Unit) {
  const by = new Map(units.map((x) => [x.id, x]))
  const out: string[] = []
  for (let p = u.parent_id ? by.get(u.parent_id) : undefined; p; p = p.parent_id ? by.get(p.parent_id) : undefined) out.unshift(p.code)
  return out.join(' › ')
}

/** Mặt trước của kệ: khoang theo chiều ngang, tầng cao ở trên. Bấm một ô để chọn. */
export function RackFace({ cells, onCell, on, item }: { cells: Unit[]; onCell: (u: Unit) => void; on?: number | null; item?: number }) {
  const levels = [...new Set(cells.map((c) => c.level_no ?? 1))].sort((a, b) => b - a)
  const cols = Math.max(...cells.map((c) => c.section_no ?? 1), 1)
  return (
    <div className="wh-rack">
      {levels.map((l) => (
        <div key={l} className="lv" style={{ gridTemplateColumns: `22px repeat(${cols}, minmax(0, 1fr))` }}>
          <span className="n">T{l}</span>
          {cells.filter((c) => c.level_no === l).map((c) => {
            const p = fillOf(c)
            return (
              <button key={c.id} type="button" className={`c ${fillTone(p, c.used)}${on === c.id ? ' on' : ''}${item && c.items.includes(item) ? ' has' : ''}`} style={{ gridColumn: (c.section_no ?? 1) + 1 }} disabled={!c.open} onClick={() => onCell(c)}
                title={`${c.code}${p === null ? '' : ` · ${num(p, 0)}%`} · ${c.used}/${c.slots} chỗ`} aria-label={`Ô ${c.code}, đầy ${num(p ?? 0, 0)}%`}>
                <i style={{ height: `${Math.min(p ?? 0, 100)}%` }} /><b>{cols > 12 ? '' : c.code.split('-').slice(-2).join('-')}</b>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}
