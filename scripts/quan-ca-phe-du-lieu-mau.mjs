// Dựng dữ liệu mẫu một quán cà phê bằng cách thao tác trên màn hình như người dùng: kho, nguyên liệu, phiếu nhập, 30 món bán, điểm bán có bàn, khuyến mãi, khách, hóa đơn.
// Chạy từ gốc repo khi app đang bật:  BASE=http://localhost:5200 node scripts/quan-ca-phe-du-lieu-mau.mjs
// Đăng nhập bằng KHO_USER / KHO_PW, không khai thì lấy ADMIN_USERNAME / ADMIN_PASSWORD trong .env. XEM=1 để nhìn trình duyệt chạy.
// Chạy lại: phần nào đã có thì bỏ qua; quán đã có hóa đơn thì không bán thêm.
import { readFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
const { chromium } = createRequire(new URL('../frontend/package.json', import.meta.url))('@playwright/test')
const env = (k) => { try { return readFileSync(new URL('../.env', import.meta.url), 'utf8').match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '') } catch { return undefined } }
const BASE = process.env.BASE ?? 'http://localhost:5200', SHOTS = process.env.SHOTS
const USER = process.env.KHO_USER ?? env('ADMIN_USERNAME') ?? 'admin', PWS = [process.env.KHO_PW, env('ADMIN_PASSWORD')].filter(Boolean)

