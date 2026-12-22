import { expect, test } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login, openCode, pickSuggestion, toast, USER_PW } from './helpers'

const period = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` })()

// Cuối kỳ: khóa công → tính lương nháp → khóa lương → nhân viên xem phiếu lương.
test.describe.serial('03 · Chốt kỳ', () => {
  test('bảng công tháng (1104) hiển thị ký hiệu', async ({ page }) => {
    await login(page, 'quanly', USER_PW)
    await openCode(page, '1104')
    const row = page.locator('.ant-table-row').filter({ hasText: 'Nguyễn Văn An' })
    await expect(row).toContainText('X')
    await page.screenshot({ path: 'e2e-shots/03-timesheet.png', fullPage: true })
  })

  test('khóa lương trước khi khóa công bị chặn; khóa công (1106)', async ({ page }) => {
    await login(page, 'ketoan', USER_PW)
    await openCode(page, '1603')
    await page.getByTestId('payroll-calc').click()
    await toast(page, /Đã tính \d+ dòng/)
    await page.getByTestId('payroll-lock').click()
    await page.locator('.ant-popconfirm:visible .ant-btn-primary').click()
    await expect(page.locator('.ant-message-notice-error').last()).toContainText('khóa kỳ công')

    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1106')
    await page.getByTestId(`lock-${period}`).click()
    await page.locator('.ant-popconfirm:visible .ant-btn-primary').click()
    await toast(page, /Đã khóa kỳ/)
  })

  test('kế toán tính lại & khóa bảng lương (1603)', async ({ page }) => {
    await login(page, 'ketoan', USER_PW)
    await openCode(page, '1603')
    await page.getByTestId('payroll-calc').click()
    await toast(page, /Đã tính/)
    const boc = page.locator('.ant-table-row').filter({ hasText: 'Hoàng Văn Bốc' })
    await expect(boc).toBeVisible()
    await page.screenshot({ path: 'e2e-shots/03-payroll.png', fullPage: true })
    await page.getByTestId('payroll-lock').click()
    await page.locator('.ant-popconfirm:visible .ant-btn-primary').click()
    await toast(page, /Đã khóa bảng lương/)
    // Tiền bốc xếp vào lương đã đánh dấu đã trả
    await openCode(page, '1403')
    await expect(page.locator('.ant-table-row').filter({ hasText: 'Vũ Văn Hàng' }).locator('td').last()).toHaveText('0')
  })

  test('nhân viên xem phiếu lương (1604)', async ({ page }) => {
    await login(page, 'nv.an', USER_PW)
    await openCode(page, '1604')
    await expect(page.getByTestId('payslip-net')).toBeVisible()
    // Phản hồi phiếu lương (chọn mẫu rồi sửa thêm)
    await page.getByTestId('payslip-feedback').click()
    await pickSuggestion(page, 'payslip-feedback-text', 'Thiếu phụ cấp')
    await page.getByTestId('payslip-feedback-text').fill('Thiếu phụ cấp ăn trưa tháng 12')
    await page.getByTestId('payslip-feedback-send').click()
    await toast(page, /Đã gửi phản hồi/)
    await expect(page.getByTestId('payslip-ack')).toContainText('Có phản hồi')

    // Kế toán trả lời
    await login(page, 'ketoan', USER_PW)
    await openCode(page, '1603')
    await page.getByTestId('ack-reply-NV0004').click()
    await pickSuggestion(page, 'ack-reply-text', 'Đã kiểm tra, số liệu đúng')
    await page.locator('.ant-modal:visible .ant-btn-primary').click()
    await toast(page, /Đã trả lời/)

    // Nhân viên xem trả lời và xác nhận
    await login(page, 'nv.an', USER_PW)
    await openCode(page, '1604')
    await expect(page.getByTestId('payslip-reply')).toContainText('Đã kiểm tra, số liệu đúng')
    await page.getByTestId('payslip-confirm').click()
    await toast(page, /Đã xác nhận/)
    await expect(page.getByTestId('payslip-ack')).toContainText('Đã xác nhận')
    await page.screenshot({ path: 'e2e-shots/03-payslip.png', fullPage: true })
  })
})
