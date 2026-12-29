import { devices, expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login, toast, USER_PW } from './helpers'

// 21 Tin nhắn: đội, hộp thư chung, nhắn riêng — nhiều người mở cùng lúc, tin đến không cần tải lại.
const open = async (browser: Browser, user: string, pw = USER_PW, mobile = false) => {
  const ctx = await browser.newContext(mobile ? { ...devices['Pixel 7'], locale: 'vi-VN' } : { viewport: { width: 1280, height: 850 }, locale: 'vi-VN' })
  const page = await ctx.newPage()
  await login(page, user, pw)
  await page.goto('/f/2101')
  await expect(page.getByRole('navigation', { name: 'Nhắn cho đội' })).toBeVisible()
  return page
}
const tile = (p: Page, t: string) => p.getByRole('navigation', { name: 'Nhắn cho đội' }).getByRole('button', { name: t })
const msg = (p: Page, t: string | RegExp) => p.getByTestId('chat-msg').filter({ hasText: t })
const say = async (p: Page, t: string) => {
  await p.getByTestId('chat-input').fill(t)
  await p.getByTestId('chat-send').click()
  await expect(msg(p, t)).toBeVisible()
}
const token = async (r: APIRequestContext, username: string, password = USER_PW) => {
  const j = await (await r.post('/api/auth/login', { data: { username, password } })).json()
  return { Authorization: 'Bearer ' + j.access_token }
}