const QUAN = 'Quán cà phê Mộc'
const SITES = [['KCF', 'Kho quán cà phê', 'Vật tư', 'Tầng trệt, sau quầy pha chế'], ['TBM', 'Tủ bánh, hàng bán sẵn', 'Thành phẩm', 'Cạnh quầy thu ngân']]
// kho, mã, tên, loại kệ (trống = khu), số khoang, số tầng, sức chứa khu (m³)
const PLACES = [
  ['KCF', 'KHO', 'Kệ hàng khô', 'Kệ trung tải', 3, 4], ['KCF', 'MAT', 'Tủ mát', '', 0, 0, 2], ['KCF', 'BAR', 'Quầy pha chế', '', 0, 0, 2],
  ['TBM', 'TU', 'Tủ bánh', '', 0, 0, 1], ['TBM', 'KE', 'Kệ trưng bày', '', 0, 0, 2],
]
// mã, tên, nhóm, đơn vị, tồn tối thiểu, theo lô
const ITEMS = [
  ['CF-ROB', 'Cà phê Robusta rang', 'Cà phê, trà', 'g', 5000, 1], ['CF-ARA', 'Cà phê Arabica rang', 'Cà phê, trà', 'g', 3000, 1],
  ['TRA-DEN', 'Trà đen', 'Cà phê, trà', 'g', 1000, 1], ['TRA-OLONG', 'Trà ô long', 'Cà phê, trà', 'g', 1000, 1], ['TRA-NHAI', 'Trà nhài', 'Cà phê, trà', 'g', 1000, 1],
  ['BOT-MATCHA', 'Bột matcha', 'Bột', 'g', 1500, 1], ['BOT-CACAO', 'Bột cacao', 'Bột', 'g', 800, 1],
  ['SUA-DAC', 'Sữa đặc', 'Sữa', 'g', 5000, 1], ['SUA-TUOI', 'Sữa tươi không đường', 'Sữa', 'ml', 12000, 1], ['KEM-BEO', 'Kem béo', 'Sữa', 'ml', 3000, 1], ['SUA-CHUA', 'Sữa chua', 'Sữa', 'g', 3000, 1],
  ['SIRO-DAO', 'Siro đào', 'Siro, topping', 'ml', 1000, 1], ['SIRO-VAI', 'Siro vải', 'Siro, topping', 'ml', 1000, 1], ['DAO-NGAM', 'Đào ngâm', 'Siro, topping', 'g', 2000, 1], ['VAI-NGAM', 'Vải ngâm', 'Siro, topping', 'g', 2000, 1], ['TRAN-CHAU', 'Trân châu đen', 'Siro, topping', 'g', 2000, 1],
  ['CAM', 'Cam tươi', 'Trái cây', 'g', 5000, 0], ['CHANH', 'Chanh tươi', 'Trái cây', 'g', 1500, 0], ['BO', 'Bơ', 'Trái cây', 'g', 2000, 0], ['XOAI', 'Xoài', 'Trái cây', 'g', 2000, 0],
  ['DUONG', 'Đường cát', 'Khác', 'g', 5000, 0], ['LY-NHUA', 'Ly nhựa có nắp', 'Vật dụng', 'cái', 500, 0], ['LY-GIAY', 'Ly giấy nóng', 'Vật dụng', 'cái', 300, 0],
]
const day = (n) => { const d = new Date(Date.now() + n * 864e5); return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) }
const ago = (n) => Math.max(1, new Date().getDate() - n)
const lot = (c) => `${c}-${day(0).slice(3, 5)}`
// hàng, số lượng, số lô, đơn giá, còn hạn bao nhiêu ngày
const RECEIPTS = [
  { site: 'KCF', day: ago(9), partner: 'Cà phê Cao Nguyên', ref: 'CN-0212', to: 3, lines: [['CF-ROB', 20000, lot('CN1'), 180, 180], ['CF-ARA', 10000, lot('CN2'), 380, 180], ['TRA-DEN', 5000, lot('TR1'), 220, 360], ['TRA-OLONG', 4000, lot('TR2'), 420, 360], ['TRA-NHAI', 4000, lot('TR3'), 350, 360]] },
  { site: 'KCF', day: ago(7), partner: 'Nguyên liệu pha chế Hương Việt', ref: 'HV-1180', to: 3, lines: [['BOT-MATCHA', 1200, lot('HV1'), 900, 200], ['BOT-CACAO', 3000, lot('HV2'), 280, 300], ['SIRO-DAO', 5000, lot('HV3'), 150, 240], ['SIRO-VAI', 5000, lot('HV4'), 150, 240], ['DAO-NGAM', 8000, lot('HV5'), 75, 150], ['VAI-NGAM', 8000, lot('HV6'), 80, 150], ['TRAN-CHAU', 10000, lot('HV7'), 45, 90], ['DUONG', 25000, '', 22], ['LY-NHUA', 3000, '', 900], ['LY-GIAY', 1000, '', 1100]] },
  { site: 'KCF', day: ago(3), partner: 'Sữa Đồng Xanh', ref: 'DX-3307', to: 3, lines: [['SUA-DAC', 20000, lot('DX1'), 65, 210], ['SUA-TUOI', 12000, lot('DX2'), 32, 9], ['SUA-TUOI', 36000, lot('DX3'), 33, 40], ['KEM-BEO', 10000, lot('DX4'), 60, 60], ['SUA-CHUA', 8000, lot('DX5'), 50, 25]] },
  { site: 'KCF', day: ago(1), partner: 'Trái cây chợ đầu mối', ref: 'TC-31', to: 3, lines: [['CAM', 15000, '', 35], ['CHANH', 4000, '', 30], ['BO', 6000, '', 55], ['XOAI', 6000, '', 40]] },
]
const FINISHED = [
  { site: 'TBM', day: ago(1), partner: 'Lò bánh Hoa Sữa', ref: 'HS-88', to: 3, lines: [['Bánh croissant bơ', 40, '', 17000], ['Bánh tiramisu', 24, '', 24000], ['Bánh mì que', 60, '', 7000], ['Bánh quy sô cô la', 50, '', 9000]] },
  { site: 'TBM', day: ago(5), partner: 'Nhà phân phối An Khang', ref: 'AK-519', to: 3, lines: [['Nước suối 500 ml', 120, '', 4500], ['Cà phê rang xay 250 g', 30, '', 58000], ['Cà phê phin giấy, hộp 10 gói', 25, '', 74000]] },
]
const N = ['LY-NHUA', 1], G = ['LY-GIAY', 1], CO = [['Cỡ', 'Vừa', 0], ['Cỡ', 'Lớn', 6000]], DUONG = [['Đường', '100%', 0], ['Đường', '50%', 0], ['Đường', 'Không đường', 0]], DA = [['Đá', 'Đá vừa', 0], ['Đá', 'Ít đá', 0]], TOP = [['Topping', 'Trân châu', 7000], ['Topping', 'Kem sữa', 10000]]
const mon = (code, name, cat, price, parts, opts, pic) => ({ kind: 'RECIPE', unit: 'ly', code, name, cat, price, parts, opts, pic })
const ban = (code, name, cat, unit, price, pic) => ({ kind: 'GOODS', unit, code, name, cat, price, pic })
// Hình: kiểu (đá, nóng, xay, bánh…), màu dưới, màu trên
const MENU = [
  mon('CF01', 'Cà phê đen đá', 'Cà phê', 25000, [['CF-ROB', 20], ['DUONG', 12], N], [...CO, ...DUONG], ['da', '#2b1509', '#4a2711']),
  mon('CF02', 'Cà phê sữa đá', 'Cà phê', 29000, [['CF-ROB', 20], ['SUA-DAC', 30], N], [...CO, ...DA], ['da', '#e9cfa4', '#6b3a1a']),
  mon('CF03', 'Bạc xỉu', 'Cà phê', 32000, [['CF-ROB', 12], ['SUA-DAC', 35], ['SUA-TUOI', 80], N], [...CO, ...DA], ['da', '#f7ead2', '#b98352']),
  mon('CF04', 'Cà phê muối', 'Cà phê', 39000, [['CF-ROB', 20], ['SUA-DAC', 20], ['KEM-BEO', 40], N], CO, ['da', '#5a2f15', '#fbf3e4']),
  mon('CF05', 'Espresso', 'Cà phê', 35000, [['CF-ARA', 18], G], [], ['nong', '#3a1d0c', '#a86a35']),
  mon('CF06', 'Americano', 'Cà phê', 39000, [['CF-ARA', 18], G], CO, ['nong', '#2e170a', '#5c3216']),
  mon('CF07', 'Latte', 'Cà phê', 49000, [['CF-ARA', 18], ['SUA-TUOI', 200], G], CO, ['nong', '#c89662', '#f6e7cf']),
  mon('CF08', 'Cappuccino', 'Cà phê', 49000, [['CF-ARA', 18], ['SUA-TUOI', 150], G], CO, ['nong', '#a8703c', '#fff8ea']),
  mon('TR01', 'Trà đào cam sả', 'Trà', 45000, [['TRA-DEN', 6], ['SIRO-DAO', 25], ['DAO-NGAM', 50], ['CAM', 40], N], [...CO, ...DA], ['da', '#f0963a', '#f9bf6a']),
  mon('TR02', 'Trà vải', 'Trà', 45000, [['TRA-DEN', 6], ['SIRO-VAI', 25], ['VAI-NGAM', 50], N], [...CO, ...DA], ['da', '#e2737c', '#f7c4c0']),
  mon('TR03', 'Trà sữa trân châu', 'Trà', 42000, [['TRA-DEN', 8], ['KEM-BEO', 40], ['DUONG', 15], ['TRAN-CHAU', 50], N], [...CO, ...DUONG, ...TOP], ['da', '#3b2018', '#d2a679']),
  mon('TR04', 'Trà ô long sữa', 'Trà', 42000, [['TRA-OLONG', 8], ['SUA-TUOI', 100], ['DUONG', 12], N], [...CO, ...DUONG, ...TOP], ['da', '#c79a66', '#ecd3ad']),
  mon('TR05', 'Trà chanh', 'Trà', 25000, [['TRA-NHAI', 5], ['CHANH', 30], ['DUONG', 20], N], [...CO, ...DA], ['da', '#dcc04a', '#f3e58e']),
  mon('TR06', 'Trà nhài', 'Trà', 29000, [['TRA-NHAI', 6], ['DUONG', 10], N], [...CO, ...DUONG], ['da', '#c9cf6a', '#e8ecae']),
  mon('DX01', 'Matcha latte', 'Matcha, cacao', 52000, [['BOT-MATCHA', 5], ['SUA-TUOI', 180], ['DUONG', 10], N], [...CO, ...DA], ['da', '#f4f1dd', '#7fae4d']),
  mon('DX02', 'Matcha đá xay', 'Matcha, cacao', 59000, [['BOT-MATCHA', 7], ['SUA-TUOI', 120], ['KEM-BEO', 40], ['DUONG', 15], N], CO, ['xay', '#8fbd5a', '#fffaf0']),
  mon('DX03', 'Cacao đá xay', 'Matcha, cacao', 55000, [['BOT-CACAO', 20], ['SUA-TUOI', 120], ['KEM-BEO', 40], ['DUONG', 15], N], CO, ['xay', '#7a4a2c', '#fffaf0']),
  mon('DX04', 'Cacao nóng', 'Matcha, cacao', 45000, [['BOT-CACAO', 20], ['SUA-TUOI', 180], ['DUONG', 10], G], CO, ['nong', '#5b3018', '#8a5431']),
  mon('NE01', 'Nước cam', 'Nước ép, sinh tố', 45000, [['CAM', 350], ['DUONG', 10], N], DA, ['da', '#f58a1f', '#fbb14e']),
  mon('NE02', 'Sinh tố bơ', 'Nước ép, sinh tố', 49000, [['BO', 150], ['SUA-DAC', 30], ['SUA-TUOI', 50], N], [], ['xay', '#a9c367', '#dbe7ad']),
  mon('NE03', 'Sinh tố xoài', 'Nước ép, sinh tố', 45000, [['XOAI', 180], ['SUA-DAC', 20], ['SUA-CHUA', 50], N], [], ['xay', '#f7b52b', '#fde2a0']),
  mon('NE04', 'Sữa chua đá', 'Nước ép, sinh tố', 35000, [['SUA-CHUA', 120], ['SUA-DAC', 20], N], [], ['da', '#fbf7ee', '#ffffff']),
  ban('BN01', 'Bánh croissant bơ', 'Bánh', 'cái', 32000, ['sung', '#e0a24a', '#b9772a']), ban('BN02', 'Bánh tiramisu', 'Bánh', 'cái', 45000, ['lop', '#f6e6c8', '#6a3d20']),
  ban('BN03', 'Bánh mì que', 'Bánh', 'cái', 15000, ['que', '#d9963f', '#a8641f']), ban('BN04', 'Bánh quy sô cô la', 'Bánh', 'cái', 20000, ['quy', '#d8a566', '#4a2614']),
  ban('GO01', 'Nước suối 500 ml', 'Đóng gói', 'chai', 12000, ['chai', '#bfe1f5', '#2f7fc1']), ban('GO02', 'Cà phê rang xay 250 g', 'Đóng gói', 'gói', 95000, ['goi', '#5a3018', '#e7c48b']), ban('GO03', 'Cà phê phin giấy, hộp 10 gói', 'Đóng gói', 'hộp', 120000, ['goi', '#b5452c', '#f7e3c4']),
  { kind: 'COMBO', unit: 'bộ', code: 'CB01', name: 'Combo sáng: cà phê sữa và croissant', cat: 'Combo', price: 55000, parts: [['Cà phê sữa đá', 1], ['Bánh croissant bơ', 1]], opts: [], pic: ['combo', '#e9cfa4', '#6b3a1a'] },
]
const KHACH = [['Chị Lan Anh', '0900000101'], ['Anh Quốc Huy', '0900000102'], ['Văn phòng Ánh Dương', '0900000103']]
// món [mã, tùy chọn…], bàn (trống = mang về), cách trả, khách
const SALES = [
  { m: [['CF02'], ['BN01']], pay: 'CASH' }, { m: [['CF01', 'Lớn'], ['CF03']], pay: 'CASH' }, { m: [['TR03', 'Trân châu'], ['TR01', 'Lớn'], ['BN02']], pay: 'BANK', kh: 0 },
  { m: [['CB01'], ['CB01']], pay: 'CASH' }, { m: [['CF07', 'Lớn'], ['CF08'], ['BN04']], pay: 'BANK', kh: 1 }, { m: [['NE01'], ['NE02'], ['BN03']], pay: 'CASH' },
  { m: [['CF02'], ['CF02'], ['CF03'], ['TR02'], ['DX01'], ['BN01']], pay: 'BANK', kh: 2 }, { m: [['DX02'], ['DX03']], pay: 'CASH' }, { m: [['TR05'], ['TR06'], ['GO01']], pay: 'CASH' },
  { m: [['GO02'], ['GO03']], pay: 'BANK', kh: 0 }, { m: [['CF04'], ['CF05'], ['BN02']], pay: 'CASH' }, { m: [['NE03'], ['NE04'], ['TR04', 'Kem sữa']], pay: 'CASH', kh: 1 },
  { m: [['CF02'], ['TR01']], ban: 'Bàn 2' }, { m: [['CF08'], ['DX04'], ['BN04']], ban: 'Bàn 5' }, // còn ngồi: chờ pha
]

