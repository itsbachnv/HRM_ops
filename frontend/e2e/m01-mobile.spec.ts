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
    await page.locator('.m-tabbar').getByText('Lịch').click()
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
      await menu.getByText(name, { exact: true }).click()
      await expect(menu).toBeHidden()
      await expect(page.locator('.m-top')).toContainText(name)
    }
  })
})
