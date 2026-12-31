import { devices, expect, test, type Browser, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Chuyển động phải chạy thật (nhiều khung trung gian), không bật ra, và không làm hỏng dữ liệu đang nhập.
const phone = async (browser: Browser, extra = {}) => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', ...extra })
  const page = await ctx.newPage()
  await login(page, ADMIN_USER, ADMIN_PW)
  return page
}
/** Số vị trí khác nhau mà phần tử đi qua trong lúc làm `act`. */
async function steps(page: Page, sel: string, act: () => Promise<unknown>) {
  const n = page.evaluate((sel) => new Promise<number>((done) => {
    const seen = new Set<string>(), t0 = performance.now()
    const f = () => {
      const e = document.querySelector(sel)
      if (e) { const r = e.getBoundingClientRect(); seen.add([Math.round(r.left), Math.round(r.top), getComputedStyle(e).opacity].join()) }
      if (performance.now() - t0 < 1000) requestAnimationFrame(f); else done(seen.size)
    }
    f()
  }), sel)
  await act()
  return n
}

test('mở lại form khi form cũ còn đang trượt ra: form mới phải trống', async ({ page }) => {
  await login(page, ADMIN_USER, ADMIN_PW)
  await page.goto('/f/1401')
  await page.getByTestId('trip-add').click()
  await page.getByPlaceholder('29C-123.45').fill('29C-999.99')
  // Đóng rồi mở lại ngay trong cùng một nhịp, không chờ hiệu ứng
  await page.evaluate(async () => {
    (document.querySelector('.ant-drawer-close') as HTMLElement).click()
    await new Promise((r) => setTimeout(r, 40))
    ;(document.querySelector('[data-testid=trip-add]') as HTMLElement).click()
  })
  await page.waitForTimeout(700)
  await expect(page.getByPlaceholder('29C-123.45')).toHaveCount(1)
  await expect(page.getByPlaceholder('29C-123.45')).toHaveValue('')
})

test('điện thoại: form, tab và phòng chat trượt mượt, đóng xong không sót khung', async ({ browser }) => {
  const page = await phone(browser)
  await page.goto('/f/1302')
  const add = page.getByRole('button', { name: 'Giao việc' }).last()
  await add.waitFor()
  expect(await steps(page, '.m-pop-body', () => add.click())).toBeGreaterThan(5)
  expect(await steps(page, '.m-pop-body', () => page.getByTestId('sheet-x').click())).toBeGreaterThan(5)
  await expect(page.locator('.m-pop')).toHaveCount(0)

  expect(await steps(page, '.m-page > div', () => page.locator('.m-tabbar').getByText('Trang chủ').click())).toBeGreaterThan(5)

  await page.goto('/f/2101')
  await page.locator('.ch-list button.ch-row, [data-testid=chat-item], .ch-tile').first().waitFor()
  expect(await steps(page, '.ch-th', () => page.locator('.ch-list button.ch-row, [data-testid=chat-item], .ch-tile').first().click())).toBeGreaterThan(5)
  // Mở xong phải thấy trọn tin cuối, không bị ô nhập che
  await page.getByTestId('chat-input').waitFor()
  await expect.poll(() => page.locator('.ch-ms').evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight))).toBeLessThan(3)
  expect(await steps(page, '.ch-th', () => page.getByRole('button', { name: 'Quay lại' }).click())).toBeGreaterThan(5)
  await expect(page.locator('.ch-th')).toHaveCount(0)
  await page.context().close()
})

test('đổi màn thì về đầu trang, quay lại thì về đúng chỗ đang xem', async ({ browser }) => {
  const page = await phone(browser)
  await page.goto('/f/1005')
  await page.locator('.m-row').nth(10).waitFor()
  await page.evaluate(() => scrollTo(0, 400))
  await page.waitForTimeout(100)
  await page.locator('.m-tabbar').getByText('Trang chủ').click()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await page.goBack()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(400)
  await page.context().close()
})

test('máy bật Giảm chuyển động: mở, đóng ngay, không trượt', async ({ browser }) => {
  const page = await phone(browser, { reducedMotion: 'reduce' })
  await page.goto('/f/1302')
  const add = page.getByRole('button', { name: 'Giao việc' }).last()
  await add.waitFor()
  expect(await steps(page, '.m-pop-body', () => add.click())).toBeLessThan(4)
  await page.getByTestId('sheet-x').click()
  await expect(page.locator('.m-pop')).toHaveCount(0)
  await page.context().close()
})

