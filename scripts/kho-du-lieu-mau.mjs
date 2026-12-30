// Dựng dữ liệu mẫu cho phần kho bằng cách thao tác trên màn hình như người dùng (không gọi API, không ghi thẳng cơ sở dữ liệu).
// Chạy từ gốc repo khi app đang bật:  BASE=http://localhost:5200 node scripts/kho-du-lieu-mau.mjs
// Đăng nhập bằng KHO_USER / KHO_PW, không khai thì lấy ADMIN_USERNAME / ADMIN_PASSWORD trong .env. Chạy lại: kho, kệ, hàng đã có thì bỏ qua; đã có phiếu thì không lập thêm.
import { readFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const { chromium } = createRequire(new URL('../frontend/package.json', import.meta.url))('@playwright/test')
const env = (k) => { try { return readFileSync(new URL('../.env', import.meta.url), 'utf8').match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '') } catch { return undefined } }
const BASE = process.env.BASE ?? 'http://localhost:5200', SHOTS = process.env.SHOTS
const USER = process.env.KHO_USER ?? env('ADMIN_USERNAME') ?? 'admin', PWS = [process.env.KHO_PW, env('ADMIN_PASSWORD')].filter(Boolean)

const SITES = [
  ['KNL', 'Kho nguyên liệu', 'Vật tư', 'Nhà xưởng 1'],
  ['KTP', 'Kho thành phẩm', 'Thành phẩm', 'Nhà xưởng 2'],
  ['KPT', 'Kho phụ tùng', 'Phụ tùng', 'Phòng cơ điện'],
]
// kho, mã, tên, loại kệ (trống = khu), số khoang, số tầng, sức chứa khu (m³)
const PLACES = [
  ['KNL', 'NHAN', 'Khu nhận hàng', '', 0, 0, 80], ['KNL', 'A01', 'Kệ hạt nhựa 1', 'Kệ pallet', 4, 4], ['KNL', 'A02', 'Kệ hạt nhựa 2', 'Kệ pallet', 4, 4], ['KNL', 'S01', 'Sàn hàng bao', 'Sàn xếp chồng', 4, 3],
  ['KTP', 'XUAT', 'Khu chờ xuất', '', 0, 0, 60], ['KTP', 'B01', 'Kệ thành phẩm 1', 'Kệ pallet', 5, 4], ['KTP', 'B02', 'Kệ thành phẩm 2', 'Kệ pallet', 3, 4],
  ['KPT', 'C01', 'Tủ phụ tùng', 'Kệ trung tải', 5, 6],
]
// mã, tên, loại, nhóm, đơn vị, theo dõi, thứ tự xuất, tồn tối thiểu, SL/thùng, thùng/chỗ, kg, m³
const ITEMS = [
  ['PP-DEN', 'Hạt nhựa PP đen', 'Vật tư', 'Hạt nhựa', 'kg', 'Theo lô', 'FIFO', 3000, 25, 40, 1, 0.0014], ['PP-TRANG', 'Hạt nhựa PP trắng', 'Vật tư', 'Hạt nhựa', 'kg', 'Theo lô', 'FIFO', 2000, 25, 40, 1, 0.0014],
  ['PE-LD', 'Hạt nhựa LDPE', 'Vật tư', 'Hạt nhựa', 'kg', 'Theo lô', 'FIFO', 5000, 25, 40, 1, 0.0014], ['PHOI-ABS', 'Phôi nhựa ABS', 'Vật tư', 'Hạt nhựa', 'kg', 'Theo lô', 'LIFO', 500, 25, 40, 1, 0.0014],
  ['MAU-DO', 'Hạt màu đỏ', 'Vật tư', 'Phụ gia', 'kg', 'Theo lô', 'FEFO', 100, 25, 20, 1, 0.0014], ['UV-01', 'Phụ gia chống UV', 'Vật tư', 'Phụ gia', 'kg', 'Theo lô', 'FEFO', 50, 20, 20, 1, 0.0013],
  ['BAO-25', 'Bao dệt PP 25 kg', 'Vật tư', 'Bao bì', 'cái', 'Không theo dõi', 'FIFO', 2000, 500, 10, 0.09, 0.0002],
  ['THUNG-60', 'Thùng nhựa 60 lít', 'Thành phẩm', 'Thùng', 'cái', 'Theo lô', 'FIFO', 50, 10, 4, 2.4, 0.03], ['KHAY-L', 'Khay nhựa lớn', 'Thành phẩm', 'Khay', 'cái', 'Theo lô', 'FIFO', 100, 20, 10, 0.8, 0.005],
  ['PALLET-N', 'Pallet nhựa 1,2 × 1 m', 'Thành phẩm', 'Pallet', 'cái', 'Không theo dõi', 'FIFO', 20, 1, 10, 15, 0.12],
  ['VB-6205', 'Vòng bi 6205', 'Phụ tùng', 'Vòng bi', 'cái', 'Không theo dõi', 'FIFO', 20, 10, 10, 0.13, 0.0001], ['DAI-B52', 'Dây đai B52', 'Phụ tùng', 'Dây đai', 'sợi', 'Không theo dõi', 'FIFO', 10, 10, 5, 0.3, 0.0005], ['MOTOR-1K5', 'Động cơ 1,5 kW', 'Phụ tùng', 'Động cơ', 'cái', 'Theo serial', 'FIFO', 1, 1, 4, 14, 0.01],
]
// tiến độ: 0 nháp, 1 chờ duyệt, 2 sẵn sàng, 3 hoàn tất
const RECEIPTS = [
  { site: 'KNL', day: 2, partner: 'Công ty Nhựa Bình Minh', ref: 'PO-1201', to: 3, lines: [['PP-DEN', 5000, 'BM-1125', 24500], ['PP-TRANG', 3000, 'BM-1126', 26800], ['BAO-25', 8000, '', 2300]] },
  { site: 'KNL', day: 8, partner: 'Hóa chất Nam Phát', ref: 'PO-1208', to: 3, lines: [['MAU-DO', 400, 'NP-0711', 98000, '20/12/2026'], ['MAU-DO', 300, 'NP-0912', 99500, '30/06/2027'], ['UV-01', 200, 'NP-0933', 145000, '20/01/2027']] },
  { site: 'KNL', day: 15, partner: 'Công ty Nhựa Bình Minh', ref: 'PO-1215', to: 3, lines: [['PP-DEN', 2500, 'BM-1210', 24900], ['PE-LD', 4000, 'BM-1212', 27600], ['PHOI-ABS', 1500, 'BM-1213', 31000]] },
  { site: 'KPT', day: 10, partner: 'Cơ khí Tân Tiến', ref: 'PO-1210', to: 3, lines: [['VB-6205', 60, '', 42000], ['DAI-B52', 8, '', 85000], ['MOTOR-1K5', 'M15-2601,M15-2602,M15-2603', '', 3450000]] },
  { site: 'KTP', day: 18, type: 'Nhập thành phẩm sản xuất', ref: 'LSX-118', to: 3, lines: [['THUNG-60', 160, 'TP-1218', 118000], ['KHAY-L', 600, 'TP-1218K', 36000], ['PALLET-N', 40, '', 410000]] },
  { site: 'KTP', day: 28, type: 'Nhập thành phẩm sản xuất', ref: 'LSX-124', to: 2, lines: [['THUNG-60', 80, 'TP-1228', 118000]] },
  { site: 'KNL', day: 29, partner: 'Nhựa Đông Á', ref: 'PO-1229', to: 1, lines: [['PE-LD', 2000, 'DA-3390', 27900]] },
  { site: 'KNL', day: 30, partner: 'Hóa chất Nam Phát', ref: 'PO-1230', to: 0, lines: [['UV-01', 100, 'NP-1201', 146000, '30/09/2027']] },
]
const ISSUES = [
  { site: 'KNL', day: 16, type: 'Cấp vật tư sản xuất', partner: 'Tổ đùn', ref: 'LSX-118', to: 3, lines: [['PP-DEN', 1800], ['MAU-DO', 60], ['BAO-25', 1500]] },
  { site: 'KTP', day: 22, type: 'Xuất giao hàng', partner: 'Siêu thị Hòa Bình', ref: 'DH-0457', to: 3, lines: [['THUNG-60', 90], ['KHAY-L', 250]] },
  { site: 'KPT', day: 23, type: 'Cấp phụ tùng bảo trì', partner: 'Tổ cơ điện', ref: 'BT-031', to: 3, lines: [['VB-6205', 12], ['MOTOR-1K5', 1]] },
  { site: 'KNL', day: 29, type: 'Cấp vật tư sản xuất', partner: 'Tổ ép', ref: 'LSX-124', to: 2, lines: [['PP-TRANG', 1200], ['UV-01', 40]] },
  { site: 'KTP', day: 30, type: 'Xuất giao hàng', partner: 'Kho lạnh Miền Bắc', ref: 'DH-0466', to: 1, lines: [['PALLET-N', 15]] },
  { site: 'KNL', day: 30, type: 'Cấp vật tư sản xuất', partner: 'Tổ đùn', ref: 'LSX-126', to: 0, lines: [['PP-DEN', 600]] },
]
const MOVES = [
  { site: 'KTP', dest: 'KTP', day: 24, place: 'XUAT', to: 3, note: 'Gom hàng chờ giao', lines: [['KHAY-L', 1]] },
  { site: 'KNL', dest: 'KNL', day: 30, place: 'NHAN', to: 1, note: 'Kiểm lại chất lượng', lines: [['PHOI-ABS', 1]] },
]

