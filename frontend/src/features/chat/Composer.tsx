import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Quote } from './Bubble'
import { Ic } from './ic'
import { textOf } from './logic'
import type { Msg } from './types'

/** Chữ đang gõ dở của từng phòng, giữ khi chuyển qua lại. */
const drafts = new Map<number, string>()

/** Ô nhập tin. Tách khỏi Thread để mỗi lần gõ không phải vẽ lại cả danh sách tin. */
export function Composer({ id, ready, mobile, title, input, reply, fmt, onFmt, onUnreply, onSend, onFiles, onAttach, onPickImage }: {
  id: number; ready: boolean; mobile: boolean; title: string; input: RefObject<HTMLTextAreaElement>; reply: Msg | null; fmt: boolean
  onFmt: (on: boolean) => void; onUnreply: () => void; onSend: (body: string) => void; onFiles: (l: FileList) => void; onAttach: () => void; onPickImage: () => void
}) {
  const [text, set] = useState(drafts.get(id) ?? '')
  const setText = (s: string) => { set(s); if (s) drafts.set(id, s); else drafts.delete(id) }
  const send = () => { const s = text.trim(); if (!s || !ready) return; setText(''); onSend(s) }

  // Ô nhập tự cao lên theo nội dung
  // Chỉ đo lại từ đầu khi chữ ngắn đi: co về auto là trình duyệt phải dàn lại cả danh sách tin
  const tap = useRef([0, 0])
  const len = useRef(Infinity)
  useLayoutEffect(() => {
    const t = input.current
    if (!t) return
    const less = text.length < len.current
    len.current = text.length
    if (less) t.style.height = 'auto'
    if (less || t.scrollHeight > t.clientHeight) t.style.height = Math.min(t.scrollHeight + 2, 132) + 'px'
  }, [text, input])

  // Định dạng chữ: *chữ* là in đậm, dòng bắt đầu bằng "- " là gạch đầu dòng
  const format = (kind: 'bold' | 'list') => {
    const t = input.current!
    const [a, b] = [t.selectionStart, t.selectionEnd]
    let next: string, from: number, to: number
    if (kind === 'bold') {
      const sel = text.slice(a, b)
      const l = sel.length - sel.trimStart().length, core = sel.trim()
      next = text.slice(0, a + l) + '*' + core + '*' + text.slice(a + l + core.length)
      from = a + l + 1; to = from + core.length
    } else {
      const s0 = text.lastIndexOf('\n', a - 1) + 1
      const lines = text.slice(s0, b).split('\n')
      const on = lines.every((x) => /^- /.test(x))
      const out = lines.map((x) => (on ? x.slice(2) : /^- /.test(x) ? x : '- ' + x)).join('\n')
      next = text.slice(0, s0) + out + text.slice(b)
      from = to = s0 + out.length
    }
    setText(next)
    requestAnimationFrame(() => { t.focus({ preventScroll: true }); t.setSelectionRange(from, to) })
  }

  return (
    <>
      {reply && <div className="ch-re"><Quote label="Trả lời " name={reply.sender_name} body={textOf(reply)} /><button className="ch-ib" aria-label="Bỏ trả lời" onClick={onUnreply}><Ic n="x" s={20} /></button></div>}
      {fmt && <div className="ch-fmt" role="toolbar" aria-label="Định dạng chữ" onMouseDown={(e) => e.preventDefault()}>
        <button onClick={() => format('bold')}><Ic n="bold" s={18} w={2.4} /> In đậm</button><button onClick={() => format('list')}><Ic n="list" s={18} w={2.2} /> Gạch đầu dòng</button>
        <button className="ch-ib" aria-label="Đóng định dạng chữ" onClick={() => onFmt(false)}><Ic n="x" s={18} /></button></div>}
      <div className="ch-in">
        <button className="ch-ib" aria-label="Gửi kèm" onClick={() => onAttach()}><Ic n="plus" s={26} w={2} /></button>
        <button className="ch-ib" aria-label="Gửi ảnh" onClick={() => onPickImage()}><Ic n="img" /></button>
        <textarea ref={input} rows={1} value={text} maxLength={4000} aria-label="Nội dung tin nhắn" placeholder={mobile ? 'Nhắn tin' : `Nhắn cho ${title}`} data-testid="chat-input"
          onTouchStart={(e) => { tap.current = [e.touches[0].clientX, e.touches[0].clientY] }}
          onTouchEnd={(e) => {
            // Tự đặt con trỏ, không để Safari đẩy cả trang lên cho lộ ô nhập: khung chat đã tự co theo bàn phím
            const t = e.changedTouches[0]
            if (document.activeElement === e.currentTarget || !e.cancelable || Math.hypot(t.clientX - tap.current[0], t.clientY - tap.current[1]) > 10) return
            e.preventDefault()
            const n = e.currentTarget
            n.focus({ preventScroll: true })
            n.setSelectionRange(n.value.length, n.value.length)
          }}
          onChange={(e) => { setText(e.target.value) }}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); onFiles(e.clipboardData.files) } }}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') { e.preventDefault(); format('bold'); return }
            // Bộ gõ tiếng Việt đang ghép chữ thì Enter là chốt chữ, không phải gửi
            if (e.key === 'Enter' && !e.shiftKey && !mobile && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); send() }
          }} />
        <button className="ch-snd" aria-label="Gửi" disabled={!text.trim() || !ready} onMouseDown={(e) => e.preventDefault()} onClick={() => send()} data-testid="chat-send"><Ic n="send" s={22} w={2.2} /></button>
      </div>
    </>
  )
}
