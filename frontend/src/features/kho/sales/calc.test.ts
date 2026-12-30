import { describe, expect, it } from 'vitest'
import { priceLine, priceOf, promoOff, sumUp, type CartLine, type Product, type Rule } from './calc'

const p: Product = { id: 1, code: 'PP', name: 'Hạt PP', kind: 'GOODS', category: '', unit: 'kg', price: 25000, edit_price: false, warranty_months: 0, note: '', is_active: true, attrs: [], photo_id: null, pic: null, skus: [], parts: [],
  units: [{ name: 'bao', factor: 25, price: null }, { name: 'tấn', factor: 1000, price: 24_000_000 }], options: [{ id: 7, grp: 'Cỡ', multi: false, name: 'Lớn', price: 6000 }] }
const s = { id: 9, code: 'PP', name: 'đen', barcode: '', price: null, item_id: 1, item_code: 'PP', tracking: 'NONE', is_active: true, total: 0, photo_id: null, pic: null }
const u = (n: string) => [{ name: 'kg', factor: 1, price: null }, ...p.units].find((x) => x.name === n)!
const rule = (x: Partial<Rule>): Rule => ({ own: false, product_id: 1, unit: '', min_qty: 0, price: 0, ...x })

// Cùng các con số với TestPriceOf bên Go.
describe('giá bán', () => {
  it('giá niêm yết và quy đổi đơn vị', () => {
    expect(priceOf(p, s, u('kg'), 1, [])).toBe(25000)
    expect(priceOf(p, s, u('bao'), 1, [])).toBe(625000)
    expect(priceOf(p, s, u('tấn'), 1, [])).toBe(24_000_000)
    expect(priceOf(p, { price: 27000 }, u('bao'), 1, [])).toBe(675000)
  })
  it('bậc số lượng tính theo đơn vị gốc', () => {
    const rs = [rule({ price: 24000 }), rule({ min_qty: 2000, price: 23000 })]
    expect(priceOf(p, s, u('bao'), 79, rs)).toBe(600000)
    expect(priceOf(p, s, u('bao'), 80, rs)).toBe(575000)
  })
  it('giá riêng của khách trước bảng giá; đúng đơn vị trước quy đổi', () => {
    expect(priceOf(p, s, u('kg'), 5000, [rule({ min_qty: 2000, price: 20000 }), rule({ own: true, price: 24500 })])).toBe(24500)
    expect(priceOf(p, s, u('bao'), 1, [rule({ price: 24000 }), rule({ unit: 'bao', price: 590000 })])).toBe(590000)
  })
  it('tùy chọn cộng vào giá, giá sửa tay thay giá gốc', () => {
    const by = new Map([[9, { p, s }]]), l: CartLine = { k: 'a', sku_id: 9, unit: 'kg', qty: 2.5, price: null, options: [7], serials: [], note: '' }
    expect(priceLine(by, l, [])!.amount).toBe(77500)
    expect(priceLine(by, { ...l, price: 10000 }, [])!.price).toBe(16000)
  })
})
describe('tổng tiền', () => {
  const ls = [{ product: 1, qty: 2, amount: 100_000 }, { product: 2, qty: 1, amount: 50_000 }]
  const pr = (x: object) => ({ id: 1, name: '', kind: 'PERCENT' as const, value: 10, min_total: 0, product_id: null, ...x })
  it('khuyến mãi', () => {
    expect(promoOff(pr({}), 150_000, ls)).toBe(15_000)
    expect(promoOff(pr({ min_total: 200_000 }), 150_000, ls)).toBe(0)
    expect(promoOff(pr({ kind: 'AMOUNT', value: 60_000, product_id: 2 }), 150_000, ls)).toBe(50_000)
    expect(promoOff(pr({ kind: 'AMOUNT', value: 5_000, product_id: 1 }), 150_000, ls)).toBe(10_000)
  })
  it('tự chọn khuyến mãi lợi nhất, VAT tính sau giảm', () => {
    const t = sumUp(ls, [pr({}), pr({ id: 2, kind: 'AMOUNT', value: 20_000 })], { discount: 10_000, points: 50, pointValue: 100, vat: 10 })
    expect([t.promo?.id, t.net, t.vat, t.total]).toEqual([2, 115_000, 11_500, 126_500])
    expect(sumUp(ls, [pr({})], { promo: null, discount: 0, points: 0, pointValue: 0, vat: 0 }).total).toBe(150_000)
  })
})
