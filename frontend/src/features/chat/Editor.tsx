import { App } from 'antd'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as KE, type MouseEvent as ME, type PointerEvent as PE } from 'react'
import { createPortal } from 'react-dom'
import { useClosing } from '../../app/motion'
import { drag, fit, flip, hit, measure, open, paint, render, start, turn, type Edit, type Handle, type Label, type Rect } from './edit'
import { useEsc } from './Full'
import { Ic, type IcName } from './ic'
import { useBackClose } from '../../app/history'

type Item = { key: number; file: File; url: string; edit: Edit | null; past: Edit[]; thumb: string }
type Mode = 'crop' | 'draw' | 'text' | null
const COLORS = [['#ffffff', 'Trắng'], ['#111111', 'Đen'], ['#f02d2d', 'Đỏ'], ['#ffd21f', 'Vàng'], ['#19b45b', 'Xanh lá'], ['#1677ff', 'Xanh dương']] as const
const WIDTHS = [[0.006, 'Nét mảnh', 6], [0.013, 'Nét vừa', 11], [0.028, 'Nét đậm', 18]] as const
const RATIOS = [['Tự do', 0], ['Gốc', -1], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9]] as const
const HANDLES: Handle[] = ['nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w']
const NAMES: Record<Handle, string> = { nw: 'Góc trên trái', ne: 'Góc trên phải', se: 'Góc dưới phải', sw: 'Góc dưới trái', n: 'Cạnh trên', e: 'Cạnh phải', s: 'Cạnh dưới', w: 'Cạnh trái', move: 'Khung cắt' }

export const isPic = (f: File) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name)
let seq = 0

/**
 * Xem, cắt, xoay, vẽ, thêm chữ lên ảnh trước khi gửi. Ảnh không sửa thì gửi đúng tệp gốc.
 * `goods`: ảnh hàng hóa, mở từ biểu mẫu. Ảnh luôn được lưu thành ảnh tĩnh nên ảnh động cũng sửa được.
 */
