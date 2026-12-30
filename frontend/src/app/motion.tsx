import { Component, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigationType } from 'react-router-dom'

// Nhịp chuyển động dùng chung. Thời lượng cho CSS nằm ở đầu global.css (--t-*), sửa thì sửa cả hai.
/** Khung đang đóng được giữ lại chừng này để chạy hết hiệu ứng (dài hơn mọi hiệu ứng đóng, gồm cả Drawer của antd). */
const LEAVE = 360
const OUT = 'cubic-bezier(.2,.8,.2,1)'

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

/**
 * Nội dung của một tab con. Đổi `k` là nội dung mới hiện dần, không gắn lại nên không mất dữ liệu đang nhập.
 * `busy`: đang hiện tạm dữ liệu của tab trước (keepPreviousData): mờ đi, không cho bấm, có dữ liệu mới thì mới chuyển.
 */
export function Swap({ k, busy, children }: { k: string | number; busy?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const was = useRef(k)
  useLayoutEffect(() => {
    if (busy || was.current === k) return
    was.current = k
    rise(box.current, 6, 200)
  }, [k, busy])
  const wait = busy && was.current !== k // chỉ khi đổi tab, không phải lúc tải thêm hay làm mới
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

/** Vùng nội dung của app: đổi màn thì hiện dần và về đầu trang; bấm quay lại thì về đúng chỗ đang xem. */
export function Stage({ children }: { children: ReactNode }) {
  const loc = useLocation()
  const how = useNavigationType()
  const box = useRef<HTMLDivElement>(null)
  const key = useRef(loc.key)
  const sp = new URLSearchParams(loc.search)
  const view = loc.pathname + (sp.has('id') ? '?id' : '')
  const was = useRef(view)
  const qc = useQueryClient()
  const ghost = useRef<HTMLElement | null>(null)
  const raf = useRef(0)
  const take = () => {
    cancelAnimationFrame(raf.current)
    ghost.current?.remove()
    ghost.current = box.current && !isStill() && !sp.has('r') ? snapshot(box.current) : null
  }
  /** Màn mới còn chờ dữ liệu lần đầu thì để yên màn cũ (tối đa 0,45 giây), có rồi thì màn cũ mờ đi, màn mới hiện lên. */
  const reveal = () => {
    const el = box.current!, g = ghost.current
    if (!g) { if (!sp.has('r')) rise(el, 8, 220); return }
    el.style.opacity = '0'
    el.style.pointerEvents = 'none'
    document.documentElement.dataset.hold = '1'
    const end = performance.now() + 450
    let calm = 0
    const f = () => {
      const busy = qc.isFetching({ predicate: (q) => q.state.status === 'pending' }) > 0
      calm = busy ? 0 : calm + 1
      if (calm < 3 && performance.now() < end) { raf.current = requestAnimationFrame(f); return }
      el.style.opacity = el.style.pointerEvents = ''
      delete document.documentElement.dataset.hold
      rise(el, 8, 220, 60)
      ghost.current = null
      g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 90, fill: 'forwards' }).onfinish = () => g.remove()
    }
    raf.current = requestAnimationFrame(f)
  }
  useEffect(() => () => { cancelAnimationFrame(raf.current); ghost.current?.remove(); delete document.documentElement.dataset.hold }, [])
  useEffect(() => {
    history.scrollRestoration = 'manual'
    const f = () => { scrolls.set(key.current, window.scrollY) }
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])
  useLayoutEffect(() => {
    key.current = loc.key
    if (was.current === view) return
    was.current = view
    reveal() // mở thẳng một phòng chat (?r=) thì phòng tự trượt vào
    const y = how === 'POP' ? scrolls.get(loc.key) ?? 0 : 0
    window.scrollTo(0, y)
    if (!y) return
    // Dữ liệu chưa về thì trang còn ngắn: chờ đủ dài rồi cuộn, người dùng chạm vào thì thôi
    let id = 0
    const end = performance.now() + 1500
    const stop = () => cancelAnimationFrame(id)
    const f = () => {
      if (window.scrollY < y - 1) window.scrollTo(0, y)
      if (window.scrollY < y - 1 && performance.now() < end) id = requestAnimationFrame(f)
    }
    id = requestAnimationFrame(f)
    window.addEventListener('touchstart', stop, { once: true, passive: true })
    window.addEventListener('wheel', stop, { once: true, passive: true })
    return () => { stop(); window.removeEventListener('touchstart', stop); window.removeEventListener('wheel', stop) }
  }, [loc.key, view]) // eslint-disable-line react-hooks/exhaustive-deps
  return <Before view={view} take={take}><div ref={box}>{children}</div></Before>
}

/** Hàm giữ nguyên địa chỉ nhưng luôn chạy bản mới nhất, để thành phần con bọc memo không phải vẽ lại. */
export function useStable<A extends unknown[]>(fn: (...a: A) => void) {
  const f: RefObject<(...a: A) => void> & { current: (...a: A) => void } = useRef(fn) as any
  f.current = fn
  return useCallback((...a: A) => f.current(...a), []) // eslint-disable-line react-hooks/exhaustive-deps
}
