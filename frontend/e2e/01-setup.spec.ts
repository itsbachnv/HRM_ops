import { expect, test } from '@playwright/test'
import { ADMIN_CFG_PW, ADMIN_PW, ADMIN_USER, crudAdd, ddmm, fillCrud, fld, login, openCode, pick, pickSuggestion, toast, USER_PW } from './helpers'

// Dựng dữ liệu nền bằng giao diện như người dùng thật: phòng ban, chức vụ, nhân viên, tài khoản, bảng giá.
test.describe.serial('01 · Dựng dữ liệu bằng giao diện (admin)', () => {
  test('admin đăng nhập bằng tài khoản trong config (.env), đổi mật khẩu nếu config yêu cầu', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW, { firstPassword: ADMIN_CFG_PW })
    await expect(page.locator('.side')).toContainText('HRM-Ops')
    await page.screenshot({ path: 'e2e-shots/01-home.png', fullPage: true })
  })

  test('tạo phòng ban (1203)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1203')
    await crudAdd(page, { code: 'KHO', name: 'Kho vận' })
    await crudAdd(page, { code: 'VP', name: 'Văn phòng' })
    await crudAdd(page, { code: 'BX', name: 'Đội bốc xếp', parent_id: { pick: 'Kho vận' } })
    await expect(page.locator('.ant-table-row')).toHaveCount(3)
  })

  test('tạo chức vụ (1204)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1204')
    // Mã gõ tay vẫn được giữ; bỏ trống thì tự sinh CV01, CV02…
    for (const [code, name] of [['TK', 'Thủ kho'], ['', 'Kế toán'], ['', 'Điều phối'], ['BX', 'Công nhân bốc xếp'], ['', 'Nhân viên kho']]) {
      await crudAdd(page, { code, name })
    }
    const row = (name: string) => page.locator('.ant-table-row').filter({ hasText: name })
    await expect(page.locator('.ant-table-row')).toHaveCount(5)
    await expect(row('Thủ kho')).toContainText('TK')
    await expect(row('Kế toán')).toContainText('CV01')
    await expect(row('Điều phối')).toContainText('CV02')
    await expect(row('Nhân viên kho')).toContainText('CV03')
    // Xóa trắng ô mã khi sửa thì giữ mã cũ
    await row('Kế toán').click()
    await expect(page.getByTestId('crud-form')).toBeVisible()
    await expect(page.getByTestId('fld-code')).toHaveValue('CV01')
    await fillCrud(page, { code: '' })
    await page.getByTestId('crud-save').click()
    await toast(page, /Đã lưu/)
    await expect(row('Kế toán')).toContainText('CV01')
  })

  let tempPw = ''
  test('tạo nhân viên (1201) — có thông tin nhạy cảm và nhân viên bốc xếp', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1201')
    const emps: [string, string, string, string, string, number, number][] = [
      ['Trần Văn Quản', 'Kho vận', 'Thủ kho', 'Chính thức', 'Theo tháng', 12000000, 6000000],
      ['Lê Thị Kế', 'Văn phòng', 'Kế toán', 'Chính thức', 'Theo tháng', 10000000, 5000000],
      ['Phạm Văn Điều', 'Kho vận', 'Điều phối', 'Chính thức', 'Theo tháng', 9000000, 5000000],
      ['Nguyễn Văn An', 'Kho vận', 'Nhân viên kho', 'Chính thức', 'Theo tháng', 8000000, 5000000],
      ['Hoàng Văn Bốc', 'Đội bốc xếp', 'Công nhân bốc xếp', 'Bốc xếp', 'Theo ngày', 300000, 0],
      ['Đỗ Văn Xếp', 'Đội bốc xếp', 'Công nhân bốc xếp', 'Bốc xếp', 'Theo ngày', 300000, 0],
      ['Vũ Văn Hàng', 'Đội bốc xếp', 'Công nhân bốc xếp', 'Bốc xếp', 'Theo ngày', 280000, 0],
    ]
    let i = 0
    for (const [name, dept, pos, type, sal, base, ins] of emps) {
      i++
      await crudAdd(page, {
        full_name: name, gender: { pick: name.includes('Thị') ? 'Nữ' : 'Nam' }, phone: `09${String(10000000 + i * 1111111).slice(0, 8)}`,
        dept_id: { pick: dept }, position_id: { pick: pos }, emp_type: { pick: type }, salary_type: { pick: sal },
        join_date: { date: '01/06/2026' }, id_number: `0790${String(i).padStart(8, '0')}`, base_salary: base, insurance_salary: ins,
      })
      // Tài khoản tự tạo cùng hồ sơ, tên đăng nhập viết tắt từ họ tên
      const acc = page.locator('.ant-modal').filter({ hasText: 'Đã tạo tài khoản' })
      await expect(acc).toContainText(['quantv', 'kelt', 'dieupv', 'annv', 'bochv', 'xepdv', 'hangvv'][i - 1])
      tempPw = (await acc.getByTestId('acc-password').textContent()) ?? ''
      await acc.getByTestId('acc-close').click()
      await expect(acc).toBeHidden()
    }
    await expect(page.locator('.ant-table-row')).toHaveCount(7)
    // Mã NV tự sinh
    await expect(page.locator('.ant-table-row').first()).toContainText(/NV000\d/)
    // Tìm không dấu
    await page.getByTestId('flt-full_name').fill('nguyen van an')
    await page.getByTestId('crud-filter').click()
    await expect(page.locator('.ant-table-row')).toHaveCount(1)
    await page.screenshot({ path: 'e2e-shots/01-employees.png', fullPage: true })
  })

  test('nhân viên mới đăng nhập bằng mật khẩu tạm, bị bắt đổi, chỉ có quyền nhân viên', async ({ page }) => {
    await login(page, 'hangvv', USER_PW, { firstPassword: tempPw })
    await expect(page.locator('.side')).toBeVisible()
    await page.goto('/f/1201')
    await expect(page.getByText('Không có quyền').first()).toBeVisible()
  })

  test('gán trưởng phòng (1203)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1203')
    for (const [dept, mgr] of [['Kho vận', 'Trần Văn Quản'], ['Văn phòng', 'Lê Thị Kế']]) {
      await page.locator('.ant-table-row').filter({ hasText: dept }).first().click()
      await expect(page.getByTestId('crud-form')).toBeVisible()
      await pick(page, fld(page, 'manager_id'), mgr)
      await page.getByTestId('crud-save').click()
      await toast(page, /Đã lưu/)
      await expect(page.getByTestId('crud-form')).toBeHidden()
    }
    await expect(page.locator('.ant-table-row').filter({ hasText: 'Kho vận' }).first()).toContainText('Trần Văn Quản')
  })

  test('gán vai trò, đổi tên đăng nhập cho tài khoản tự tạo (1001)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1001')
    const users: [string, string, string][] = [
      ['quanly', 'Trần Văn Quản', 'Quản lý / tổ trưởng'],
      ['ketoan', 'Lê Thị Kế', 'Kế toán'],
      ['dieuphoi', 'Phạm Văn Điều', 'Điều phối / thủ kho'],
      ['nv.an', 'Nguyễn Văn An', 'Nhân viên'],
      ['bx.boc', 'Hoàng Văn Bốc', 'Nhân viên'],
    ]
    for (const [u, emp, role] of users) {
      await page.locator('.ant-table-row').filter({ hasText: emp }).first().click()
      await expect(page.getByTestId('crud-form')).toBeVisible()
      await expect(page.getByTestId('fld-username')).toHaveValue(/^(quantv|kelt|dieupv|annv|bochv)$/)
      await fillCrud(page, { username: u, password: USER_PW, ...(role === 'Nhân viên' ? {} : { role_codes: { picks: [role] } }), must_change_pw: false })
      await page.getByTestId('crud-save').click()
      await expect(page.getByTestId('crud-form')).toBeHidden()
    }
    await expect(page.locator('.ant-table-row')).toHaveCount(8)
  })

  test('bảng giá bốc xếp (1402)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1402')
    const rates: [string, string, string, number][] = [
      ['Thép', 'Nhập', 'Tấn', 25000], ['Thép', 'Xuất', 'Tấn', 28000], ['Xi măng', 'Nhập', 'Tấn', 30000],
      ['Gạo', 'Nhập', 'Tấn', 22000], ['Pallet', 'Xuất', 'Kiện', 5000],
    ]
    for (const [c, d, u, price] of rates) {
      await crudAdd(page, { cargo_type_id: { pick: c }, direction: { pick: d }, unit: { pick: u }, unit_price: price, effective_from: { date: '01/01/2026' } })
    }
    await expect(page.locator('.ant-table-row')).toHaveCount(5)
    // Không cho chồng khoảng hiệu lực
    await page.getByTestId('crud-add').click()
    await fillCrud(page, { cargo_type_id: { pick: 'Thép' }, direction: { pick: 'Nhập' }, unit: { pick: 'Tấn' }, unit_price: 26000, effective_from: { date: '01/03/2026' } })
    await page.getByTestId('crud-save').click()
    await expect(page.locator('.ant-message-notice').last()).toContainText(/chồng|trùng|hiệu lực/i)
    await page.keyboard.press('Escape')
  })

  test('phụ cấp & tạm ứng (1602)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    await openCode(page, '1602')
    const period = new Date().toISOString().slice(0, 7)
    await crudAdd(page, { employee_id: { pick: 'Nguyễn Văn An' }, type: { pick: 'Ăn trưa' }, amount: 730000, from_period: '2026-01' })
    await crudAdd(page, { employee_id: { pick: 'Trần Văn Quản' }, type: { pick: 'Trách nhiệm' }, amount: 1000000, from_period: '2026-01' })
    await page.getByRole('tab', { name: /Khấu trừ|Tạm ứng/ }).click()
    await page.locator('.ant-tabs-tabpane-active').getByTestId('crud-add').click()
    await fillCrud(page, { employee_id: { pick: 'Nguyễn Văn An' }, period, type: { pick: 'Tạm ứng' }, amount: 1000000 })
    await page.getByTestId('crud-save').click()
    await toast(page, /Đã thêm/)
  })

  test('cảnh báo nhân sự, điểm chấm công GPS (1107), mẫu nội dung gợi ý (1007)', async ({ page }) => {
    await login(page, ADMIN_USER, ADMIN_PW)
    // Ngày sinh sắp tới + hợp đồng sắp hết hạn → cảnh báo ở Tổng quan
    await openCode(page, '1201')
    await page.locator('.ant-table-row').filter({ hasText: 'Nguyễn Văn An' }).click()
    await fillCrud(page, { dob: { date: ddmm(4, 1995) }, address: 'Số 1 Long Biên, Hà Nội' })
    await page.getByTestId('crud-save').click()
    await toast(page, /Đã lưu/)
    await openCode(page, '1202')
    await crudAdd(page, { contract_no: 'HD-2026-001', employee_id: { pick: 'Trần Văn Quản' }, contract_type: { pick: 'Xác định thời hạn' },
      start_date: { date: '01/01/2026' }, end_date: { date: ddmm(20) }, salary: 12000000 })
    // Gợi ý ở màn Meta CRUD: ghi chú hợp đồng có mẫu "Ký mới"
    await page.locator('.ant-table-row').filter({ hasText: 'HD-2026-001' }).first().click()
    await pickSuggestion(page, 'fld-note', 'Ký mới')
    await expect(fld(page, 'note')).toHaveValue('Ký mới')
    await page.getByTestId('crud-save').click()
    await toast(page, /Đã lưu/)

    // Điểm chấm công GPS
    await openCode(page, '1107')
    await crudAdd(page, { name: 'Kho Long Biên', address: 'Long Biên, Hà Nội', lat: 21.0368, lng: 105.89, radius_m: 300 })
    await expect(page.locator('.ant-table-row')).toHaveCount(1)

    // Mẫu nội dung gợi ý
    await openCode(page, '1007')
    await crudAdd(page, { suggest_key: { pick: 'Chuyến bốc xếp › Ghi chú' }, content: 'Xe đến muộn, bốc ca tối' })
    await expect(page.locator('.ant-table-row').filter({ hasText: 'Xe đến muộn, bốc ca tối' })).toHaveCount(1)
    // Lưu nhanh làm mẫu ngay trong ô nhập
    await openCode(page, '1302')
    await page.getByTestId('task-add').click()
    await page.getByTestId('task-title').fill('Vệ sinh kho cuối tuần')
    await page.getByTestId('sg-save-template').click()
    await toast(page, /Đã lưu làm mẫu/)
    await page.keyboard.press('Escape')
    await openCode(page, '1007')
    await expect(page.locator('.ant-table-row').filter({ hasText: 'Vệ sinh kho cuối tuần' })).toContainText('Giao việc › Tiêu đề')

    await page.goto('/')
    await expect(page.getByTestId('alert-CONTRACT')).toContainText('Trần Văn Quản')
    await expect(page.getByTestId('alert-BIRTHDAY')).toContainText('Nguyễn Văn An')
    await page.screenshot({ path: 'e2e-shots/01-home-alerts.png', fullPage: true })
  })
})
