import { useLayoutEffect, type RefObject } from 'react'
import { isStill, useStable } from '../../app/motion'

const KEY = 'chat.kb'
const MIN = 120 // thấp hơn mức này là thanh địa chỉ co giãn, không phải bàn phím
const typing = (n: EventTarget | null) => n instanceof HTMLTextAreaElement || n instanceof HTMLInputElement

/**
 * Điện thoại: khung chat luôn vừa đúng phần màn hình nằm trên bàn phím.
 * Safari chỉ báo cỡ mới khi bàn phím đã trượt xong, nên lúc chạm vào ô nhập thì co khung ngay theo chiều cao bàn phím lần trước,
 * báo về rồi thì chỉnh lại cho đúng. Đặt thẳng vào khung, không vẽ lại danh sách tin.
 */
export function useKeyboard(on: boolean, box: RefObject<HTMLElement>, after: () => void) {
  const done = useStable(after)
  useLayoutEffect(() => {
    const vv = window.visualViewport, el = box.current
    if (!on || !vv || !el) return
    let want: 'open' | 'shut' | null = null // đang đoán trước, chờ máy báo
    let timer: ReturnType<typeof setTimeout> | undefined
    const full = () => window.innerHeight
    const up = () => full() - vv.height > MIN
    const set = (h: number) => {
      const old = parseFloat(el.style.height) || h
      el.style.transition = Math.abs(old - h) > 80 && !isStill() ? 'height .26s cubic-bezier(.2,.8,.2,1)' : ''
      el.style.height = h + 'px'
      if (full() - h > MIN) el.dataset.kb = '1'; else delete el.dataset.kb
      done()
    }
    const sync = () => {
      if (want && (want === 'open') !== up()) return
      want = null
      if (up()) localStorage.setItem(KEY, String(Math.round(full() - vv.height)))
      el.style.top = vv.offsetTop + 'px'
      set(vv.height)
    }
    const guess = (w: 'open' | 'shut', h: number) => {
      want = w
      set(h)
      clearTimeout(timer)
      timer = setTimeout(() => { want = null; sync() }, 800) // không có bàn phím (bàn phím rời): trả lại như cũ
    }
    const focus = (e: FocusEvent) => {
      const kb = Number(localStorage.getItem(KEY))
      if (typing(e.target) && !up() && kb > MIN && kb < full() * 0.7) guess('open', full() - kb)
    }
    const blur = (e: FocusEvent) => { if (typing(e.target) && !typing(e.relatedTarget) && el.dataset.kb) { el.style.top = '0px'; guess('shut', full()) } }
    sync()
    vv.addEventListener('resize', sync)
    vv.addEventListener('scroll', sync)
    el.addEventListener('focusin', focus)
    el.addEventListener('focusout', blur)
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      clearTimeout(timer)
      vv.removeEventListener('resize', sync)
      vv.removeEventListener('scroll', sync)
      el.removeEventListener('focusin', focus)
      el.removeEventListener('focusout', blur)
      document.body.style.overflow = old
    }
  }, [on, box, done])
}
