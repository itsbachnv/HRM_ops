import { Component, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { goBack, histIdx } from './history'

// Nhịp chuyển động dùng chung. Thời lượng cho CSS nằm ở đầu global.css (--t-*), sửa thì sửa cả hai.
/** Khung đang đóng được giữ lại chừng này để chạy hết hiệu ứng (dài hơn mọi hiệu ứng đóng, gồm cả Drawer của antd). */
const LEAVE = 360
const OUT = 'cubic-bezier(.2,.8,.2,1)'
/** Đường cong chuyển màn của iPhone: đi nhanh ngay khi chạm, dừng rất êm. Khớp --e-ios ở global.css. */
const IOS = 'cubic-bezier(.32,.72,0,1)'
const SLIDE = 380

/** Máy bật "Giảm chuyển động", hoặc hệ điều hành vừa tự chạy hiệu ứng (vuốt mép màn hình để quay lại). */
export const isStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.still === '1'

let still: ReturnType<typeof setTimeout> | undefined
window.addEventListener('popstate', (e) => {
  if (!(e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition) return
  document.documentElement.dataset.still = '1'
  clearTimeout(still)
  still = setTimeout(() => { delete document.documentElement.dataset.still }, 400)
}, true)

const Closing = createContext(false)
/** Khung chứa mình đang đóng: chạy hiệu ứng ra. */
export const useClosing = () => useContext(Closing)

/**
 * Bọc khung mở theo điều kiện: `<Keep>{open && <Form />}</Keep>`. Hết điều kiện thì khung còn được giữ lại để trượt ra rồi mới gỡ.
 * Mở lại khi khung cũ còn đang trượt ra thì `gen` tăng: luôn là khung mới tinh, không dính dữ liệu của lần nhập trước.
 */
export function Keep({ children }: { children: ReactNode }) {
  const up = useClosing()
  const on = !!children
  const last = useRef<ReactNode>(null)
  if (on) last.current = children
  const [shown, setShown] = useState(on)
  if (on && !shown) setShown(true)
  const [gen, setGen] = useState({ on, n: 0 })
  if (gen.on !== on) setGen({ on, n: gen.n + (on ? 1 : 0) })
  useEffect(() => {
    if (on || !shown) return
    const t = setTimeout(() => { last.current = null; setShown(false) }, isStill() ? 0 : LEAVE)
    return () => clearTimeout(t)
  }, [on, shown])
  if (!on && !shown) return null
  return <Closing.Provider key={gen.n} value={up || !on}>{last.current}</Closing.Provider>
}

/** Nút nổi, thanh nút dính đáy: đưa ra ngoài trang để không bị trôi theo khi trang chuyển động. */
export const Dock = ({ children }: { children: ReactNode }) => createPortal(children, document.body)

/** Phần xổ ra trong trang (menu, dòng chi tiết). Đặt trong `<Keep>` để gập lại mượt. */
export function Fold({ children }: { children: ReactNode }) {
  return <div className={'fold' + (useClosing() ? ' leaving' : '')}><div>{children}</div></div>
}

function rise(el: Element | null | undefined, y: number, ms: number, delay = 0) {
  if (!el || isStill()) return
  el.animate([{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }], { duration: ms, easing: OUT, delay, fill: 'backwards' })
}

/** Dữ liệu vừa về thì hiện dần, thay vì bật ra. */
export function useRise(get: () => Element | null | undefined, ready: boolean) {
  const was = useRef(ready)
  useLayoutEffect(() => {
    if (ready && !was.current) rise(get(), 0, 180)
    was.current = ready
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Hướng trượt: có thứ tự tab thì theo thứ tự, là ngày tháng thì theo thời gian, còn lại chỉ hiện dần. */
function side(a: { k: string | number; i?: number }, b: { k: string | number; i?: number }) {
  if (a.i !== undefined && b.i !== undefined) return Math.sign(b.i - a.i)
  const day = /^\d{4}-\d\d/
  return day.test(String(a.k)) && day.test(String(b.k)) ? (String(b.k) > String(a.k) ? 1 : -1) : 0
}

/**
 * Nội dung của một tab con. Đổi `k` là nội dung mới trượt vào từ phía tab vừa bấm, không gắn lại nên không mất dữ liệu đang nhập.
 * `i`: thứ tự của tab, để biết trượt từ trái hay phải.
 * `busy`: đang hiện tạm dữ liệu của tab trước (keepPreviousData): mờ đi, không cho bấm, có dữ liệu mới thì mới chuyển.
 */
export function Swap({ k, i, busy, children }: { k: string | number; i?: number; busy?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const was = useRef({ k, i })
  useLayoutEffect(() => {
    if (busy || was.current.k === k) return
    const dir = side(was.current, { k, i })
    was.current = { k, i }
    if (!box.current || isStill()) return
    box.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' })
    if (dir) box.current.animate([{ transform: `translateX(${dir * 36}px)` }, { transform: 'none' }], { duration: 340, easing: IOS })
  }, [k, i, busy])
  const wait = busy && was.current.k !== k // chỉ khi đổi tab, không phải lúc tải thêm hay làm mới
  return <div ref={box} className={'swap' + (wait ? ' busy' : '')} aria-busy={wait || undefined}>{children}</div>
}

/** Bản chụp của màn cũ, nằm đúng chỗ cũ, che cho màn mới tải dữ liệu. Điện thoại chụp cả đầu trang để đầu và thân đổi cùng lúc. */
function snapshot(stage: HTMLElement) {
  if (stage.querySelector('.ch-th.full')) return null
  const el = stage.closest<HTMLElement>('.m-app') ?? stage
  const g = el.cloneNode(true) as HTMLElement
  const r = el.getBoundingClientRect()
  g.querySelectorAll('[id],[name],[data-testid],[for]').forEach((n) => ['id', 'name', 'data-testid', 'for'].forEach((a) => n.removeAttribute(a)))
  g.classList.add('ghost')
  g.inert = true
  g.setAttribute('aria-hidden', 'true')
  g.style.cssText = `top:${r.top}px;left:${r.left}px;width:${r.width}px;height:${r.height}px`
  const from = el.querySelectorAll('*'), to = g.querySelectorAll('*') // còn khớp từng phần tử, trước khi bỏ bớt
  const head = g.querySelector<HTMLElement>('.m-top')
  if (head) head.style.top = 'auto', head.style.transform = `translateY(${-r.top}px)` // đầu trang đang dính ở mép trên
  el.parentElement!.append(g)
  from.forEach((n, i) => { if (n.scrollTop || n.scrollLeft) { to[i].scrollTop = n.scrollTop; to[i].scrollLeft = n.scrollLeft } })
  g.querySelector('.m-tabbar')?.remove()
  return g
}

/** Chụp ngay trước khi React thay nội dung (chỉ class component mới có thời điểm này). */
class Before extends Component<{ view: string; take: () => void; children: ReactNode }> {
  getSnapshotBeforeUpdate(prev: { view: string }) { if (prev.view !== this.props.view) this.props.take(); return null }
  componentDidUpdate() { /* bắt buộc có khi dùng getSnapshotBeforeUpdate */ }
  render() { return this.props.children }
}

const scrolls = new Map<string, number>()

/** Các hiệu ứng đang chạy của lần đổi màn gần nhất, và việc phải dọn khi xong hoặc khi bị lần sau chen ngang. */
type Run = { list: Animation[]; clean: () => void }

/**
 * Điện thoại đổi màn kiểu iPhone. Hai màn luôn chạy cùng lúc, không có lúc nào trống.
 * - `page`: giữa các tab ở thanh dưới, hai màn trượt liền nhau như lật trang màn hình chính.
 * - `push` / `pop`: mở màn con / quay lại, màn trên trượt hết cỡ, màn dưới chỉ lùi 30%.
 * Thanh đầu màu xanh đứng yên, chỉ đổi chữ.
 */
function slide(page: HTMLElement, g: HTMLElement, mode: 'page' | 'push' | 'pop', dir: 1 | -1): Run {
  const app = page.closest<HTMLElement>('.m-app')!, w = window.innerWidth
  const live = app.querySelector<HTMLElement>(':scope > .m-top'), old = g.querySelector<HTMLElement>('.m-top')
  const list: Animation[] = [], extra: HTMLElement[] = []
  const go = (el: HTMLElement, from: number, to: number) => list.push(el.animate(
    [{ transform: `translate3d(${from}px,0,0)` }, { transform: `translate3d(${to}px,0,0)` }], { duration: SLIDE, easing: IOS, fill: 'both' }))
  if (live && old) {
    const h = old.cloneNode(true) as HTMLElement
    h.classList.add('ghost')
    h.inert = true
    h.setAttribute('aria-hidden', 'true')
    h.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:36'
    old.style.visibility = 'hidden'
    g.classList.add('under') // nằm dưới thanh đầu thật
    app.parentElement!.append(h)
    extra.push(h)
    list.push(h.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' }))
  } else mode = 'page' // một bên có đầu trang riêng (Tin nhắn): cả màn trượt liền khối, đầu trang đi theo
  page.classList.add('sliding', 'sl-' + mode)
  g.classList.add('sliding', 'sl-' + mode)
  if (mode === 'page') {
    go(page, dir * w, 0); go(g, 0, -dir * w)
    if (live && !old) go(live, dir * w, 0)
  } else if (mode === 'push') { go(page, w, 0); go(g, 0, -w * .3) }
  else { go(page, -w * .3, 0); go(g, 0, w) }
  return { list, clean: () => { page.classList.remove('sliding', 'sl-' + mode); g.remove(); extra.forEach((e) => e.remove()) } }
}

/** Máy tính: màn cũ tan dần ngay trên màn mới đã hiện đủ, nên không có nhịp trống ở giữa. */
function dissolve(el: HTMLElement, g: HTMLElement): Run {
  g.style.minHeight = `${window.innerHeight - g.getBoundingClientRect().top}px` // màn mới dài hơn thì phần dưới không bật ra trước
  return {
    list: [
      g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'ease-out', fill: 'forwards' }),
      el.animate([{ transform: 'translateY(8px)' }, { transform: 'none' }], { duration: 340, easing: IOS }),
    ],
    clean: () => g.remove(),
  }
}

/** Quay lại màn trước. App mở thẳng vào màn này (từ thông báo, đường dẫn) thì không có màn trước: về Trang chủ. */
export function useBack() {
  const nav = useNavigate()
  return () => (histIdx() > 0 ? goBack(nav) : nav('/', { replace: true }))
}

/** Vùng nội dung của app: đổi màn thì trượt (điện thoại) hoặc tan dần (máy tính) và về đầu trang; bấm quay lại thì về đúng chỗ đang xem. `tabs`: đường dẫn của thanh dưới, theo thứ tự. */
export function Stage({ tabs, children }: { tabs: string[]; children: ReactNode }) {
  const loc = useLocation()
  const how = useNavigationType()
  const box = useRef<HTMLDivElement>(null)
  const key = useRef(loc.key)
  const sp = new URLSearchParams(loc.search)
  const view = loc.pathname + (sp.has('id') ? '?id' : '')
  const was = useRef(view)
  const idx = useRef(histIdx())
  const qc = useQueryClient()
  const ghost = useRef<HTMLElement | null>(null)
  const raf = useRef(0)
  const run = useRef<Run | null>(null)
  const stop = () => {
    cancelAnimationFrame(raf.current)
    run.current?.list.forEach((a) => a.cancel())
    run.current?.clean()
    run.current = null
    ghost.current?.remove()
    ghost.current = null
    // Bị chen ngang khi màn mới còn đang chờ hiện (bấm thông báo lúc vừa đổi tab): phải trả lại, nếu không màn sẽ trong suốt và không bấm được nữa
    if (box.current) box.current.style.opacity = box.current.style.pointerEvents = ''
    delete document.documentElement.dataset.hold
  }
  const take = () => {
    stop()
    ghost.current = box.current && !isStill() && !sp.has('r') ? snapshot(box.current) : null
  }
  /** Kiểu chuyển: giữa hai tab thì theo thứ tự trái phải; bấm quay lại, hoặc từ màn con về tab, thì trượt ngược. */
  const kind = (from: string, back: boolean): ['page' | 'push' | 'pop', 1 | -1] => {
    const a = tabs.indexOf(from), b = tabs.indexOf(view)
    if (a >= 0 && b >= 0) return ['page', b > a ? 1 : -1]
    return back || (how !== 'POP' && b >= 0) ? ['pop', -1] : ['push', 1]
  }
  /** Màn mới còn chờ dữ liệu lần đầu thì để yên màn cũ một nhịp ngắn (tối đa 0,12 giây) rồi chuyển, để bấm là thấy chạy. */
  const reveal = (from: string, back: boolean) => {
    const el = box.current!, g = ghost.current
    if (!g) { if (!sp.has('r')) rise(el, 8, 220); return }
    const page = el.closest('.m-app') && el.closest<HTMLElement>('.m-page')
    el.style.opacity = '0'
    el.style.pointerEvents = 'none'
    document.documentElement.dataset.hold = '1'
    const end = performance.now() + 120
    let calm = 0, late: ReturnType<typeof setTimeout>
    const f = () => {
      const busy = qc.isFetching({ predicate: (q) => q.state.status === 'pending' }) > 0
      calm = busy ? 0 : calm + 1
      if (calm < 2 && performance.now() < end) { raf.current = requestAnimationFrame(f); return }
      clearTimeout(late)
      el.style.opacity = el.style.pointerEvents = ''
      ghost.current = null
      const r = run.current = page ? slide(page, g, ...kind(from, back)) : dissolve(el, g)
      setTimeout(() => { if (run.current === r) delete document.documentElement.dataset.hold }, 200) // nút nổi hiện lại khi màn đã gần vào chỗ
      // Máy đang vuốt quay lại hoặc vừa bị ẩn có thể ngưng hiệu ứng giữa chừng: quá giờ thì tự dọn, không để màn bị khóa bấm
      setTimeout(() => { if (run.current === r) stop() }, SLIDE + 500)
      Promise.all(r.list.map((a) => a.finished)).then(() => { if (run.current === r) stop() }, () => { /* bị lần đổi màn sau chen ngang */ })
    }
    raf.current = requestAnimationFrame(f)
    late = setTimeout(() => { if (ghost.current === g) stop() }, 700)
  }
  useEffect(() => stop, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    history.scrollRestoration = 'manual'
    const f = () => { scrolls.set(key.current, window.scrollY) }
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])
  useLayoutEffect(() => {
    key.current = loc.key
    const back = how === 'POP' && histIdx() < idx.current, from = was.current
    idx.current = histIdx()
    if (from === view) return
    was.current = view
    reveal(from, back) // mở thẳng một phòng chat (?r=) thì phòng tự trượt vào
    const y = how === 'POP' ? scrolls.get(loc.key) ?? 0 : 0
    window.scrollTo(0, y)
    if (!y) return
    // Dữ liệu chưa về thì trang còn ngắn: chờ đủ dài rồi cuộn, người dùng chạm vào thì thôi
    let id = 0
    const end = performance.now() + 1500
    const halt = () => cancelAnimationFrame(id)
    const f = () => {
      if (window.scrollY < y - 1) window.scrollTo(0, y)
      if (window.scrollY < y - 1 && performance.now() < end) id = requestAnimationFrame(f)
    }
    id = requestAnimationFrame(f)
    window.addEventListener('touchstart', halt, { once: true, passive: true })
    window.addEventListener('wheel', halt, { once: true, passive: true })
    return () => { halt(); window.removeEventListener('touchstart', halt); window.removeEventListener('wheel', halt) }
  }, [loc.key, view]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Before view={view} take={take}><div ref={box}>{children}</div></Before>
}

/** Hàm giữ nguyên địa chỉ nhưng luôn chạy bản mới nhất, để thành phần con bọc memo không phải vẽ lại. */
export function useStable<A extends unknown[]>(fn: (...a: A) => void) {
  const f: RefObject<(...a: A) => void> & { current: (...a: A) => void } = useRef(fn) as any
  f.current = fn
  return useCallback((...a: A) => f.current(...a), []) // eslint-disable-line react-hooks/exhaustive-deps
}