export function Editor({ files, goods, onClose, onSend }: { files: File[]; goods?: boolean; onClose: () => void; onSend: (files: File[]) => void }) {
  const { message, modal } = App.useApp()
  const out = useClosing()
  const [items, setItems] = useState<Item[]>([])
  const [at, setAt] = useState(0)
  const [src, setSrc] = useState<{ key: number; pic: HTMLCanvasElement | null } | null>(null) // pic trống: máy không mở được ảnh này
  const [mode, setMode] = useState<Mode>(null)
  const [cut, setCut] = useState<{ e: Edit; ratio: number } | null>(null)
  const [txt, setTxt] = useState<{ id: number; s: string; c: string; k: number } | null>(null) // k: cỡ chữ so với bề rộng khung
  const [color, setColor] = useState<string>(COLORS[2][0])
  const [thick, setThick] = useState<number>(WIDTHS[1][0])
  const [busy, setBusy] = useState(false)
  const [room, setRoom] = useState({ w: 0, h: 0 })
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const l = files.map((file) => { const url = URL.createObjectURL(file); return { key: ++seq, file, url, edit: null, past: [], thumb: url } })
    setItems(l)
    return () => l.forEach((x) => URL.revokeObjectURL(x.url))
  }, [files])
  useEffect(() => {
    const old = document.activeElement as HTMLElement | null
    root.current?.focus({ preventScroll: true })
    return () => old?.focus?.({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    const ro = new ResizeObserver(([r]) => setRoom({ w: r.contentRect.width, h: r.contentRect.height }))
    ro.observe(stage.current!)
    return () => ro.disconnect()
  }, [])

  const it = items[at] as Item | undefined
  const gif = !goods && !!it && (/gif$/i.test(it.file.type) || /\.gif$/i.test(it.file.name)) // sửa là mất chuyển động
  const key = it?.key, url = it?.url
  useEffect(() => {
    if (!key || !url) return
    let on = true
    open(url).then((pic) => { if (on) setSrc({ key, pic }) }, () => { if (on) setSrc({ key, pic: null }) })
    return () => { on = false }
  }, [key, url])
  const pic = src && src.key === key ? src.pic : undefined
  const saved = pic ? it!.edit ?? start(pic.width, pic.height) : null
  const e = cut?.e ?? saved
  const view: Rect | null = e && (cut ? { x: 0, y: 0, w: e.w, h: e.h } : e.crop)
  const scale = view && room.w ? Math.min(room.w / view.w, room.h / view.h, 4) : 0

  // Nét đang vẽ, chữ đang kéo: vẽ thẳng lên canvas, xong mới ghi vào trạng thái
  const live = useRef<Edit | null>(null)
  const draw = useCallback(() => {
    const c = canvas.current, show = live.current ?? e
    if (!c || !pic || !show || !view || !scale) return
    const k = scale * Math.min(window.devicePixelRatio || 1, 2), w = Math.max(1, Math.round(view.w * k)), h = Math.max(1, Math.round(view.h * k))
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
    paint(c.getContext('2d')!, pic, txt?.id ? { ...show, labels: show.labels.filter((l) => l.id !== txt.id) } : show, view, k)
  }, [e, pic, scale, txt?.id, view?.x, view?.y, view?.w, view?.h]) // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(draw, [draw])
  const frame = useRef(0)
  const soon = () => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(draw) }
  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const put = (next: Edit, past: Edit[]) => { if (pic) { const thumb = render(pic, next, 128).toDataURL('image/jpeg', 0.7); setItems((l) => l.map((x) => (x.key === key ? { ...x, edit: next, past, thumb } : x))) } }
  const commit = (next: Edit) => put(next, [...it!.past, saved!])
  const undo = () => { const p = it!.past; if (p.length) put(p[p.length - 1], p.slice(0, -1)) }
  const spot = (ev: PE): [number, number] => { const r = canvas.current!.getBoundingClientRect(); return [view!.x + (ev.clientX - r.left) / scale, view!.y + (ev.clientY - r.top) / scale] }

  const grab = useRef<{ x: number; y: number; l?: Label; moved: boolean } | null>(null)
  const down = (ev: PE<HTMLCanvasElement>) => {
    if (!saved || cut || busy || !ev.isPrimary || ev.button) return
    const [x, y] = spot(ev), l = mode === 'draw' ? undefined : hit(saved.labels, x, y, 10 / scale)
    if (mode !== 'draw' && !l) return
    ev.currentTarget.setPointerCapture(ev.pointerId)
    grab.current = { x, y, l, moved: false }
    if (mode === 'draw') { live.current = { ...saved, strokes: [...saved.strokes, { c: color, w: thick * Math.max(saved.crop.w, saved.crop.h), p: [[x, y]] }] }; soon() }
  }
  const move = (ev: PE<HTMLCanvasElement>) => {
    const g = grab.current
    if (!g || !ev.isPrimary || !saved) return
    const [x, y] = spot(ev)
    if (!g.l) { live.current!.strokes[live.current!.strokes.length - 1].p.push([x, y]); return soon() }
    if (!g.moved && Math.hypot(x - g.x, y - g.y) * scale < 5) return
    g.moved = true
    const c = saved.crop, n = { ...g.l, x: Math.min(Math.max(g.l.x + x - g.x, c.x), c.x + c.w), y: Math.min(Math.max(g.l.y + y - g.y, c.y), c.y + c.h) }
    live.current = { ...saved, labels: saved.labels.map((q) => (q.id === n.id ? n : q)) }
    soon()
  }
  const up = (ev: PE<HTMLCanvasElement>) => {
    const g = grab.current, n = live.current
    if (!g || !ev.isPrimary) return
    grab.current = live.current = null
    if (n) commit(n)
    else if (g.l && ev.type === 'pointerup') { setTxt({ id: g.l.id, s: g.l.s, c: g.l.c, k: g.l.size / saved!.crop.w }); setMode('text') }
  }

  // Khung cắt
  const held = useRef<{ x: number; y: number; on: Handle; r: Rect } | null>(null)
  const cutDown = (ev: PE, on: Handle) => { if (!ev.isPrimary) return; ev.stopPropagation(); (ev.currentTarget as Element).setPointerCapture(ev.pointerId); held.current = { x: ev.clientX, y: ev.clientY, on, r: cut!.e.crop } }
  const cutMove = (ev: PE) => {
    const g = held.current
    if (!g || !cut || !ev.isPrimary) return
    ev.stopPropagation()
    setCut({ ...cut, e: { ...cut.e, crop: drag(g.r, g.on, (ev.clientX - g.x) / scale, (ev.clientY - g.y) / scale, cut.e.w, cut.e.h, cut.ratio || null, 48 / scale) } })
  }
  const cutUp = () => { held.current = null }
  const nudge = (on: Handle, k: string) => { const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[k]; if (d && cut) setCut({ ...cut, e: { ...cut.e, crop: drag(cut.e.crop, on, d[0] * 10 / scale, d[1] * 10 / scale, cut.e.w, cut.e.h, cut.ratio || null, 48 / scale) } }); return !!d }
  const ratio = (v: number) => { if (!cut) return; const r = v < 0 ? cut.e.w / cut.e.h : v; setCut({ ratio: r, e: { ...cut.e, crop: r ? fit(cut.e.w, cut.e.h, r) : cut.e.crop } }) }
  const spin = () => { if (cut) setCut({ e: turn(cut.e), ratio: cut.ratio && 1 / cut.ratio }) }

  const enter = (m: Mode) => {
    if (m === 'crop') setCut({ e: saved!, ratio: 0 })
    if (m === 'text') setTxt({ id: 0, s: '', c: color === '#111111' ? '#ffffff' : color, k: 0.09 })
    setMode(m)
  }
  const leave = () => { setMode(null); setCut(null); setTxt(null); root.current?.focus({ preventScroll: true }) }
  const finish = () => {
    if (cut && JSON.stringify(cut.e) !== JSON.stringify(saved)) commit(cut.e)
    if (txt && saved) {
      const s = txt.s.trim(), old = saved.labels.find((l) => l.id === txt.id), c = saved.crop
      if (s) {
        // Chữ dài thì thu nhỏ cho nằm gọn trong ảnh
        let size = txt.k * c.w
        const [w, h] = measure({ s, size })
        size *= Math.min(1, (c.w * 0.94) / w, (c.h * 0.94) / h)
        const n: Label = old ? { ...old, s, c: txt.c, size } : { id: ++seq, s, c: txt.c, size, a: 0, x: c.x + c.w / 2, y: c.y + c.h / 2 }
        if (JSON.stringify(n) !== JSON.stringify(old)) commit({ ...saved, labels: old ? saved.labels.map((l) => (l.id === n.id ? n : l)) : [...saved.labels, n] })
      } else if (old) commit({ ...saved, labels: saved.labels.filter((l) => l.id !== old.id) })
    }
    leave()
  }
  const close = () => {
    if (busy || document.querySelector('.ant-modal-confirm')) return
    if (mode) return leave()
    if (items.some((x) => x.past.length)) modal.confirm({ title: 'Bỏ ảnh đang sửa?', content: goods ? 'Phần vừa sửa sẽ mất.' : 'Ảnh chưa gửi, phần đã sửa sẽ mất.', okText: 'Bỏ', okButtonProps: { danger: true }, cancelText: 'Sửa tiếp', zIndex: 1100, onOk: onClose })
    else onClose()
  }
  useEsc(close)
  useBackClose(!out, close)
  // Khung nằm trong một biểu mẫu: phím và cú bấm ở đây không được lọt xuống biểu mẫu (Esc sẽ đóng luôn cả biểu mẫu)
  const guard = goods ? { onKeyDown: (ev: KE) => { ev.stopPropagation(); if (ev.key === 'Escape') close() }, onClick: (ev: ME) => ev.stopPropagation(), onMouseDown: (ev: ME) => ev.stopPropagation() } : {}
  const remove = (i: number) => { setItems((l) => l.filter((_, j) => j !== i)); setAt((a) => Math.min(i < a ? a - 1 : a, items.length - 2)) }
  const send = async () => {
    setBusy(true)
    try {
      const done: File[] = []
      for (const x of items) { // lần lượt để điện thoại không phải giữ nhiều ảnh lớn cùng lúc
        if (!x.past.length || !x.edit) { done.push(x.file); continue }
        const c = render(x.key === key && pic ? pic : await open(x.url), x.edit)
        const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9))
        if (!b) throw new Error()
        done.push(new File([b], x.file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }))
      }
      onSend(done)
    } catch { setBusy(false); message.error('Chưa xuất được ảnh đã sửa, thử lại hoặc hoàn tác bớt') }
  }

  const ib = (n: IcName, label: string, on: () => void, off = false) => <button className="ie-ib" aria-label={label} title={label} disabled={off} onClick={on}><Ic n={n} s={24} w={2} /></button>
  const tool = (n: IcName, label: string, on: () => void, id?: string) => <button className="ie-tl" disabled={!saved || gif || busy} onClick={on} data-testid={id}><Ic n={n} s={23} w={2} /><span>{label}</span></button>
  const dots = (v: string, on: (c: string) => void) => <div className="ie-cs" role="group" aria-label="Màu">{COLORS.map(([c, t]) => <button key={c} aria-label={t} aria-pressed={c === v} onMouseDown={(ev) => ev.preventDefault()} onClick={() => on(c)}><i style={{ background: c }} /></button>)}</div>
  const box = cut && { left: cut.e.crop.x * scale, top: cut.e.crop.y * scale, width: cut.e.crop.w * scale, height: cut.e.crop.h * scale }
  return createPortal(
    <div {...guard} className={'ie' + (goods ? ' ie-top' : '') + (out ? ' leaving' : '')} role="dialog" aria-modal aria-label={goods ? 'Sửa ảnh' : 'Sửa ảnh trước khi gửi'} aria-hidden={out || undefined} tabIndex={-1} ref={root} data-testid="img-editor">
      <header>
        {mode === 'draw' ? <span /> : mode ? <button className="ie-tx" onClick={leave}>Hủy</button> : ib('x', 'Đóng', close, busy)}
        <strong>{mode === 'crop' ? 'Cắt ảnh' : mode === 'draw' ? 'Vẽ' : mode === 'text' ? 'Chữ' : items.length > 1 ? `Ảnh ${at + 1}/${items.length}` : goods ? 'Ảnh hàng' : 'Gửi ảnh'}</strong>
        {(!mode || mode === 'draw') && ib('undo', 'Hoàn tác', undo, !it?.past.length || busy)}
        {mode && <button className="ie-tx ok" onClick={finish} data-testid="ie-done">Xong</button>}
      </header>
      <div className={'ie-st' + (cut ? ' cut' : '')}>
        <div ref={stage}>
          {pic && view && scale > 0 && <div className="ie-pg" style={{ width: view.w * scale, height: view.h * scale }}>
            <canvas ref={canvas} className={mode === 'draw' ? 'dr' : ''} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} data-testid="ie-canvas" />
            {box && <div className="ie-bx" style={box} tabIndex={0} role="group" aria-label={NAMES.move + ', dùng phím mũi tên để dời'} onPointerDown={(ev) => cutDown(ev, 'move')} onPointerMove={cutMove} onPointerUp={cutUp} onPointerCancel={cutUp} onKeyDown={(ev) => { if (nudge('move', ev.key)) ev.preventDefault() }} data-testid="ie-crop">
              {HANDLES.filter((h) => h.length === 2 || !cut!.ratio).map((h) => <b key={h} className={h} tabIndex={0} role="button" aria-label={NAMES[h]} onPointerDown={(ev) => cutDown(ev, h)} onPointerMove={cutMove} onPointerUp={cutUp} onPointerCancel={cutUp} onKeyDown={(ev) => { if (nudge(h, ev.key)) { ev.preventDefault(); ev.stopPropagation() } }} data-testid={`ie-${h}`} />)}</div>}
          </div>}
          {pic === null && <p role="status">Máy này không mở được ảnh để sửa. Ảnh vẫn gửi được nguyên bản.</p>}
        </div>
        {txt && saved && <div className="ie-wr" onClick={(ev) => { if (ev.target === ev.currentTarget) finish() }}>
          <textarea autoFocus rows={2} maxLength={200} value={txt.s} placeholder="Nhập chữ" aria-label="Chữ trên ảnh" style={{ color: txt.c, fontSize: Math.min(Math.max(txt.k * saved.crop.w * Math.min(room.w / saved.crop.w, room.h / saved.crop.h), 16), 56) }} onChange={(ev) => setTxt({ ...txt, s: ev.target.value })} data-testid="ie-text" />
          {dots(txt.c, (c) => setTxt({ ...txt, c }))}
          <label>Cỡ chữ<input type="range" min={0.04} max={0.24} step={0.01} value={txt.k} onChange={(ev) => setTxt({ ...txt, k: +ev.target.value })} /></label></div>}
      </div>
      <footer>
        {mode === 'crop' ? <><div className="ie-rs" role="group" aria-label="Tỉ lệ khung">{RATIOS.map(([t, v]) => { const r = v < 0 ? cut!.e.w / cut!.e.h : v; return <button key={t} aria-pressed={v < 0 ? cut!.ratio === r && !RATIOS.some((x) => x[1] === r) : cut!.ratio === v} onClick={() => ratio(v)}>{t}</button> })}</div>
          <div className="ie-ts">{tool('rot', 'Xoay', spin, 'ie-rotate')}{tool('mirror', 'Lật', () => setCut({ ...cut!, e: flip(cut!.e) }))}{tool('full', 'Lấy cả ảnh', () => setCut({ ratio: 0, e: { ...cut!.e, crop: { x: 0, y: 0, w: cut!.e.w, h: cut!.e.h } } }))}</div></>
          : mode === 'draw' ? <div className="ie-ds">{dots(color, setColor)}<div className="ie-cs" role="group" aria-label="Cỡ nét">{WIDTHS.map(([w, t, px]) => <button key={w} aria-label={t} aria-pressed={w === thick} onClick={() => setThick(w)}><i style={{ width: px, height: px, background: '#fff' }} /></button>)}</div></div>
            : mode === 'text' ? null : <>
              {items.length > 1 && <div className="ie-th">{items.map((x, i) => <span key={x.key} className={i === at ? 'on' : ''}><button aria-label={`Ảnh ${i + 1}`} aria-current={i === at} disabled={busy} onClick={() => setAt(i)}><img src={x.thumb} alt="" /></button><button className="ie-rm" aria-label={`Bỏ ảnh ${i + 1}`} disabled={busy} onClick={() => remove(i)}><Ic n="x" s={14} w={3} /></button></span>)}</div>}
              {gif && <p>Ảnh động được gửi nguyên bản, không sửa được.</p>}
              <div className="ie-ts">{tool('crop', 'Cắt, xoay', () => enter('crop'), 'ie-crop-open')}{tool('pen', 'Vẽ', () => enter('draw'), 'ie-draw-open')}{tool('text', 'Chữ', () => enter('text'), 'ie-text-open')}
                <button className="ie-go" disabled={busy || !items.length} onClick={send} data-testid="ie-send">{busy ? 'Đang xử lý…' : items.length > 1 ? `Gửi ${items.length} ảnh` : goods ? 'Dùng ảnh này' : 'Gửi'}</button></div></>}
      </footer>
    </div>, document.body)
}
