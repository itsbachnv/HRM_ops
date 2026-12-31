import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Kho đợt 1: khai kho, kệ, mặt hàng → nhập (quét, tách dòng, tự xếp chỗ) → xuất (tự chia lô) → chuyển → tra tồn. Mỗi lần chạy dùng kho và hàng riêng.
const u = Date.now().toString(36).slice(-5).toUpperCase()
// type: gõ để tìm, vì danh sách dài chỉ dựng phần đang nhìn thấy
const pick = async (p: Page, id: string, t: string, type = false) => {
  await p.getByTestId(id).click()
  if (type) await p.keyboard.type(t)
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: t }).first().click()
}
const scan = async (p: Page, code: string) => { await p.getByTestId('wh-scan').fill(code); await p.keyboard.press('Enter') }
const next = async (p: Page, code: string, times: number) => { // mở phiếu mới nhất, bấm bước kế tiếp
  for (let i = 0; i < times; i++) {
    await p.locator('.ant-table-row').first().click()
    await p.getByTestId('wh-doc-next').click()
    if (i === times - 1) await p.locator('.ant-modal-confirm .ant-btn-primary').click()
    await expect(p.locator('.ant-message-success').last()).toBeVisible()
    await p.goto(`/f/${code}`)
  }
}

test('kho: nhập, xuất, chuyển và tra tồn', async ({ page: p }) => {
  test.setTimeout(120_000)
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1717')
  await p.getByTestId('wh-add-site').click()
  await p.getByTestId('wh-site-code').fill('U' + u); await p.getByTestId('wh-site-name').fill('Kho ' + u)
  await p.getByTestId('wh-site-save').click()
  await expect(p.locator('.chip.on')).toContainText('U' + u)
  await p.getByTestId('wh-add-rack').click()
  await p.getByTestId('wh-unit-code').fill('R1'); await p.getByTestId('wh-unit-save').click()
  await expect(p.locator('.wh-split .wh-rack .c')).toHaveCount(16) // 4 khoang × 4 tầng

  await p.goto('/f/1718')
  await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
  await p.getByTestId('wh-item-code').fill('H' + u); await p.getByTestId('wh-item-name').fill('Hàng ' + u)
  await pick(p, 'wh-tracking', 'Theo lô')
  await p.getByTestId('wh-per_carton').fill('10'); await p.getByTestId('wh-per_pallet').fill('10')
  await p.getByTestId('wh-item-save').click()
  await expect(p.getByTestId('wh-item-save')).toBeHidden()

  // Điện thoại: kho có kệ thì hàng nút đủ 4 thứ, ô chọn hàng vẫn phải đủ rộng để đọc và gõ
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto('/f/1712?doc=new')
  await pick(p, 'wh-doc-site', 'U' + u)
  await expect(p.getByTestId('wh-into')).toBeVisible()
  expect((await p.getByTestId('wh-add-item').boundingBox())!.width).toBeGreaterThan(240)
  await p.setViewportSize({ width: 1440, height: 900 })

  await p.goto('/f/1712?doc=new')
  await pick(p, 'wh-doc-site', 'U' + u)
  await scan(p, 'h' + u.toLowerCase())
  await expect(p.getByTestId('wh-qty')).toHaveValue('1')
  await scan(p, `Mã hàng: H${u}; Lô/Serial: L1; Số lượng: 249`)
  await expect(p.getByTestId('wh-qty')).toHaveValue('250')
  await p.getByRole('button', { name: /tách thành 3 dòng/ }).click()
  await p.getByTestId('wh-auto').click()
  await expect(p.getByTestId('wh-at')).toHaveText(['R1-01-1 · chỗ 1', 'R1-01-1 · chỗ 2', 'R1-01-1 · chỗ 3'])
  await p.getByTestId('wh-doc-submit').click()
  await expect(p.locator('.ant-drawer-content')).toHaveCount(0)
  await next(p, '1712', 2)

  await p.goto('/f/1713?doc=new')
  await pick(p, 'wh-doc-site', 'U' + u)
  await p.getByTestId('wh-add-lots').click()
  await pick(p, 'wh-pick-item', 'H' + u, true)
  await p.getByTestId('wh-allot-qty').fill('120'); await p.getByTestId('wh-allot').click()
  await expect(p.getByTestId('wh-qty')).toHaveCount(2)
  await p.locator('[data-testid=sheet-x]').last().click()
  await p.getByTestId('wh-doc-submit').click()
  await expect(p.locator('.ant-drawer-content')).toHaveCount(0)
  await next(p, '1713', 2)

  await p.goto('/f/1714?doc=new')
  await pick(p, 'wh-doc-site', 'U' + u)
  await scan(p, 'R1-01-1')
  await expect(p.getByTestId('wh-line')).toHaveCount(2) // 80 + 50 còn lại
  await p.getByTestId('wh-auto').click()
  await expect(p.getByTestId('wh-at').first()).toContainText('R1-')
  await p.getByTestId('wh-doc-submit').click()
  await expect(p.locator('.ant-drawer-content')).toHaveCount(0)
  await next(p, '1714', 2)

  await p.goto('/f/1711')
  await expect(p.locator('.ant-table-row').filter({ hasText: 'H' + u })).toContainText('130 cái')
  await scan(p, 'H' + u)
  await p.getByText('Lịch sử nhập xuất').click()
  await expect(p.locator('.m-sheet').getByText('−120').or(p.locator('.m-sheet').getByText('-120')).or(p.locator('.m-sheet').getByText('-100')).first()).toBeVisible()
})
