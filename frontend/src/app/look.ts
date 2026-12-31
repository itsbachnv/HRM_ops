import { useSyncExternalStore } from 'react'

/** Giao diện người dùng chọn, nhớ theo từng máy. `auto`: sáng hay tối theo cài đặt của máy. */
export type Look = 'light' | 'dark' | 'tet'
export type Pick = Look | 'auto'
// Màu thanh trạng thái và màu nền khi chưa tải xong CSS. Đoạn script đầu index.html dùng cùng bộ này
const HEAD: Record<Look, [string, string]> = { light: ['#1457d9', '#f3f6fb'], dark: ['#14223d', '#0c1322'], tet: ['#b8141f', '#fff6ec'] }
const KEY = 'look'
const night = window.matchMedia('(prefers-color-scheme: dark)')
const read = (): Pick => { try { const v = localStorage.getItem(KEY); return v === 'dark' || v === 'tet' || v === 'auto' ? v : 'light' } catch { return 'light' } }
let pick = read()
const subs = new Set<() => void>()
const lookOf = (p: Pick): Look => (p === 'auto' ? (night.matches ? 'dark' : 'light') : p)

function apply() {
  const l = lookOf(pick), h = document.documentElement
  h.dataset.theme = l
  h.dataset.prefersColorScheme = l === 'dark' ? 'dark' : 'light' // antd-mobile đọc thuộc tính này
  h.style.backgroundColor = HEAD[l][1]
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', HEAD[l][0])
  subs.forEach((f) => f())
}
apply()
night.addEventListener('change', apply)
window.addEventListener('storage', (e) => { if (e.key === KEY) { pick = read(); apply() } }) // đổi ở thẻ khác

export function setLook(p: Pick) {
  pick = p
  try { localStorage.setItem(KEY, p) } catch { /* chế độ riêng tư: chỉ giữ tới khi đóng */ }
  apply()
}
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useLook = () => useSyncExternalStore(sub, () => lookOf(pick))
export const usePick = () => useSyncExternalStore(sub, () => pick)
