import { expect, test, type Page } from '@playwright/test'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Vào từng màn, bấm từng nút / dòng đầu; popup nào hiện ra cũng phải có nút tắt nằm trong màn hình và bấm là tắt.
// Bấm thử nút thật nên chỉ chạy trên CSDL thử, sau setup: npx playwright test --project=popup
const CODES = ['1001', '1002', '1003', '1004', '1005', '1006', '1101', '1102', '1103', '1104', '1105', '1106', '1201', '1202', '1203', '1204', '1206', '1301', '1302', '1303', '1304',
  '1401', '1402', '1403', '1404', '1405', '1501', '1502', '1503', '1504', '1505', '1506', '1507', '1601', '1602', '1603', '1604', '1605', '1711', '1712', '1713', '1714', '1717', '1718', '1719', '1801', '1802',
  '1901', '1902', '1903', '1904', '1905', '2001', '2002', '2003', '2004', '2005', '2006', '2007', '2008', '2009', '2010', '2011', '2101', '2102']
const BOX = '.ant-modal-content:visible, .ant-drawer-content:visible, .m-pop-body:visible, .ch-full:visible'
const CLOSE = '.ant-modal-close, .ant-drawer-close, [data-testid=sheet-x], [aria-label="Đóng"], [aria-label="Quay lại"]'
const TRY = '.m-fab, button, .ant-table-tbody .ant-table-row, .m-row, .m-card, .adm-list-item, .card, .kb-card, li[role=button], [role=button]'
const SKIP = /xóa|đăng xuất|khôi phục|chốt|đồng bộ|chạy|gửi|lưu|tải|excel|chấm công/i
const SHARDS = 4

async function calm(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {})
  await page.waitForTimeout(250)
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), null, { timeout: 3000 }).catch(() => {})
}

for (const vp of [{ name: 'm390', width: 390, height: 844, mobile: true }, { name: 'w1440', width: 1440, height: 900, mobile: false }])
  for (let s = 0; s < SHARDS; s++)
    test(`popup có nút X @ ${vp.name} ${s + 1}/${SHARDS}`, async ({ browser }) => {
      test.setTimeout(300_000)
      const ctx = await browser.newContext({ viewport: vp, isMobile: vp.mobile, hasTouch: vp.mobile, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
      const page = await ctx.newPage()
      page.setDefaultTimeout(3000)
      await login(page, ADMIN_USER, ADMIN_PW)
      const seen: string[] = [], bad: string[] = []
      for (const code of CODES.filter((_, i) => i % SHARDS === s)) {
        const url = `/f/${code}`
        await page.goto(url); await calm(page)
        const root = page.locator(vp.mobile ? '.m-app' : '.page').first()
        const names = await root.locator(TRY).evaluateAll((els) => els.map((e, i) => ({ i, n: ((e as HTMLElement).innerText || e.getAttribute('aria-label') || '').trim().split('\n')[0].slice(0, 40), k: e.tagName + (e.className?.toString().split(' ')[0] ?? ''),
          ok: (e as HTMLElement).offsetParent !== null && !(e as HTMLButtonElement).disabled && !e.closest('.m-tabbar,.m-top') })))
        const rows = new Set<string>()
        const pick = names.filter((x) => {
          if (!x.ok || SKIP.test(x.n)) return false
          const key = x.k.startsWith('BUTTONant') || !x.n ? x.k + x.n : x.k // dòng cùng loại chỉ thử một
          return !rows.has(key) && !!rows.add(key)
        }).slice(0, 14)
        for (const c of pick) {
          if (!page.url().endsWith(url)) { await page.goto(url); await calm(page) }
          if (!(await root.locator(TRY).nth(c.i).click({ timeout: 1500 }).then(() => true, () => false))) continue
          await page.waitForTimeout(300)
          const box = page.locator(BOX).last()
          if (!(await box.isVisible())) continue
          await calm(page)
          const at = `${vp.name}/${code} "${c.n}"`
          seen.push(at)
          const confirm = await box.locator('.ant-modal-confirm-btns').isVisible()
          const x = confirm ? box.locator('.ant-modal-confirm-btns button').first() : box.locator(CLOSE).first()
          const r = await x.boundingBox({ timeout: 1500 }).catch(() => null)
          if (!r || r.x < 0 || r.y < 0 || r.x + r.width > vp.width || r.y + r.height > vp.height) {
            bad.push(`${at}: không thấy nút X`)
            await page.screenshot({ path: `e2e-shots/popup-${vp.name}-${code}-${c.i}.png` })
          } else {
            await x.click().catch(() => bad.push(`${at}: không bấm được X`))
            if (!(await box.waitFor({ state: 'hidden' }).then(() => true, () => false))) bad.push(`${at}: bấm X không tắt`)
          }
          if (await page.locator(BOX).last().isVisible()) { await page.goto(url); await calm(page) }
        }
      }
      console.log(`${seen.length} popup\n` + seen.join('\n'))
      await ctx.close()
      expect(seen.length).toBeGreaterThan(0)
      expect(bad, bad.join('\n')).toEqual([])
    })
