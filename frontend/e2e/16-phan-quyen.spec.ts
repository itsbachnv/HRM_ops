import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login, USER_PW } from './helpers'

// 1002: nhóm quyền gán cho người và phòng ban, quyền riêng từng người đè lên nhóm. Cần dữ liệu 01-setup.
const say = (p: Page, t: string) => expect(p.locator('.ant-message').getByText(t).last()).toBeVisible()
const choose = async (p: Page, id: string, t: string) => {
  await p.getByTestId(id).click(); await p.keyboard.type(t)
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: t }).first().click()
}
const api = (p: Page, m: string, path: string, body?: object) => p.evaluate(async ([m, path, body]) => {
  const r = await fetch('/api' + path, { method: m as string, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + sessionStorage.getItem('hrm_at') }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json() }
}, [m, path, body] as const) as Promise<{ status: number; body: any }>
const ops = async (p: Page, code: string) => (await api(p, 'GET', '/me')).body.perms?.[code]?.ops ?? ''
const person = async (p: Page, name: string) => {
  await p.goto('/f/1002'); await p.getByTestId('perm-tab').getByText('Từng người').click(); await choose(p, 'perm-user', name)
  await expect(p.locator('.pq-in')).toBeVisible()
}
const box = (p: Page, code: string, op: string) => p.getByTestId(`perm-${code}-${op}`)

test.describe.configure({ mode: 'serial' })
test('từng người: cấp thêm, chặn, trả về theo nhóm; có hiệu lực ngay', async ({ page: p, browser }) => {
  const q = await (await browser.newContext()).newPage()
  await login(q, 'nv.an', USER_PW)
  const before = await ops(q, '1301')
  expect(before).toContain('V'); expect(await ops(q, '1718')).toBe('')

  await login(p, ADMIN_USER, ADMIN_PW); await person(p, 'nv.an')
  await p.getByTestId('perm-find').fill('1718'); await box(p, '1718', 'P').check(); await box(p, '1718', 'A').check()
  await expect(box(p, '1718', 'V')).toBeChecked() // có thao tác thì phải xem được
  await p.getByTestId('perm-find').fill('1301'); await box(p, '1301', 'V').uncheck()
  await expect(p.locator('.pq-c.less').first()).toBeVisible()
  await p.getByTestId('perm-save').click(); await say(p, 'Đã lưu phân quyền')
  expect(await ops(q, '1718')).toBe('VAP'); expect(await ops(q, '1301')).toBe('')
  expect((await api(q, 'GET', '/wh/items')).status).toBe(200)
  await q.goto('/f/1301'); await expect(q.locator('.ant-result-title')).toHaveText('Không có quyền')

  // Mở lại vẫn đúng, rồi trả cả hai màn về theo nhóm
  await person(p, 'nv.an'); await p.getByRole('button', { name: 'Chỉ quyền riêng (2)' }).click()
  await p.getByTestId('perm-back-1301').click(); await p.getByTestId('perm-back-1718').click()
  await p.getByTestId('perm-save').click(); await say(p, 'Đã lưu phân quyền')
  expect(await ops(q, '1301')).toBe(before); expect(await ops(q, '1718')).toBe('')
})

test('nhóm mới gán cho cả phòng ban; người trong phòng tự có quyền, bỏ gán thì mất', async ({ page: p, browser }) => {
  const q = await (await browser.newContext()).newPage()
  await login(q, 'nv.an', USER_PW); await login(p, ADMIN_USER, ADMIN_PW)
  const dept = (await api(p, 'GET', '/admin/perm-people')).body.find((x: any) => x.username === 'nv.an').dept, ten = 'Nhóm thử ' + Date.now().toString(36)
  await p.goto('/f/1002'); await p.getByRole('button', { name: 'Nhóm mới' }).click()
  await p.getByTestId('perm-new-name').fill(ten); await p.getByRole('button', { name: 'Tạo' }).click()
  await expect(p.getByRole('button', { name: ten })).toHaveClass(/primary/)
  await p.getByTestId('perm-find').fill('1711'); await box(p, '1711', 'X').check(); await p.getByTestId('perm-save').click(); await say(p, 'Đã lưu phân quyền')
  expect(await ops(q, '1711')).toBe('')
  await p.getByTestId('perm-members').click(); await choose(p, 'perm-depts', dept); await p.getByTestId('perm-members-save').click(); await say(p, 'Đã lưu thành viên')
  expect(await ops(q, '1711')).toBe('VX')
  await person(p, 'nv.an'); await expect(p.locator('.pq-in')).toContainText(`${ten} (theo phòng ban)`)
  const id = (await api(p, 'GET', '/admin/roles')).body.find((x: any) => x.name === ten).id
  expect((await api(p, 'DELETE', `/admin/roles/${id}`)).status).toBe(200)
  expect(await ops(q, '1711')).toBe('')
})

test('không tự nâng quyền: người được giao 1002 không sửa được mình, nhóm mình, nhóm ADMIN, không cấp quá quyền mình có', async ({ page: p, browser }) => {
  const q = await (await browser.newContext()).newPage()
  await login(q, 'quanly', USER_PW); await login(p, ADMIN_USER, ADMIN_PW)
  const us = (await api(p, 'GET', '/admin/perm-people')).body, uid = (n: string) => us.find((x: any) => x.username === n).id
  const rs = (await api(p, 'GET', '/admin/roles')).body, rid = (c: string) => rs.find((x: any) => x.code === c).id
  const own = (f: string, x: object) => ({ feature_code: f, V: null, A: null, E: null, D: null, P: null, X: null, scope: null, ...x })
  expect((await api(q, 'PUT', `/admin/users/${uid('nv.an')}/perms`, [])).status).toBe(403)
  expect((await api(p, 'PUT', `/admin/users/${uid('quanly')}/perms`, [own('1002', { V: true, E: true, scope: 'ALL' })])).status).toBe(200)
  try {
    expect((await api(q, 'PUT', `/admin/users/${uid('quanly')}/perms`, [own('1605', { V: true })])).status).toBe(403)
    expect((await api(q, 'PUT', `/admin/users/${uid(ADMIN_USER)}/perms`, [])).status).toBe(400)
    expect((await api(q, 'PUT', `/admin/users/${uid('nv.an')}/perms`, [own('1005', { V: true, E: true })])).status).toBe(403)
    expect((await api(q, 'PUT', `/admin/roles/${rid('MANAGER')}/perms`, [])).status).toBe(403)
    expect((await api(q, 'PUT', `/admin/roles/${rid('ADMIN')}/members`, { users: [uid('quanly')], depts: [] })).status).toBe(403)
    expect((await api(q, 'PUT', `/admin/roles/${rid('HR')}/members`, { users: [uid('quanly')], depts: [] })).status).toBe(403)
    await q.goto('/f/1002'); await q.getByRole('button', { name: /^MANAGER/ }).click(); await expect(q.getByText('Bạn đang ở nhóm này')).toBeVisible()
  } finally { await api(p, 'PUT', `/admin/users/${uid('quanly')}/perms`, []) }
  // Luôn còn quản trị
  expect((await api(p, 'PUT', `/admin/roles/${rid('ADMIN')}/members`, { users: [], depts: [] })).status).toBe(400)
  expect((await api(p, 'PUT', `/admin/roles/${rid('ADMIN')}/perms`, [])).status).toBe(400)
})
