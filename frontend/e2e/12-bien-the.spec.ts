import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Sản phẩm nhiều biến thể: tạo tổ hợp, SKU tự đặt, giá và ảnh riêng, xem chi tiết theo biến thể, nối kho; hàng một loại chuyển thành nhiều loại không mất tồn.
const u = 'V' + Date.now().toString(36).slice(-5).toUpperCase()
const say = (p: Page, t: string) => expect(p.locator('.ant-message').getByText(t).last()).toBeVisible()
const png = async (p: Page, c: string) => ({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(await p.evaluate((c) => { const k = document.createElement('canvas'); k.width = k.height = 600; const g = k.getContext('2d')!; g.fillStyle = c; g.fillRect(0, 0, 600, 600); return k.toDataURL('image/png').split(',')[1] }, c), 'base64') })
const call = (p: Page, m: string, path: string, body?: object) => p.evaluate(async ([m, path, body]) => {
  const r = await fetch('/api' + path, { method: m as string, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at') }, body: body ? JSON.stringify(body) : undefined })
  const j = await r.json(); if (!r.ok) throw new Error(path + ' ' + JSON.stringify(j)); return j.data ?? j
}, [m, path, body] as const) as Promise<any>

test('biến thể: tạo, SKU, giá, ảnh, chi tiết, kho', async ({ page: p }) => {
  test.setTimeout(90_000)
  const errs: string[] = []; p.on('pageerror', (e) => errs.push(e.message))
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/2003'); await p.getByTestId('sl-p-add').click()
  await p.getByTestId('sl-p-name').fill('Áo ' + u); await p.getByTestId('sl-p-price').fill('159000')
  const more = p.getByTestId('sl-var'); if (await more.count()) await more.click()
  await p.getByTestId('sl-gen-a').fill('Trắng, Đen'); await p.getByTestId('sl-gen-b').fill('M, L'); await p.getByTestId('sl-gen').click()
  await expect(p.locator('.ps-sku')).toHaveCount(4)
  await p.getByLabel('Giá Đen, L').fill('179000'); await p.getByLabel('SKU Trắng, L').fill(u + '-RIENG')
  await p.locator('.ps-sku').nth(2).getByTestId('sku-photo').setInputFiles(await png(p, '#222')); await expect(p.getByTestId('ie-canvas')).toBeVisible(); await p.getByTestId('ie-send').click(); await expect(p.locator('.ps-sku').nth(2).locator('img')).toBeVisible()
  await p.getByTestId('sl-p-save').click(); await say(p, 'Đã lưu sản phẩm')

  const list = async () => (await call(p, 'GET', '/sales/products')).products as any[]
  const made = (await list()).find((x) => x.name === 'Áo ' + u), code = made.code
  await p.getByPlaceholder('Tìm mã, tên, mã vạch').fill(u); const tile = p.locator('.pg-c')
  await expect(tile).toHaveCount(1); await expect(tile).toContainText('4 biến thể'); await expect(tile).toContainText('159.000 – 179.000 đ')
  await tile.locator('.pg-b').click()
  await expect(p.getByTestId('sl-d-sku')).toHaveText(code + '-TRANG-M'); await expect(p.getByTestId('big-photo')).toHaveCount(0) // không mượn ảnh của Đen
  const pick = (t: string) => p.locator('.pd-ax').getByRole('button', { name: t, exact: true }).click()
  await pick('L'); await expect(p.getByTestId('sl-d-sku')).toHaveText(u + '-RIENG')
  await pick('Đen'); await expect(p.getByTestId('sl-d-sku')).toHaveText(code + '-DEN-L'); await expect(p.getByTestId('sl-d-price')).toHaveText('179.000 đ')
  await pick('M'); await expect(p.getByTestId('big-photo')).toBeVisible()
  await p.screenshot({ path: test.info().outputPath('sp.png') })

  // sửa: SKU, ảnh còn nguyên; thêm một cỡ
  await p.getByTestId('sl-edit').click(); await expect(p.locator('.ps-sku').nth(2).locator('img')).toBeVisible()
  await p.locator('.ps-sku').first().scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await p.screenshot({ path: test.info().outputPath('sua.png') })
  await p.getByTestId('sl-gen-a').fill('Trắng'); await p.getByTestId('sl-gen-b').fill('XL'); await p.getByTestId('sl-gen').click(); await expect(p.locator('.ps-sku')).toHaveCount(5)
  await p.getByTestId('sl-p-save').click(); await expect(p.locator('.m-sheet')).toHaveCount(0)
  await pick('XL'); await expect(p.getByTestId('sl-d-sku')).toHaveText(code + '-TRANG-XL') // Đen không có XL: sang Trắng
  await p.getByRole('button', { name: 'Xem trong kho' }).click()
  await expect(p.getByTestId('wh-detail')).toContainText('Các biến thể của Áo ' + u); await expect(p.locator('.pd .chip')).toHaveCount(5)
  await p.locator('.pd .chip').filter({ hasText: 'Đen, M' }).click(); await expect(p.getByTestId('big-photo')).toBeVisible()
  await p.screenshot({ path: test.info().outputPath('kho.png') })

  // hàng một loại đang có mặt hàng kho: thêm biến thể thì loại đầu tiên giữ mặt hàng kho cũ
  await p.goto('/f/2003'); await p.getByTestId('sl-p-add').click(); await p.getByTestId('sl-p-name').fill('Hạt ' + u); await p.getByTestId('sl-p-price').fill('1000')
  await p.getByTestId('sl-p-save').click(); await say(p, 'Đã lưu sản phẩm')
  const get = async () => (await list()).find((x) => x.name === 'Hạt ' + u), one = await get(), was = one.skus[0]
  expect(was.item_id).toBeTruthy()
  await p.goto('/f/2003?id=' + one.id); await p.getByTestId('sl-edit').click(); if (await more.count()) await more.click()
  await p.getByLabel('Tên thuộc tính 1').fill('Quy cách'); await p.getByTestId('sl-gen-a').fill('1 kg, 25 kg'); await p.getByTestId('sl-gen').click()
  await p.getByTestId('sl-p-save').click(); await expect(p.locator('.m-sheet')).toHaveCount(0)
  const now = await get(); expect(now.attrs).toEqual(['Quy cách']); expect(now.skus).toHaveLength(2); expect([now.skus[0].id, now.skus[0].item_id]).toEqual([was.id, was.item_id])
  await expect(p.locator('.pd-ax')).toContainText('Quy cách')

  // điện thoại: hai cột, không kéo ngang
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto('/f/2003'); await expect(p.locator('.pg-c').first()).toBeVisible()
  await p.screenshot({ path: test.info().outputPath('dt1.png') })
  const wide = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth); expect(await wide()).toBeLessThanOrEqual(0)
  await p.goto('/f/2003?id=' + made.id); await expect(p.getByTestId('sl-detail')).toBeVisible(); expect(await wide()).toBeLessThanOrEqual(0)
  await p.screenshot({ path: test.info().outputPath('dt2.png'), fullPage: true })
  expect(errs).toEqual([])
})