const br = await chromium.launch({ headless: !process.env.XEM, slowMo: process.env.XEM ? 250 : 0 })
const p = await (await br.newContext({ viewport: { width: 1366, height: 900 }, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', baseURL: BASE })).newPage()
p.setDefaultTimeout(12000)
const T = (id) => p.getByTestId(id), log = (...a) => console.log(new Date().toLocaleTimeString('vi-VN'), ...a)
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const shot = async (n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}.png` }) } }
const dd = '.ant-select-dropdown:not(.ant-select-dropdown-hidden)'
const pick = async (loc, text, exact) => {
  await loc.click()
  const input = loc.locator('input')
  if (await input.isEditable().catch(() => false)) await input.fill(text.replace(/ ·$/, ''))
  const o = p.locator(`${dd} .ant-select-item-option`)
  await (exact ? o.filter({ has: p.getByText(text, { exact: true }) }) : o.filter({ hasText: text })).first().click()
}
const field = (root, label) => root.locator('.tv-l', { hasText: label }).first()
const gone = (loc) => loc.waitFor({ state: 'hidden' })
const idle = async () => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(150) }
const rows = () => p.locator('.ant-table-row')
const go = async (code, q = '') => { await p.goto(`/f/${code}${q}`); await p.locator('.ph').waitFor(); await idle() }

try {
  let inn = false
  for (const pw of PWS) {
    await p.goto('/'); await T('login-username').fill(USER); await T('login-password').fill(pw); await T('login-submit').click()
    inn = await p.locator('.side').waitFor({ timeout: 5000 }).then(() => true, () => false)
    if (inn) break
  }
  if (!inn) throw new Error('Không đăng nhập được. Đặt KHO_USER và KHO_PW rồi chạy lại.')

  await go('1717')
  for (const [code, name, kind, addr] of SITES) {
    if (await p.locator('.chip', { hasText: `${code} ·` }).count()) continue
    await T('wh-add-site').click()
    const f = p.locator('.m-sheet').last()
    await T('wh-site-code').fill(code); await T('wh-site-name').fill(name); await pick(field(f, 'Loại hàng chứa').locator('.ant-select'), kind, true)
    await field(f, 'Địa chỉ').locator('input').fill(addr)
    await T('wh-site-save').click(); await gone(T('wh-site-save')); await idle(); log('Kho', code)
  }
  for (const [site, code, name, rack, sec, lev, cap] of PLACES) {
    await p.locator('.chip', { hasText: `${site} ·` }).click(); await idle()
    await p.locator('.wh-node').first().click()
    if (await p.locator('.wh-node b').filter({ hasText: new RegExp(`^${code}$`) }).count()) continue
    await T(rack ? 'wh-add-rack' : 'wh-add-area').click()
    await T('wh-unit-code').fill(code); const f = p.locator('.m-sheet').last(); await field(f, 'Tên').locator('input').fill(name)
    if (rack) { await pick(T('wh-rack-kind'), rack, true); await T('wh-r-sections').fill(String(sec)); await T('wh-r-levels').fill(String(lev)) } else await field(f, 'Sức chứa').locator('input').fill(String(cap))
    if (code === 'A01') await shot('1-them-ke')
    await T('wh-unit-save').click(); await gone(T('wh-unit-save')); await idle(); log('  vị trí', site, code)
  }

  await go('1718')
  for (const [code, name, kind, cat, unit, track, policy, min, carton, pallet, kg, m3] of ITEMS) {
    const find = p.locator('.ph input').first()
    await find.fill(code); await p.waitForTimeout(250)
    if (await rows().filter({ has: p.getByText(code, { exact: true }) }).count()) continue
    await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
    const f = p.locator('.m-sheet').last(), n = (id, v) => T(id).fill(String(v).replace('.', ','))
    await T('wh-item-code').fill(code); await T('wh-item-name').fill(name)
    await field(f, 'Đơn vị').locator('input').fill(unit); await pick(field(f, 'Loại hàng').locator('.ant-select'), kind, true); await field(f, 'Nhóm').locator('input').fill(cat)
    if (track !== 'Không theo dõi') await pick(T('wh-tracking'), track, true)
    if (policy !== 'FIFO') await pick(field(f, 'Thứ tự xuất').locator('.ant-select'), `(${policy})`)
    await n('wh-min_stock', min); await n('wh-per_carton', carton); await n('wh-per_pallet', pallet); await n('wh-weight', kg); await n('wh-volume', m3)
    if (code === 'PP-DEN') await shot('2-them-hang')
    await T('wh-item-save').click(); await gone(T('wh-item-save')); await idle(); log('Mặt hàng', code)
  }

  const drawer = p.locator('.ant-drawer-content')
  const start = async (code, d) => {
    await go(code, '?doc=new')
    await pick(T('wh-doc-site'), `${d.site} ·`)
    if (d.dest && d.dest !== d.site) await pick(T('wh-doc-to'), `${d.dest} ·`)
    if (d.type) await pick(field(drawer, /^Loại/).locator('.ant-select'), d.type, true)
    await field(drawer, 'Ngày').locator('input').click()
    await p.locator('.ant-picker-dropdown:visible .ant-picker-cell-in-view').filter({ hasText: new RegExp(`^${d.day}$`) }).click()
    if (d.partner) await field(drawer, /^(Nhà cung cấp|Bộ phận)/).locator('input').fill(d.partner)
    if (d.ref) await field(drawer, 'Số tham chiếu').locator('input').fill(d.ref)
    if (d.note) await field(drawer, 'Ghi chú').locator('input').fill(d.note)
    await drawer.locator('.ant-drawer-title').click() // đóng danh sách gợi ý; không dùng Esc vì app sẽ hỏi đóng phiếu
    await T('wh-doc-site').waitFor()
  }
  const finish = async (code, d) => {
    await T(d.to ? 'wh-doc-submit' : 'wh-doc-save').click()
    const t = p.locator('.ant-message-notice', { hasText: /Đã lưu/ }).last(); await t.waitFor()
    const no = (await t.innerText()).match(/[A-Z]{3}-\d{4}-\d+/)[0]
    for (let s = 1; s < d.to; s++) { // duyệt, rồi hoàn tất
      await go(code); await p.locator('.wh-filter input').first().fill(no); await rows().first().click()
      await T('wh-doc-next').click()
      if (s === 2) await p.locator('.ant-modal-confirm .ant-btn-primary').click()
      await p.locator('.ant-message-notice', { hasText: s === 2 ? 'Đã hoàn tất' : 'Đã duyệt' }).last().waitFor(); await idle()
    }
    log(' ', no, d.site, ['nháp', 'chờ duyệt', 'sẵn sàng', 'hoàn tất'][d.to])
  }
  const has = async (code) => { await go(code); return (await rows().count()) > 0 }

  if (await has('1712')) log('Đã có phiếu nhập, không lập thêm')
  else for (const [i, d] of RECEIPTS.entries()) {
    await start('1712', d)
    for (const [n, [item, qty, lot, cost, exp]] of d.lines.entries()) {
      await pick(T('wh-add-item'), `${item} ·`)
      const l = T('wh-line').nth(n)
      if (typeof qty === 'string') { await l.getByTestId('wh-serials').locator('input').fill(qty + ','); await p.keyboard.press('Enter') } else await l.getByTestId('wh-qty').fill(String(qty))
      if (lot) await l.getByTestId('wh-lotno').fill(lot)
      await field(l, 'Đơn giá').locator('input').fill(String(cost))
      if (exp) { const e = field(l, 'Hạn dùng').locator('input'); await e.click(); await e.fill(exp); await e.press('Enter') }
    }
    for (const b = drawer.getByRole('button', { name: /tách thành/ }); await b.count();) await b.first().click()
    await T('wh-auto').click(); await p.locator('.ant-message-notice', { hasText: 'Đã xếp chỗ' }).last().waitFor(); await idle()
    if (i === 0) await shot('3-phieu-nhap')
    await finish('1712', d)
  }
  if (await has('1713')) log('Đã có phiếu xuất, không lập thêm')
  else for (const [i, d] of ISSUES.entries()) {
    await start('1713', d)
    await T('wh-add-lots').click()
    for (const [item, qty] of d.lines) {
      await pick(T('wh-pick-item'), `${item} ·`)
      await T('wh-allot-qty').fill(String(qty)); await T('wh-allot').click(); await gone(T('wh-allot'))
    }
    if (i === 0) await shot('4-chia-lo')
    await p.getByTestId('sheet-x').last().click(); await gone(T('wh-lots-add'))
    if (i === 0) await shot('5-phieu-xuat')
    await finish('1713', d)
  }
  if (await has('1714')) log('Đã có phiếu chuyển, không lập thêm')
  else for (const d of MOVES) {
    await start('1714', d)
    await T('wh-add-lots').click()
    for (const [item, n] of d.lines) { await pick(T('wh-pick-item'), `${item} ·`); for (let k = 0; k < n; k++) await p.locator('.m-sheet .ant-table-row .ant-checkbox-input').nth(k).check() }
    await T('wh-lots-add').click(); await gone(T('wh-lots-add'))
    for (let k = 0; k < (await T('wh-line').count()); k++) {
      await T('wh-at').nth(k).click(); await T('wh-place-kw').fill(d.place); await p.locator('.m-sheet .wh-kids button', { hasText: d.place }).first().click(); await gone(T('wh-place-kw'))
    }
    await finish('1714', d)
  }
  // Sơ đồ: vẽ tường kho và cửa bằng chuột quanh các kệ đã tự xếp
  for (const [site, name] of SITES) {
    await go('1719', '?m=2d'); await p.locator('.chip', { hasText: `${site} ·` }).click(); await T('wh-map').waitFor(); await idle()
    if (!(await p.getByText('Tự xếp', { exact: true }).count())) { log('Sơ đồ', site, 'đã có'); continue }
    await T('wm-edit').click()
    const drag = async (kind, x1, y1, x2, y2, label) => {
      await T('wm-draw').click(); await p.locator('.ant-dropdown:visible .ant-dropdown-menu-item').filter({ hasText: kind }).click()
      await p.mouse.move(x1, y1); await p.mouse.down(); await p.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 }); await p.mouse.move(x2, y2, { steps: 4 }); await p.mouse.up()
      await T('wm-zone-name').fill(label)
    }
    await p.getByRole('button', { name: 'Thu nhỏ' }).click(); await p.waitForTimeout(200)
    const bs = await p.locator('.fm-u .o').evaluateAll((e) => e.map((x) => { const r = x.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }))
    const L = Math.min(...bs.map((b) => b[0])) - 34, U = Math.min(...bs.map((b) => b[1])) - 40, R = Math.max(...bs.map((b) => b[2])) + 34, D = Math.max(...bs.map((b) => b[3])) + 48
    await drag('Phòng', L, U, R, D, name)
    await drag('Cửa xuất nhập', L + (R - L) * 0.42, D - 16, L + (R - L) * 0.6, D + 12, 'Cửa chính')
    await T('wm-save').click(); await p.locator('.ant-message-notice', { hasText: 'Đã lưu sơ đồ' }).last().waitFor(); log('Sơ đồ', site)
  }
  await go('1719', '?m=2d'); await shot('9-so-do-2d')
  await go('1711'); await shot('6-ton-kho'); log('Mặt hàng đang có tồn:', await p.locator('.stat .v').first().innerText(), '· giá trị tồn:', await p.locator('.stat .v').nth(1).innerText())
  await go('1717'); await p.locator('.chip', { hasText: 'KNL ·' }).click(); await idle(); await p.locator('.wh-node').nth(1).click(); await idle(); await shot('7-kho')
  await go('1712'); await p.locator('.wh-filter .ant-segmented-item').nth(1).click(); await shot('8-bang-phieu')
  log('XONG')
} catch (e) { console.log('HỎNG:', e.message.split('\n').slice(0, 8).join('\n')); if (SHOTS) await p.screenshot({ path: `${SHOTS}/hong.png` }); process.exitCode = 1 } finally { await br.close() }
