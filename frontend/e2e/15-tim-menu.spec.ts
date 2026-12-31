import { devices, expect, test } from '@playwright/test'
import { ADMIN_PW, login } from './helpers'

for (const mobile of [false, true]) {
  test(`tìm menu: chạm là gõ được ngay @ ${mobile ? 'điện thoại' : 'máy tính'}`, async ({ browser, baseURL }) => {
    const page = await (await browser.newContext({ ...(mobile ? devices['Pixel 7'] : {}), locale: 'vi-VN', baseURL })).newPage()
    await login(page, 'admin', ADMIN_PW)
    const btn = page.locator(mobile ? '[aria-label="Tìm tính năng"]' : '[data-testid=open-search]'), input = page.getByTestId('feature-search-input')
    for (let i = 0; i < 2; i++) {
      // iPhone chỉ mở bàn phím nếu có ô nhập được trỏ vào ngay trong cú chạm, nên phải kiểm trước khi nhường lượt
      expect(await btn.evaluate((b: HTMLElement) => { b.click(); return document.activeElement?.tagName })).toBe('INPUT')
      await page.keyboard.type('1303')
      await expect(input).toBeFocused()
      await expect(input).toHaveValue('1303')
      await expect(page.locator('body > input')).toHaveCount(0) // ô tạm đã dọn
      if (!i) { await page.getByTestId('sheet-x').click(); await expect(input).toBeHidden() }
    }
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/f\/1303/)
  })
}
