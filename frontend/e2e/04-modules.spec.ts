import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, crudAdd, fillCrud, login, openCode, toast } from './helpers'

// 1008: tắt / bật khối Kho và HRM. Chạy sau cùng; luôn bật lại hết khi xong.
const apiGet = (page: Page, path: string, method = 'GET') => page.evaluate(async ([p, method]) => {
  const t = await (await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })).json()
  const r = await fetch('/api' + p, { method, body: method === 'POST' ? '{}' : undefined, headers: { Authorization: 'Bearer ' + t.access_token } })
  return { status: r.status, body: await r.json() }
}, [path, method])

async function open1008(page: Page) {
  if (!page.url().endsWith('/f/1008')) await openCode(page, '1008')
}

async function groupOff(page: Page, g: string) {
  await open1008(page)
  await page.getByTestId(`group-off-${g}`).click()
  await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Tắt' }).click()
  await toast(page, /Đã cập nhật phân hệ/)
}
async function groupOn(page: Page, g: string) {
  await open1008(page)
  const b = page.getByTestId(`group-on-${g}`)
  await expect(page.getByTestId(`group-${g}`)).toBeVisible()
  if (await b.isEnabled()) await b.click()
  await expect(b).toBeDisabled() // bật xong thật rồi mới đi tiếp; thông báo có thể là của lần trước
}

test.describe('Bật / tắt phân hệ', () => {
  test.beforeEach(async ({ page }) => { await login(page, ADMIN_USER, ADMIN_PW) })
  test.afterEach(async ({ page }) => { await groupOn(page, 'KHO'); await groupOn(page, 'HRM') })

  test('Tắt Kho: ẩn menu, chặn API, HRM vẫn chạy; bật lại còn nguyên dữ liệu', async ({ page }) => {
    const before = await apiGet(page, '/loading/trips')
    expect(before.status).toBe(200)
    await groupOff(page, 'KHO')
    await expect(page.locator('.nav-h').filter({ hasText: 'Bốc xếp' })).toHaveCount(0)
    await expect(page.locator('.nav-h').filter({ hasText: 'Kiểm kê xe hàng' })).toHaveCount(0)
    await expect(page.locator('.nav-h').filter({ hasText: 'Chấm công' })).toBeVisible()
    for (const p of ['/loading/trips', '/cargo-types', '/vehicle/uploads', '/wms/link', '/crud/1402', '/crud/1503']) {
      const r = await apiGet(page, p)
      expect(r.status, p).toBe(403)
      expect(r.body.error.code, p).toBe('MODULE_DISABLED')
    }
    for (const p of ['/crud/1201', '/shifts', '/payroll/periods', '/attendance/daily']) expect((await apiGet(page, p)).status, p).toBe(200)
    await page.goto('/f/1401')
    await expect(page.getByText('Phân hệ đang tắt', { exact: true })).toBeVisible()
    await page.goto('/')
    await expect(page.getByText('Xe hàng hôm nay')).toHaveCount(0)
    await groupOn(page, 'KHO')
    await expect(page.locator('.nav-h').filter({ hasText: 'Bốc xếp' })).toBeVisible()
    expect((await apiGet(page, '/loading/trips')).body).toEqual(before.body)
  })

  test('Tắt HRM: Kho vẫn chạy, danh mục nhân viên còn mở, chuyến mới chỉ trả tiền mặt', async ({ page }) => {
    await groupOff(page, 'HRM')
    for (const n of ['Chấm công', 'Lịch & công việc', 'Lương']) await expect(page.locator('.nav-h').filter({ hasText: n })).toHaveCount(0)
    await expect(page.locator('.nav-h').filter({ hasText: 'Danh mục dùng chung' })).toBeVisible()
    for (const p of ['/attendance/daily', '/tasks', '/calendar', '/payroll/periods', '/shifts', '/crud/1202']) expect((await apiGet(page, p)).status, p).toBe(403)
    for (const p of ['/loading/trips', '/vehicle/uploads', '/crud/1201', '/crud/1203', '/employees/options?feature=1401']) expect((await apiGet(page, p)).status, p).toBe(200)
    await openCode(page, '1401')
    await page.getByTestId('trip-add').click()
    await expect(page.locator('.ant-segmented-item').filter({ hasText: 'Tiền mặt' })).toBeVisible()
    await expect(page.locator('.ant-segmented-item').filter({ hasText: 'Vào lương' })).toHaveCount(0)
  })

  test('Tắt Chấm công kéo theo dừng Lương; tắt cả hai khối vẫn vào được 1008', async ({ page }) => {
    await openCode(page, '1008')
    await page.getByTestId('mod-11').click()
    await expect(page.locator('.ant-modal-confirm')).toContainText('16 Lương')
    await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Tắt' }).click()
    await toast(page, /Đã cập nhật phân hệ/)
    await expect(page.getByTestId('group-HRM')).toContainText('Tạm dừng: cần bật 11 Chấm công')
    expect((await apiGet(page, '/payroll/periods')).status).toBe(403)
    expect((await apiGet(page, '/shifts')).status).toBe(200) // xếp ca (13) còn dùng
    await groupOff(page, 'HRM')
    await groupOff(page, 'KHO')
    expect((await apiGet(page, '/crud/1201')).status).toBe(403)
    await expect(page.getByTestId('mod-10')).toBeDisabled()
    await expect(page.locator('.nav-h').filter({ hasText: /Nhân sự|Kho/ })).toHaveCount(0)
    await expect(page.locator('.nav-h').filter({ hasText: 'Hệ thống' })).toHaveCount(1)
  })
})

