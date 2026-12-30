import { lazy, type ComponentType } from 'react'

type Load = () => Promise<{ default: ComponentType }>
const loads = new WeakMap<object, Load>()
let quiet = 0
/** Đang tải trước ở nền: lỗi mạng lúc này không được làm app tải lại trang. */
export const isPreloading = () => quiet > 0

/** Màn tách gói JS riêng, tải trước được. */
export function screen(load: Load): ComponentType {
  const c = lazy(load)
  loads.set(c, load)
  return c as unknown as ComponentType
}

/** Tải trước lần lượt lúc máy rảnh, để đổi tab lần đầu không phải chờ. Trả về hàm dừng. */
export function preload(list: (ComponentType | undefined)[]) {
  let dead = false
  const rest = [...new Set(list)].flatMap((c) => (c && loads.get(c)) ?? [])
  const next = async () => {
    const f = rest.shift()
    if (dead || !f) return
    quiet++
    try { await f() } catch { dead = true } finally { quiet-- }
    t = setTimeout(next, 60)
  }
  let t = setTimeout(next, 1200)
  return () => { dead = true; clearTimeout(t) }
}
