import { expect, test, type Page } from '@playwright/test'
import { login, openCode, pick, pickSuggestion, toast, USER_PW } from './helpers'

// Nghiệp vụ hằng ngày, mỗi bước bằng đúng tài khoản/vai trò thực tế.
const today = new Date()
const dd = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`

async function tripRow(page: Page, text: string) {
  return page.locator('.ant-table-row').filter({ hasText: text }).first()
}

test.describe.serial('02 · Nghiệp vụ hằng ngày', () => {
  test('quản lý xếp ca tuần (1304) bằng “cọ” ca', async ({ page }) => {
    await login(page, 'quanly', USER_PW)
    await openCode(page, '1304')
    await expect(page.locator('.ant-table-row').first()).toBeVisible()
    const rows = page.locator('.ant-table-row')
    const n = await rows.count()
    expect(n).toBeGreaterThanOrEqual(5) // Kho vận + Đội bốc xếp (phòng con)
    await page.getByTestId('brush-HC').click()
    for (let i = 0; i < n; i++) {
      const cells = rows.nth(i).locator('[data-testid^="cell-"]')
      for (let d = 0; d < 6; d++) await cells.nth(d).click() // T2–T7 ca hành chính, CN nghỉ
    }
    await page.getByTestId('schedule-save').click()
    await toast(page, /Đã lưu \d+ ô/)
    await expect(rows.first().locator('[data-testid^="cell-"]').first()).toContainText('HC')
    await page.screenshot({ path: 'e2e-shots/02-schedule.png', fullPage: true })
  })

  test('quản lý giao việc (1302) cho nhân viên', async ({ page }) => {
    await login(page, 'quanly', USER_PW)
    await openCode(page, '1302')
    await page.getByTestId('task-add').click()
    await page.getByTestId('task-title').fill('Kiểm kê khu A cuối năm')
    await pick(page, page.getByTestId('task-assignees'), 'Nguyễn Văn An')
    await pick(page, page.getByTestId('task-assignees'), 'Hoàng Văn Bốc')
    await page.keyboard.press('Escape')
    await page.getByTestId('task-save').click()
    await toast(page, /Đã giao việc CV-/)
    await page.getByTestId('task-add').click()
    await page.getByTestId('task-title').fill('Sắp xếp lại pallet kệ B')
    await pick(page, page.getByTestId('task-assignees'), 'Nguyễn Văn An')
    await page.keyboard.press('Escape')
    await page.getByTestId('task-save').click()
    await toast(page, /Đã giao việc/)
    await expect(page.locator('.ant-table-row')).toHaveCount(2)
  })

  test('nhân viên vào ca (1101) có GPS trong vùng, cập nhật việc + checklist (1303)', async ({ page, context }) => {
    // Đứng tại Kho Long Biên (khai báo ở 1107, bán kính 300 m)
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 21.0372, longitude: 105.8903, accuracy: 20 })
    await login(page, 'nv.an', USER_PW)
    await openCode(page, '1101')
    // Quỹ phép năm: vào làm 01/06 → 7/12 × 12 = 7 ngày
    await expect(page.getByTestId('leave-balance')).toContainText('7')
    await expect(page.getByTestId('check-in').or(page.getByTestId('check-out'))).toBeVisible()
    if (await page.getByTestId('check-in').isVisible()) {
      await page.getByTestId('check-in').click()
      await toast(page, /Đã vào ca lúc/)
    }
    await expect(page.getByTestId('check-out')).toBeVisible()
    await openCode(page, '1303')
    await page.getByTestId('task-row').filter({ hasText: 'Kiểm kê khu A' }).click()
    await expect(page.getByTestId('task-done')).toBeVisible()
    if (await page.getByTestId('task-start').isVisible()) {
      await page.getByTestId('task-start').click()
      await toast(page, /Đã cập nhật/)
    }
    // Gợi ý mẫu bình luận
    await pickSuggestion(page, 'task-comment', 'Đã nhận việc')
    await expect(page.getByTestId('task-comment')).toHaveValue('Đã nhận việc')
    await page.getByTestId('task-comment').fill('Đã kiểm xong 60% khu A')
    await page.getByTestId('task-comment-send').click()
    await expect(page.getByTestId('task-comment')).toHaveValue('') // gửi xong ô nhập mới trống, tránh khớp nhầm chữ trong ô
    await expect(page.getByText('Đã kiểm xong 60% khu A')).toBeVisible()
    // Checklist
    const cl = page.getByTestId('task-checklist')
    for (const c of ['Đếm khu A1', 'Đếm khu A2']) {
      if (await cl.getByText(c).count()) continue
      await page.getByTestId('check-new').fill(c)
      await page.getByTestId('check-add').click()
      await expect(page.getByTestId('task-checklist')).toContainText(c)
    }
    await expect(cl).toContainText(/[01]\/2/) // chờ thanh tiến độ vẽ xong rồi mới đọc
    if (await cl.getByText('0/2').count()) await cl.locator('.ant-checkbox-input').first().click()
    await expect(cl).toContainText(/1\/2/)
  })

  test('quản lý điểm danh tổ (1101) cho người chưa chấm', async ({ page }) => {
    await login(page, 'quanly', USER_PW)
    await openCode(page, '1101')
    await page.getByRole('button', { name: 'Có mặt cho người chưa chấm' }).click()
    // Một người bốc xếp nghỉ phép
    const row = page.locator('.ant-table-row').filter({ hasText: 'Vũ Văn Hàng' })
    await row.getByText('Vắng', { exact: true }).click()
    await row.getByText('Phép', { exact: true }).click()
    await page.getByTestId('att-save').click()
    await toast(page, /Đã lưu \d+ người/)
    await expect(row).toContainText('Quản lý')
    // Nhân viên tự chấm có GPS trong vùng
    await expect(page.locator('.ant-table-row').filter({ hasText: 'Nguyễn Văn An' })).toContainText('Kho Long Biên')
    // Gợi ý ghi chú điểm danh (mẫu)
    const r2 = page.locator('.ant-table-row').filter({ hasText: 'Đỗ Văn Xếp' })
    await r2.locator('input').last().click()
    await page.locator('.sg-pop:visible .ant-select-item-option').filter({ hasText: 'Đi muộn' }).click()
    await page.getByTestId('att-save').click()
    await toast(page, /Đã lưu 1 người/)
    await page.screenshot({ path: 'e2e-shots/02-daily.png', fullPage: true })
  })

  test('nhân viên xin điều chỉnh công hôm qua (1102), quản lý duyệt (1103)', async ({ page }) => {
    await login(page, 'nv.an', USER_PW)
    await openCode(page, '1102')
    await page.getByTestId('adj-add').click()
    // Chọn "Phép" thì thấy quỹ phép còn lại; đổi lại "Có mặt"
    const st = page.locator('.ant-form-item').filter({ hasText: 'Trạng thái đề nghị' }).locator('.ant-select')
    await pick(page, st, 'Phép')
    await expect(page.getByTestId('adj-leave-balance')).toContainText('còn 7')
    await pick(page, st, 'Có mặt')
    await pickSuggestion(page, 'adj-reason', 'Quên chấm công vào ca')
    await page.getByTestId('adj-reason').fill('Quên chấm công, có mặt cả ngày')
    await page.getByTestId('adj-submit').click()
    await toast(page, /Đã gửi yêu cầu BC-/)
    await expect(page.locator('.ant-table-row')).toHaveCount(1)

    await login(page, 'quanly', USER_PW)
    await expect(page.locator('.nav-h').filter({ hasText: 'Chấm công' }).locator('.n')).toHaveText('1') // badge chờ duyệt
    await openCode(page, '1103')
    await page.locator('.ant-table-row').filter({ hasText: 'Nguyễn Văn An' }).getByRole('button', { name: 'Duyệt' }).click()
    await toast(page, /Đã duyệt/)
    await page.getByText('Đã xử lý').click()
    await expect(page.locator('.ant-table-row').first()).toContainText('Đã duyệt')
  })

  test('điều phối ghi chuyến bốc xếp (1401) — tự tra giá, chia tiền', async ({ page }) => {
    await login(page, 'dieuphoi', USER_PW)
    await openCode(page, '1401')
    // Chuyến 1: thép 12,5 tấn nhập, 3 người, trả vào lương
    await page.getByTestId('trip-add').click()
    await page.getByPlaceholder('29C-123.45').fill('29C-456.78')
    await pick(page, page.getByTestId('trip-cargo'), 'Thép')
    await page.getByTestId('trip-qty').fill('12.5')
    for (const n of ['Hoàng Văn Bốc', 'Đỗ Văn Xếp', 'Vũ Văn Hàng']) await pick(page, page.getByTestId('trip-workers'), n)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('trip-amount')).toHaveText(/312\.500/)
    await page.getByTestId('trip-confirm').click()
    await toast(page, /Đã xác nhận chuyến/)
    // Chuyến 2: xi măng 8 tấn, 2 người, trả tiền mặt
    await page.getByTestId('trip-add').click()
    await page.getByPlaceholder('29C-123.45').fill('51D-111.22')
    await pick(page, page.getByTestId('trip-cargo'), 'Xi măng')
    await page.getByTestId('trip-qty').fill('8')
    for (const n of ['Hoàng Văn Bốc', 'Đỗ Văn Xếp']) await pick(page, page.getByTestId('trip-workers'), n)
    await page.keyboard.press('Escape')
    await page.getByText('Tiền mặt', { exact: true }).click()
    await expect(page.getByTestId('trip-amount')).toHaveText(/240\.000/)
    await page.getByTestId('trip-confirm').click()
    await toast(page, /Đã xác nhận chuyến/)
    await expect(page.locator('.ant-table-row')).toHaveCount(2)
    await expect(await tripRow(page, '29C-456.78')).toContainText('312.500')
    await page.screenshot({ path: 'e2e-shots/02-trips.png', fullPage: true })
  })

  test('kế toán chi tiền mặt bốc xếp (1404)', async ({ page }) => {
    await login(page, 'ketoan', USER_PW)
    await openCode(page, '1404')
    const card = page.locator('.card').filter({ hasText: 'Hoàng Văn Bốc' }).first()
    await card.locator('.ant-checkbox-wrapper').first().click()
    await card.getByRole('button', { name: /^Chi/ }).click()
    await expect(page.locator('.ant-modal')).toContainText('120.000 đ')
    await page.getByTestId('pay-ok').click()
    await toast(page, /Đã lập phiếu chi PC-/)
    await openCode(page, '1403')
    await expect(page.locator('.ant-table-row').filter({ hasText: 'Hoàng Văn Bốc' })).toContainText('120.000')
  })

  test('điều phối tải phiếu cân (1501), soát & xác nhận (1502), tạo chuyến từ phiếu', async ({ page }) => {
    await login(page, 'dieuphoi', USER_PW)
    await openCode(page, '1501')
    // Mất mạng lúc gửi: ảnh vẫn giữ trên máy, bấm gửi lại là được
    const cut = (r: any) => (r.request().method() === 'POST' ? r.abort() : r.fallback())
    await page.route('**/api/vehicle/uploads', cut)
    await page.locator('input[type=file]').first().setInputFiles('e2e/fixtures/phieu-can.jpg')
    await expect(page.getByTestId('vt-unsent')).toContainText('1 ảnh chưa gửi được')
    await page.unroute('**/api/vehicle/uploads', cut)
    await page.getByRole('button', { name: 'Gửi lại' }).click()
    await toast(page, /Đã lưu 1 ảnh/)
    await expect(page.getByTestId('vt-unsent')).toBeHidden()
    // AI tắt: ảnh để chờ, có phiếu để nhập tay
    await expect(page.locator('.ant-table-row').first()).toContainText('Chưa bóc tách', { timeout: 20_000 })
    await expect(page.getByTestId('vt-waiting')).toContainText('1 ảnh đã lưu')
    await openCode(page, '1505') // cuối ngày: phiếu chưa có số liệu vẫn hiện để khỏi sót
    await expect(page.getByTestId('vt-daily-waiting')).toContainText('1 phiếu mới có ảnh')
    await openCode(page, '1501')
    await page.locator('.ant-table-row').first().getByRole('button', { name: 'Mở phiếu' }).click()
    await expect(page).toHaveURL(/1502\?id=/)
    await expect(page.getByTestId('vt-wait')).toContainText('chưa bóc tách')
    const fill = async (f: string, v: string) => { const el = page.getByTestId(`vt-${f}`); await el.fill(v); if (f === 'weigh_time') await el.press('Enter') }
    await fill('ticket_no', 'PC-261222-001')
    await fill('weigh_time', `${dd(today)} 08:30`)
    await fill('vehicle_plate', '29c 12345')
    await fill('driver_name', 'Nguyễn Văn Tài')
    await fill('customer', 'Công ty Thép Demo')
    await fill('goods_name', 'Thép cuộn')
    await fill('gross_kg', '32000')
    await fill('tare_kg', '12000')
    await fill('net_kg', '20000')
    await fill('unit_price', '150000')
    await fill('amount', '3000000')
    await page.getByTestId('vt-save').click()
    await toast(page, /Đã lưu/)
    await expect(page.getByTestId('vt-wait')).toBeHidden() // đã nhập tay thì thôi chờ
    await expect(page.getByTestId('vt-vehicle_plate')).toHaveValue('29C-123.45') // chuẩn hóa biển số
    await page.screenshot({ path: 'e2e-shots/02-review.png', fullPage: true })
    await page.getByTestId('vt-confirm').click()
    await page.getByRole('button', { name: 'Tạo chuyến' }).click()
    await expect(page.getByText('Đã điền sẵn từ phiếu cân')).toBeVisible()
    await pick(page, page.getByTestId('trip-cargo'), 'Thép')
    for (const n of ['Hoàng Văn Bốc', 'Đỗ Văn Xếp']) await pick(page, page.getByTestId('trip-workers'), n)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('trip-amount')).toHaveText(/500\.000/) // 20 tấn × 25.000
    await page.getByTestId('trip-confirm').click()
    await toast(page, /Đã xác nhận chuyến|Đã tạo chuyến/)
    await openCode(page, '1504')
    await expect(page.locator('.stat').first()).toContainText('1')
  })

  test('phân quyền: nhân viên không thấy & không mở được 1002', async ({ page }) => {
    await login(page, 'nv.an', USER_PW)
    await page.keyboard.press('Control+k')
    await page.getByTestId('feature-search-input').fill('1002')
    await expect(page.getByText('Không tìm thấy tính năng')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.goto('/f/1002')
    await expect(page.locator('.ant-result-title')).toHaveText('Không có quyền')
    // Không thấy lương người khác: phiếu lương chỉ của mình
    await page.goto('/f/1201')
    await expect(page.locator('.ant-result-title')).toHaveText('Không có quyền')
  })
})
