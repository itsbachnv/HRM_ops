/** Sửa ảnh trước khi gửi: mọi thao tác chỉ ghi lại thông số, ảnh gốc giữ nguyên tới lúc xuất ra. Tọa độ tính theo điểm ảnh của ảnh đã xoay. */
export type Rect = { x: number; y: number; w: number; h: number }
export type Stroke = { c: string; w: number; p: [number, number][] }
export type Label = { id: number; s: string; c: string; x: number; y: number; size: number; a: number }
export type Edit = { w: number; h: number; m: number[]; crop: Rect; strokes: Stroke[]; labels: Label[] }
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

const OUT = 1920
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b)
/** Nhân hai phép biến đổi 2D: áp dụng `b` trước rồi tới `a`. */
const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]

export const start = (w: number, h: number): Edit => ({ w, h, m: [1, 0, 0, 1, 0, 0], crop: { x: 0, y: 0, w, h }, strokes: [], labels: [] })

/** Xoay 90 độ theo chiều kim đồng hồ; nét vẽ, chữ và khung cắt xoay theo. */
export const turn = (e: Edit): Edit => ({
  w: e.h, h: e.w, m: mul([0, 1, -1, 0, e.h, 0], e.m), crop: { x: e.h - e.crop.y - e.crop.h, y: e.crop.x, w: e.crop.h, h: e.crop.w },
  strokes: e.strokes.map((s) => ({ ...s, p: s.p.map(([x, y]) => [e.h - y, x]) })), labels: e.labels.map((l) => ({ ...l, x: e.h - l.y, y: l.x, a: (l.a + 90) % 360 })),
})

/** Lật ngang; chữ đổi chỗ theo nhưng không bị viết ngược. */
export const flip = (e: Edit): Edit => ({
  ...e, m: mul([-1, 0, 0, 1, e.w, 0], e.m), crop: { ...e.crop, x: e.w - e.crop.x - e.crop.w },
  strokes: e.strokes.map((s) => ({ ...s, p: s.p.map(([x, y]) => [e.w - x, y]) })), labels: e.labels.map((l) => ({ ...l, x: e.w - l.x, a: (360 - l.a) % 360 })),
})

/** Khung lớn nhất theo tỉ lệ rộng / cao, nằm giữa ảnh. */
export function fit(w: number, h: number, ratio: number): Rect {
  const cw = Math.min(w, h * ratio), ch = cw / ratio
  return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch }
}

/** Kéo một góc, một cạnh hoặc cả khung cắt; luôn nằm trong ảnh. Có `ratio` thì góc đối diện đứng yên và giữ tỉ lệ. */
export function drag(r: Rect, on: Handle, dx: number, dy: number, W: number, H: number, ratio: number | null, min: number): Rect {
  if (on === 'move') return { ...r, x: clamp(r.x + dx, 0, W - r.w), y: clamp(r.y + dy, 0, H - r.h) }
  const L = on.includes('w'), R = on.includes('e'), T = on.includes('n'), B = on.includes('s')
  const mw = Math.min(min, r.w), mh = Math.min(min, r.h)
  let x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h
  if (L) x1 = clamp(x1 + dx, 0, x2 - mw)
  if (R) x2 = clamp(x2 + dx, x1 + mw, W)
  if (T) y1 = clamp(y1 + dy, 0, y2 - mh)
  if (B) y2 = clamp(y2 + dy, y1 + mh, H)
  if (!ratio) return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
  const w = Math.min(Math.max(x2 - x1, (y2 - y1) * ratio), L ? x2 : W - x1, (T ? y2 : H - y1) * ratio), h = w / ratio
  return { x: L ? x2 - w : x1, y: T ? y2 - h : y1, w, h }
}

const FONT = (n: number) => `700 ${n}px Inter, system-ui, sans-serif`
const LINE = 1.25
let probe: CanvasRenderingContext2D | null = null
/** Cỡ khối chữ khi chưa xoay. */
export function measure(l: Pick<Label, 's' | 'size'>): [number, number] {
  probe ??= document.createElement('canvas').getContext('2d')!
  probe.font = FONT(100)
  const rows = l.s.split('\n')
  return [Math.max(...rows.map((s) => probe!.measureText(s).width)) * l.size / 100, rows.length * l.size * LINE]
}

/** Dòng chữ nằm dưới điểm chạm, ưu tiên dòng thêm sau. `pad`: vùng chạm rộng thêm. */
export function hit(ls: Label[], x: number, y: number, pad: number, size = measure): Label | undefined {
  return [...ls].reverse().find((l) => {
    const t = (-l.a * Math.PI) / 180, dx = x - l.x, dy = y - l.y, [w, h] = size(l)
    return Math.abs(dx * Math.cos(t) - dy * Math.sin(t)) <= w / 2 + pad && Math.abs(dx * Math.sin(t) + dy * Math.cos(t)) <= h / 2 + pad
  })
}

/** Vẽ phần `view` của ảnh đã sửa lên canvas, phóng `k` lần. */
export function paint(g: CanvasRenderingContext2D, src: CanvasImageSource, e: Edit, view: Rect, k: number) {
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.fillStyle = '#fff'
  g.fillRect(0, 0, g.canvas.width, g.canvas.height)
  const base = () => g.setTransform(k, 0, 0, k, -view.x * k, -view.y * k)
  base()
  g.transform(e.m[0], e.m[1], e.m[2], e.m[3], e.m[4], e.m[5])
  g.drawImage(src, 0, 0)
  base()
  g.lineCap = g.lineJoin = 'round'
  for (const s of e.strokes) {
    g.strokeStyle = s.c
    g.lineWidth = s.w
    g.beginPath()
    g.moveTo(...s.p[0])
    for (let i = 1; i < s.p.length - 1; i++) g.quadraticCurveTo(...s.p[i], (s.p[i][0] + s.p[i + 1][0]) / 2, (s.p[i][1] + s.p[i + 1][1]) / 2)
    g.lineTo(...s.p[s.p.length - 1]) // chấm một điểm cũng ra nét tròn
    g.stroke()
  }
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const l of e.labels) {
    base()
    g.translate(l.x, l.y)
    g.rotate((l.a * Math.PI) / 180)
    g.font = FONT(l.size)
    g.lineWidth = l.size * 0.16
    g.strokeStyle = l.c === '#111111' ? '#fff' : 'rgba(0,0,0,.65)' // viền để chữ đọc được trên mọi nền
    g.fillStyle = l.c
    const rows = l.s.split('\n')
    rows.forEach((s, i) => { const y = (i - (rows.length - 1) / 2) * l.size * LINE; g.strokeText(s, 0, y); g.fillText(s, 0, y) })
  }
}

export function render(src: CanvasImageSource, e: Edit, max = OUT): HTMLCanvasElement {
  const k = Math.min(1, max / Math.max(e.crop.w, e.crop.h)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(e.crop.w * k))
  c.height = Math.max(1, Math.round(e.crop.h * k))
  paint(c.getContext('2d')!, src, e, e.crop, k)
  return c
}

/** Mở ảnh thành canvas đúng chiều chụp. Giới hạn cạnh dài vì iPhone không cho canvas quá lớn. */
export async function open(url: string): Promise<HTMLCanvasElement> {
  const i = new Image()
  i.src = url
  await i.decode()
  const k = Math.min(1, 3200 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(i.naturalWidth * k))
  c.height = Math.max(1, Math.round(i.naturalHeight * k))
  c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height)
  return c
}
