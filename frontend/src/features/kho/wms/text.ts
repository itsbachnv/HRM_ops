import { num, unaccent } from '../../../utils/format'

// Hàm chữ dùng chung của các màn kho, không phụ thuộc giao diện hay API để kiểm thử được.
export const has = (kw: string, ...v: (string | null | undefined)[]) => { const t = unaccent(v.filter(Boolean).join(' ')); return unaccent(kw).split(/\s+/).every((w) => t.includes(w)) }
export const place = (code: string | null, slot: number | null) => (code ? code + (slot ? ` · chỗ ${slot}` : '') : '')
export const q4 = (v: number | null | undefined, unit = '') => (v === null || v === undefined ? '' : `${num(v, 4)}${unit ? ' ' + unit : ''}`)
