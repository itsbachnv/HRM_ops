import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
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

function rise(el: Element | null | undefined, y: number, ms: number) {
  if (!el || isStill()) return
  el.animate([{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: 'none' }], { duration: ms, easing: OUT })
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
    if (!sp.has('r')) rise(box.current, 8, 220) // mở thẳng một phòng chat thì phòng tự trượt vào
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
  return <div ref={box}>{children}</div>
}

/** Hàm giữ nguyên địa chỉ nhưng luôn chạy bản mới nhất, để thành phần con bọc memo không phải vẽ lại. */
export function useStable<A extends unknown[]>(fn: (...a: A) => void) {
  const f: RefObject<(...a: A) => void> & { current: (...a: A) => void } = useRef(fn) as any
  f.current = fn
  return useCallback((...a: A) => f.current(...a), []) // eslint-disable-line react-hooks/exhaustive-deps
}
