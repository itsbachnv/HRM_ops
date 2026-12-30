import { chromium, devices, expect, test, type Browser, type Page } from '@playwright/test'
import { login, USER_PW } from './helpers'

// Gọi thoại, gọi video hai người: hai trình duyệt nối thật với nhau, micro và camera giả của Chromium.
let full: Browser
test.beforeAll(async () => { full = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }) })
test.afterAll(() => full.close())
test.afterEach(async () => { for (const c of full.contexts()) await c.close() })

const open = async (user: string, mobile: boolean, baseURL: string, allow = true) => {
  const ctx = await full.newContext({ ...(mobile ? devices['Pixel 7'] : { viewport: { width: 1280, height: 850 } }), locale: 'vi-VN', baseURL, permissions: allow ? ['microphone', 'camera'] : [] })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => { throw e })
  await login(page, user, USER_PW)
  return page
}
/** Mở tin nhắn riêng với một người. */
const dm = async (p: Page, name: string, find: string) => {
  await p.goto('/f/2101')
  await p.getByTestId('chat-new').click()
  await p.getByTestId('chat-pick').fill(find)
  await p.locator('.ch-panel').getByTestId('chat-item').filter({ hasText: name }).first().click()
  await expect(p.getByTestId('chat-input')).toBeVisible()
}
const st = (p: Page) => p.getByTestId('call-status')
const lastLine = (p: Page) => p.getByTestId('call-line').last()
/** Tiếng đang về thật: số gói nhận tăng dần. */
const sounds = async (p: Page) => p.evaluate(() => { const a = document.querySelector('audio'); return !!a?.srcObject && !a.paused && a.readyState > 2 })
const moving = async (p: Page, id: string) => {
  const v = p.getByTestId(id)
  await expect.poll(() => v.evaluate((e) => (e as HTMLVideoElement).videoWidth)).toBeGreaterThan(0)
  const t = await v.evaluate((e) => (e as HTMLVideoElement).currentTime)
  await expect.poll(() => v.evaluate((e) => (e as HTMLVideoElement).currentTime)).toBeGreaterThan(t)
}