test('điện thoại: mở phòng là có ngay tên và ô nhập; bàn phím mở thì không lộ màn phía sau, vẫn thấy tin cuối', async ({ browser }) => {
  const page = await phone(browser)
  await page.goto('/f/2101')
  const item = page.getByTestId('chat-item').first()
  await item.waitFor()
  await page.waitForTimeout(1200) // tải trước lúc rảnh
  // Khung hình đầu tiên có phòng thì phải có đủ tên và ô nhập
  const first = page.evaluate(() => new Promise<{ name: string; input: boolean }>((done) => {
    const f = () => { const t = document.querySelector('.ch-th'); if (t) done({ name: t.querySelector('header b')!.textContent!, input: !!t.querySelector('textarea') }); else requestAnimationFrame(f) }
    f()
  }))
  await item.click()
  const got = await first
  expect(got.name).not.toBe('')
  expect(got.input).toBe(true)
  for (let i = 0; i < 14; i++) { await page.getByTestId('chat-input').fill(`dòng ${i}\nthêm`); await page.getByTestId('chat-send').click() }
  await expect(page.locator('.ch-m.me')).not.toHaveCount(0)
  await page.waitForTimeout(500)
  // Giả bàn phím iPhone: chạm vào rồi 0,3 giây sau máy mới báo cỡ mới
  await page.evaluate(() => {
    let h: number | null = null
    Object.defineProperty(visualViewport!, 'height', { configurable: true, get: () => h ?? innerHeight })
    ;(document.activeElement as HTMLElement).blur()
    setTimeout(() => { h = 480; visualViewport!.dispatchEvent(new Event('resize')) }, 300)
  })
  await page.getByTestId('chat-input').tap()
  await expect(page.getByTestId('chat-input')).toBeFocused()
  await expect.poll(() => page.locator('.ch-th').evaluate((e) => (e as HTMLElement).offsetHeight)).toBe(480)
  // Dưới khung chat là nền trắng, không phải danh sách hay thanh tab
  expect(await page.evaluate(() => document.elementFromPoint(200, 700)?.className)).toBe('ch-back')
  await expect.poll(() => page.locator('.ch-ms').evaluate((e) => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight))).toBeLessThan(3)
  await page.context().close()
})

test('điện thoại: đổi tab trượt liền nhau theo thứ tự tab, thanh đầu đứng yên, bấm dồn không sót khung', async ({ browser }) => {
  const page = await phone(browser)
  await page.goto('/')
  await page.locator('.m-tabbar').getByText('Công việc').waitFor()
  await page.waitForTimeout(1500)
  // Vị trí màn mới, màn cũ và thanh đầu ở từng khung hình
  const watch = () => page.evaluate(() => new Promise<{ now: number; old: number; head: number }[]>((done) => {
    const out: { now: number; old: number; head: number }[] = [], t0 = performance.now()
    const x = (s: string) => document.querySelector(s)?.getBoundingClientRect().left ?? NaN
    const f = () => {
      if (document.querySelector('.m-page.sliding')) out.push({ now: x('.m-app:not(.ghost) .m-page'), old: x('.m-app.ghost'), head: x('.m-app:not(.ghost) .m-top') })
      if (performance.now() - t0 < 1100) requestAnimationFrame(f); else done(out)
    }
    f()
  }))
  const w = page.viewportSize()!.width
  const tab = (t: string) => page.locator('.m-tabbar').getByText(t, { exact: true }).tap()
  let run = watch()
  await tab('Công việc')
  let fr = await run
  expect(fr.length).toBeGreaterThan(8)
  expect(fr[0].now).toBeGreaterThan(0) // tab bên phải thì vào từ phải
  for (const f of fr) { expect(Math.abs(f.now - f.old - w)).toBeLessThan(2); expect(f.head).toBe(0) }
  run = watch()
  await tab('Trang chủ')
  fr = await run
  expect(fr[0].now).toBeLessThan(0)
  // Mở màn con: màn dưới chỉ lùi 30%
  run = watch()
  await page.locator('.mq button').first().tap()
  fr = await run
  expect(fr[0].now).toBeGreaterThan(0)
  expect(Math.min(...fr.map((f) => f.old))).toBeGreaterThan(-w * 0.31)
  for (const t of ['Công việc', 'Chấm công', 'Trang chủ', 'Công việc']) { await tab(t); await page.waitForTimeout(90) }
  await expect(page.locator('.ghost, .sliding, html[data-hold]')).toHaveCount(0)
  await expect(page.locator('.m-top')).toContainText('Việc của tôi')
  await expect(page.locator('.m-page')).toHaveCSS('transform', 'none')
  await page.context().close()
})

test('các màn trên thanh dưới được tải trước lúc rảnh, bấm vào không phải tải thêm gói', async ({ browser }) => {
  const page = await phone(browser, { serviceWorkers: 'block' })
  // Tải nền lấy lần lượt mọi màn được phép: chờ đến khi 1,5 giây không còn gói nào mới, nếu không sẽ bắt nhầm gói của màn khác
  let late: string[] = [], last = Date.now()
  page.on('request', (r) => { if (/\/assets\/.*\.js/.test(r.url())) { late.push(r.url()); last = Date.now() } })
  await page.waitForTimeout(2500)
  await expect.poll(() => Date.now() - last, { timeout: 40_000 }).toBeGreaterThan(1500)
  late = []
  for (const t of ['Công việc', 'Chấm công']) { await page.locator('.m-tabbar').getByText(t, { exact: true }).tap(); await page.waitForTimeout(500) }
  expect(late).toEqual([])
  await page.context().close()
})

