// Tính tiền ngay trên máy khi đang gõ. Máy chủ tính lại y hệt (backend/internal/kho/sales/price.go), sửa một bên thì sửa cả hai.
export type Uom = { name: string; factor: number; price: number | null; barcode?: string }
export type Opt = { id: number; grp: string; multi: boolean; name: string; price: number }
export type Sku = { id: number; code: string; name: string; barcode: string; price: number | null; item_id: number | null; item_code: string | null; tracking: string; is_active: boolean; total: number; photo_id: number | null; pic: number | null }
export type Part = { item_id: number | null; sku_id: number | null; qty: number; name: string; unit: string }
export type Product = {
  id: number; code: string; name: string; kind: 'GOODS' | 'RECIPE' | 'COMBO' | 'SERVICE'; category: string; unit: string; price: number; edit_price: boolean; warranty_months: number; note: string; is_active: boolean; /** Tên thuộc tính của biến thể: Màu, Cỡ… */ attrs: string[]
  photo_id: number | null; /** Ảnh để hiện: ảnh riêng, chưa có thì ảnh của mặt hàng kho đang nối */ pic: number | null; skus: Sku[]; units: Uom[]; options: Opt[]; parts: Part[]
}
export type Rule = { own: boolean; product_id: number; unit: string; min_qty: number; price: number }
export type Promo = { id: number; name: string; kind: 'PERCENT' | 'AMOUNT'; value: number; min_total: number; product_id: number | null }
export type CartLine = { k: string; id?: number; sku_id: number; unit: string; qty: number; price: number | null; options: number[]; serials: string[]; note: string; sent?: boolean; made?: boolean }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const r2 = (v: number) => Math.round((v + Number.EPSILON * Math.sign(v)) * 100) / 100
export const r4 = (v: number) => Math.round(v * 1e4) / 1e4
export const unitsOf = (p: Product): Uom[] => [{ name: p.unit, factor: 1, price: null }, ...p.units]
export const unitOf = (p: Product, name: string) => unitsOf(p).find((u) => same(u.name, name)) ?? unitsOf(p)[0]

/** Giá riêng của khách → bảng giá → giá niêm yết; mỗi mức xét đúng đơn vị trước rồi mới quy đổi từ đơn vị gốc. */
export function priceOf(p: Product, sku: Pick<Sku, 'price'>, u: Uom, qty: number, rules: Rule[]): number {
  for (const own of [true, false]) for (const base of [false, true]) {
    if (base && u.factor === 1) continue
    const n = base ? qty * u.factor : qty, f = base ? u.factor : 1, unit = base ? p.unit : u.name
    let best: Rule | undefined
    for (const r of rules) {
      if (r.own !== own || r.product_id !== p.id || r.min_qty > n + 1e-9 || !(same(r.unit, unit) || (!r.unit && same(unit, p.unit)))) continue
      if (!best || r.min_qty > best.min_qty || (r.min_qty === best.min_qty && r.price < best.price)) best = r
    }
    if (best) return r2(best.price * f)
  }
  return u.price ?? r2((sku.price ?? p.price) * u.factor)
}

export type Priced = { p: Product; s: Sku; u: Uom; base: number; price: number; amount: number; name: string; opts: Opt[] }
export function priceLine(by: Map<number, { p: Product; s: Sku }>, l: CartLine, rules: Rule[]): Priced | null {
  const x = by.get(l.sku_id)
  if (!x) return null
  const u = unitOf(x.p, l.unit), base = priceOf(x.p, x.s, u, l.qty, rules)
  const opts = x.p.options.filter((o) => l.options.includes(o.id))
  const price = r2((l.price ?? base) + opts.reduce((a, o) => a + o.price, 0))
  return { ...x, u, base, price, amount: Math.round(r4(l.qty * price)), name: x.p.name + (x.s.name ? ', ' + x.s.name : ''), opts }
}

export function promoOff(m: Promo, gross: number, ls: { product: number; qty: number; amount: number }[]): number {
  if (gross < m.min_total) return 0
  if (!m.product_id) return m.kind === 'PERCENT' ? Math.round((gross * m.value) / 100) : Math.min(m.value, gross)
  return ls.filter((l) => l.product === m.product_id).reduce((a, l) => a + (m.kind === 'PERCENT' ? Math.round((l.amount * m.value) / 100) : Math.min(Math.round(m.value * l.qty), l.amount)), 0)
}

/** promo: undefined = tự lấy khuyến mãi giảm nhiều nhất, null = không áp dụng. */
export function sumUp(ls: { product: number; qty: number; amount: number }[], promos: Promo[], o: { promo?: number | null; discount: number; points: number; pointValue: number; vat: number }) {
  const gross = ls.reduce((a, l) => a + l.amount, 0)
  const offs = promos.map((m) => ({ m, off: promoOff(m, gross, ls) }))
  const pick = o.promo === undefined ? offs.filter((x) => x.off > 0).sort((a, b) => b.off - a.off)[0] : offs.find((x) => x.m.id === o.promo)
  const off = pick?.off ?? 0, pts = o.points * o.pointValue
  const net = gross - off - o.discount - pts
  const vat = Math.round((net * o.vat) / 100)
  return { gross, promo: pick?.m ?? null, off, pts, net, vat, total: net + vat, offs }
}
