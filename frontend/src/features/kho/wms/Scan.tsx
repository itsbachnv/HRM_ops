import { App, Button, Input } from 'antd'
import { CameraOutlined, ScanOutlined } from '@ant-design/icons'
import { useEffect, useRef, useState } from 'react'
import { Keep, useStable } from '../../../app/motion'
import { canLiveCamera } from '../../../components/CameraCapture'
import { Sheet } from '../../../components/Sheet'

/**
 * Ô nhận mã: gõ tay, máy quét cầm tay (gõ như bàn phím rồi Enter) và camera điện thoại.
 * Các mã được xử lý lần lượt, quét nhanh cũng không mất mã. `onScan` trả câu báo ngắn để hiện trên khung camera; lỗi thì ném ra.
 */
export function ScanBar({ onScan, placeholder = 'Quét hoặc gõ mã rồi Enter', autoFocus, say, once }: { onScan: (code: string) => Promise<string | void>; placeholder?: string; /** Chỉ áp dụng cho máy có bàn phím, để máy quét cầm tay dùng được ngay */ autoFocus?: boolean; /** Báo cả khi thành công lúc không mở camera */ say?: boolean; /** Tra cứu: camera đọc được một mã thì tự tắt để thấy kết quả. Không có thì quét liên tiếp. */ once?: boolean }) {
  const { message } = App.useApp()
  const [text, setText] = useState('')
  const [cam, setCam] = useState(false)
  const [last, setLast] = useState<{ ok: boolean; t: string } | null>(null)
  const queue = useRef(Promise.resolve())
  const [busy, setBusy] = useState(0)
  const camOn = useRef(cam); camOn.current = cam
  const live = useRef(onScan)
  live.current = onScan
  const one = useRef(false) // chế độ một mã: đang xử lý hoặc đã xong thì bỏ qua mã camera đọc thêm
  const push = useStable((code: string, shot?: boolean) => {
    if (!code.trim() || (shot && once && one.current)) return
    if (shot && once) one.current = true
    setBusy((n) => n + 1)
    queue.current = queue.current.then(async () => {
      try { const t = (await live.current(code)) || 'Đã nhận mã'; setLast({ ok: true, t }); if (shot && once) setCam(false); if ((say && !camOn.current) || (shot && once)) message.success({ key: 'wh-scan', content: t, duration: 2.5 }) } catch (e: any) { one.current = false; setLast({ ok: false, t: e.message }); message.error(e.message) } finally { setBusy((n) => n - 1) }
    })
  })
  const seen = useStable((code: string) => push(code, true))
  return (
    <div className="wh-scan">
      <Input size="large" allowClear prefix={<ScanOutlined />} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} data-testid="wh-scan" aria-label="Mã quét" enterKeyHint="go" autoFocus={autoFocus && matchMedia('(pointer: fine)').matches}
        onPressEnter={(e) => { e.preventDefault(); push(text); setText('') }} />
      {canLiveCamera() && <Button size="large" icon={<CameraOutlined />} loading={busy > 0} aria-label="Quét bằng camera" onClick={() => { one.current = false; setLast(null); setCam(true) }} />}
      <Keep>{cam && <CameraSheet onClose={() => setCam(false)} onCode={seen} last={last} once={once} />}</Keep>
    </div>
  )
}

const FORMATS = ['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_a', 'data_matrix', 'code_39']

export function CameraSheet({ onClose, onCode, last, once }: { once?: boolean; onClose: () => void; onCode: (c: string) => void; last: { ok: boolean; t: string } | null }) {
  const video = useRef<HTMLVideoElement>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let off = false
    let stop = () => {}
    let prev = { code: '', at: 0 }
    const got = (code: string) => { // tem còn trong khung hình thì chỉ tính một lần, đưa ra rồi đưa lại mới tính tiếp
      const now = Date.now()
      const same = code === prev.code && now - prev.at < 1200
      prev = { code, at: now }
      if (!same && !off) { navigator.vibrate?.(40); onCode(code) }
    }
    ;(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false })
        const end = () => stream.getTracks().forEach((t) => t.stop())
        if (off || !video.current) return end()
        stop = end
        const Native = (window as any).BarcodeDetector
        const native: string[] = Native ? await Native.getSupportedFormats().catch(() => []) : []
        if (off) return end()
        if (native.includes('qr_code') && native.includes('code_128')) {
          const d = new Native({ formats: FORMATS.filter((f) => native.includes(f)) })
          video.current.srcObject = stream
          await video.current.play().catch(() => {})
          const loop = async () => {
            if (off || !video.current) return
            const r = await d.detect(video.current).catch(() => [])
            if (r[0]?.rawValue) got(r[0].rawValue)
            setTimeout(loop, 120)
          }
          loop()
        } else { // iPhone chưa có bộ đọc sẵn: tải thư viện đọc mã khi cần
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          if (off || !video.current) return end()
          const c = await new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 300 }).decodeFromStream(stream, video.current, (r) => { if (r) got(r.getText()) })
          stop = () => { c.stop(); end() }
          if (off) stop()
        }
      } catch (e: any) {
        if (!off) setErr(e?.name === 'NotAllowedError' ? 'Chưa được cấp quyền camera. Bấm biểu tượng ổ khóa trên thanh địa chỉ, cho phép Camera rồi mở lại.' : e?.name === 'NotFoundError' ? 'Không tìm thấy camera trên thiết bị này.' : `Không mở được camera: ${e?.message ?? e}`)
      }
    })()
    return () => { off = true; stop() }
  }, [onCode])
  return (
    <Sheet title="Quét mã" onClose={onClose} footer={<Button type="primary" onClick={onClose}>Xong</Button>}>
      {err ? <div className="wh-note bad">{err}</div> : <div className="wh-cam"><video ref={video} muted playsInline /><i /></div>}
      <div className={'wh-note' + (last ? (last.ok ? ' ok' : ' bad') : '')} role="status">{last?.t ?? `Đưa mã QR hoặc mã vạch vào giữa khung. ${once ? 'Đọc được mã là camera tự tắt.' : 'Quét liên tiếp được nhiều mã.'}`}</div>
    </Sheet>
  )
}
