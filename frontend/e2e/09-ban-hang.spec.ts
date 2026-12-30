import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Bán hàng nhiều ngành, thao tác trên màn hình: đơn sỉ giao nhiều đợt, quán cà phê có bàn và pha chế, quần áo nhiều cỡ.
// Kho và hàng tồn đầu dựng qua API (đã kiểm ở 07-kho). Mỗi lần chạy dùng dữ liệu riêng.
const u = (Date.now() * 40 + Math.floor(Math.random() * 40)).toString(36).slice(-5).toUpperCase()
const pick = async (p: Page, id: string, t: string) => {
  await p.getByTestId(id).click(); await p.keyboard.type(t)
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: t }).first().click()
}
const call = (p: Page, m: string, path: string, body?: object) => p.evaluate(async ([m, path, body]) => {
  const r = await fetch('/api' + path, { method: m as string, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at') }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json(); if (!r.ok) throw new Error(path + ' ' + JSON.stringify(j)); return j.data ?? j
}, [m, path, body] as const) as Promise<any>
const x = (p: Page) => p.locator('[data-testid=sheet-x]').last().click()
const say = (p: Page, t: string | RegExp) => expect(p.locator('.ant-message').getByText(t).last()).toBeVisible()
const site = async (p: Page, kind: string) => {
  const code = kind[0] + u, s = await call(p, 'POST', '/wh/sites', { code, name: 'Kho ' + code, kind })
  const root = (await call(p, 'GET', `/wh/sites/${s.id}/units`)).find((x: any) => !x.parent_id)
  return { id: s.id, code, unit: (await call(p, 'POST', '/wh/units', { parent_id: root.id, rack: false, code: 'KV', name: 'Khu', capacity: 500 })).id }
}
const stock = async (p: Page, s: { id: number; unit: number }, name: string, qty: number) => {
  const i = (await call(p, 'GET', '/wh/items')).find((x: any) => x.name === name)
  const d = await call(p, 'POST', '/wh/docs', { kind: 'IN', site_id: s.id, doc_date: new Date().toLocaleDateString('sv'), ref_type: 'OPENING', lines: [{ item_id: i.id, qty, unit_id: s.unit, lot_no: i.tracking === 'LOT' ? 'L1' : '' }] })
  for (const step of ['submit', 'approve', 'finish']) await call(p, 'POST', '/wh/docs/step', { kind: 'IN', ids: [d.id], step })
}
const left = async (p: Page, name: string) => (await call(p, 'GET', '/wh/items')).find((x: any) => x.name === name).total
const shop = async (p: Page, name: string, preset: string, kho: string, more?: () => Promise<void>) => {
  await p.goto('/f/2009'); await p.getByTestId('sl-shop-add').click()
  await p.getByTestId('sl-shop-name').fill(name); await p.getByTestId(`sl-pre-${preset}`).click()
  await pick(p, 'sl-shop-sites', kho); await p.keyboard.press('Escape')
  await more?.()
  await p.getByTestId('sl-shop-save').click(); await say(p, 'Đã lưu điểm bán')
}
const newProduct = async (p: Page, name: string, price: string, kind = 'GOODS') => {
  await p.goto('/f/2003'); await p.getByTestId('sl-p-add').click(); await p.getByTestId(`sl-kind-${kind}`).click()
  await p.getByTestId('sl-p-name').fill(name); await p.getByTestId('sl-p-price').fill(price)
}
const saveProduct = async (p: Page) => { await p.getByTestId('sl-p-save').click(); await say(p, 'Đã lưu sản phẩm') }
const choose = async (p: Page, name: string) => { await p.waitForLoadState('networkidle'); if (await p.getByTestId('sl-shop').count()) { await p.getByTestId('sl-shop').click(); await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: name }).click() } }

test.beforeEach(async ({ page }) => { test.setTimeout(120_000); await login(page, ADMIN_USER, ADMIN_PW) })

