import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Kiểm kê 1715, Quét nhanh 1716 và tìm trên sơ đồ 3D. Mỗi lần chạy dùng kho và hàng riêng.
test.describe.configure({ mode: 'serial' })
const u = 'K' + Date.now().toString(36).slice(-5).toUpperCase()
const pick = async (p: Page, id: string, t: string) => {
  await p.getByTestId(id).click()
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: t }).first().click()
}
const scan = async (p: Page, code: string) => { await p.getByTestId('wh-scan').last().fill(code); await p.keyboard.press('Enter') }
const said = (p: Page, t: string | RegExp) => expect(p.getByText(t).last()).toBeVisible()

test('dựng kho, nhập hai lô vào kệ đã chọn', async ({ page: p }) => {
  test.setTimeout(120_000)
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1717')
  await p.getByTestId('wh-add-site').click()
  await p.getByTestId('wh-site-code').fill(u); await p.getByTestId('wh-site-name').fill('Kho ' + u); await p.getByTestId('wh-site-save').click()
  await expect(p.locator('.chip.on')).toContainText(u)
  for (const r of ['R1', 'R2']) {
    if (r === 'R2') await p.getByTestId('wh-tree').getByText(u, { exact: true }).click()
    await p.getByTestId('wh-add-rack').click()
    await p.getByTestId('wh-unit-code').fill(r); await p.getByTestId('wh-unit-save').click()
    await expect(p.getByTestId('wh-unit-save')).toBeHidden()
  }
  await p.goto('/f/1718')
  await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
  await p.getByTestId('wh-item-code').fill('H' + u); await p.getByTestId('wh-item-name').fill('Hàng ' + u)
  await pick(p, 'wh-tracking', 'Theo lô')
  await p.getByTestId('wh-item-save').click(); await expect(p.getByTestId('wh-item-save')).toBeHidden()

  await p.goto('/f/1712?doc=new')
  await pick(p, 'wh-doc-site', u)
  await scan(p, `Mã hàng: H${u}; Lô/Serial: L1; Số lượng: 100`); await expect(p.getByTestId('wh-line')).toHaveCount(1)
  await scan(p, `Mã hàng: H${u}; Lô/Serial: L2; Số lượng: 50`); await expect(p.getByTestId('wh-line')).toHaveCount(2)
  await pick(p, 'wh-into', 'R2')
  await expect(p.getByTestId('wh-at').first()).toHaveText(/^R2-/); await expect(p.getByTestId('wh-at').last()).toHaveText(/^R2-/)
  await p.getByTestId('wh-doc-submit').click()
  await expect(p.locator('.ant-drawer-content')).toHaveCount(0)
  for (let i = 0; i < 2; i++) {
    await p.goto('/f/1712'); await p.locator('.ant-table-row').first().click(); await p.getByTestId('wh-doc-next').click()
    if (i) await p.locator('.ant-modal-confirm .ant-btn-primary').click()
    await expect(p.locator('.ant-message-success').last()).toBeVisible()
  }
})

test('tìm hàng ngay trong 3D, quét nhanh mở sơ đồ', async ({ page: p }) => {
  test.setTimeout(90_000)
  const errs: string[] = []
  p.on('pageerror', (e) => errs.push(e.message))
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1719?m=3d')
  await p.locator('.fm').waitFor() // chỉ có một kho thì không có hàng chọn kho
  const chip = p.locator('.chip', { hasText: u })
  if (await chip.count()) await chip.click()
  const map = p.getByTestId('wh-3d')
  await expect(map.locator('canvas')).toBeVisible()
  await p.getByTestId('wm-kw').fill('h' + u.toLowerCase())
  await expect(p.getByTestId('wm-at')).toHaveText('1/2')
  await expect(map).toHaveAttribute('data-spot', /^R2-/)
  await expect(p.getByTestId('wm-find')).toContainText('lô L1')
  await p.getByTestId('wm-next').click()
  await expect(p.getByTestId('wm-at')).toHaveText('2/2'); await expect(p.getByTestId('wm-find')).toContainText('lô L2') // hai lô nhỏ xếp chung một chỗ

  await p.goto('/f/1716')
  await scan(p, 'H' + u)
  await expect(p.getByTestId('qs-hit')).toContainText('còn 150')
  await p.getByTestId('qs-map').click()
  await expect(map).toHaveAttribute('data-spot', /^R2-/)
  expect(errs).toEqual([])
})

