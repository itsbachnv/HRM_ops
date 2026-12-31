import { useEffect, useMemo, useRef } from 'react'
import { useNavigate, type NavigateFunction } from 'react-router-dom'

// Nút quay lại của máy (Android), vuốt mép màn hình (iPhone), nút lùi của trình duyệt: một luật chung cho cả app.
// - Đang mở form, hộp thoại, khung trượt: đóng khung trên cùng, ở lại màn đang làm.
// - Không mở gì: về màn trước, đúng một nấc.
// File này phải được nạp trước router để nghe `popstate` trước.

type Layer = { close: () => void }
const layers: Layer[] = []

const idxOf = (s: unknown) => (s as { idx?: number } | null)?.idx ?? 0
/** Vị trí trong lịch sử của app; 0 là màn đầu tiên, không còn gì để quay lại. */
export const histIdx = () => idxOf(window.history.state)

let at = histIdx() // nấc mà router đang hiển thị
let pass = 0 // tới lúc này thì cú lùi là do chính app gọi, cho qua
let fix: { to: number; then: () => void } | null = null // đang trả lịch sử về nấc cũ

/** Khung không đăng ký được (hỏi lại, xem ảnh to của antd): bấm hộ nút đóng của nó. */
function loose(): Layer | undefined {
  const seen = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].filter((e) => e.getClientRects().length > 0).pop()
  const b = seen('.ant-modal-confirm-btns')?.querySelector<HTMLElement>('button') ?? seen('.ant-image-preview-close')
  return b ? { close: () => b.click() } : undefined
}

// Mọi lần đẩy, thay nấc đều đi qua đây nên luôn biết đang ở nấc nào
for (const k of ['pushState', 'replaceState'] as const) {
  const old = window.history[k].bind(window.history)
  window.history[k] = (...a: Parameters<History['pushState']>) => { old(...a); at = histIdx() }
}

window.addEventListener('popstate', (e) => {
  const to = idxOf(e.state)
  if (fix) { // chưa về đúng nấc cũ (người dùng bấm lùi liền hai lần) thì đi tiếp
    e.stopImmediatePropagation()
    if (to !== fix.to) window.history.go(fix.to - to)
    else { const f = fix.then; fix = null; f() }
    return
  }
  const own = pass > performance.now()
  pass = 0
  const top = own || to >= at ? undefined : loose() ?? layers[layers.length - 1]
  if (!top) { at = to; return }
  e.stopImmediatePropagation()
  fix = { to: at, then: top.close }
  window.history.go(at - to)
}, true)

/** Lùi `n` nấc do app gọi: không bị hiểu là bấm quay lại để đóng khung. */
export function goBack(nav: NavigateFunction, n = 1) { pass = performance.now() + 1000; nav(-n) }

/** Đăng ký khung đang mở: bấm quay lại thì gọi `close` thay vì rời màn. */
export function useBackClose(open: boolean, close: () => void) {
  const f = useRef(close)
  f.current = close
  useEffect(() => {
    if (!open) return
    const l: Layer = { close: () => f.current() }
    layers.push(l)
    return () => { layers.splice(layers.indexOf(l), 1) }
  }, [open])
}

const same = (a: string, b: string) => new URLSearchParams(a).toString() === new URLSearchParams(b).toString()

/**
 * Mở, đóng phần chi tiết nằm trên đường dẫn (`?id=`). Đóng thì lùi về đúng nấc đã mở, không chèn thêm nấc trùng
 * (nấc trùng làm bấm quay lại mà màn đứng yên). Vào thẳng từ đường dẫn thì không có nấc để lùi: thay tại chỗ.
 */
export function useSubs() {
  const nav = useNavigate()
  return useMemo(() => {
    type S = { subs?: string[] } | null
    const now = () => ({ ...(window.history.state?.usr as S) })
    return {
      open: (q: Record<string, string> | URLSearchParams, o?: { replace?: boolean }) => {
        const s = now(), search = '?' + new URLSearchParams(q)
        if (o?.replace) nav({ search }, { replace: true, state: s })
        else nav({ search }, { state: { subs: [...(s.subs ?? []), window.location.search] } })
      },
      close: (q: Record<string, string> | URLSearchParams = {}) => {
        const search = new URLSearchParams(q).toString(), subs = now().subs ?? []
        let i = subs.length - 1
        while (i >= 0 && !same(subs[i], search)) i--
        const n = subs.length - i
        if (i >= 0 && histIdx() >= n) goBack(nav, n)
        else nav({ search }, { replace: true })
      },
    }
  }, [nav])
}

/** Tới một màn; đang ở đúng màn đó thì thay tại chỗ, không thêm nấc trùng. */
export function useGo() {
  const nav = useNavigate()
  return useMemo(() => (to: string) => nav(to, { replace: to === window.location.pathname + window.location.search }), [nav])
}

/** App trên điện thoại mở thẳng vào một màn (từ thông báo, biểu tượng ngoài màn hình chính): đặt sẵn Trang chủ phía sau để bấm quay lại không văng khỏi app. */
export function seedHistory() {
  const h = window.history
  if (h.state?.idx !== undefined || !window.matchMedia('(display-mode: standalone), (max-width: 760px)').matches) return
  const { pathname, search, hash } = window.location
  const stack = ['/', pathname, pathname + search + hash].filter((u, i, a) => !i || u !== a[i - 1])
  if (stack.length === 1) stack.push('/')
  stack.forEach((u, i) => h[i ? 'pushState' : 'replaceState']({ usr: null, key: `s${i}`, idx: i }, '', u))
}
