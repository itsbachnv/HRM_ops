import { expect, test, type Page } from '@playwright/test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// 1010: tải sổ Excel, ghi khi web ngừng, nạp lại; nghi trùng thì giữ lại, nạp hai lần không ghi đôi.
const u = 'S' + Date.now().toString(36).slice(-5).toUpperCase()
const call = (p: Page, m: string, path: string, body?: object) => p.evaluate(async ([m, path, body]) => {
  const r = await fetch('/api' + path, { method: m as string, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at') }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json(); if (!r.ok) throw new Error(path + ' ' + JSON.stringify(j)); return j.data ?? j
}, [m, path, body] as const) as Promise<any>

/** Ghi ô vào trang của sổ, như người dùng gõ. */
function write(file: Uint8Array, sheet: string, cells: Record<string, string | number>) {
  const z = unzipSync(file), esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const id = new RegExp(`<sheet [^>]*name="${sheet}"[^>]*r:id="([^"]+)"`).exec(strFromU8(z['xl/workbook.xml']))![1]
  const rel = strFromU8(z['xl/_rels/workbook.xml.rels']).match(/<Relationship [^>]+>/g)!.find((x) => x.includes(`Id="${id}"`))!
  const path = 'xl/' + /Target="\/?(?:xl\/)?([^"]+)"/.exec(rel)![1]
  let x = strFromU8(z[path])
  for (const [c, v] of Object.entries(cells)) {
    let hit = false
    x = x.replace(new RegExp(`<c r="${c}"([^>]*?)(/>|>.*?</c>)`), (_, a) => { hit = true; const s = a.replace(/ t="\w+"/, ''); return typeof v === 'number' ? `<c r="${c}"${s}><v>${v}</v></c>` : `<c r="${c}"${s} t="inlineStr"><is><t>${esc(v)}</t></is></c>` })
    expect(hit, c).toBe(true)
  }
  z[path] = strToU8(x)
  return Buffer.from(zipSync(z))
}

test('sổ Excel dự phòng: tải, ghi, nạp, nghi trùng, nạp lại', async ({ page: p }) => {
  test.setTimeout(90_000)
  await login(p, ADMIN_USER, ADMIN_PW)
  await call(p, 'POST', '/sales/products', { code: u, name: 'Trà ' + u, kind: 'GOODS', unit: 'ly', price: 20000, stock: false })
  await call(p, 'POST', '/sales/shops', { name: 'Quầy ' + u, features: ['quay'], earn_per: 1000 })
  const shop = (await call(p, 'GET', '/sales/shops')).shops.find((x: any) => x.name === 'Quầy ' + u).id
  const sku = (await call(p, 'GET', '/sales/products')).products.find((x: any) => x.code === u).skus[0].id
  // Web kịp lưu hóa đơn này rồi mới treo
  await call(p, 'POST', '/sales/pos', { client_key: u, shop_id: shop, lines: [{ sku_id: sku, qty: 1 }], do: 'pay', pays: [{ method: 'CASH', amount: 20000 }], total: 20000 })

  await p.goto('/f/1010')
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByTestId('book-down').click()])
  const now = new Date(Date.now() + 7 * 3600e3), day = Math.floor(now.getTime() / 864e5) + 25569, time = (now.getTime() % 864e5) / 864e5
  const row = (n: number, qty: number, goods = `${u} · Trà ${u}`) => ({ [`A${n}`]: day, [`B${n}`]: time, [`C${n}`]: `${u}-${n}`, [`D${n}`]: 'Quầy ' + u, [`F${n}`]: goods, [`I${n}`]: qty, [`N${n}`]: 'Tiền mặt' })
  const book = write(readFileSync(await dl.path()), 'Bán hàng', { ...row(5, 1), ...row(6, 2), ...row(7, 3, 'KHONG-CO') })
  const up = async () => {
    const [r] = await Promise.all([p.waitForResponse((r) => r.url().endsWith('/admin/book/jobs') && r.request().method() === 'POST'), p.locator('input[type=file]').setInputFiles({ name: 'so.xlsx', mimeType: 'application/octet-stream', buffer: book })])
    expect(r.status(), await r.text()).toBe(200)
    await expect(p.getByTestId('book-job')).toBeVisible()
  }
  const line = (n: number) => p.getByTestId('book-job').locator('tr').filter({ hasText: `Bán hàng ${n}` })
  await up()
  await expect(line(5)).toContainText('Nghi trùng'); await expect(line(5)).toContainText('đã có trên web')
  await expect(line(6)).toContainText('Sẽ nạp'); await expect(line(7)).toContainText('Không tìm thấy hàng')
  await p.getByTestId('book-run').click()
  await expect(p.getByTestId('book-done')).toContainText('Đã nạp 1 dòng', { timeout: 20_000 })
  await expect(line(6)).toContainText('HD-'); await expect(line(5)).toContainText('Nghi trùng')

  // nạp lại cùng file: không ghi lần hai
  await up()
  await expect(line(6)).toContainText('Đã nạp trước đó'); await expect(p.getByTestId('book-run')).toBeDisabled()
  // xác nhận dòng nghi trùng là bán thật
  await line(5).getByText('Vẫn nạp').click(); await p.getByTestId('book-run').click()
  await expect(p.getByTestId('book-done')).toContainText('Đã nạp 1 dòng', { timeout: 20_000 })
  await up(); await expect(line(5)).toContainText('Đã nạp trước đó')
  await p.screenshot({ path: test.info().outputPath('so.png'), fullPage: true })
})