test('tắt riêng 2004, 2005: hai màn ẩn và bị chặn, các màn bán hàng khác vẫn chạy', async ({ page }) => {
  await login(page, ADMIN_USER, ADMIN_PW)
  await openCode(page, '1008'); await page.getByTestId('mod-open-20').click()
  const flip = async (code: string, on: boolean) => {
    await page.getByTestId(`scr-${code}`).click()
    if (!on) await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Tắt' }).click()
    await expect(page.getByTestId(`scr-${code}`)).toHaveAttribute('aria-checked', String(on)); await expect(page.getByTestId(`scr-${code}`)).toBeEnabled()
  }
  const codes = (await page.getByTestId('scr-2004').count()) ? ['2004', '2005'] : ['2005'] // 2004 chỉ hiện khi có điểm bán bật bán tại quầy
  for (const c of codes) await flip(c, false)
  try {
    await expect(page.getByText(/^Đang tắt riêng:/)).toContainText('2005 Bảng giá và khuyến mãi')
    // Đọc giá thì màn khác vẫn cần; sửa giá là việc của 2005 nên bị chặn
    const r = await apiGet(page, '/sales/prices', 'POST'); expect([r.status, r.body.error?.code]).toEqual([403, 'MODULE_DISABLED'])
    expect((await apiGet(page, '/sales/products')).status).toBe(200)
    const fs = (await apiGet(page, '/features')).body.map((f: any) => f.code)
    for (const c of codes) expect(fs).not.toContain(c)
    expect(fs).toEqual(expect.arrayContaining(['2002', '2003', '2009', '2010']))
    await page.goto('/f/2005'); await expect(page.getByText('Màn này đang tắt')).toBeVisible()
  } finally {
    await page.goto('/f/1008'); await page.getByTestId('mod-open-20').click()
    for (const c of codes) await flip(c, true)
  }
  expect((await apiGet(page, '/features')).body.map((f: any) => f.code)).toContain('2005')
})

test('ô tiền: gõ từng phím ra đúng số, lưu đúng số', async ({ page }) => {
  await login(page, ADMIN_USER, ADMIN_PW)
  await page.goto('/f/1201')
  await page.getByTestId('crud-add').click()
  const luong = page.getByTestId('fld-base_salary')
  await luong.click()
  await luong.pressSequentially('12500000')
  await expect(luong).toHaveValue('12.500.000')
  await luong.press('Backspace')
  await expect(luong).toHaveValue('1.250.000')
  await luong.pressSequentially('5')
  await fillCrud(page, { full_name: 'Nguyễn Văn Bách', dept_id: { pick: 'Kho vận' } })
  const req = page.waitForRequest((r) => r.method() === 'POST' && !!r.postData()?.includes('Nguyễn Văn Bách'))
  await page.getByTestId('crud-save').click()
  expect((await req).postData()).toMatch(/"base_salary":"?12500005/)
  // Tên đăng nhập viết tắt từ họ tên, người thứ hai trùng tên thì thêm số
  const acc = page.locator('.ant-modal').filter({ hasText: 'Đã tạo tài khoản' })
  await expect(acc.locator('b.mono').first()).toHaveText(/^bachnv\d*$/)
  const first = Number((await acc.locator('b.mono').first().textContent())!.slice(6) || 1)
  await acc.getByTestId('acc-close').click()
  await crudAdd(page, { full_name: 'Nguyen Van Bach', dept_id: { pick: 'Kho vận' } })
  await expect(acc.locator('b.mono').first()).toHaveText(`bachnv${first + 1}`)
})
