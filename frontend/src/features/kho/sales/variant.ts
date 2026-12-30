import type { Product, Sku } from './calc'

// Biến thể: tên SKU là các giá trị nối bằng dấu phẩy ("Trắng, M"), cùng thứ tự với tên thuộc tính của sản phẩm.
const parts = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
export type Axis = { name: string; values: string[] }

/** Tách biến thể thành từng thuộc tính. Các tên không cùng số phần thì gộp thành một nhóm để vẫn chọn được. */
export function axesOf(p: Pick<Product, 'attrs' | 'skus'>): Axis[] {
  const names = p.skus.filter((s) => s.name)
  if (!names.length) return []
  const cut = names.map((s) => parts(s.name)), n = cut[0].length
  const same = cut.every((c) => c.length === n) && new Set(cut.map((c) => c.join('|'))).size === cut.length
  if (!same || n < 2) return [{ name: (n === 1 && p.attrs[0]) || 'Loại', values: names.map((s) => s.name) }]
  return Array.from({ length: n }, (_, i) => ({ name: p.attrs[i] || (n === 2 && !p.attrs.length ? ['Màu', 'Cỡ'][i] : `Loại ${i + 1}`), values: [...new Set(cut.map((c) => c[i]))] }))
}
export const valueAt = (axes: Axis[], s: Sku, i: number) => (axes.length === 1 ? s.name : parts(s.name)[i])
/** Bấm một giá trị: giữ các lựa chọn khác nếu có biến thể đó, không thì lấy biến thể gần nhất có giá trị vừa bấm. */
export function pickSku(axes: Axis[], skus: Sku[], now: Sku, i: number, v: string): Sku {
  const score = (s: Sku) => axes.reduce((a, _, j) => a + (j !== i && valueAt(axes, s, j) === valueAt(axes, now, j) ? 1 : 0), 0)
  return skus.filter((s) => valueAt(axes, s, i) === v).sort((a, b) => score(b) - score(a))[0] ?? now
}
/** Mọi tổ hợp giá trị: ["Trắng, M", "Trắng, L", …]. */
export const combos = (lists: string[][]) => lists.filter((l) => l.length).reduce<string[][]>((a, l) => a.flatMap((x) => l.map((y) => [...x, y])), [[]]).map((x) => x.join(', ')).filter(Boolean)
