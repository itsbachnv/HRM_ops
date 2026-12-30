import { createElement, lazy, useState, type ComponentType } from 'react'

type Load = () => Promise<{ default: ComponentType }>
const loads = new WeakMap<object, Load>()
let quiet = 0
/** Đang tải trước ở nền: lỗi mạng lúc này không được làm app tải lại trang. */
export const isPreloading = () => quiet > 0

/** Màn tách gói JS riêng, tải trước được. */
export function screen(load: Load): ComponentType {
  let ready: ComponentType | undefined
  const get: Load = async () => { const m = await load(); ready = m.default; return m }
  const Lazy = lazy(get)
  // Gói đã tải thì vẽ thẳng: `lazy` luôn dừng một nhịp (~0,1 giây) ở lần mở đầu, kể cả khi đã có gói.
  // Chọn một lần lúc gắn vào, để không bị gắn lại giữa chừng.
  const c = () => createElement(useState(() => ready ?? Lazy)[0])
  loads.set(c, get)
  return c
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
