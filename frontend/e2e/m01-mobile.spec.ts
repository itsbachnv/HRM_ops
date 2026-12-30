import { expect, test } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login, toast, USER_PW } from './helpers'

// Giao diện điện thoại (≤760px): tab bar, nút chấm công lớn, bottom sheet.
test.describe.serial('m01 · Mobile', () => {
  test('công nhân bốc xếp vào ca trên điện thoại', async ({ page }) => {
    await login(page, 'bx.boc', USER_PW)
    await expect(page.locator('.m-tabbar')).toBeVisible()
    await page.locator('.m-tabbar').getByText('Chấm công').click()
    // Đã được quản lý điểm danh "Có mặt" nhưng chưa có giờ vào → vẫn bấm vào ca được
    await page.getByTestId('check-in').click()
    await toast(page, /Đã vào ca lúc/)
    await expect(page.getByTestId('check-out')).toBeVisible()
    await page.screenshot({ path: 'e2e-shots/m01-attendance.png' })
  })

  test('xem lịch và hoàn thành việc trên điện thoại', async ({ page }) => {
    await login(page, 'bx.boc', USER_PW)
    await page.getByRole('navigation', { name: 'Mở nhanh' }).getByText('Lịch làm việc').click()
    await expect(page.locator('.mcal')).toBeVisible()
    await page.screenshot({ path: 'e2e-shots/m01-calendar.png' })
    await page.locator('.m-tabbar').getByText('Công việc').click()
    await page.getByTestId('task-row').filter({ hasText: 'Kiểm kê khu A' }).click()
    await page.getByTestId('task-done').click()
    await toast(page, /Đã cập nhật/)
    await page.screenshot({ path: 'e2e-shots/m01-task.png' })
  })

  test('menu “Thêm” chỉ hiện tính năng có quyền, mở bằng mã', async ({ page }) => {
    await login(page, 'bx.boc', USER_PW)
    await page.locator('.m-tabbar').getByText('Thêm').click()
    const heads = page.locator('.m-more .m-mod-h')
    await expect(heads.first()).toBeVisible()
    await expect(page.locator('.m-more .m-mod-h[aria-expanded="true"]')).toHaveCount(0) // mới mở thì thu gọn hết
    await expect(page.getByText('1102')).toHaveCount(0)
    await expect(page.getByTestId('mod-12')).toHaveCount(0)
    for (const h of await heads.all()) await h.click()
    await expect(page.getByText('1102')).toBeVisible()
    await expect(page.getByText('1201')).toHaveCount(0)
    await page.screenshot({ path: 'e2e-shots/m01-more.png' })
  })

  test('đang ở màn mở từ “Thêm”, bấm lại “Thêm” vẫn mở được menu', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    const more = page.locator('.m-tabbar').getByText('Thêm')
    const menu = page.locator('.m-more')
    for (const name of ['Hồ sơ nhân sự', 'Phòng ban', 'Chức vụ']) {
      await more.click()
      await expect(menu).toBeVisible()
      const mod = menu.getByTestId('mod-12')
      if (name === 'Hồ sơ nhân sự') await mod.click()
      await expect(mod).toHaveAttribute('aria-expanded', 'true') // từ lần hai: phân hệ đang dùng mở sẵn
      await menu.getByText(name, { exact: true }).click()
      await expect(menu).toBeHidden()
      await expect(page.locator('.m-app:not(.ghost) .m-top')).toContainText(name)
    }
  })

  test('tự đổi ô mở nhanh ở Trang chủ, tải lại vẫn giữ, về mặc định được', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    const tiles = page.getByRole('navigation', { name: 'Mở nhanh' }).locator('.tx')
    await expect(tiles).toHaveCount(8)
    const before = await tiles.allInnerTexts()
    await page.getByRole('button', { name: 'Tùy chỉnh' }).click()
    // Đủ 8 ô thì chưa thêm được
    const add = page.getByRole('button', { name: 'Thêm: Hồ sơ nhân sự', exact: true })
    await expect(add).toBeDisabled()
    await page.getByRole('button', { name: `Bỏ: ${before[0]}`, exact: true }).click()
    await add.click()
    await page.getByRole('button', { name: 'Đưa lên: Hồ sơ nhân sự', exact: true }).click()
    await page.screenshot({ path: 'e2e-shots/m01-quick.png' })
    await page.getByTestId('pick-save').click()
    await toast(page, /Đã lưu ô mở nhanh/)
    const want = [...before.slice(1, 7), 'Hồ sơ nhân sự', before[7]]
    await expect(tiles).toHaveText(want)
    await page.reload()
    await expect(tiles).toHaveText(want)
    await page.screenshot({ path: 'e2e-shots/m01-home.png' })
    await tiles.filter({ hasText: 'Hồ sơ nhân sự' }).click()
    await expect(page.locator('.m-app:not(.ghost) .m-top')).toContainText('Hồ sơ nhân sự')
    await page.goto('/')
    await page.getByRole('button', { name: 'Tùy chỉnh' }).click()
    await page.getByRole('button', { name: 'Về mặc định' }).click()
    await expect(tiles).toHaveText(before)
  })

  test('quản trị đổi thanh menu dưới ở 1005; ai thiếu quyền thì màn sau thay vào', async ({ page, browser }) => {
    const bar = (p: typeof page) => p.locator('.m-tabbar .adm-tab-bar-item-title')
    await login(page, ADMIN_USER, ADMIN_PW)
    await expect(bar(page)).toHaveText(['Trang chủ', 'Tin nhắn', 'Công việc', 'Chấm công', 'Xe hàng', 'Thêm'])
    await page.goto('/f/1005')
    await page.getByTestId('tabs-open').click()
    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    await btn('Bỏ: Việc của tôi').click()
    for (const n of ['Hồ sơ nhân sự', 'Lịch làm việc']) await btn(`Thêm: ${n}`).click()
    // Hồ sơ nhân sự lên trước Chấm công và Xe hàng
    for (let i = 0; i < 2; i++) await btn('Đưa lên: Hồ sơ nhân sự').click()
    await page.screenshot({ path: 'e2e-shots/m01-tabs.png' })
    await page.getByTestId('pick-save').click()
    await toast(page, /Đã lưu thanh menu/)
    await expect(bar(page)).toHaveText(['Trang chủ', 'Tin nhắn', 'Nhân sự', 'Chấm công', 'Xe hàng', 'Thêm'])
    await page.locator('.m-tabbar').getByText('Nhân sự').click()
    await expect(page.locator('.m-app:not(.ghost) .m-top')).toContainText('Hồ sơ nhân sự')

    const ctx = await browser.newContext({ ...test.info().project.use })
    const boc = await ctx.newPage()
    await login(boc, 'bx.boc', USER_PW)
    await expect(bar(boc)).toHaveText(['Trang chủ', 'Tin nhắn', 'Chấm công', 'Lịch', 'Thêm'])
    await boc.screenshot({ path: 'e2e-shots/m01-tabs-boc.png' })
    await ctx.close()

    // Sửa thẳng tham số cũng bị kiểm tra; không xóa được
    const api = async (method: string, data?: object) => page.evaluate(async ([m, d]) => {
      const t = await (await fetch('/api/auth/refresh', { method: 'POST' })).json()
      const r = await fetch('/api/crud/1005/MOBILE_TABS', { method: m as string, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t.access_token}` }, body: d ? JSON.stringify(d) : undefined })
      return r.status
    }, [method, data] as const)
    for (const value of ['', 'abc', '9999', '1205']) expect(await api('PUT', { value })).toBe(400)
    expect(await api('DELETE')).toBe(400)

    await page.goto('/f/1005')
    await page.getByTestId('tabs-open').click()
    await btn('Về mặc định').click()
    await expect(bar(page)).toHaveText(['Trang chủ', 'Tin nhắn', 'Công việc', 'Chấm công', 'Xe hàng', 'Thêm'])
  })
})
