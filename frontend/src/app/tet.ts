import dayjs from 'dayjs'

// Mùng 1 Tết theo lịch Việt Nam (năm 2030 sớm hơn lịch Trung Quốc một ngày)
const TET: [string, string][] = [['2027-02-06', 'Đinh Mùi'], ['2028-01-26', 'Mậu Thân'], ['2029-02-13', 'Kỷ Dậu'], ['2030-02-02', 'Canh Tuất'], ['2031-01-23', 'Tân Hợi'], ['2032-02-11', 'Nhâm Tý']]

/** Câu trên dải đầu trang: đếm ngược trong 60 ngày trước Tết, chúc Tết tới mùng 10, ngoài ra để trống. */
export function tetLine(now: string | Date): string {
  const today = dayjs(now).startOf('day')
  for (const [d, name] of TET) {
    const n = dayjs(d).diff(today, 'day')
    if (n > 0) return n <= 60 ? `Còn ${n} ngày đến Tết ${name}` : ''
    if (n > -10) return `Chúc mừng năm mới ${name}`
  }
  return ''
}
