import { devices, expect, test, type Browser, type Page } from '@playwright/test'
import { login, USER_PW } from './helpers'

// Sửa ảnh trước khi gửi trong tin nhắn: cắt, xoay, vẽ, chữ, hoàn tác. Đo lại ảnh ở tin đã gửi, không chỉ nhìn khung sửa.
const room = async (browser: Browser, mobile: boolean) => {
  const p = await (await browser.newContext(mobile ? { ...devices['Pixel 7'], locale: 'vi-VN' } : { viewport: { width: 1280, height: 850 }, locale: 'vi-VN' })).newPage()
  await login(p, mobile ? 'nv.an' : 'ketoan', USER_PW); await p.goto('/f/2101')
  await p.getByTestId('chat-new').click(); await p.getByTestId('chat-pick').fill(mobile ? 'Lê Thị' : 'Hoàng Văn'); await p.locator('.ch-panel').getByTestId('chat-item').first().click()
  await expect(p.getByTestId('chat-input')).toBeVisible()
  return p
}
/** Ảnh thử 800×600: nửa trái đỏ, nửa phải xanh. */
const photo = async (p: Page, name = 'thu.png') => {
  const b = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d')!; g.fillStyle = '#d00000'; g.fillRect(0, 0, 400, 600); g.fillStyle = '#0000d0'; g.fillRect(400, 0, 400, 600); g.fillStyle = `rgb(${Math.random() * 255},0,0)`; g.fillRect(0, 0, 4, 4); return c.toDataURL('image/png').split(',')[1] })
  return { name, mimeType: 'image/png', buffer: Buffer.from(b, 'base64') }
}
const sent = (p: Page) => p.getByTestId('chat-msg').locator('.ch-imgs img')
/** Cỡ ảnh đã gửi và màu tại các điểm (tính theo phần của bề rộng, bề cao). */
const read = async (p: Page, n: number, at: [number, number][]) => {
  await expect(sent(p)).toHaveCount(n, { timeout: 15_000 })
  await expect.poll(() => sent(p).last().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  return sent(p).last().evaluate((i: HTMLImageElement, at) => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d')!; g.drawImage(i, 0, 0); return { w: c.width, h: c.height, c: at.map(([x, y]) => { const [r, , b] = g.getImageData(x * (c.width - 1), y * (c.height - 1), 1, 1).data, G = g.getImageData(x * (c.width - 1), y * (c.height - 1), 1, 1).data[1]; return r > 150 && G > 150 && b > 150 ? 'trắng' : r > 150 && G > 120 ? 'vàng' : r > b ? 'đỏ' : 'xanh' }) } }, at)
}

for (const mobile of [false, true])
  test(`sửa ảnh trước khi gửi @ ${mobile ? 'điện thoại' : 'máy tính'}`, async ({ browser }) => {
    const p = await room(browser, mobile), had = await sent(p).count(), file = p.getByTestId('chat-file')
    // Vào chế độ cắt thì khung ảnh co lại một nhịp: chờ đứng yên rồi mới lấy vị trí, không thì bấm trượt góc
    const box = async (id: string) => { let a = '', b = await p.getByTestId(id).boundingBox(); while (a !== JSON.stringify(b)) { a = JSON.stringify(b); await p.waitForTimeout(60); b = await p.getByTestId(id).boundingBox() } return b! }
    const pull = async (x: number, y: number, x2: number, y2: number) => { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move((x + x2) / 2, (y + y2) / 2, { steps: 4 }); await p.mouse.move(x2, y2, { steps: 4 }); await p.mouse.up() }

    await test.step('không sửa: gửi đúng ảnh gốc; đóng lại thì không gửi gì', async () => {
      await file.setInputFiles(await photo(p)); await p.getByRole('button', { name: 'Đóng', exact: true }).click(); await expect(p.getByTestId('img-editor')).toHaveCount(0)
      await file.setInputFiles(await photo(p)); await p.getByTestId('ie-send').click()
      expect(await read(p, had + 1, [[0.1, 0.5], [0.9, 0.5]])).toEqual({ w: 800, h: 600, c: ['đỏ', 'xanh'] })
    })
    await test.step('kéo góc để cắt, xoay', async () => {
      await file.setInputFiles(await photo(p)); await p.getByTestId('ie-crop-open').click()
      const c = await box('ie-crop'); await pull(c.x, c.y, c.x + c.width / 2 + 2, c.y + 1)
      await p.screenshot({ path: `e2e-shots/13-cat-${mobile ? 'm' : 'pc'}.png` })
      await p.getByTestId('ie-rotate').click(); await p.getByTestId('ie-done').click(); await p.getByTestId('ie-send').click()
      const r = await read(p, had + 2, [[0.5, 0.02], [0.5, 0.5], [0.5, 0.98]])
      expect(r.c).toEqual(['xanh', 'xanh', 'xanh']); expect(Math.abs(r.h - 397)).toBeLessThan(6); expect(Math.abs(r.w - 600)).toBeLessThan(6)
    })
    await test.step('vẽ, hoàn tác, thêm chữ, kéo chữ, sửa chữ; bỏ dở thì hỏi lại', async () => {
      await file.setInputFiles(await photo(p)); await p.getByTestId('ie-draw-open').click(); await p.getByRole('button', { name: 'Vàng' }).click(); await p.getByRole('button', { name: 'Nét đậm' }).click()
      const c = await box('ie-canvas'), X = (k: number) => c.x + c.width * k, Y = (k: number) => c.y + c.height * k
      await pull(X(0.1), Y(0.2), X(0.9), Y(0.2)); await pull(X(0.1), Y(0.8), X(0.9), Y(0.8)); await p.getByRole('button', { name: 'Hoàn tác' }).click(); await p.getByTestId('ie-done').click()
      await p.getByTestId('ie-text-open').click(); await p.getByTestId('ie-text').fill('■■'); await p.getByRole('button', { name: 'Trắng' }).click(); await p.screenshot({ path: `e2e-shots/13-chu-${mobile ? 'm' : 'pc'}.png` }); await p.getByTestId('ie-done').click()
      const c2 = await box('ie-canvas'); await pull(c2.x + c2.width * 0.47, c2.y + c2.height / 2, c2.x + c2.width * 0.47, c2.y + c2.height * 0.7)
      await p.screenshot({ path: `e2e-shots/13-ve-${mobile ? 'm' : 'pc'}.png` })
      await p.getByRole('button', { name: 'Đóng', exact: true }).click(); await p.getByRole('button', { name: 'Sửa tiếp' }).click()
      await p.getByTestId('ie-send').click()
      expect((await read(p, had + 3, [[0.5, 0.2], [0.2, 0.8], [0.47, 0.7], [0.2, 0.5]])).c).toEqual(['vàng', 'đỏ', 'trắng', 'đỏ'])
    })
    await test.step('nhiều ảnh: sửa một ảnh, bỏ một ảnh, gửi kèm tệp', async () => {
      await file.setInputFiles([await photo(p, 'a.png'), await photo(p, 'b.png'), await photo(p, 'c.png'), { name: 'ghi-chu.txt', mimeType: 'text/plain', buffer: Buffer.from('thử') }])
      await expect(p.getByTestId('ie-send')).toHaveText('Gửi 3 ảnh')
      await p.getByRole('button', { name: 'Ảnh 3', exact: true }).click(); await p.getByTestId('ie-crop-open').click(); await p.getByRole('button', { name: '1:1', exact: true }).click(); await p.getByTestId('ie-done').click()
      await p.getByRole('button', { name: 'Bỏ ảnh 1' }).click(); await expect(p.getByText('Ảnh 2/2')).toBeVisible(); await p.screenshot({ path: `e2e-shots/13-nhieu-${mobile ? 'm' : 'pc'}.png` })
      await p.getByTestId('ie-send').click(); const r = await read(p, had + 5, []); expect([r.w, r.h]).toEqual([600, 600])
      await expect(p.getByTestId('chat-msg').last()).toContainText('ghi-chu.txt')
    })
    await test.step('ảnh hỏng vẫn không kẹt màn sửa', async () => {
      await file.setInputFiles({ name: 'hong.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('khong phai anh') }); await expect(p.getByText('không mở được ảnh để sửa')).toBeVisible()
      await expect(p.getByTestId('ie-crop-open')).toBeDisabled(); await p.keyboard.press('Escape'); await expect(p.getByTestId('img-editor')).toHaveCount(0)
    })
  })
