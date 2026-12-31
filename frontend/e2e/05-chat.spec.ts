import { chromium, devices, expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { ADMIN_PW, ADMIN_USER, login, pick, toast, USER_PW } from './helpers'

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
    await expect(item).toContainText('Chờ nhận · Kế toán')
    await expect(item.getByLabel('1 tin chưa đọc')).toBeVisible()
    await item.click()
    await ke.getByRole('button', { name: 'Nhận trả lời' }).click()
    await expect(boc.getByTestId('chat-messages').getByText(/đã nhận trả lời/)).toBeVisible()
    await ke.getByTestId('chat-input').fill('Đã chi sáng nay rồi nhé')
    await ke.getByTestId('chat-input').press('Enter')
    await expect(msg(boc, 'Đã chi sáng nay')).toBeVisible()
    await expect(ke.getByTestId('chat-seen')).toBeVisible()
    await boc.screenshot({ path: 'e2e-shots/05-ask-mobile.png' })
    await ke.screenshot({ path: 'e2e-shots/05-inbox-desktop.png' })
    await ke.getByRole('button', { name: 'Đánh dấu xong' }).click()
    await expect(ke.getByTestId('chat-ask')).toContainText('Đã trả lời xong')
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
    await an.locator('.ch-panel').getByTestId('chat-item').first().click()
    await say(an, 'Mai anh đổi ca với em nhé')
    await boc.getByTestId('chat-item').filter({ hasText: 'đổi ca' }).click()
    // Nhấn giữ một tin trên điện thoại
    const b = msg(boc, 'đổi ca').locator('.b')
    await b.dispatchEvent('touchstart')
    await boc.getByRole('button', { name: 'Đã rõ' }).click()
    await expect(msg(an, 'đổi ca')).toContainText('Đã rõ')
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
    await an.getByTestId('ie-send').click()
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
    await expect(boc.getByTestId('chat-messages').getByText('Tin nhắn đã thu hồi')).toBeVisible()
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
    await expect(boc.getByTestId('chat-messages').getByText(/đã thêm .* vào đội/)).toBeVisible()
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

  test('đợt 2: đưa ảnh vào soát phiếu, giao thành việc, gửi thẻ, chuyển tiếp', async ({ browser }) => {
    test.setTimeout(120_000)
    const boc = await open(browser, 'bx.boc', USER_PW, true)
    const ad = await open(browser, ADMIN_USER, ADMIN_PW)
    const ke = await open(browser, 'ketoan')
    const act = async (p: Page, m: ReturnType<typeof msg>) => { await m.hover(); await m.getByRole('button', { name: 'Thao tác' }).click() }
    await tile(boc, 'Admin').click()
    // Thêm vài byte cuối tệp để mỗi lần chạy là một ảnh khác nhau (ảnh trùng bị từ chối)
    const jpg = Buffer.concat([readFileSync('e2e/fixtures/phieu-can.jpg'), Buffer.from(String(Date.now()))])
    await boc.getByTestId('chat-file').setInputFiles({ name: 'phieu.jpg', mimeType: 'image/jpeg', buffer: jpg })
    await boc.getByTestId('ie-send').click()
    await expect(boc.getByTestId('chat-msg').locator('img')).toHaveCount(1)
    await say(boc, 'Xe 29C cân lệch, nhờ kiểm tra lại\nChi tiết em gửi ảnh ở trên')
    await ad.getByTestId('chat-item').filter({ hasText: 'cân lệch' }).click()
    const photo = ad.getByTestId('chat-msg').filter({ has: ad.locator('img') })
    await act(ad, photo)
    await ad.getByRole('button', { name: 'Đưa ảnh vào soát phiếu cân' }).click()
    await expect(boc.getByTestId('chat-messages').getByText('đã đưa 1 ảnh vào soát phiếu cân')).toBeVisible()
    await act(ad, photo)
    await ad.getByRole('button', { name: 'Đưa ảnh vào soát phiếu cân' }).click()
    await toast(ad, /đã gửi lúc/) // bấm lần hai: báo trùng, không tạo thêm phiếu

    await act(ad, msg(ad, 'cân lệch'))
    await ad.getByRole('button', { name: 'Giao thành việc' }).click()
    await expect(ad.getByTestId('task-title')).toHaveValue('Xe 29C cân lệch, nhờ kiểm tra lại')
    await expect(ad.getByTestId('task-desc')).toHaveValue(/Từ tin nhắn của Hoàng Văn Bốc/)
    await pick(ad, ad.getByTestId('task-assignees'), 'Nguyễn Văn An')
    await ad.keyboard.press('Escape')
    await ad.getByTestId('task-save').click()
    await expect(boc.getByTestId('chat-card')).toContainText('Nguyễn Văn An')
    await expect(ad.getByTestId('chat-card')).toContainText('Xe 29C cân lệch')

    await ad.getByRole('button', { name: 'Gửi kèm' }).click()
    await ad.screenshot({ path: 'e2e-shots/05-attach.png' })
    await ad.getByRole('button', { name: /Phiếu cân$/ }).click()
    await ad.getByTestId('card-pick').first().click()
    await expect(boc.getByTestId('chat-card').filter({ hasText: 'Phiếu cân' })).toBeVisible()
    // Công nhân không có quyền 1502: chỉ xem tóm tắt, không bấm mở được
    await expect(boc.locator('button.ch-card').filter({ hasText: 'Phiếu cân' })).toHaveCount(0)
    await boc.screenshot({ path: 'e2e-shots/05-cards-mobile.png' })

    await act(ad, photo)
    await ad.screenshot({ path: 'e2e-shots/05-actions.png' })
    await ad.getByRole('button', { name: 'Chuyển tiếp' }).click()
    // Chọn hai nơi, gửi một lần
    await ad.locator('.ch-panel').getByTestId('chat-item').filter({ hasText: 'Kế toán' }).first().click()
    await ad.locator('.ch-panel').getByTestId('chat-item').filter({ hasText: 'Nguyễn Văn An' }).click()
    await ad.screenshot({ path: 'e2e-shots/05-forward-pick.png' })
    await ad.getByTestId('forward-send').click()
    await toast(ad, /Đã chuyển tiếp tới 2 nơi/)
    await ke.getByTestId('chat-item').filter({ hasText: 'Chờ nhận' }).filter({ hasText: 'admin' }).first().click()
    await expect(ke.getByTestId('chat-messages').getByText('Chuyển tiếp từ Hoàng Văn Bốc')).toBeVisible()
    await expect.poll(() => ke.getByTestId('chat-msg').locator('img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    await ke.screenshot({ path: 'e2e-shots/05-forward.png' })

    await ad.locator('button.ch-card').filter({ hasText: 'Phiếu cân' }).click()
    await expect(ad).toHaveURL(/\/f\/1502\?id=\d+/)
    // Việc không giao cho mình: báo lý do, không treo
    await boc.locator('button.ch-card').filter({ hasText: 'cân lệch' }).click()
    await toast(boc, /không có quyền xem/)
    await expect(boc).toHaveURL(/\/f\/1303$/)
  })

  test('đợt 2: quyền của thẻ, chuyển tiếp, tệp đính kèm, hạn lưu và địa chỉ nhận thông báo', async ({ request }) => {
    const [boc, an, ke, ad] = [await token(request, 'bx.boc'), await token(request, 'nv.an'), await token(request, 'ketoan'), await token(request, ADMIN_USER, ADMIN_PW)]
    const call = async (method: string, h: any, u: string, data?: any) => { const r = await request.fetch('/api' + u, { method, headers: h, data }); return { s: r.status(), b: await r.json().catch(() => null) } }
    const dm = (await call('GET', an, '/chat/rooms')).b.rooms.find((r: any) => r.kind === 'DM' && r.peer_name === 'Hoàng Văn Bốc').id
    const m = (await call('GET', an, `/chat/rooms/${dm}/messages`)).b.messages.find((x: any) => x.files.length)
    const keId = (await call('GET', ke, '/me')).b.user_id
    // Ảnh, tệp đã gửi trong phòng: người trong phòng xem được, người ngoài và quản trị thì không; tin thu hồi không còn
    const pics = (await call('GET', an, `/chat/rooms/${dm}/files?kind=image`)).b
    expect(pics.files.map((x: any) => x.id)).toContain(m.files[0].id)
    expect((await call('GET', an, `/chat/rooms/${dm}/files?kind=file`)).b.files).toEqual([])
    for (const h of [ke, ad]) expect((await call('GET', h, `/chat/rooms/${dm}/files?kind=image`)).s).toBe(404)
    expect((await call('GET', ad, '/chat/cards?kind=TASK&q=')).b[0].rows.map((x: any) => x[0])).toEqual(['Mã', 'Người làm', 'Hạn'])
    // Người ngoài không chuyển tiếp / lấy ảnh từ phòng mình không thuộc về
    expect((await call('POST', ad, `/chat/messages/${m.id}/forward`, { user_id: keId, client_key: 'fwd-key-1' })).s).toBe(404)
    expect((await call('POST', ad, `/chat/messages/${m.id}/tickets`, {})).s).toBe(404)
    expect((await call('POST', an, `/chat/messages/${m.id}/tickets`, {})).s).toBe(403)
    // Thẻ: chỉ gửi được thứ mình được xem
    expect((await call('GET', boc, '/chat/cards?kind=TICKET&q=')).s).toBe(403)
    expect((await call('GET', ad, '/chat/cards?kind=LUONG&q=')).s).toBe(400)
    const task = (await call('GET', ad, '/chat/cards?kind=TASK&q=' + encodeURIComponent('can lech'))).b[0]
    expect(task.title).toContain('cân lệch')
    const bocDm = (await call('GET', boc, '/chat/rooms')).b.rooms.find((r: any) => r.kind === 'DM').id
    expect((await call('POST', boc, `/chat/rooms/${bocDm}/messages`, { client_key: 'card-key-1', card: { kind: 'TASK', id: task.id } })).s).toBe(404)
    expect((await call('POST', boc, `/chat/rooms/${bocDm}/messages`, { client_key: 'card-key-2', card: { kind: 'TICKET', id: 1 } })).s).toBe(403)
    // Gắn tệp của người khác vào việc hoặc đơn của mình để đọc trộm: bị chặn
    expect((await call('POST', ad, `/tasks/${task.id}/comments`, { content: 'x', file_id: m.files[0].id })).s).toBe(400)
    expect((await call('GET', ad, `/files/${m.files[0].id}`)).s).toBe(403)
    // Hạn lưu ảnh: số quá nhỏ bị từ chối
    expect((await call('PUT', ad, '/crud/1005/CHAT_PUSH_TEXT', { value: 'có' })).s).toBe(400)
    for (const value of ['1', '31', 'abc', '-5']) expect((await call('PUT', ad, '/crud/1005/CHAT_FILE_DAYS', { value })).s).toBe(400)
    expect((await call('PUT', ad, '/crud/1005/CHAT_FILE_DAYS', { value: '0' })).s).toBe(200)
    // Máy chủ không gửi thông báo tới địa chỉ lạ
    for (const endpoint of ['http://localhost:5432/', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.com/x'])
      expect((await call('POST', an, '/push/subscribe', { endpoint, keys: { auth: 'a', p256dh: 'b' } })).s).toBe(400)
  })

  test('giao diện mới: tin chưa đọc, định dạng chữ, xem ảnh lớn, thông tin phòng, lọc và tìm', async ({ browser, request }) => {
    const [boc, an] = [await token(request, 'bx.boc'), await token(request, 'nv.an')]
    const anId = (await (await request.get('/api/me', { headers: an })).json()).user_id
    const room = (await (await request.post('/api/chat/open', { headers: boc, data: { user_id: anId } })).json()).id
    const send = (body: string, k: string, file_ids: number[] = []) => request.post(`/api/chat/rooms/${room}/messages`, { headers: boc, data: { body, client_key: `ui-key-${k}-${Date.now()}`, file_ids } })
    const p = await open(browser, 'nv.an', USER_PW, true)
    await p.getByTestId('chat-item').filter({ hasText: 'Hoàng Văn Bốc' }).first().click()
    await expect(p.getByTestId('chat-messages')).toBeVisible()
    await p.waitForTimeout(600)
    await p.getByRole('button', { name: 'Quay lại' }).click()
    const up = async (name: string, mimeType: string, buffer: Buffer) => (await (await request.post('/api/files', { headers: boc, multipart: { file: { name, mimeType, buffer } } })).json())[0].id
    const jpg = readFileSync('e2e/fixtures/phieu-can.jpg')
    const ids = [await up('a.jpg', 'image/jpeg', jpg), await up('b.jpg', 'image/jpeg', Buffer.concat([jpg, Buffer.from('b')])), await up('c.jpg', 'image/jpeg', Buffer.concat([jpg, Buffer.from('c')]))]
    await send('*Kế hoạch xe ngày 30/12*\n- 7:30: xe 29C lấy thép\n- 14:00: dọn bãi số 2\nCó gì gọi 0900 555 012', 'plan')
    await send('', 'imgs', ids)
    await send('', 'pdf', [await up('Biên bản giao hàng.pdf', 'application/pdf', Buffer.from('%PDF-1.4 test'))])

    // Danh sách: in đậm chưa đọc, lọc
    const item = p.getByTestId('chat-item').filter({ hasText: 'Hoàng Văn Bốc' }).first()
    await expect(item.getByLabel('3 tin chưa đọc')).toBeVisible()
    await p.getByRole('group', { name: 'Lọc' }).getByRole('button', { name: 'Chưa đọc' }).click()
    await expect(item).toBeVisible()
    await p.screenshot({ path: 'e2e-shots/05-new-list.png' })
    await item.click()
    // Vạch tin chưa đọc, chữ đậm, gạch đầu dòng, số điện thoại
    await expect(p.locator('.ch-nw')).toHaveText('Tin chưa đọc')
    const plan = msg(p, 'Kế hoạch xe')
    await expect(plan.locator('strong')).toHaveText('Kế hoạch xe ngày 30/12')
    await expect(plan.locator('li')).toHaveCount(2)
    await expect(plan.getByRole('link')).toHaveAttribute('href', 'tel:0900555012')
    await expect(p.locator('.ch-imgs.n3 img')).toHaveCount(3)
    await expect.poll(() => p.locator('.ch-imgs.n3 img').last().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
    await p.waitForTimeout(500)
    await p.screenshot({ path: 'e2e-shots/05-new-thread.png' })
    // Giữ tin: thao tác nằm cạnh tin
    await plan.locator('.b').dispatchEvent('touchstart')
    await expect(p.getByRole('dialog', { name: 'Thao tác với tin này' })).toBeVisible()
    await p.screenshot({ path: 'e2e-shots/05-new-menu.png' })
    await p.keyboard.press('Escape')
    await expect(p.getByRole('dialog')).toHaveCount(0)
    // Xem ảnh lớn đúng ảnh vừa bấm, chuyển tiếp từ đó
    await p.locator('.ch-imgs.n3 img').nth(1).click()
    await expect(p.locator('.ant-image-preview-img')).toHaveAttribute('src', new RegExp(`/files/${ids[1]}\\b`))
    await p.waitForTimeout(400)
    await p.screenshot({ path: 'e2e-shots/05-new-view.png' })
    await p.locator('.ch-vw').getByRole('button', { name: 'Chuyển tiếp' }).click()
    await expect(p.locator('.ch-pv')).toContainText('3 tệp đính kèm')
    await p.getByRole('button', { name: 'Đóng' }).click()
    // Khay dấu + và định dạng chữ
    await p.getByRole('button', { name: 'Gửi kèm' }).click()
    await p.screenshot({ path: 'e2e-shots/05-new-tray.png' })
    await p.getByRole('button', { name: 'Định dạng', exact: true }).click()
    await p.getByTestId('chat-input').fill('Gấp')
    await p.getByTestId('chat-input').selectText()
    await p.getByRole('button', { name: 'In đậm' }).click()
    await expect(p.getByTestId('chat-input')).toHaveValue('*Gấp*')
    await p.getByRole('button', { name: 'Gạch đầu dòng' }).click()
    await expect(p.getByTestId('chat-input')).toHaveValue('- *Gấp*')
    await p.getByTestId('chat-send').click()
    await expect(p.getByTestId('chat-msg').last().locator('li strong')).toHaveText('Gấp')
    await expect(p.locator('.ch-nw')).toHaveCount(0)
    // Thông tin: ảnh, tệp, thành viên, tìm trong phòng
    await p.getByTestId('chat-info').click()
    await expect(p.getByTestId('chat-pics').locator('img').first()).toBeVisible()
    await expect(p.locator('.ch-panel')).toContainText('Biên bản giao hàng.pdf')
    await expect(p.getByTestId('chat-member')).toHaveCount(2)
    await p.waitForTimeout(400)
    await p.screenshot({ path: 'e2e-shots/05-new-info.png' })
    await p.getByRole('button', { name: 'Tìm tin' }).click()
    await p.getByTestId('chat-find').fill('don bai')
    await expect(p.locator('.ch-panel mark')).toHaveText('dọn bãi')
    await p.locator('.ch-panel').getByTestId('chat-item').first().click()
    await expect(p.locator('.hit')).toContainText('dọn bãi số 2')
    await p.getByRole('button', { name: 'Quay lại' }).click()
    await p.getByTestId('chat-search').fill('xe')
    await expect(p.locator('.ch-list mark').first()).toBeVisible()
    await p.screenshot({ path: 'e2e-shots/05-new-find.png' })
    // Máy tính: ba cột
    const d = await open(browser, 'bx.boc')
    await d.setViewportSize({ width: 1440, height: 900 })
    await d.getByTestId('chat-item').filter({ hasText: 'Nguyễn Văn An' }).first().click()
    await d.getByTestId('chat-info').click()
    await expect(d.locator('.ch-info')).toContainText('Biên bản giao hàng.pdf')
    await d.waitForTimeout(500)
    await d.screenshot({ path: 'e2e-shots/05-new-desktop.png' })
  })

  test('đợt 2: bật thông báo đẩy, nhận khi app đóng, bấm vào mở đúng cuộc trò chuyện, đăng xuất thì ngừng', async ({ baseURL }) => {
    // Bản headless rút gọn luôn chặn thông báo, phải dùng Chromium đầy đủ
    const full = await chromium.launch({ channel: 'chromium' })
    const ctx = await full.newContext({ ...devices['Pixel 7'], locale: 'vi-VN', baseURL })
    await ctx.grantPermissions(['notifications'], { origin: new URL(baseURL!).origin })
    // Trình duyệt kiểm thử không có dịch vụ đẩy: giả phần đăng ký; tên miền không tồn tại nên không gửi gì ra ngoài
    await ctx.addInitScript(() => {
      let sub: any = null
      const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
      PushManager.prototype.getSubscription = async () => sub
      PushManager.prototype.subscribe = async (o: any) => {
        const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
        const keys = { p256dh: b64(await crypto.subtle.exportKey('raw', k.publicKey)), auth: b64(crypto.getRandomValues(new Uint8Array(16)).buffer) }
        const endpoint = 'https://e2e-khong-ton-tai.push.apple.com/' + Math.random().toString(36).slice(2)
        return (sub = { endpoint, options: { applicationServerKey: o.applicationServerKey.buffer }, toJSON: () => ({ endpoint, keys }), unsubscribe: async () => { sub = null; return true } })
      }
    })
    const p = await ctx.newPage()
    await login(p, 'nv.an', USER_PW)
    await p.goto('/f/2101')
    await p.evaluate(() => navigator.serviceWorker.ready)
    await expect(p.getByTestId('push-banner')).toBeVisible()
    await p.screenshot({ path: 'e2e-shots/05-push-mobile.png' })
    const done = p.waitForResponse((r) => r.url().endsWith('/api/push/subscribe'))
    await p.getByTestId('push-banner').getByRole('button', { name: 'Bật' }).click()
    expect((await done).status()).toBe(200)
    await expect(p.getByTestId('push-banner')).toHaveCount(0)

    // Đẩy thẳng một thông báo vào service worker như dịch vụ đẩy thật làm
    const cdp = await ctx.newCDPSession(p)
    let reg = ''
    cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { reg = e.registrations.find((r) => !r.isDeleted)?.registrationId ?? reg })
    await cdp.send('ServiceWorker.enable')
    await expect.poll(() => reg).not.toBe('')
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(baseURL!).origin, registrationId: reg, data: JSON.stringify({ title: 'Hoàng Văn Bốc', body: 'Có tin nhắn mới', url: '/f/2101?r=1', tag: 'room-1' }) })
    const shown = () => p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.tag, n.data?.url]))
    await expect.poll(shown).toEqual([['Hoàng Văn Bốc', 'Có tin nhắn mới', 'room-1', '/f/2101?r=1']])

    await p.locator('.m-tabbar').getByText('Thêm').click()
    await expect(p.getByTestId('push-switch').getByRole('switch')).toBeChecked()
    await p.getByTestId('push-switch').scrollIntoViewIfNeeded()
    await p.screenshot({ path: 'e2e-shots/05-push-switch.png' })
    const off = p.waitForResponse((r) => r.url().endsWith('/api/push/unsubscribe'))
    await p.getByText('Đăng xuất').click()
    expect((await off).status()).toBe(200)
    await expect(p.getByTestId('login-username')).toBeVisible()
    await full.close()
  })
})