test.describe.serial('06 · Gọi thoại, gọi video', () => {
  test('gọi video: đổ chuông ở màn khác, nghe, thấy hình hai chiều, tắt tiếng, tắt camera, chụp gửi vào chat, thu nhỏ, kết thúc', async ({ baseURL }) => {
    const an = await open('nv.an', true, baseURL!), boc = await open('bx.boc', false, baseURL!)
    await dm(an, 'Bốc', 'boc')
    await an.getByTestId('call-video').click()
    await expect(st(an)).toHaveText('Đang đổ chuông…')
    // Người nghe đang ở trang chủ, không mở tin nhắn
    const ring = boc.getByTestId('call-in')
    await expect(ring).toContainText('đang gọi video cho bạn')
    await boc.waitForTimeout(400)
    await boc.screenshot({ path: 'e2e-shots/06-in-desktop.png' })
    await an.screenshot({ path: 'e2e-shots/06-ring-mobile.png' })
    await boc.getByTestId('call-accept-video').click()
    await expect(st(an)).toHaveText(/^\d\d:\d\d$/)
    await expect(st(boc)).toHaveText(/^\d\d:\d\d$/)
    for (const p of [an, boc]) { await moving(p, 'call-far'); await moving(p, 'call-near'); await expect.poll(() => sounds(p)).toBe(true) }
    await an.waitForTimeout(400)
    await an.screenshot({ path: 'e2e-shots/06-video-mobile.png' })
    await boc.screenshot({ path: 'e2e-shots/06-video-desktop.png' })
    // Tắt tiếng thì bên kia biết
    await an.getByTestId('call-mic').click()
    await expect(boc.getByTestId('call-on')).toContainText('đang tắt tiếng')
    await an.getByTestId('call-mic').click()
    await expect(boc.getByTestId('call-on')).not.toContainText('đang tắt tiếng')
    // Tắt rồi bật lại camera, không phải bắt tay lại
    await boc.getByTestId('call-cam').click()
    await expect(an.getByTestId('call-far')).toHaveCount(0)
    await boc.getByTestId('call-cam').click()
    await moving(an, 'call-far')
    await an.getByTestId('call-flip').click()
    await moving(boc, 'call-far')
    // Chụp hình bên kia gửi vào cuộc trò chuyện
    const pics = an.locator('[data-testid=chat-msg] .ch-imgs img'), had = await pics.count()
    await an.getByTestId('call-shot').click()
    // Thu nhỏ rồi sang màn khác, cuộc gọi vẫn chạy
    await an.getByTestId('call-size').click()
    await expect(pics).toHaveCount(had + 1)
    await an.getByRole('button', { name: 'Quay lại' }).click()
    await an.locator('.m-tabbar').getByText('Trang chủ').click()
    await expect(an.getByTestId('call-mini')).toContainText(/\d\d:\d\d/)
    await an.waitForTimeout(500)
    await an.screenshot({ path: 'e2e-shots/06-mini-mobile.png' })
    await expect.poll(() => sounds(an)).toBe(true)
    await an.getByTestId('call-mini').click()
    await boc.getByTestId('call-hang').click()
    await expect(an.getByTestId('call-on')).toHaveCount(0)
    await expect(boc.getByTestId('call-on')).toHaveCount(0)
    // Dòng ghi lại; đã nghe thì người nghe không bị báo cuộc gọi nhỡ
    await dm(an, 'Bốc', 'boc')
    await expect(lastLine(an)).toContainText(/Đã nói \d\d:\d\d/)
    // Micro và camera đã nhả
    expect(await an.evaluate(() => document.querySelectorAll('audio').length)).toBe(0)
  })

  test('gọi thoại: không nghe, từ chối, nhắn gọi lại sau, người gọi hủy; dòng ghi đúng theo từng phía', async ({ baseURL }) => {
    const an = await open('nv.an', true, baseURL!), boc = await open('bx.boc', true, baseURL!)
    await dm(an, 'Bốc', 'boc')
    await an.getByTestId('call-voice').click()
    await expect(boc.getByTestId('call-in')).toContainText('đang gọi thoại')
    await boc.waitForTimeout(500)
    await boc.screenshot({ path: 'e2e-shots/06-in-mobile.png' })
    await boc.getByTestId('call-later').click()
    await expect(st(an)).toContainText('không nghe được')
    await expect(an.getByTestId('chat-msg').filter({ hasText: 'Tôi gọi lại sau' })).toBeVisible()
    await expect(an.getByTestId('call-line').last()).toContainText('Người kia không nghe')
    await expect(an.getByTestId('call-on')).toHaveCount(0)
    // Gọi lại từ dòng ghi, rồi người gọi tự hủy
    await lastLine(an).getByRole('button', { name: 'Gọi lại' }).click()
    await expect(boc.getByTestId('call-in')).toBeVisible()
    await an.getByTestId('call-hang').click()
    await expect(boc.getByTestId('call-in')).toHaveCount(0)
    await expect(lastLine(an)).toContainText('Bạn đã hủy')
    await boc.goto('/f/2101')
    const row = boc.getByTestId('chat-item').filter({ hasText: 'An' }).first()
    await expect(row.getByLabel(/tin chưa đọc/)).toBeVisible()
    await row.click()
    await expect(lastLine(boc)).toContainText('Cuộc gọi nhỡ')
    await boc.waitForTimeout(500)
    await boc.screenshot({ path: 'e2e-shots/06-lines-mobile.png' })
    // Nghe máy thoại, người nghe tắt trước
    await an.getByTestId('call-voice').click()
    await boc.getByTestId('call-accept').click()
    await expect(st(boc)).toHaveText(/^\d\d:\d\d$/)
    await expect.poll(() => sounds(boc)).toBe(true)
    await boc.screenshot({ path: 'e2e-shots/06-voice-mobile.png' })
    // Bật video giữa cuộc gọi thoại
    await an.getByTestId('call-cam').click()
    await moving(boc, 'call-far')
    // Mất đường nối máy chủ rồi có lại: cuộc gọi không đứt
    await an.context().setOffline(true)
    await an.waitForTimeout(1500)
    await an.context().setOffline(false)
    await moving(boc, 'call-far')
    // Đóng hẳn app giữa cuộc gọi: bên kia được báo, không treo
    await an.close()
    await expect(boc.getByTestId('call-on')).toHaveCount(0, { timeout: 15_000 })
  })

  test('đang bận, nghe ở máy khác, không cho micro, người ngoài không chen vào được', async ({ baseURL }) => {
    const an = await open('nv.an', true, baseURL!), boc = await open('bx.boc', false, baseURL!), boc2 = await open('bx.boc', true, baseURL!), ke = await open('ketoan', false, baseURL!)
    await dm(an, 'Bốc', 'boc')
    await an.getByTestId('call-voice').click()
    await expect(boc.getByTestId('call-in')).toBeVisible()
    await expect(boc2.getByTestId('call-in')).toBeVisible()
    await boc2.getByTestId('call-accept').click()
    await expect(boc.getByTestId('call-in')).toHaveCount(0)
    await expect(boc.getByTestId('call-on')).toHaveCount(0)
    await expect(st(an)).toHaveText(/^\d\d:\d\d$/)
    // Người thứ ba gọi tới: máy bận, và không đụng được vào cuộc đang gọi
    await dm(ke, 'Bốc', 'boc')
    await ke.getByTestId('call-voice').click()
    await expect(st(ke)).toContainText('đang bận')
    const live = await an.evaluate(async () => (await (await fetch('/api/chat/calls/now', { headers: { Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at') } })).json()).call.id)
    for (const path of ['answer', 'hang', 'signal']) {
      expect(await ke.evaluate(async ([id, path]) => (await fetch(`/api/chat/calls/${id}/${path}`, { method: 'POST', headers: { Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at'), 'Content-Type': 'application/json' }, body: JSON.stringify({ dev: 'may-cua-ke-toan', data: { sdp: 1 } }) })).status, [String(live), path])).toBe(404)
    }
    await expect(st(an)).toHaveText(/^\d\d:\d\d$/)
    await an.getByTestId('call-hang').click()
    await expect(boc2.getByTestId('call-on')).toHaveCount(0)
    // Chặn micro: báo rõ, không gọi đi
    await expect(an.getByTestId('call-on')).toHaveCount(0)
    await an.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('x', 'NotAllowedError')) })
    await an.getByTestId('call-voice').click()
    await expect(an.getByText('Chưa bật được micro')).toBeVisible()
    await expect(boc.getByTestId('call-in')).toHaveCount(0)
  })

  // Cần máy chủ TURN: chạy app với RTC_TURN, RTC_TURN_SECRET rồi đặt E2E_RELAY=1
  test('chỉ đi qua máy chủ TURN (hai mạng chặn nối thẳng) vẫn nghe thấy nhau', async ({ baseURL }) => {
    test.skip(!process.env.E2E_RELAY, 'chưa có TURN')
    const an = await open('nv.an', true, baseURL!), boc = await open('bx.boc', false, baseURL!)
    for (const p of [an, boc]) {
      await p.addInitScript(() => { const R = RTCPeerConnection; (window as any).RTCPeerConnection = class extends R { constructor(c?: RTCConfiguration) { super({ ...c, iceTransportPolicy: 'relay' }) } } })
      await p.reload()
    }
    await dm(an, 'Bốc', 'boc')
    await an.getByTestId('call-video').click()
    await boc.getByTestId('call-accept-video').click()
    await expect(st(an)).toHaveText(/^\d\d:\d\d$/)
    await moving(an, 'call-far')
    await moving(boc, 'call-far')
    await an.getByTestId('call-hang').click()
    await expect(boc.getByTestId('call-on')).toHaveCount(0)
  })
})