test('đơn sỉ: chốt đơn giữ hàng, giao hai đợt, thu tiền, trả hàng', async ({ page: p }) => {
  const k = await site(p, 'RAW'), hat = 'Hạt PP ' + u
  await newProduct(p, hat, '25000')
  await p.getByTestId('sl-p-unit').locator('input').fill('kg')
  await p.getByTestId('sl-p-stockkind').click(); await p.locator('.ant-select-dropdown:visible').getByText('Vật tư').click()
  await p.getByTestId('sl-u-add').click(); await p.getByTestId('sl-u-name-0').fill('bao'); await p.getByTestId('sl-u-f-0').fill('25')
  await saveProduct(p); await stock(p, k, hat, 2000)
  await shop(p, 'Sỉ ' + u, 'hat', k.code)

  await p.goto('/f/2010'); await p.getByTestId('sl-o-add').click()
  await choose(p, 'Sỉ ' + u)
  await p.getByTestId('sl-nc').click(); await p.getByTestId('sl-nc-name').fill('Khách ' + u); await p.getByTestId('sl-nc-save').click()
  await p.getByTestId('sl-o-goods').click(); await p.getByTestId('sl-find').fill(hat); await p.keyboard.press('Enter')
  await p.getByRole('button', { name: /^bao/ }).click(); await p.getByTestId('sl-qty').last().fill('40')
  await expect(p.getByTestId('sl-line-ok')).toContainText('25.000.000')
  await p.getByTestId('sl-line-ok').click()
  await expect(p.getByTestId('sl-o-total')).toHaveText('25.000.000 đ')
  await p.getByTestId('sl-o-save').click(); await say(p, 'Đã chốt đơn')
  await expect(p.getByText(`Kho đang giữ: ${hat} 1.000 kg`)).toBeVisible()
  expect(await left(p, hat)).toBe(2000)

  await p.getByTestId('sl-deliver').click(); await p.locator('[data-testid^=sl-n-]').fill('15'); await p.getByTestId('sl-deliver-ok').click()
  await expect(p.getByText('Đã giao 15/40')).toBeVisible()
  expect(await left(p, hat)).toBe(1625)
  await p.getByTestId('sl-deliver').click(); await p.getByTestId('sl-deliver-ok').click()
  await expect(p.getByText('Đã giao 40/40')).toBeVisible()
  await p.getByTestId('sl-pay').click(); await p.getByTestId('sl-pay-amount').fill('20000000'); await p.getByTestId('sl-pay-ok').click()
  await expect(p.getByText('Còn phải thu', { exact: true })).toBeVisible()
  await p.getByTestId('sl-return').click(); await p.locator('[data-testid^=sl-n-]').fill('2'); await p.getByTestId('sl-return-note').fill('bao rách'); await p.getByTestId('sl-return-ok').click()
  await expect(p.getByText('Đã trả 2 bao')).toBeVisible()
  expect(await left(p, hat)).toBe(1050)
  await p.goto('/f/2002'); await p.getByPlaceholder('Tìm khách hàng…').fill('Khách ' + u)
  await expect(p.locator('.ant-table-row').first()).toContainText('3.750.000')
})

