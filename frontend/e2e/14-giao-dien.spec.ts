import { expect, test } from '@playwright/test'
import { ADMIN_PW, login } from './helpers'

const bg = 'getComputedStyle(document.body).backgroundColor'

for (const mobile of [false, true]) {
  test.describe(mobile ? 'điện thoại' : 'máy tính', () => {
    test.use(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 860 } })

    test('đổi giao diện, tải lại vẫn giữ, in luôn sáng', async ({ page }) => {
      const html = page.locator('html')
      const open = () => mobile ? page.locator('.adm-tab-bar-item').filter({ hasText: 'Thêm' }).click() : page.getByTestId('user-menu').click()
      await login(page, 'admin', ADMIN_PW)
      await expect(html).toHaveAttribute('data-theme', 'light')

      await open()
      await page.getByTestId('look-dark').click()
      await expect(html).toHaveAttribute('data-theme', 'dark')
      await expect(html).toHaveAttribute('data-prefers-color-scheme', 'dark')
      await expect(page.getByTestId('look-dark')).toHaveAttribute('aria-pressed', 'true')
      const dark = await page.evaluate(bg)

      // Tải lại: đúng màu ngay từ script đầu trang, trước khi app chạy
      await page.route('**/assets/*.js', (r) => r.abort())
      await page.reload()
      await expect(html).toHaveAttribute('data-theme', 'dark')
      await expect(page.locator('meta[name=theme-color]')).toHaveAttribute('content', '#14223d')
      await page.unroute('**/assets/*.js')
      await page.reload()
      expect(await page.evaluate(bg)).toBe(dark)
      await page.emulateMedia({ media: 'print' })
      expect(await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--card').trim()")).toBe('#fff')
      await page.emulateMedia({ media: null })

      await open()
      await page.getByTestId('look-tet').click()
      await expect(html).toHaveAttribute('data-theme', 'tet')
      await expect(page.locator('.mai').first()).toBeAttached()

      // Theo máy: đổi theo cài đặt của máy ngay khi đang mở
      await page.getByTestId('look-auto').click()
      await page.emulateMedia({ colorScheme: 'dark' })
      await expect(html).toHaveAttribute('data-theme', 'dark')
      await page.emulateMedia({ colorScheme: 'light' })
      await expect(html).toHaveAttribute('data-theme', 'light')
    })
  })
}
