import { useEffect, useState } from 'react'

/** ≤ 760px dùng bố cục app (mobile). */
export function useMobile() {
  const q = '(max-width: 760px)'
  const [m, setM] = useState(() => window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q)
    // Lúc in, trình duyệt tính theo bề rộng tờ giấy: không đổi bố cục, nếu không khung đang in bị gỡ mất
    const h = () => { if (!window.matchMedia('print').matches) setM(mq.matches) }
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  return m
}
