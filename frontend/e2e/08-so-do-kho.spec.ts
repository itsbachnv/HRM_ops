import { expect, test } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Sơ đồ kho 1719: đặt kệ, vẽ phòng, kéo, xoay, hoàn tác, chặn đè nhau, lưu; xem lại ở 2D, 3D và chọn chỗ trên sơ đồ khi lập phiếu.
test.describe.configure({ mode: 'serial' })
const u = 'M' + Date.now().toString(36).slice(-5).toUpperCase()

test('sơ đồ kho: vẽ, lưu, xem 2D và 3D', async ({ page: p }) => {
  test.setTimeout(90_000)
  const errs: string[] = []
  p.on('pageerror', (e) => errs.push(e.message))
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1717')
  await p.getByTestId('wh-add-site').click()
  await p.getByTestId('wh-site-code').fill(u); await p.getByTestId('wh-site-name').fill('Kho ' + u); await p.getByTestId('wh-site-save').click()
  await expect(p.locator('.chip.on')).toContainText(u)

  await p.goto('/f/1719?m=2d')
  const chip = p.locator('.chip', { hasText: u })
  await p.locator('.fm').waitFor() // chỉ có một kho thì không có hàng chọn kho
  if (await chip.count()) { await chip.click(); await expect(chip).toHaveClass(/on/) }
  await p.getByTestId('wm-edit').click()
  const map = p.getByTestId('wh-map'), racks = p.locator('.fm-u')
  const b = (await map.boundingBox())!
  const at = (x: number, y: number) => ({ position: { x: b.width * x, y: b.height * y } })
  const drag = async (x1: number, y1: number, x2: number, y2: number) => { await p.mouse.move(x1, y1); await p.mouse.down(); await p.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 3 }); await p.mouse.move(x2, y2, { steps: 3 }); await p.mouse.up() }
  const add = async (x: number, y: number) => { await p.getByTestId('wm-add').click(); await p.locator('.ant-dropdown:visible').getByText('Kệ pallet').click(); await map.click(at(x, y)) }
  await add(0.35, 0.3); await expect(racks).toHaveCount(1)
  await add(0.36, 0.31); await expect(p.getByText('Chỗ này đè lên vị trí khác').first()).toBeVisible() // đè lên kệ thứ nhất: không tạo
  await expect(racks).toHaveCount(1)
  await p.keyboard.press('Escape')
  await add(0.35, 0.6); await expect(racks).toHaveCount(2)
  await expect(p.locator('.wm-side h3')).toHaveText('R02')

  const y0 = await p.getByLabel('Cách trên').inputValue()
  const r2 = (await racks.nth(1).locator('.o').boundingBox())!
  await drag(r2.x + r2.width / 2, r2.y + r2.height / 2, r2.x + r2.width / 2, r2.y + r2.height / 2 + 60)
  await expect(p.getByLabel('Cách trên')).not.toHaveValue(y0)
  await p.keyboard.press('Control+z')
  await expect(p.getByLabel('Cách trên')).toHaveValue(y0)
  await p.keyboard.press('r') // xoay dọc
  await expect.poll(async () => { const r = (await racks.nth(1).locator('.o').boundingBox())!; return r.height > r.width }).toBe(true)
  await p.keyboard.press('Control+z')

  await p.getByTestId('wm-draw').click(); await p.locator('.ant-dropdown:visible').getByText('Phòng').click()
  await drag(b.x + b.width * 0.1, b.y + b.height * 0.12, b.x + b.width * 0.8, b.y + b.height * 0.85)
  await p.getByTestId('wm-zone-name').fill('Nhà A')
  await expect(p.locator('.fm-z.ROOM')).toHaveCount(1)

  expect(errs).toEqual([])
})

test('sơ đồ kho: lưu rồi xem lại, chọn chỗ trên sơ đồ', async ({ page: p }) => {
  test.setTimeout(90_000)
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1719?m=2d')
  const chip = p.locator('.chip', { hasText: u })
  await p.locator('.fm').waitFor() // chỉ có một kho thì không có hàng chọn kho
  if (await chip.count()) { await chip.click(); await expect(chip).toHaveClass(/on/) }
  await expect(p.locator('.fm-u')).toHaveCount(2) // kệ đã tạo vẫn ở trong kho, đang tự xếp
  await expect(p.getByText('Tự xếp', { exact: true })).toBeVisible()
  await p.getByTestId('wm-edit').click()
  await p.getByTestId('wm-save').click()
  await expect(p.getByText('Đã lưu sơ đồ')).toBeVisible()
  await expect(p.getByText('Tự xếp', { exact: true })).toBeHidden()
  await p.locator('.fm-u').first().click()
  await expect(p.getByTestId('wm-spot').locator('.wh-rack .c')).toHaveCount(16)
  await p.getByTestId('wm-mode').getByText('3D').click()
  await expect(p.getByTestId('wh-3d').locator('canvas')).toBeVisible()
  await expect(p.locator('.fm-err')).toHaveCount(0)

  // rời sang màn khác trong app khi đang sửa: quay lại vẫn còn bản nháp
  await p.getByTestId('wm-mode').getByText('2D').click()
  await p.getByTestId('wm-edit').click()
  await p.locator('.fm-u').first().click(); await p.keyboard.press('ArrowDown')
  await p.locator('.side a[href="/f/1711"]').click(); await expect(p.locator('.ph').filter({ hasText: 'Tồn kho' })).toBeVisible()
  await p.goBack(); await expect(p.getByTestId('wm-save')).toBeEnabled()
  await p.getByRole('button', { name: 'Bỏ thay đổi' }).click(); await p.locator('.ant-popconfirm').getByText('Bỏ thay đổi').click()
  await expect(p.getByTestId('wm-edit')).toBeVisible()
})
