import { BarcodeFormat, BinaryBitmap, Code128Reader, HybridBinarizer, RGBLuminanceSource } from '@zxing/library'
import { expect, it } from 'vitest'
import { code128 } from './code128'

/** Vẽ vạch ra ảnh rồi đọc lại bằng zxing: đúng thứ máy quét ngoài đời làm. */
function read(text: string) {
  const bars = code128(text)!
  const s = 3, q = 30, w = bars.reduce((a, b) => a + b, 0) * s + q * 2, h = 40
  const row = new Uint8ClampedArray(w).fill(255)
  let x = q
  bars.forEach((b, i) => { if (i % 2 === 0) row.fill(0, x, x + b * s); x += b * s })
  const px = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) px.set(row, y * w)
  const r = new Code128Reader().decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(px, w, h))))
  return r.getBarcodeFormat() === BarcodeFormat.CODE_128 ? r.getText() : ''
}

it.each(['A01-01-1', 'VT0001', '123456', '12345', 'L-20261230-0001', 'KHO1-L261230-0007', 'a b~{}', '99', 'X123456Y'])('đọc lại được %s', (t) => expect(read(t)).toBe(t))
it('chữ có dấu thì không có mã vạch', () => { expect(code128('Kệ 1')).toBeNull(); expect(code128('')).toBeNull() })
