import dayjs from 'dayjs'
import 'dayjs/locale/vi'
dayjs.locale('vi')

export const money = (v: any) => (v === null || v === undefined || v === '' ? '' : Math.round(Number(v)).toLocaleString('vi-VN'))
export const num = (v: any, d = 2) =>
  v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('vi-VN', { maximumFractionDigits: d })
export const fdate = (v: any) => (v ? dayjs(v).format('DD/MM/YYYY') : '')
export const fdatetime = (v: any) => (v ? dayjs(v).format('DD/MM/YYYY HH:mm') : '')
export const iso = (d: dayjs.Dayjs | Date | string) => dayjs(d).format('YYYY-MM-DD')

/** Bỏ dấu tiếng Việt để tìm kiếm không dấu. */
export function unaccent(s: string) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
}

export const ATT_STATUS: Record<string, { t: string; c: string; sym: string }> = {
  PRESENT: { t: 'Có mặt', c: 'green', sym: 'X' },
  HALF: { t: 'Nửa công', c: 'gold', sym: '/' },
  ABSENT: { t: 'Vắng', c: 'red', sym: 'V' },
  LEAVE: { t: 'Phép', c: 'purple', sym: 'P' },
}
export const TASK_STATUS: Record<string, { t: string; c: string }> = {
  NEW: { t: 'Mới', c: 'default' },
  DOING: { t: 'Đang làm', c: 'processing' },
  DONE: { t: 'Hoàn thành', c: 'success' },
  CANCEL: { t: 'Hủy', c: 'error' },
}
export const PRIORITY: Record<number, { t: string; c: string }> = {
  1: { t: 'Thấp', c: 'default' },
  2: { t: 'Bình thường', c: 'blue' },
  3: { t: 'Cao', c: 'orange' },
  4: { t: 'Khẩn', c: 'red' },
}
export const TRIP_STATUS: Record<string, { t: string; c: string }> = {
  DRAFT: { t: 'Nháp', c: 'default' },
  CONFIRMED: { t: 'Đã xác nhận', c: 'blue' },
  PAID: { t: 'Đã trả', c: 'green' },
  CANCEL: { t: 'Hủy', c: 'red' },
}
export const DIRECTION: Record<string, string> = { IN: 'Nhập (xuống hàng)', OUT: 'Xuất (bốc lên)' }
export const UNIT: Record<string, string> = { TON: 'Tấn', PACKAGE: 'Kiện', TRIP: 'Chuyến' }
export const ADJ_STATUS: Record<string, { t: string; c: string }> = {
  PENDING: { t: 'Chờ duyệt', c: 'gold' },
  APPROVED: { t: 'Đã duyệt', c: 'green' },
  REJECTED: { t: 'Từ chối', c: 'red' },
}
export const VT_STATUS: Record<string, { t: string; c: string }> = {
  QUEUED: { t: 'Chờ bóc tách', c: 'default' },
  EXTRACTING: { t: 'Đang bóc tách', c: 'processing' },
  REVIEW: { t: 'Chờ soát', c: 'gold' },
  DONE: { t: 'Xong', c: 'green' },
  WAITING: { t: 'Chưa bóc tách', c: 'orange' },
  FAILED: { t: 'Lỗi – nhập tay', c: 'red' },
  CONFIRMED: { t: 'Đã xác nhận', c: 'green' },
  REJECTED: { t: 'Từ chối', c: 'red' },
}

/**
 * Đọc số người dùng gõ (kiểu VN hoặc kiểu máy): "1.234.567" → 1234567 · "21,5" → 21.5 · "1.234,5" → 1234.5
 * · "21.0368" (tọa độ, không đúng mẫu nhóm 3 chữ số) → 21.0368 · "1,234.5" → 1234.5
 */
export function parseNumVN(s: string | undefined | null): string {
  if (s === undefined || s === null) return ''
  let v = String(s).replace(/[\s₫đ]/g, '')
  if (v === '' || v === '-') return v
  const hasComma = v.includes(','), hasDot = v.includes('.')
  if (hasComma && hasDot) {
    // dấu nào đứng sau cùng là dấu thập phân
    v = v.lastIndexOf(',') > v.lastIndexOf('.') ? v.replace(/\./g, '').replace(',', '.') : v.replace(/,/g, '')
  } else if (hasComma) {
    v = /^-?\d{1,3}(,\d{3}){2,}$/.test(v) ? v.replace(/,/g, '') : v.replace(',', '.')
  } else if (hasDot && /^-?\d{1,3}(\.\d{3})+$/.test(v)) {
    v = v.replace(/\./g, '')
  }
  return v
}

const GROUPED = /^-?\d{1,3}(\.\d{3})+(,\d*)?\.?$/

/**
 * Đọc chữ trong ô sau một lần gõ / xóa, biết chữ ngay trước đó: ô đang hiện "2.000", gõ thêm 0 thành "2.0000" là 20000;
 * xóa một số của "25.000" thành "25.00" là 2500. Dán cả số thì đọc như parseNumVN.
 */
export function typedNumVN(prev: string, text: string, money = false): string {
  let a = 0
  while (a < prev.length && a < text.length && prev[a] === text[a]) a++
  let b = 0
  while (b < prev.length - a && b < text.length - a && prev[prev.length - 1 - b] === text[text.length - 1 - b]) b++
  // Gõ thêm một phím, hoặc chỉ xóa bớt
  const typed = a + b === prev.length ? text.length - prev.length <= 1 : a + b === text.length
  if (!typed || !text.includes('.')) return parseNumVN(text)
  const clean = (s: string) => s.replace(/[\s₫đ.]/g, '').replace(',', '.')
  if (money) return clean(text)
  if (!GROUPED.test(prev)) return parseNumVN(text)
  // Gõ dấu chấm sau "2.000": bàn phím không có dấu phẩy thì chấm này là phần lẻ
  if (prev.endsWith('.') && text.startsWith(prev)) return clean(prev) + '.' + clean(text.slice(prev.length))
  return clean(text)
}

/** Hiển thị số trong ô nhập: nhóm nghìn bằng ".", phần lẻ bằng ",". */
export function fmtNumInput(v: string | number | undefined | null): string {
  if (v === undefined || v === null || v === '') return ''
  const [i, d] = String(v).split('.')
  return i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d !== undefined ? ',' + d : '')
}
