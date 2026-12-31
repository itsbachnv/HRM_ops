import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import { ADMIN_PW, ADMIN_USER, login } from './helpers'

// Rà bố cục mọi màn ở nhiều độ rộng: tràn ngang, ô nhập bị bóp, nhãn/nút bị bẻ nhiều dòng, chữ bị cắt.
// Chạy: npx playwright test --project=layout   (cần dữ liệu từ 01-setup)
const CODES = ['1001', '1002', '1003', '1004', '1005', '1006', '1008', '1101', '1102', '1103', '1104', '1105', '1106', '1107', '1108',
  '1201', '1202', '1203', '1204', '1206', '1301', '1302', '1303', '1304', '1401', '1402', '1403', '1404', '1405',
  '1501', '1502', '1503', '1504', '1505', '1506', '1507', '1601', '1602', '1603', '1604', '1605', '1711', '1712', '1713', '1714', '1715', '1716', '1717', '1718', '1719', '1801', '1802', '1901', '1902', '1903', '1904', '1905', '2001', '2002', '2003', '2004', '2005', '2006', '2007', '2008', '2009', '2010', '2011', '2101', '2102']
const VIEWPORTS = [
  { name: 'w1440', width: 1440, height: 900 },
  { name: 'w1024', width: 1024, height: 768 },
  { name: 'w800', width: 800, height: 900 },
  { name: 'm390', width: 390, height: 844, mobile: true },
]
const OPENERS = ['.m-fab', '[data-testid=crud-add]', '[data-testid=task-add]', '[data-testid=trip-add]', '[data-testid=adj-add]', '.ph .acts .ant-btn-primary']
const SHOTS = 'e2e-shots/layout'

type Issue = { where: string; kind: string; detail: string }

// iPhone mở từ màn hình chính: đồng hồ chiếm 59px trên, vạch vuốt 34px dưới
const NOTCH = { top: 59, bottom: 34 }

async function audit(page: Page, where: string): Promise<Issue[]> {
  const found = await page.evaluate((notch) => {
    const out: { kind: string; detail: string }[] = []
    const vis = (el: Element) => {
      const r = el.getBoundingClientRect()
      const st = getComputedStyle(el)
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && !el.closest('[aria-hidden=true],.ant-select-dropdown,.ant-picker-dropdown,.ant-tooltip')
    }
    const name = (el: Element) => (el.textContent || (el as HTMLInputElement).placeholder || el.className.toString()).trim().slice(0, 40)
    const doc = document.scrollingElement!
    if (doc.scrollWidth > window.innerWidth + 2) out.push({ kind: 'tràn-ngang', detail: `trang rộng ${doc.scrollWidth}px > ${window.innerWidth}px` })
    // Điện thoại: không vùng nào phải kéo sang phải mới xem được
    if (window.innerWidth <= 760) for (const el of document.querySelectorAll('body *')) {
      if (el.clientWidth > 100 && el.scrollWidth > el.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(el).overflowX) && vis(el)) out.push({ kind: 'phải-kéo-ngang', detail: `${el.className} ${el.scrollWidth}/${el.clientWidth}` })
    }
    // Phần tử nằm lấn ra ngoài khung nhìn bên phải (trừ những thứ trong vùng cuộn ngang của bảng)
    for (const el of document.querySelectorAll('.ant-btn, .ant-input-affix-wrapper, .ant-select, .ant-picker, .ant-input-number, h1, .card, .ant-drawer-content-wrapper, .ant-modal')) {
      if (!vis(el) || el.closest('.ant-table-content, .ant-table-body, .tbl-scroll, .ant-tabs-nav-list')) continue
      const r = el.getBoundingClientRect()
      if (r.right > window.innerWidth + 2 || r.left < -2) out.push({ kind: 'lấn-khung', detail: `${el.tagName.toLowerCase()} "${name(el)}" ${Math.round(r.left)}→${Math.round(r.right)}` })
    }
    // Điện thoại: đầu và chân của khung đang mở không nằm dưới đồng hồ, tai thỏ hay vạch vuốt
    if (window.innerWidth <= 760) for (const el of document.querySelectorAll('.ant-drawer-title, .ant-drawer-close, .ant-drawer-header .ant-btn, .ant-drawer-footer .ant-btn, .sheet-head, .m-pop .ibtn, .tv-foot .ant-btn')) {
      if (!vis(el)) continue
      const r = el.getBoundingClientRect()
      if (r.top < notch.top) out.push({ kind: 'đè-đồng-hồ', detail: `"${name(el)}" cách mép trên ${Math.round(r.top)}px` })
      if (el.closest('.ant-drawer-footer, .tv-foot') && r.bottom > window.innerHeight - notch.bottom) out.push({ kind: 'đè-vạch-dưới', detail: `"${name(el)}" cách mép dưới ${Math.round(window.innerHeight - r.bottom)}px` })
    }
    // Ô nhập bị bóp quá hẹp
    for (const el of document.querySelectorAll('.ant-input:not(textarea), .ant-select, .ant-picker, .ant-input-number, .ant-input-affix-wrapper')) {
      if (!vis(el) || el.closest('.ant-input-affix-wrapper') && !el.classList.contains('ant-input-affix-wrapper')) continue
      if (el.closest('.ant-pagination')) continue
      const w = el.getBoundingClientRect().width
      if (w < 64) out.push({ kind: 'ô-hẹp', detail: `${Math.round(w)}px "${name(el) || (el.closest('[data-testid]') as HTMLElement)?.dataset.testid || ''}"` })
    }
    // Nhãn bị bẻ ≥3 dòng hoặc nút bị bẻ dòng
    for (const el of document.querySelectorAll('.ant-form-item-label > label, .small.muted, .ant-table-thead th, .ant-tabs-tab')) {
      if (!vis(el) || el.querySelector('div') || el.closest('tr')?.querySelector('th div') || el.closest('td')) continue // tiêu đề 2 dòng có chủ đích (vd T3 / 22/12)
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 18
      const h = el.getBoundingClientRect().height
      if (h > lh * 2.6 && (el.textContent || '').length < 40) out.push({ kind: 'nhãn-bẻ-dòng', detail: `"${name(el)}" cao ${Math.round(h)}px` })
    }
    for (const el of document.querySelectorAll('.ant-btn')) {
      if (!vis(el)) continue
      const r = el.getBoundingClientRect()
      if (el.scrollWidth > el.clientWidth + 2) out.push({ kind: 'nút-bị-cắt', detail: `"${name(el)}"` })
      else if (r.height > 46 && !el.classList.contains('ant-btn-lg') && !el.classList.contains('m-big') && !((el as HTMLElement).style.height) && !el.closest('.bigbtn,.clock-btn,.tv-foot,.tv-date,.m-bar')) out.push({ kind: 'nút-bẻ-dòng', detail: `"${name(el)}" cao ${Math.round(r.height)}` })
    }
    return out
  }, NOTCH)
  // Gộp trùng
  const seen = new Set<string>()
  return found.filter((f) => !seen.has(f.kind + f.detail) && seen.add(f.kind + f.detail)).map((f) => ({ where, ...f }))
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.waitForTimeout(350)
}