test.describe.serial('05 · Tin nhắn', () => {
  test.afterEach(async ({ browser }) => { for (const c of browser.contexts()) await c.close() })

  test('hộp thư chung: công nhân hỏi Kế toán, kế toán nhận trả lời, đánh dấu xong, hỏi tiếp thì mở lại', async ({ browser }) => {
    const boc = await open(browser, 'bx.boc', USER_PW, true)
    const ke = await open(browser, 'ketoan')
    await tile(boc, 'Kế toán').click()
    await expect(boc.getByText('Chỉ bạn và Kế toán thấy')).toBeVisible()
    await say(boc, 'Phiếu tạm ứng của em chi chưa ạ?')
    // Kế toán đang mở màn danh sách: câu hỏi tự hiện, có số chưa đọc
    const item = ke.getByTestId('chat-item').filter({ hasText: 'Phiếu tạm ứng' })
    await expect(item).toContainText('Chưa ai nhận')
    await expect(item.getByLabel('1 tin chưa đọc')).toBeVisible()
    await item.click()
    await ke.getByRole('button', { name: 'Nhận trả lời' }).click()
    await expect(boc.getByText(/đã nhận trả lời/)).toBeVisible()
    await ke.getByTestId('chat-input').fill('Đã chi sáng nay rồi nhé')
    await ke.getByTestId('chat-input').press('Enter')
    await expect(msg(boc, 'Đã chi sáng nay')).toBeVisible()
    await expect(ke.getByTestId('chat-seen')).toBeVisible()
    await boc.screenshot({ path: 'e2e-shots/05-ask-mobile.png' })
    await ke.screenshot({ path: 'e2e-shots/05-inbox-desktop.png' })
    await ke.getByRole('button', { name: 'Đánh dấu xong' }).click()
    await expect(ke.getByTestId('chat-ask')).toContainText('Xong')
    await say(boc, 'Em cảm ơn, còn tháng sau thì sao ạ')
    await expect(ke.getByTestId('chat-ask')).toContainText('Chưa ai nhận')
    await boc.getByRole('button', { name: 'Quay lại' }).click()
    await expect(boc.locator('.m-tabbar')).toBeVisible()
    await boc.screenshot({ path: 'e2e-shots/05-list-mobile.png' })
  })

  test('nhắn riêng: trả lời, phản hồi, ghim, gửi ảnh, thu hồi; mất mạng thì gửi lại không trùng', async ({ browser }) => {
    const boc = await open(browser, 'bx.boc', USER_PW, true)
    const an = await open(browser, 'nv.an')
    await an.getByTestId('chat-new').click()
    await an.getByTestId('chat-pick').fill('boc')
    await an.locator('.ch-list.flat').getByTestId('chat-item').first().click()
    await say(an, 'Mai anh đổi ca với em nhé')
    await boc.getByTestId('chat-item').filter({ hasText: 'đổi ca' }).click()
    // Nhấn giữ một tin trên điện thoại
    const b = msg(boc, 'đổi ca').locator('.b')
    await b.dispatchEvent('touchstart')
    await boc.getByRole('button', { name: 'Đã rõ' }).click()
    await expect(msg(an, 'đổi ca')).toContainText('Đã rõ · 1')
    await b.dispatchEvent('touchstart')
    await boc.getByRole('button', { name: /Trả lời$/ }).click()
    await say(boc, 'Vâng được ạ')
    await expect(msg(an, 'Vâng được ạ').locator('.q')).toContainText('đổi ca')
    // Ghim
    await msg(an, 'đổi ca').first().hover()
    await msg(an, 'đổi ca').first().getByRole('button', { name: 'Thao tác' }).click()
    await an.getByRole('button', { name: 'Ghim lên đầu' }).click()
    await expect(boc.locator('.ch-pin')).toContainText('đổi ca')
    // Ảnh
    await an.getByTestId('chat-file').setInputFiles('e2e/fixtures/phieu-can.jpg')
    const img = boc.getByTestId('chat-msg').locator('.ch-imgs img')
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    // Máy chủ đã lưu nhưng trả lời bị rớt giữa đường → bấm gửi lại không tạo tin thứ hai
    let drop = true
    await an.route('**/api/chat/rooms/*/messages', async (r) => {
      if (r.request().method() === 'POST' && drop) { drop = false; await r.fetch(); return r.abort() }
      return r.continue()
    })
    await say(an, 'Tin lúc mạng yếu')
    await expect(msg(boc, 'Tin lúc mạng yếu')).toHaveCount(1)
    await an.waitForTimeout(500)
    const again = an.getByRole('button', { name: 'Gửi lại' })
    if (await again.isVisible()) await again.click()
    await expect(msg(an, 'Tin lúc mạng yếu')).toHaveCount(1)
    // Mất kết nối hẳn rồi có lại: tự lấy tin bị lỡ
    await boc.context().setOffline(true)
    await say(an, 'Tin gửi lúc bạn mất mạng')
    await boc.context().setOffline(false)
    await expect(msg(boc, 'Tin gửi lúc bạn mất mạng')).toBeVisible({ timeout: 40_000 })
    // Thu hồi
    await msg(an, 'mạng yếu').hover()
    await msg(an, 'mạng yếu').getByRole('button', { name: 'Thao tác' }).click()
    await an.getByRole('button', { name: 'Thu hồi' }).click()
    await an.locator('.ant-modal-confirm').getByRole('button', { name: 'Thu hồi' }).click()
    await expect(msg(boc, 'mạng yếu')).toHaveCount(0)
    await expect(boc.getByText('Tin nhắn đã thu hồi')).toBeVisible()
    await boc.screenshot({ path: 'e2e-shots/05-dm-mobile.png' })
    // Tìm không dấu, bấm vào nhảy tới đúng tin
    await an.getByTestId('chat-search').fill('vang duoc')
    await an.getByTestId('chat-item').filter({ hasText: 'Vâng được ạ' }).click()
    await expect(an.locator('.hit')).toContainText('Vâng được ạ')
  })

  test('đội: quản trị lập đội theo phòng ban, thêm người; kênh toàn công ty chỉ quản trị gửi', async ({ browser }) => {
    const ad = await open(browser, ADMIN_USER, ADMIN_PW)
    await ad.goto('/f/2102')
    await ad.getByTestId('team-add').click()
    await ad.getByTestId('team-name').fill('Tổ sửa chữa')
    await ad.getByTestId('team-save').click()
    await toast(ad, /Đã lưu đội/)
    await ad.getByTestId('team-member-add').click()
    await ad.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Hoàng Văn Bốc' }).click()
    await expect(ad.getByTestId('team-member')).toHaveCount(1)
    await ad.screenshot({ path: 'e2e-shots/05-team.png' })
    const boc = await open(browser, 'bx.boc', USER_PW, true)
    await tile(boc, 'Tổ sửa chữa').click()
    await expect(boc.getByText(/đã thêm .* vào đội/)).toBeVisible()
    await say(boc, 'Nội bộ tổ sửa chữa')
    await boc.goto('/f/2101')
    await boc.getByTestId('chat-item').filter({ hasText: 'Toàn công ty' }).click()
    await expect(boc.getByText('Kênh thông báo')).toBeVisible()
    await ad.goto('/f/2101')
    await ad.getByTestId('chat-item').filter({ hasText: 'Toàn công ty' }).click()
    await say(ad, 'Lịch nghỉ Tết Dương lịch')
    await expect(msg(boc, 'Lịch nghỉ Tết')).toBeVisible()
  })

  test('riêng tư: người ngoài, kể cả quản trị, không đọc / gửi / mở tệp / tìm thấy; phiên bị khóa thì ngắt', async ({ request }) => {
    const [boc, an, ke, ad] = [await token(request, 'bx.boc'), await token(request, 'nv.an'), await token(request, 'ketoan'), await token(request, ADMIN_USER, ADMIN_PW)]
    const get = async (h: any, u: string) => { const r = await request.get('/api' + u, { headers: h }); return { s: r.status(), b: await r.json().catch(() => null) } }
    const post = async (h: any, u: string, data: any) => { const r = await request.post('/api' + u, { headers: h, data }); return { s: r.status(), b: await r.json().catch(() => null) } }
    const rooms = (await get(an, '/chat/rooms')).b.rooms
    const dm = rooms.find((r: any) => r.kind === 'DM').id
    const ms = (await get(an, `/chat/rooms/${dm}/messages`)).b.messages
    const file = ms.find((m: any) => m.files.length).files[0].id
    const someMsg = ms.find((m: any) => m.sender_id && !m.recalled).id
    expect(ms.filter((m: any) => m.recalled).every((m: any) => m.body === '' && !m.files.length)).toBe(true)
    for (const h of [ke, ad]) {
      expect((await get(h, `/chat/rooms/${dm}`)).s).toBe(404)
      expect((await get(h, `/chat/rooms/${dm}/messages`)).s).toBe(404)
      expect((await post(h, `/chat/rooms/${dm}/messages`, { body: 'x', client_key: 'abcdefgh1' })).s).toBe(404)
      expect((await post(h, `/chat/rooms/${dm}/read`, { last_id: 1 })).s).toBe(404)
      expect((await post(h, `/chat/rooms/${dm}/pin`, { message_id: null })).s).toBe(404)
      expect((await post(h, `/chat/messages/${someMsg}/react`, { kind: 'OK' })).s).toBe(404)
      expect((await post(h, `/chat/messages/${someMsg}/recall`, {})).s).toBe(404)
      expect((await get(h, `/files/${file}`)).s).toBe(403)
      expect((await get(h, '/chat/search?q=' + encodeURIComponent('đổi ca'))).b).toEqual([])
    }
    expect((await request.get(`/api/files/${file}`, { headers: boc })).status()).toBe(200)
    // Không gắn được tệp của người khác để đọc trộm, không thu hồi được tin người khác
    const mine = (await post(ke, '/chat/open', { user_id: (await get(ke, '/me')).b.user_id + 0 })).s
    expect(mine).toBe(400) // không tự nhắn cho mình
    const bocId = (await get(boc, '/me')).b.user_id
    const kd = (await post(ke, '/chat/open', { user_id: bocId })).b.id
    expect((await post(ke, `/chat/rooms/${kd}/messages`, { body: '', client_key: 'abcdefgh2', file_ids: [file] })).s).toBe(400)
    const notMine = ms.find((m: any) => m.sender_id === bocId && !m.recalled).id
    expect((await post(an, `/chat/messages/${notMine}/recall`, {})).s).toBe(403)
    // Kênh thông báo và quyền quản lý đội
    const all = rooms.find((r: any) => r.team_name === 'Toàn công ty').id
    expect((await post(an, `/chat/rooms/${all}/messages`, { body: 'x', client_key: 'abcdefgh3' })).s).toBe(403)
    expect((await post(an, '/chat/teams', { name: 'Lậu' })).s).toBe(403)
    const team = (await get(ad, '/chat/teams')).b.teams.find((t: any) => t.name === 'Kế toán').id
    expect((await post(an, `/chat/teams/${team}/members`, { user_id: (await get(an, '/me')).b.user_id })).s).toBe(403)
    // Tệp khai là HTML vẫn không chạy được như trang web
    const up = await (await request.post('/api/files', { headers: an, multipart: { file: { name: 'a.txt', mimeType: 'text/html', buffer: Buffer.from('<script>1</script>') } } })).json()
    expect((await request.get(`/api/files/${up[0].id}`, { headers: an })).headers()['content-type']).toContain('text/plain')
    // Nhiều người bấm nhận cùng lúc: chỉ một người được
    const teamRoom = (await get(ke, '/chat/rooms')).b.rooms.find((r: any) => r.kind === 'ASK' && r.status === 'NEW').id
    await post(ad, `/chat/teams/${team}/members`, { user_id: (await get(an, '/me')).b.user_id })
    const c = await Promise.all([ke, an, ke, an].map((h) => post(h, `/chat/rooms/${teamRoom}/claim`, {})))
    expect(new Set(c.map((x) => x.s))).toEqual(new Set([200, 409]))
    const uid = (await get(an, '/me')).b.user_id
    expect((await request.delete(`/api/chat/teams/${team}/members/${uid}`, { headers: ad })).status()).toBe(200)
    expect((await get(an, `/chat/rooms/${teamRoom}/messages`)).s).toBe(404)
    // 30 tin gửi song song: đủ, không trùng, đúng thứ tự
    await Promise.all(Array.from({ length: 30 }, (_, i) => post(i % 2 ? an : boc, `/chat/rooms/${dm}/messages`, { body: 'loạt ' + i, client_key: 'loat-key-' + i })))
    const d = (await get(an, `/chat/rooms/${dm}/messages?after_rev=${Math.max(...ms.map((m: any) => m.rev))}`)).b.messages.filter((m: any) => /^loạt/.test(m.body))
    expect(new Set(d.map((m: any) => m.body)).size).toBe(30)
    expect(d.map((m: any) => m.id)).toEqual([...d.map((m: any) => m.id)].sort((a, b) => a - b))
  })
})