test('quán cà phê: gọi món theo bàn, pha chế, thu tiền mặt, trừ định lượng', async ({ page: p }) => {
  const k = await site(p, 'WIP'), mon = 'Bạc xỉu ' + u, sua = 'Sữa ' + u
  await call(p, 'POST', '/wh/items', { code: 'SUA' + u, name: sua, kind: 'WIP', unit: 'ml', tracking: 'NONE', policy: 'FIFO' }); await stock(p, k, sua, 1000)
  await newProduct(p, mon, '35000', 'RECIPE')
  await p.getByTestId('sl-pt-add').click(); await pick(p, 'sl-pt-0', 'SUA' + u); await p.getByTestId('sl-pq-0').fill('60')
  await p.getByTestId('sl-op-add').click(); await p.getByLabel('Tên tùy chọn').fill('Vừa')
  await p.getByTestId('sl-op-add').click(); await p.getByLabel('Tên tùy chọn').last().fill('Lớn'); await p.getByLabel('Cộng tiền').last().fill('6000')
  await saveProduct(p)
  await shop(p, 'Quán ' + u, 'cafe', k.code, async () => { await p.getByTestId('sl-tables-add').click() })

  await p.goto('/f/2004'); await choose(p, 'Quán ' + u)
  await p.getByRole('button', { name: /^Bàn 3/ }).click()
  await p.getByTestId('sl-find').fill(mon); await p.keyboard.press('Enter')
  await p.getByRole('button', { name: /^Lớn/ }).click(); await p.getByTestId('sl-line-ok').click()
  await expect(p.getByTestId('ps-total')).toHaveText('41.000 đ')
  await p.getByTestId('ps-send').click(); await say(p, 'Đã gửi pha chế')
  await expect(p.getByRole('button', { name: /^Bàn 3/ })).toContainText('chờ pha')
  await p.goto('/f/2007'); await choose(p, 'Quán ' + u)
  await p.getByTestId('ps-dish').click(); await expect(p.getByText('Không có món nào đang chờ')).toBeVisible()
  await p.goto('/f/2004'); await p.getByRole('button', { name: /^Bàn 3/ }).click()
  await expect(p.getByText('Đã pha')).toBeVisible()
  await p.getByTestId('ps-pay').click(); await p.getByTestId('ps-open-cash').fill('500000'); await p.getByTestId('ps-open-ok').click()
  await expect(p.getByTestId('ps-shift')).toContainText('Ca từ')
  await p.getByTestId('ps-pay').click(); await p.getByTestId('ps-given').fill('50000'); await expect(p.getByTestId('ps-change')).toHaveText('9.000 đ')
  await p.getByTestId('ps-pay-ok').click(); await expect(p.getByTestId('ps-next')).toBeVisible()
  await expect(p.locator('.ps-done')).toContainText('HD-'); await p.getByTestId('ps-next').click()
  await expect(p.getByRole('button', { name: /^Bàn 3/ })).toContainText('Trống')
  expect(await left(p, sua)).toBe(940)
  await p.getByTestId('ps-shift').click(); await p.getByTestId('ps-count').fill('541000'); await p.getByTestId('ps-close-ok').click(); await say(p, 'Đã đóng ca')
})

test('quần áo: nhiều cỡ màu, bán đúng cỡ, thiếu tồn thì báo, trả hàng', async ({ page: p }) => {
  const k = await site(p, 'FG'), ao = 'Áo ' + u
  await shop(p, 'Áo quần ' + u, 'ao', k.code, async () => { await p.getByTestId('sl-f-ca').click() })
  await newProduct(p, ao, '159000')
  await p.getByTestId('sl-gen-a').fill('Trắng, Đen'); await p.getByTestId('sl-gen-b').fill('M, L'); await p.getByTestId('sl-gen').click()
  await expect(p.locator('.ps-sku')).toHaveCount(4)
  await saveProduct(p); await stock(p, k, `${ao} Đen, M`, 3)
  await p.goto('/f/2004'); await choose(p, 'Áo quần ' + u)
  await p.getByTestId('sl-find').fill(ao); await p.keyboard.press('Enter')
  await p.getByRole('button', { name: /^Đen, M/ }).click(); await p.getByTestId('sl-line-ok').click()
  await p.locator('.ps-cl').getByLabel('Thêm').click(); await expect(p.getByTestId('ps-total')).toHaveText('318.000 đ')
  await p.locator('.ps-cl [data-testid=sl-qty]').fill('5'); await p.getByTestId('ps-pay').click(); await p.getByTestId('ps-pay-ok').click(); await say(p, /Kho không đủ hàng/)
  await x(p); await p.locator('.ps-cl [data-testid=sl-qty]').fill('2'); await p.getByTestId('ps-pay').click(); await p.getByTestId('ps-pay-ok').click()
  await p.getByTestId('ps-next').click(); expect(await left(p, `${ao} Đen, M`)).toBe(1)
  await p.goto('/f/2006'); await p.getByPlaceholder('Tìm số đơn, khách, hàng').fill(ao); await p.locator('.ant-table-row').first().click()
  await p.getByTestId('sl-return').click(); await p.locator('[data-testid^=sl-n-]').fill('1'); await p.getByTestId('sl-return-note').fill('chật'); await p.getByTestId('sl-return-ok').click()
  await say(p, /hoàn khách 159\.000 đ/); expect(await left(p, `${ao} Đen, M`)).toBe(2)
})