test('camera: tra cứu thì đọc xong tự tắt, mã sai thì để quét lại', async ({ page: p }) => {
  test.setTimeout(90_000)
  await p.addInitScript(() => { // camera và bộ đọc mã giả: đọc ra giá trị đang đặt ở window.qr
    const w = window as any
    w.qr = ''
    navigator.mediaDevices.getUserMedia = async () => { const c = document.createElement('canvas'); c.getContext('2d')!.fillRect(0, 0, 9, 9); w.track = c.captureStream(5); return w.track }
    w.BarcodeDetector = class { static getSupportedFormats = async () => ['qr_code', 'code_128']; detect = async () => (w.qr ? [{ rawValue: w.qr }] : []) }
  })
  const show = (code: string) => p.evaluate((c) => { (window as any).qr = c }, code)
  const cam = p.locator('.wh-cam')
  await login(p, ADMIN_USER, ADMIN_PW)
  for (const [path, done] of [['/f/1716', '[data-testid=qs-hit]'], ['/f/1719?m=3d', '[data-testid=wm-at]'], ['/f/1711', '.m-sheet']]) {
    await p.goto(path)
    await p.getByLabel('Quét bằng camera').click(); await expect(cam).toBeVisible()
    await show('KHONG-CO-' + u); await expect(p.locator('.m-sheet .wh-note.bad')).toBeVisible(); await expect(cam).toBeVisible()
    await show('H' + u)
    await expect(cam).toHaveCount(0)
    await expect(p.locator(done).first()).toBeVisible()
    expect(await p.evaluate(() => (window as any).track.getTracks().every((t: MediaStreamTrack) => t.readyState === 'ended'))).toBe(true) // đèn camera tắt hẳn
  }
  // lập phiếu thì vẫn quét liên tiếp
  await p.goto('/f/1712?doc=new'); await pick(p, 'wh-doc-site', u)
  await p.getByLabel('Quét bằng camera').click(); await show('H' + u)
  await expect(p.locator('.m-sheet .wh-note.ok')).toBeVisible(); await expect(cam).toBeVisible()
})

test('kiểm kê một kệ: đếm, quét, ngoài sổ, hoàn tất và đối chiếu tồn', async ({ page: p }) => {
  test.setTimeout(120_000)
  await login(p, ADMIN_USER, ADMIN_PW)
  await p.goto('/f/1715')
  await p.getByTestId('ck-new').click()
  await pick(p, 'ck-site', u)
  await p.getByTestId('ck-save').click()
  await p.locator('.ck-rack', { hasText: 'R2' }).locator('button').click()
  await p.getByTestId('ck-pick').click()
  await expect(p.getByTestId('ck-line')).toHaveCount(2)
  await expect(p.getByTestId('ck-finish')).toBeDisabled()

  await scan(p, `Mã hàng: H${u}; Lô/Serial: L1; Số lượng: 100`); await said(p, /ghi đủ 100/)
  const l2 = p.getByTestId('ck-line').filter({ hasText: 'lô L2' })
  await l2.getByTestId('ck-qty').fill('45'); await expect(l2).toContainText('-5')
  // hàng thấy trên kệ mà sổ không ghi
  await p.getByTestId('ck-cell').first().getByRole('button', { name: 'Hàng ngoài sổ' }).click()
  await pick(p, 'ck-item', 'H' + u)
  await p.getByTestId('ck-lot').fill('L3'); await p.getByTestId('ck-extra-qty').fill('7'); await p.getByTestId('ck-extra-save').click()
  await expect(p.getByTestId('ck-line')).toHaveCount(3)

  // mất mạng vẫn đếm được, có mạng lại thì tự gửi
  await p.context().setOffline(true)
  await p.getByTestId('ck-blanks').click()
  await said(p, /Mất kết nối/)
  await p.context().setOffline(false)
  await expect(p.getByText(/Mất kết nối|Đang lưu/)).toHaveCount(0, { timeout: 20_000 })
  await p.reload()
  await expect(p.getByTestId('ck-tabs')).toContainText('Lệch (2)')
  await expect(p.locator('.ck-sum')).toContainText('1/1 kệ')

  await p.getByTestId('ck-finish').click()
  await expect(p.locator('.ant-modal-confirm')).toContainText('2 dòng lệch')
  await p.locator('.ant-modal-confirm .ant-btn-primary').click()
  await said(p, /Đã hoàn tất STK-/)
  await expect(p.locator('.ck-sum')).toContainText('Hoàn tất')
  await p.goto('/f/1716'); await scan(p, 'H' + u)
  await expect(p.getByTestId('qs-hit')).toContainText('còn 152') // 100 + 45 + 7
})
