import { Alert, Button, Space } from 'antd'
import { Modal } from './Modal'
import { CameraOutlined, CloseOutlined, SwapOutlined } from '@ant-design/icons'
import { useEffect, useRef, useState } from 'react'

/** Trình duyệt có cho mở camera trực tiếp không (cần HTTPS hoặc localhost). */
export const canLiveCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext

type Shot = { file: File; url: string }

/**
 * Khung chụp ảnh bằng camera (getUserMedia): xem trực tiếp, chụp nhiều tấm, gửi một lần.
 * Mặc định camera sau (environment); có nút đổi camera.
 */
export function CameraCapture({ open, onClose, onDone, title = 'Chụp ảnh' }: {
  open: boolean
  onClose: () => void
  onDone: (files: File[]) => void
  title?: string
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [err, setErr] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [shots, setShots] = useState<Shot[]>([])

  const stop = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setReady(false)
  }

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setErr(null)
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return }
        streamRef.current = s
        if (videoRef.current) {
          videoRef.current.srcObject = s
          videoRef.current.play().catch(() => {})
        }
      })
      .catch((e: any) => {
        setErr(e?.name === 'NotAllowedError'
          ? 'Trình duyệt chưa được cấp quyền camera. Bấm biểu tượng ổ khóa trên thanh địa chỉ → cho phép Camera, rồi mở lại.'
          : e?.name === 'NotFoundError' ? 'Không tìm thấy camera trên thiết bị này.' : `Không mở được camera: ${e?.message ?? e}`)
      })
    return () => { cancelled = true; stop() }
  }, [open, facing])

  // Dọn ảnh tạm khi đóng
  useEffect(() => {
    if (!open) setShots((ss) => { ss.forEach((s) => URL.revokeObjectURL(s.url)); return [] })
  }, [open])

  const snap = () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    const c = document.createElement('canvas')
    c.width = v.videoWidth
    c.height = v.videoHeight
    c.getContext('2d')!.drawImage(v, 0, 0)
    c.toBlob((b) => {
      if (!b) return
      const f = new File([b], `chup-${Date.now()}.jpg`, { type: 'image/jpeg' })
      setShots((ss) => [...ss, { file: f, url: URL.createObjectURL(b) }])
    }, 'image/jpeg', 0.92)
  }

  const remove = (i: number) => setShots((ss) => { URL.revokeObjectURL(ss[i].url); return ss.filter((_, j) => j !== i) })

  const finish = () => {
    const files = shots.map((s) => s.file)
    stop()
    onDone(files)
  }

  return (
    <Modal open={open} title={title} onCancel={onClose} destroyOnHidden width={720} centered
      footer={
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <Button icon={<SwapOutlined />} onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))} disabled={!!err}>Đổi camera</Button>
          <Space>
            <Button onClick={onClose}>Hủy</Button>
            <Button type="primary" disabled={!shots.length} onClick={finish} data-testid="cam-done">Gửi {shots.length || ''} ảnh</Button>
          </Space>
        </Space>
      }>
      {err ? <Alert type="error" showIcon message={err} /> : (
        <div style={{ position: 'relative', background: '#000', borderRadius: 12, overflow: 'hidden' }}>
          <video ref={videoRef} playsInline muted onLoadedMetadata={() => setReady(true)}
            style={{ width: '100%', maxHeight: '60vh', display: 'block', objectFit: 'contain' }} />
          <Button type="primary" shape="circle" size="large" icon={<CameraOutlined />} onClick={snap} disabled={!ready} data-testid="cam-snap"
            style={{ position: 'absolute', bottom: 14, left: '50%', transform: 'translateX(-50%)', width: 64, height: 64, fontSize: 26 }} />
        </div>
      )}
      {shots.length > 0 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12, overflowX: 'auto' }}>
          {shots.map((s, i) => (
            <div key={s.url} style={{ position: 'relative', flex: '0 0 auto' }}>
              <img src={s.url} alt="" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }} />
              <Button size="small" shape="circle" icon={<CloseOutlined />} onClick={() => remove(i)} style={{ position: 'absolute', top: -6, right: -6 }} />
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
