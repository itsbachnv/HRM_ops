let hold: HTMLInputElement | null = null
let timer: ReturnType<typeof setTimeout> | undefined

function drop() {
  clearTimeout(timer)
  const typed = hold?.value ?? ''
  hold?.remove()
  hold = null
  return typed
}

/**
 * iPhone chỉ mở bàn phím khi ô nhập được trỏ vào ngay trong cú chạm, mà ô thật thì chờ khung mở xong mới có.
 * Gọi hàm này trong onClick để một ô tạm giữ bàn phím, rồi `focusSoon` chuyển sang ô thật.
 */
export function grabKeyboard() {
  drop()
  hold = document.createElement('input')
  hold.setAttribute('aria-hidden', 'true')
  hold.tabIndex = -1
  hold.autocomplete = 'off'
  hold.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;pointer-events:none' // 16px: iPhone không tự phóng to
  document.body.append(hold)
  hold.focus({ preventScroll: true })
  timer = setTimeout(drop, 1500)
}

/** Trỏ vào ô thật ngay khi nó hiện ra; `typed` nhận phần đã gõ trong lúc chờ. Trả về hàm hủy. */
export function focusSoon(get: () => HTMLElement | null | undefined, typed: (s: string) => void) {
  const until = Date.now() + 1200
  let id = 0
  const go = () => {
    const el = get()
    el?.focus({ preventScroll: true })
    if (el && document.activeElement === el) { const s = drop(); if (s) typed(s) } else if (Date.now() < until) id = requestAnimationFrame(go)
  }
  go()
  return () => { cancelAnimationFrame(id); drop() }
}
