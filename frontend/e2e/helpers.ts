import { expect, type Locator, type Page } from '@playwright/test'

import { readFileSync } from 'node:fs'

/** Đọc biến từ file config gốc (../.env) để e2e dùng đúng tài khoản admin khai báo ở đó. */
function dotenv(key: string): string | undefined {
  try {
    const m = readFileSync(new URL('../../.env', import.meta.url), 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm'))
    return m?.[1].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '')
  } catch {
    return undefined
  }
}
export const ADMIN_USER = process.env.E2E_ADMIN_USER ?? dotenv('ADMIN_USERNAME') ?? 'admin'
/** Mật khẩu admin sau khi đăng nhập (nếu config bắt đổi mật khẩu lần đầu thì e2e đổi sang giá trị này). */
export const ADMIN_PW = process.env.E2E_ADMIN_PW ?? 'Admin@2026'
/** Mật khẩu admin trong config — dùng cho lần đăng nhập đầu. */
export const ADMIN_CFG_PW = dotenv('ADMIN_PASSWORD') ?? 'admin123'
export const USER_PW = 'Hrm@2026'

/** Đăng nhập; nếu bị bắt đổi mật khẩu (lần đầu) thì đổi sang mật khẩu mới. */
export async function login(page: Page, username: string, password: string, opts: { firstPassword?: string } = {}) {
  await page.goto('/')
  await page.evaluate(() => sessionStorage.clear())
  await page.context().clearCookies()
  await page.goto('/')
  await page.getByTestId('login-username').fill(username)
  await page.getByTestId('login-password').fill(opts.firstPassword ?? password)
  await page.getByTestId('login-submit').click()
  const pwOld = page.getByTestId('pw-old')
  const ready = page.locator('.side, .m-app')
  const err = page.locator('.ant-message-notice-error')
  await expect(pwOld.or(ready).or(err).first()).toBeVisible()
  if (opts.firstPassword && (await err.isVisible())) {
    // Đã đổi mật khẩu ở lần chạy trước
    await page.getByTestId('login-password').fill(password)
    await page.getByTestId('login-submit').click()
    await expect(pwOld.or(ready).first()).toBeVisible()
    opts = {}
  }
  if (await pwOld.isVisible()) {
    await pwOld.fill(opts.firstPassword ?? password)
    await page.getByTestId('pw-new').fill(password)
    await page.getByTestId('pw-confirm').fill(password)
    await page.getByTestId('pw-submit').click()
    await expect(ready.first()).toBeVisible()
  }
}

/** Mở tính năng bằng ô "Nhập mã" (Ctrl+K). */
export async function openCode(page: Page, code: string) {
  await page.keyboard.press('Control+k')
  const input = page.getByTestId('feature-search-input')
  await expect(input).toBeVisible()
  await input.fill(code)
  await input.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/f/${code}`))
  // Màn cũ được giữ lại tới khi màn mới có dữ liệu: chờ chuyển xong để không đếm trúng bản chụp
  await expect(page.locator('.ghost')).toHaveCount(0)
}

/** Chọn giá trị trong antd Select (gõ để lọc rồi chọn đúng nhãn). */
export async function pick(page: Page, select: Locator, text: string) {
  await select.click()
  const input = select.locator('input').first()
  const searchable = await select.evaluate((n) => n.classList.contains('ant-select-show-search'))
  if (searchable) await input.fill(text)
  const listId = await input.getAttribute('aria-controls')
  const dropdown = page.locator(`.ant-select-dropdown:has([id="${listId}"])`)
  const opt = dropdown.locator('.ant-select-item-option').filter({ hasText: text })
  // Ưu tiên khớp đúng nhãn, nếu không có thì khớp chứa
  const exact = dropdown.locator('.ant-select-item-option').filter({ hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
  await ((await exact.count()) ? exact.first() : opt.first()).click()
}

/** Ô của form Meta CRUD theo tên trường. */
export const fld = (page: Page, name: string) => page.locator('[data-testid="crud-form"]').getByTestId(`fld-${name}`)

export async function crudAdd(page: Page, values: Record<string, string | number | boolean | { pick: string } | { picks: string[] } | { date: string }>) {
  await page.getByTestId('crud-add').click()
  await expect(page.getByTestId('crud-form')).toBeVisible()
  await fillCrud(page, values)
  await page.getByTestId('crud-save').click()
  await expect(page.locator('.ant-message-notice').filter({ hasText: /Đã thêm|Đã lưu/ }).last()).toBeVisible()
  await expect(page.getByTestId('crud-form')).toBeHidden()
}

export async function fillCrud(page: Page, values: Record<string, any>) {
  for (const [k, v] of Object.entries(values)) {
    const el = fld(page, k)
    if (typeof v === 'boolean') {
      const on = (await el.getAttribute('aria-checked')) === 'true'
      if (on !== v) await el.click()
    } else if (v && typeof v === 'object' && 'pick' in v) {
      await pick(page, el, v.pick)
    } else if (v && typeof v === 'object' && 'picks' in v) {
      for (const p of v.picks) await pick(page, el, p)
      await page.keyboard.press('Escape')
    } else if (v && typeof v === 'object' && 'date' in v) {
      const inp = await inputOf(el)
      await inp.click()
      await inp.fill(v.date)
      await inp.press('Enter')
    } else {
      await (await inputOf(el)).fill(String(v))
    }
  }
}

export async function toast(page: Page, re: RegExp) {
  await expect(page.locator('.ant-message-notice').filter({ hasText: re }).last()).toBeVisible()
}

async function inputOf(el: Locator): Promise<Locator> {
  const tag = await el.evaluate((n) => n.tagName)
  return tag === 'INPUT' || tag === 'TEXTAREA' ? el : el.locator('input').first()
}

/** Bấm vào ô có gợi ý (SuggestInput) rồi chọn một gợi ý theo nội dung. */
export async function pickSuggestion(page: Page, testId: string, text: string | RegExp) {
  await page.getByTestId(testId).click()
  const opt = page.locator('.sg-pop:visible .ant-select-item-option').filter({ hasText: text }).first()
  await expect(opt).toBeVisible()
  await opt.click()
}

/** dd/mm/yyyy của hôm nay + n ngày */
export function ddmm(offsetDays = 0, year?: number) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${year ?? d.getFullYear()}`
}
