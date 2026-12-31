import { devices, expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Bấm quay lại: đang mở form thì đóng form, không mở gì thì về màn trước đúng một nấc, không văng khỏi app.
const at = (p: Page, u: string | RegExp) => expect(p).toHaveURL(typeof u === 'string' ? new RegExp(u.replace(/[/?]/g, '\\$&') + '$') : u)
const open = async (p: Page, code: string, mobile: boolean) => {
  if (!mobile) { await p.keyboard.press('Control+k'); await p.locator('.ant-modal input').fill(code); await p.keyboard.press('Enter') } else {
    await p.locator('.m-tabbar .adm-tab-bar-item').last().click()
    await p.getByTestId('mod-' + code.slice(0, 2)).click()
    await p.locator('.m-more .m-row').filter({ has: p.locator('.m-code', { hasText: code }) }).click()
  }
  await at(p, '/f/' + code)
}

for (const mobile of [true, false]) test(`quay lại trên ${mobile ? 'điện thoại' : 'máy tính'}`, async ({ browser }) => {
  const p = await (await browser.newContext({ ...(mobile ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }), locale: 'vi-VN' })).newPage()
  await login(p, ADMIN_USER, ADMIN_PW)
  await open(p, '1718', mobile)
  // Đang nhập dở: quay lại là đóng form, vẫn ở màn này
  const name = 'Lùi ' + Date.now().toString(36)
  await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
  await expect(p.getByTestId('wh-item-name')).toBeVisible()
  await p.goBack()
  await expect(p.getByTestId('wh-item-name')).toHaveCount(0)
  await at(p, '/f/1718')
  // Mở chi tiết rồi đóng bằng nút trong trang: không để lại nấc trùng
  await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
  await p.getByTestId('wh-item-name').fill(name); await p.getByTestId('wh-item-save').click()
  await expect(p.getByTestId('wh-item-name')).toHaveCount(0)
  await p.getByText(name).first().click(); await at(p, /1718\?id=\d+$/)
  await p.locator('.pd-back').click(); await at(p, '/f/1718')
  await p.getByText(name).first().click(); await at(p, /1718\?id=\d+$/)
  await p.goBack(); await at(p, '/f/1718')
  await p.goBack(); await at(p, /:\d+\/$/)
  // Màn vẫn bấm được
  await open(p, '1717', mobile)
  await expect(p.locator('.ghost, .sliding')).toHaveCount(0)
})

test('mở thẳng từ thông báo: quay lại thì về Trang chủ, không văng khỏi app', async ({ browser }) => {
  const c = await browser.newContext({ ...devices['Pixel 7'], locale: 'vi-VN' })
  const p = await c.newPage()
  await login(p, ADMIN_USER, ADMIN_PW)
  const q = await c.newPage()
  await q.goto('/f/1718?id=999999')
  await expect(q.locator('.m-tabbar')).toBeVisible()
  await q.goBack(); await at(q, '/f/1718')
  await q.goBack(); await at(q, /:\d+\/$/)
})