const br = await chromium.launch({ headless: !process.env.XEM, slowMo: process.env.XEM ? 250 : 0 })
const p = await (await br.newContext({ viewport: { width: 1366, height: 900 }, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', baseURL: BASE })).newPage()
p.setDefaultTimeout(12000)
const T = (id) => p.getByTestId(id), log = (...a) => console.log(new Date().toLocaleTimeString('vi-VN'), ...a)
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const shot = async (n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}.png` }) } }
// Chỉ bấm trong danh sách của đúng ô này: danh sách của ô trước có thể còn đang đóng dở
const pick = async (loc, text, exact, edge) => {
  await loc.click(edge ? { position: { x: (await loc.boundingBox()).width - 14, y: 12 } } : {}) // edge: bấm mép phải, giữa ô có thể trúng dấu × của thẻ đã chọn
  const input = loc.locator('input').first(), list = p.locator('.ant-select-dropdown').filter({ has: p.locator(`[id="${await input.getAttribute('aria-controls')}"]`) })
  if (await input.isEditable().catch(() => false)) await input.fill(text.replace(/ ·$/, ''))
  const o = list.locator('.ant-select-item-option')
  await (exact ? o.filter({ has: p.getByText(text, { exact: true }) }) : o.filter({ hasText: text })).first().evaluate((e) => e.click())
}
const field = (root, label) => root.locator('.tv-l', { hasText: label }).first()
const gone = (loc) => loc.waitFor({ state: 'hidden' })
const idle = async () => { await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(150) }
const rows = () => p.locator('.ant-table-row')
const go = async (code, q = '') => { await p.goto(`/f/${code}${q}`); await p.locator('.ph').waitFor(); await idle() }

/** Vẽ hình minh họa món (hình vẽ, không phải ảnh chụp). */
const picture = async ([kind, a, b]) => Buffer.from(await p.evaluate(([kind, a, b]) => {
  const c = document.createElement('canvas'); c.width = c.height = 800; const g = c.getContext('2d'), I = '#3b2417'
  const box = (x, y, w, h, r, f) => { g.beginPath(); g.roundRect(x, y, w, h, r); g.fillStyle = f; g.fill() }
  const oval = (x, y, rx, ry, f) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fillStyle = f; g.fill() }
  const cup = (x, y, k, ice, top) => { // ly thuôn, hai lớp màu
    const w = 150 * k, v = 115 * k, h = 400 * k, path = () => { g.beginPath(); g.moveTo(x - w, y); g.lineTo(x + w, y); g.lineTo(x + v, y + h); g.quadraticCurveTo(x, y + h + 24 * k, x - v, y + h); g.closePath() }
    g.save(); path(); g.fillStyle = 'rgba(255,255,255,.75)'; g.fill(); g.clip()
    const t = y + 60 * k, s = g.createLinearGradient(0, t, 0, y + h); s.addColorStop(0, b); s.addColorStop(.35, b); s.addColorStop(.6, a); s.addColorStop(1, a); g.fillStyle = s; g.fillRect(x - w, t, w * 2, h)
    if (ice) for (const [i, j, r] of [[-70, 90, .2], [10, 75, -.25], [75, 110, .4], [-20, 150, .6]]) { g.save(); g.translate(x + i * k, y + j * k); g.rotate(r); box(-34 * k, -34 * k, 68 * k, 68 * k, 14 * k, 'rgba(255,255,255,.42)'); g.restore() }
    g.restore(); path(); g.lineWidth = 9 * k; g.strokeStyle = 'rgba(59,36,23,.28)'; g.stroke()
    if (top) { oval(x, y + 20 * k, 158 * k, 62 * k, b); oval(x - 20 * k, y - 35 * k, 108 * k, 54 * k, b); oval(x + 12 * k, y - 82 * k, 58 * k, 38 * k, b) } else box(x - 162 * k, y - 22 * k, 324 * k, 36 * k, 18 * k, 'rgba(255,255,255,.92)')
    g.save(); g.translate(x + 40 * k, y - 10 * k); g.rotate(.16); box(-11 * k, -170 * k, 22 * k, 175 * k, 10 * k, '#c8452f'); g.restore()
  }
  const horn = (x, y, k) => { g.save(); g.translate(x, y); g.scale(k, k); for (let i = -3; i <= 3; i++) { const t = i * .36; g.save(); g.translate(Math.sin(t) * 235, 230 - Math.cos(t) * 235); g.rotate(t); const h = 105 - Math.abs(i) * 19; oval(0, 0, 58, h, i % 2 ? '#e0a24a' : '#eab868'); oval(-16, -10, 10, h * .6, 'rgba(255,240,200,.55)'); g.restore() } g.restore() }
  g.fillStyle = '#f6ecdd'; g.fillRect(0, 0, 800, 800); oval(400, 690, 270, 34, 'rgba(90,60,35,.14)')
  if (kind === 'da') cup(400, 240, 1.08, true); else if (kind === 'xay') cup(400, 260, 1.03, false, true)
  else if (kind === 'nong') { g.lineWidth = 34; g.strokeStyle = '#fff'; g.beginPath(); g.arc(610, 450, 78, -1.4, 1.5); g.stroke(); oval(400, 660, 300, 40, '#fff'); g.beginPath(); g.moveTo(190, 340); g.lineTo(610, 340); g.quadraticCurveTo(600, 640, 400, 645); g.quadraticCurveTo(200, 640, 190, 340); g.fillStyle = '#fff'; g.fill(); oval(400, 342, 212, 58, '#fff'); oval(400, 346, 186, 46, a); oval(400, 348, 112, 26, b)
    g.lineWidth = 12; g.strokeStyle = 'rgba(120,85,55,.3)'; g.lineCap = 'round'; for (const x of [320, 400, 480]) { g.beginPath(); g.moveTo(x, 250); g.bezierCurveTo(x - 34, 205, x + 34, 175, x, 120); g.stroke() } }
  else if (kind === 'sung') horn(400, 330, 1.05)
  else if (kind === 'lop') { [a, b, a, b, a].forEach((f, i) => box(190, 320 + i * 66, 420, 68, i ? 4 : 22, f)); for (let i = 0; i < 60; i++) oval(205 + (i * 71) % 390, 332 + (i * 37) % 40, 5, 4, b) }
  else if (kind === 'que') for (const i of [0, 1, 2]) { g.save(); g.translate(400, 330 + i * 125); g.rotate(-.12); box(-280, -45, 560, 92, 46, i % 2 ? b : a); for (let k = 0; k < 6; k++) { g.save(); g.translate(-200 + k * 80, 0); g.rotate(.6); box(-7, -32, 14, 64, 7, 'rgba(255,235,190,.7)'); g.restore() } g.restore() }
  else if (kind === 'quy') for (const [x, y, r] of [[310, 480, 185], [530, 420, 165]]) { oval(x, y, r, r, a); for (let i = 0; i < 11; i++) oval(x + Math.cos(i * 2.4) * r * (.2 + i * .06), y + Math.sin(i * 2.4) * r * (.2 + i * .06), 19, 16, b) }
  else if (kind === 'chai') { box(355, 130, 90, 62, 12, b); box(368, 190, 64, 50, 8, a); box(295, 230, 210, 450, 54, a); box(295, 380, 210, 150, 0, b); box(320, 265, 22, 390, 11, 'rgba(255,255,255,.6)') }
  else if (kind === 'goi') { box(225, 170, 350, 515, 26, a); box(225, 170, 350, 62, 20, 'rgba(0,0,0,.22)'); box(270, 330, 260, 210, 20, b); g.save(); g.translate(400, 435); g.rotate(.5); oval(0, 0, 48, 72, I); g.lineWidth = 9; g.strokeStyle = b; g.beginPath(); g.moveTo(0, -62); g.bezierCurveTo(26, -20, -26, 20, 0, 62); g.stroke(); g.restore() }
  else { cup(275, 270, .92, true); horn(550, 490, .62) }
  return c.toDataURL('image/png').split(',')[1]
}, [kind, a, b]), 'base64')

try {
  let inn = false
  for (const pw of PWS) {
    await p.goto('/'); await T('login-username').fill(USER); await T('login-password').fill(pw); await T('login-submit').click()
    inn = await p.locator('.side').waitFor({ timeout: 5000 }).then(() => true, () => false)
    if (inn) break
  }
  if (!inn) throw new Error('Không đăng nhập được. Đặt KHO_USER và KHO_PW rồi chạy lại.')

  const said = (t) => p.locator('.ant-message-notice', { hasText: t }).last().waitFor()
  const vn = (v) => String(v).replace('.', ',')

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
    await p.locator('.chip', { hasText: `${site} ·` }).click(); await idle(); await p.locator('.wh-node').first().click()
    if (await p.locator('.wh-node b').filter({ hasText: new RegExp(`^${code}$`) }).count()) continue
    await T(rack ? 'wh-add-rack' : 'wh-add-area').click()
    await T('wh-unit-code').fill(code); const f = p.locator('.m-sheet').last(); await field(f, 'Tên').locator('input').fill(name)
    if (rack) { await pick(T('wh-rack-kind'), rack, true); await T('wh-r-sections').fill(String(sec)); await T('wh-r-levels').fill(String(lev)) } else await field(f, 'Sức chứa').locator('input').fill(String(cap))
    await T('wh-unit-save').click(); await gone(T('wh-unit-save')); await idle(); log('  vị trí', site, code)
  }

  await go('1718')
  for (const [code, name, cat, unit, min, byLot] of ITEMS) {
    await p.locator('.ph input').first().fill(code); await p.waitForTimeout(250)
    if (await p.locator('.pg-c, .ant-table-row').filter({ hasText: name }).count()) continue
    await p.getByRole('button', { name: 'Thêm mặt hàng' }).click()
    const f = p.locator('.m-sheet').last()
    await T('wh-item-code').fill(code); await T('wh-item-name').fill(name)
    await field(f, 'Đơn vị').locator('input').fill(unit); await pick(field(f, 'Loại hàng').locator('.ant-select'), 'Vật tư', true); await field(f, 'Nhóm').locator('input').fill(cat)
    if (byLot) { await pick(T('wh-tracking'), 'Theo lô', true); await pick(field(f, 'Thứ tự xuất').locator('.ant-select'), '(FEFO)') }
    await T('wh-min_stock').fill(String(min))
    await T('wh-item-save').click(); await gone(T('wh-item-save')); await idle(); log('Nguyên liệu', code)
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
  const receive = async (list) => {
    for (const d of list) {
      await go('1712'); await p.locator('.wh-filter input').first().fill(d.ref); await p.waitForTimeout(700); await idle()
      if (await rows().count()) { log('  Đã có phiếu nhập', d.ref); continue }
      await start('1712', d)
      for (const [n, [item, qty, lotNo, cost, exp]] of d.lines.entries()) {
        await pick(T('wh-add-item'), /^[A-Z-]+$/.test(item) ? `${item} ·` : item)
        const l = T('wh-line').nth(n)
        await l.getByTestId('wh-qty').fill(String(qty))
        if (lotNo) await l.getByTestId('wh-lotno').fill(lotNo)
        await field(l, 'Đơn giá').locator('input').fill(String(cost))
        if (exp) { const e = field(l, 'Hạn dùng').locator('input'); await e.click(); await e.fill(day(exp)); await e.press('Enter') }
      }
      await T('wh-auto').click(); await said('Đã xếp chỗ'); await idle()
      await shot('phieu-' + d.ref); await finish('1712', d)
    }
  }
  await receive(RECEIPTS)

  await go('2003')
  for (const m of MENU) {
    await p.getByPlaceholder('Tìm mã, tên, mã vạch').fill(m.name); await p.waitForTimeout(250)
    if (await p.locator('.pg-c, .ant-table-row').filter({ has: p.getByText(m.name, { exact: true }) }).count()) continue
    await T('sl-p-add').click(); await T(`sl-kind-${m.kind}`).click()
    const f = p.locator('.m-sheet').last()
    await T('photo-file').setInputFiles({ name: m.code + '.png', mimeType: 'image/png', buffer: await picture(m.pic) })
    await T('ie-canvas').waitFor(); await T('ie-send').click(); await T('photo-img').waitFor()
    await T('sl-p-name').fill(m.name); await T('sl-p-price').fill(String(m.price)); await T('sl-p-code').fill(m.code)
    await T('sl-p-unit').locator('input').fill(m.unit); await field(f, 'Nhóm hàng').locator('input').fill(m.cat)
    for (const [i, [what, qty]] of (m.parts ?? []).entries()) { await T('sl-pt-add').click(); await pick(T(`sl-pt-${i}`), m.kind === 'COMBO' ? what : `${what} ·`); await T(`sl-pq-${i}`).fill(vn(qty)) }
    for (const [i, [grp, name, plus]] of (m.opts ?? []).entries()) {
      await T('sl-op-add').click(); const r = f.locator('.ps-opt').nth(i)
      if (m.opts[i - 1]?.[0] !== grp) { await r.locator('input[aria-label="Nhóm tùy chọn"]').fill(grp); await pick(r.locator('.ant-select').last(), grp === 'Topping' ? 'Chọn nhiều' : 'Chọn một') }
      await r.getByLabel('Tên tùy chọn').fill(name); if (plus) await r.getByLabel('Cộng tiền').fill(String(plus))
    }
    if (m.code === 'TR03') await shot('mon')
    await T('sl-p-save').click(); await gone(T('sl-p-save')); await idle(); log('Món', m.code, m.name)
  }
  await receive(FINISHED)

  // Ô chọn nhiều: chọn xong phải thấy thẻ hiện ra, chưa thấy thì chọn lại
  const tag = async (id, text) => {
    const has = T(id).locator('.ant-select-selection-item').filter({ hasText: text })
    for (let i = 0; i < 4 && !(await has.count()); i++) { await pick(T(id), text, false, true).catch(() => {}); await p.waitForTimeout(250) }
    if (!(await has.count())) throw new Error('Không chọn được ' + text)
  }
  await go('2009')
  if (!(await p.locator('.ps-shop', { hasText: QUAN }).count())) {
    await T('sl-shop-add').click(); const f = p.locator('.m-sheet').last()
    await T('sl-shop-name').fill(QUAN); await T('sl-pre-cafe').click()
    for (const g of new Set(MENU.map((m) => m.cat))) await tag('sl-shop-groups', g)
    await f.locator('.sheet-head').click()
    for (const [code] of SITES) await tag('sl-shop-sites', `${code} ·`)
    await f.locator('.sheet-head').click()
    for (const [area, name, n] of [['Trong nhà', 'Bàn', 8], ['Sân vườn', 'Sân', 4]]) { await f.getByPlaceholder('Khu vực (tầng 1, sân…)').fill(area); await f.locator('.ps-bulk').getByPlaceholder('Tên').fill(name); await f.locator('.ps-bulk .ant-input-number-input').fill(String(n)); await T('sl-tables-add').click() }
    await field(f, 'Địa chỉ in trên').locator('input').fill('12 đường Mẫu, phường Mẫu'); await field(f, 'Điện thoại').locator('input').fill('0900000100'); await field(f, 'Lời cuối').locator('input').fill('Cảm ơn quý khách, hẹn gặp lại!')
    if (await T('sl-shop-groups').locator('.ant-select-selection-item').count() !== new Set(MENU.map((m) => m.cat)).size) throw new Error('Chọn thiếu nhóm hàng')
    await shot('diem-ban'); await T('sl-shop-save').click(); await said('Đã lưu điểm bán'); log('Điểm bán', QUAN)
  }

  await go('2005'); await p.locator('.ant-segmented-item', { hasText: 'Khuyến mãi' }).first().click(); await idle()
  if (!(await p.getByText('Giảm 10% hóa đơn từ 200.000 đ').count())) {
    await T('sl-price-add').click(); const f = p.locator('.m-sheet').last()
    await T('sl-price-name').fill('Giảm 10% hóa đơn từ 200.000 đ'); await field(f, 'Mức giảm').locator('.ant-input-number-input').fill('10')
    await field(f, 'Hóa đơn từ').locator('.ant-input-number-input').fill('200000'); await pick(field(f, 'Điểm bán').locator('.ant-select'), QUAN)
    await T('sl-price-save').click(); await gone(T('sl-price-save')); log('Khuyến mãi')
  }

  // Bán hàng
  const atShop = async () => { await go('2004'); if (await T('sl-shop').count() && !(await T('sl-shop').innerText()).includes(QUAN)) { await pick(T('sl-shop'), QUAN); await idle() } await T('ps-new').waitFor() }
  await go('2006'); if (await T('sl-shop').count()) await pick(T('sl-shop'), QUAN).catch(() => {})
  await idle()
  const sold = await rows().count(), paid = SALES.filter((x) => !x.ban), rest = [...paid.slice(sold), ...SALES.filter((x) => x.ban)]
  if (sold) log('Đã có', sold, 'hóa đơn, bán tiếp phần còn lại')
  {
    await atShop()
    if (sold < paid.length && (await T('ps-shift').innerText()).includes('Mở ca')) { await T('ps-shift').click(); await T('ps-open-cash').fill('1000000'); await T('ps-open-ok').click(); await said('Đã mở ca'); await gone(T('ps-open-ok')) }
    const known = new Set(paid.slice(0, sold).filter((x) => x.kh !== undefined).map((x) => KHACH[x.kh][0]))
    let poured = false
    for (const s of rest) {
      if (s.ban && !poured) { // món của hóa đơn đã thu: pha chế bấm xong hết, chỉ để lại bàn đang ngồi
        poured = true; await go('2007'); if (await T('sl-shop').count()) await pick(T('sl-shop'), QUAN)
        await idle()
        if (sold < paid.length) for (let n = await T('ps-dish').count(); n > 0; n--) { await T('ps-dish').first().click(); await p.waitForFunction((k) => document.querySelectorAll('[data-testid=ps-dish]').length < k, n) }
        await shot('pha-che')
      }
      await atShop()
      if (s.ban && !(await p.locator('.ps-tb', { has: p.getByText(s.ban, { exact: true }) }).first().innerText()).includes('Trống')) continue
      await (s.ban ? p.locator('.ps-tb', { has: p.getByText(s.ban, { exact: true }) }).first() : T('ps-new')).click()
      for (const [code, ...opts] of s.m) {
        await T('sl-find').fill(code); await T('sl-find').press('Enter')
        if (MENU.find((m) => m.code === code).opts?.length) { for (const o of opts) await p.locator('.m-sheet .chip', { hasText: o }).first().click(); await T('sl-line-ok').click(); await gone(T('sl-line-ok')) }
        await p.waitForTimeout(150)
      }
      if (s.ban) { await T('ps-send').click(); await said('Đã gửi pha chế'); log('  Bàn đang ngồi', s.ban); continue }
      await T('ps-pay').click(); const f = p.locator('.m-sheet').last()
      if (s.kh !== undefined) {
        const [name, phone] = KHACH[s.kh]
        if (known.has(name)) await pick(T('sl-cus'), name)
        else { await T('sl-nc').click(); await T('sl-nc-name').fill(name); await field(f, 'Điện thoại').locator('input').fill(phone); await T('sl-nc-save').click(); await gone(T('sl-nc-save')); known.add(name) }
      }
      if (s.pay === 'BANK') await f.locator('.ant-segmented-item', { hasText: 'Chuyển khoản' }).click()
      const due = await T('ps-due').innerText()
      await T('ps-pay-ok').click(); await T('ps-next').waitFor(); log('  Hóa đơn', due, s.pay === 'BANK' ? 'chuyển khoản' : 'tiền mặt')
      await T('ps-next').click(); await gone(T('ps-next'))
    }
  }
  await go('2003'); await shot('san-pham'); await atShop(); await shot('ban'); await T('ps-new').click(); await idle(); await shot('quay')
  await go('1711'); await shot('ton-kho'); await go('2008'); await shot('bao-cao')
  log('XONG')
} catch (e) { console.log('HỎNG:', e.message.split('\n').slice(0, 8).join('\n'), e.stack.split('\n').find((x) => x.includes('quan-ca-phe'))); if (SHOTS) await p.screenshot({ path: `${SHOTS}/hong.png` }); process.exitCode = 1 } finally { await br.close() }
