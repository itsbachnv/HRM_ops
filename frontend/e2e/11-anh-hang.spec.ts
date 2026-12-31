import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Ảnh mặt hàng kho (1718) và sản phẩm (2003): thêm, dùng chung hai bên, giữ khi sửa chỗ khác, bỏ ảnh, tệp hỏng.
const u = 'P' + Date.now().toString(36).slice(-5).toUpperCase()
const say = (p: Page, t: string) => expect(p.locator('.ant-message').getByText(t).last()).toBeVisible()
const photo = async (p: Page, color: string) => { // ảnh thật 2400 × 1600, lớn hơn cỡ lưu
  const b64 = await p.evaluate((c) => { const k = document.createElement('canvas'); k.width = 2400; k.height = 1600; const g = k.getContext('2d')!; g.fillStyle = c; g.fillRect(0, 0, 2400, 1600); return k.toDataURL('image/png').split(',')[1] }, color)
  return { name: 'anh.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }
}
const width = (p: Page, sel: string) => expect.poll(() => p.locator(sel).last().evaluate((e) => (e as HTMLImageElement).naturalWidth))

test('ảnh mặt hàng và sản phẩm', async ({ page: p }) => {
  test.setTimeout(90_000)
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1718')
  const find = async (t: string) => { await p.getByPlaceholder('Tìm mã, tên, mã vạch').fill(t) }
  const row = p.locator('.pg-c').filter({ hasText: 'Hàng ' + u }), img = row.locator('.pg-i img'), back = () => p.locator('.pd-back').click()
  await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
  await p.getByTestId('photo-file').setInputFiles({ name: 'hong.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('khong phai anh') })
  await say(p, 'Không đọc được ảnh này')
  await p.getByTestId('wh-item-code').fill('A' + u); await p.getByTestId('wh-item-name').fill('Hàng ' + u)
  const box = p.getByTestId('img-editor'), use = async () => { await p.getByTestId('ie-send').click(); await expect(box).toHaveCount(0) }
  await p.getByTestId('photo-file').setInputFiles(await photo(p, '#c33'))
  // Esc chỉ đóng khung ảnh, biểu mẫu và phần đã gõ còn nguyên
  await expect(p.getByTestId('ie-canvas')).toBeVisible(); await p.keyboard.press('Escape'); await expect(box).toHaveCount(0)
  await expect(p.getByTestId('wh-item-name')).toHaveValue('Hàng ' + u); await expect(p.getByTestId('photo-img')).toHaveCount(0)
  // Chọn lại, cắt vuông, thêm chữ (gõ được dù đang nằm trên biểu mẫu)
  await p.getByTestId('photo-file').setInputFiles(await photo(p, '#c33'))
  await p.getByTestId('ie-crop-open').click(); await p.getByRole('button', { name: '1:1', exact: true }).click(); await p.getByTestId('ie-done').click()
  await p.getByTestId('ie-text-open').click(); await p.keyboard.type('Mới về'); await expect(p.getByTestId('ie-text')).toHaveValue('Mới về'); await p.getByTestId('ie-done').click()
  await p.screenshot({ path: `e2e-shots/11-sua-anh-hang.png` }); await use()
  const size = () => p.locator('.ph-in img').last().evaluate((e) => [(e as HTMLImageElement).naturalWidth, (e as HTMLImageElement).naturalHeight])
  await expect.poll(size).toEqual([1000, 1000]) // đã cắt vuông và thu nhỏ
  // Sửa tiếp ảnh đang có: xoay, cắt dọc
  await p.getByTestId('photo-edit').click(); await p.getByTestId('ie-crop-open').click(); await p.getByRole('button', { name: '3:4', exact: true }).click(); await p.getByTestId('ie-done').click(); await use()
  await expect.poll(size).toEqual([750, 1000])
  await p.getByTestId('wh-item-save').click(); await say(p, 'Đã lưu mặt hàng')
  await find(u); await width(p, '.pg-i img').toBe(750)

  // sửa ghi chú: ảnh còn nguyên
  await row.click(); await expect(p.getByTestId('big-photo')).toBeVisible(); await p.getByTestId('wh-edit').click(); await p.locator('.m-sheet textarea').first().fill('đổi ghi chú'); await p.getByTestId('wh-item-save').click()
  await expect(p.locator('.m-sheet')).toHaveCount(0); await expect(p.getByText('đổi ghi chú')).toBeVisible(); await back(); await expect(img).toBeVisible()

  // đưa sang bán hàng: dùng chung ảnh, rồi đặt ảnh riêng, bỏ ảnh riêng thì về ảnh chung
  const made = await p.evaluate(async (u) => {
    const h = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at') }, get = async (r: Response) => { const j = await r.json(); return { ok: r.ok, d: j.data ?? j } }
    const it = (await get(await fetch('/api/wh/items', { headers: h }))).d.find((x: any) => x.code === 'A' + u)
    return { ok: (await get(await fetch('/api/sales/products/from-items', { method: 'POST', headers: h, body: JSON.stringify({ ids: [it.id] }) }))).ok, bad: (await fetch('/api/wh/items/' + it.id, { method: 'PUT', headers: h, body: JSON.stringify({ ...it, category: '', barcode: '', note: '', code_source: '', photo_id: 99999999 }) })).status }
  }, u)
  expect(made).toEqual({ ok: true, bad: 400 }) // mã ảnh không phải của mình thì không nhận
  await p.goto('/f/2003'); await find(u); await expect(img).toBeVisible()
  const shared = (await img.getAttribute('src'))!.split('?')[0]
  await row.click(); await p.getByTestId('sl-edit').click(); await expect(p.getByText('Đang dùng chung ảnh')).toBeVisible()
  await p.getByTestId('photo-file').setInputFiles(await photo(p, '#36c')); await use(); await expect(p.getByRole('button', { name: 'Bỏ ảnh' })).toBeVisible()
  await p.getByTestId('sl-p-save').click(); await say(p, 'Đã lưu sản phẩm')
  await expect(p.locator('.m-sheet')).toHaveCount(0); await back(); await expect(img).not.toHaveAttribute('src', new RegExp(shared + '\\?'))
  await row.click(); await p.getByTestId('sl-edit').click(); await p.getByRole('button', { name: 'Bỏ ảnh' }).click(); await p.getByTestId('sl-p-save').click()
  await expect(p.locator('.m-sheet')).toHaveCount(0); await back(); await expect(img).toHaveAttribute('src', new RegExp(shared + '\\?'))

  await p.goto('/f/1718'); await find(u); await row.click(); await p.getByTestId('wh-edit').click(); await p.getByRole('button', { name: 'Bỏ ảnh' }).click(); await p.getByTestId('wh-item-save').click()
  await expect(p.locator('.m-sheet')).toHaveCount(0); await back(); await expect(row).toBeVisible(); await expect(img).toHaveCount(0)
})