// Mỗi độ rộng chia bốn phần để chạy song song: --workers=6
for (const vp of VIEWPORTS) for (const part of [0, 1, 2, 3]) {
  test(`bố cục @ ${vp.name} ${part + 1}/4`, async ({ browser }) => {
    test.setTimeout(240_000)
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.mobile, hasTouch: !!vp.mobile, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' })
    const page = await ctx.newPage()
    if (vp.mobile) await (await ctx.newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride' as any, { insets: NOTCH })
    fs.mkdirSync(SHOTS, { recursive: true })
    await login(page, ADMIN_USER, ADMIN_PW)
    const issues: Issue[] = []
    let opened = 0
    for (const code of CODES.filter((_, i) => i % 4 === part)) {
      await page.goto(`/f/${code}`)
      await settle(page)
      issues.push(...(await audit(page, `${vp.name}/${code}`)))
      await page.screenshot({ path: `${SHOTS}/${vp.name}-${code}.png`, fullPage: true })
      // Mở form / drawer / modal của màn (nếu có)
      let opener = null
      for (const sel of OPENERS) {
        const l = page.locator(sel).first()
        if (await l.isVisible().catch(() => false)) { opener = l; break }
      }
      if (code === '1004') opener = page.locator('.ant-table-row').filter({ hasText: '1201' }).first()
      if (code === '1502' || code === '1503') opener = page.locator('.ant-table-row, .adm-list-item').first()
      if (opener && (await opener.isVisible().catch(() => false)) && (await opener.isEnabled())) {
        await opener.click()
        await settle(page)
        await page.waitForTimeout(400) // chờ hiệu ứng mở drawer/modal
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity), null, { timeout: 5000 }).catch(() => {})
        issues.push(...(await audit(page, `${vp.name}/${code}+form`)))
        await page.screenshot({ path: `${SHOTS}/${vp.name}-${code}-form.png`, fullPage: false })
        // Form nào mở ra cũng phải có nút X nằm trong màn hình, bấm là tắt
        const box = page.locator('.ant-modal-content:visible, .ant-drawer-content:visible, .m-sheet .m-pop-body:visible').last()
        if (await box.isVisible()) {
          opened++
          const x = box.locator('.ant-modal-close, .ant-drawer-close, [data-testid=sheet-x], [aria-label="Đóng"]').first()
          const r = await x.boundingBox({ timeout: 1500 }).catch(() => null)
          if (!r || r.y < 0 || r.x < 0 || r.x + r.width > vp.width || r.y + r.height > vp.height) issues.push({ where: `${vp.name}/${code}+form`, kind: 'thiếu-nút-X', detail: 'không thấy nút X' })
          else {
            await x.click()
            if (!(await box.waitFor({ state: 'hidden', timeout: 3000 }).then(() => true, () => false))) issues.push({ where: `${vp.name}/${code}+form`, kind: 'X-không-tắt', detail: 'bấm X mà form còn mở' })
          }
        }
        await page.keyboard.press('Escape')
        await page.waitForTimeout(250)
      }
    }
    console.log(`${vp.name}: đã mở và tắt thử ${opened} form`)
    expect(opened).toBeGreaterThan(1)
    fs.writeFileSync(`${SHOTS}/${vp.name}-${part + 1}-issues.json`, JSON.stringify(issues, null, 1))
    await ctx.close()
    expect(issues, issues.map((i) => `${i.where} · ${i.kind} · ${i.detail}`).join('\n')).toEqual([])
  })
}