test('điện thoại: nhấn giữ tin rồi nhấc tay thì bảng thao tác vẫn còn, bấm được Thu hồi', async ({ browser }) => {
  const page = await phone(browser)
  await page.goto('/f/2101')
  await page.getByTestId('chat-item').first().click()
  const text = `tin để thu hồi ${Date.now()}`
  await page.getByTestId('chat-input').fill(text)
  await page.getByTestId('chat-send').click()
  const b = page.getByTestId('chat-msg').filter({ hasText: text }).locator('.b')
  await expect(b).toBeVisible()
  await page.waitForTimeout(800)
  const cdp = await page.context().newCDPSession(page)
  const r = (await b.boundingBox())!
  const at = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  const menu = page.locator('.ch-menu:not(.leaving)')
  for (const end of ['touchEnd', 'touchCancel'] as const) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + 3, y: at.y }] }) // ngón tay luôn rung nhẹ
    await expect(menu).toBeVisible()
    await cdp.send('Input.dispatchTouchEvent', { type: end, touchPoints: [] })
    // Hệ điều hành giành cử chỉ rồi phát cú bấm vào thứ nằm dưới ngón tay
    await page.evaluate(({ x, y }) => { for (const p of [[x, y], [5, 5]]) document.elementFromPoint(p[0], p[1])!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })) }, at)
    await page.waitForTimeout(500)
    await expect(menu).toBeVisible()
    if (end === 'touchEnd') { await page.touchscreen.tap(5, 5); await expect(page.locator('.ch-menu')).toHaveCount(0) } // chạm ra ngoài thì đóng
  }
  await menu.getByRole('button', { name: 'Thu hồi' }).tap()
  await page.locator('.ant-modal-confirm').getByRole('button', { name: 'Thu hồi' }).tap()
  await expect(page.getByTestId('chat-msg').last()).toContainText('đã thu hồi')
  await page.context().close()
})

test('bấm thông báo tin nhắn lúc app đang mở: thoát ra và đổi tab được, không bị khung cũ che hay khóa bấm', async ({ browser }) => {
  const page = await phone(browser)
  const token = await page.evaluate(async () => (await (await fetch('/api/auth/refresh', { method: 'POST' })).json()).access_token)
  const api = async (method: 'get' | 'post', path: string, data?: object) => (await page.request[method]('/api' + path, { headers: { Authorization: `Bearer ${token}` }, data })).json()
  const me = await api('get', '/me')
  const room = (await api('post', '/chat/open', { user_id: (await api('get', '/chat/people')).find((p: { id: number }) => p.id !== me.user_id).id })).id
  const tap = () => page.evaluate((open) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { open } })), `/f/2101?r=${room}`)
  const leave = async () => {
    await page.locator('.ch-th.full [aria-label="Quay lại"]').first().tap({ timeout: 4000 })
    await expect(page.locator('.ch-th.full')).toHaveCount(0)
    await page.locator('.m-tabbar .adm-tab-bar-item').first().tap({ timeout: 4000 })
    await expect(page).toHaveURL(/\/$/)
  }
  await page.locator('.m-tabbar .adm-tab-bar-item').last().tap() // đang mở bảng Thêm
  await expect(page.locator('.m-more')).toBeVisible()
  await tap(); await leave()
  await page.locator('.m-tabbar .adm-tab-bar-item').nth(2).tap() // đang đổi tab dở
  await page.waitForTimeout(25)
  await tap(); await leave()
  await page.goto('/f/2101')
  await page.getByTestId('chat-new').tap() // đang soạn tin mới
  await expect(page.locator('.ch-full')).toBeVisible()
  await tap(); await leave()
})

test('1005: bật, tắt xem trước nội dung tin nhắn trên thông báo', async ({ page }) => {
  await login(page, ADMIN_USER, ADMIN_PW)
  const open = async () => { await page.goto('/f/1005'); await page.getByTestId('push-text-open').click() }
  const demo = page.getByTestId('push-text-demo'), sw = page.getByTestId('push-text')
  await open()
  await expect(demo).toContainText('Có tin nhắn mới')
  await sw.click()
  await expect(demo).toContainText('đã tới cổng')
  await open() // đã lưu ở máy chủ
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(demo).toContainText('Có tin nhắn mới')
})

test('mở app thẳng từ thông báo: nút quay lại không bị chết khi không có màn trước', async ({ browser }) => {
  const page = await phone(browser)
  const next = await page.context().newPage()
  await next.route('**/api/me', async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...(await res.json()), mobile_tabs: ['1101'] } }) })
  await next.goto('/f/2101')
  await next.locator('.ch-lh [aria-label="Quay lại"]').tap()
  await expect(next).toHaveURL(/\/$/)
})
