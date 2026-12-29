import { InputNumber, type InputNumberProps } from 'antd'
import { useEffect, useRef } from 'react'
import { fmtNumInput, typedNumVN } from '../utils/format'

/**
 * Ô nhập số kiểu VN, dùng cho mọi ô tiền / kg / số lượng (đừng dùng thẳng InputNumber kèm formatter).
 * Ô tự chấm hàng nghìn trong lúc gõ, nên phải nhớ chữ trước khi gõ mới hiểu đúng "2.0000" là 20000 chứ không phải 2,0000.
 * `money`: dấu chấm luôn là hàng nghìn.
 */
export function NumInput({ money, ...p }: InputNumberProps<number> & { money?: boolean }) {
  const box = useRef<HTMLSpanElement>(null)
  const prev = useRef('')
  useEffect(() => {
    const el = box.current
    if (!el) return
    const on = (e: Event) => { prev.current = (e.target as HTMLInputElement).value ?? '' }
    el.addEventListener('beforeinput', on, true)
    return () => el.removeEventListener('beforeinput', on, true)
  }, [])
  return (
    <span ref={box} className="num-in" style={{ width: p.style?.width, flex: p.style?.flex }}>
      <InputNumber<number> inputMode="decimal" {...p} style={{ ...p.style, width: p.style?.width === undefined ? undefined : '100%' }}
        formatter={(v) => fmtNumInput(v)} parser={(s) => typedNumVN(prev.current, s ?? '', money) as unknown as number} />
    </span>
  )
}
