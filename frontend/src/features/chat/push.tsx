import { BellOutlined, CloseOutlined } from '@ant-design/icons'
import { App, Button, Switch } from 'antd'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../app/auth'
import { pushAsked, pushDismiss, pushOff, pushOn, usePushState } from './pushClient'

const HELP = {
  install: 'Trên iPhone: bấm Chia sẻ, chọn “Thêm vào MH chính”, rồi mở app từ màn hình chính để bật thông báo.',
  denied: 'Thông báo đang bị chặn. Mở cài đặt trình duyệt hoặc cài đặt điện thoại để cho phép app này.',
}

function useToggle() {
  const { message } = App.useApp()
  const [busy, setBusy] = useState(false)
  const run = async (on: boolean) => {
    setBusy(true)
    try { await (on ? pushOn() : pushOff()); if (!on) message.success('Đã tắt thông báo trên máy này') } catch (e: any) { message.error(e.message) } finally { setBusy(false) }
  }
  return { busy, run }
}

/** Mời bật thông báo ở đầu danh sách chat; bấm tắt thì không hỏi lại trên máy này. */
export function PushBanner() {
  const st = usePushState()
  const { busy, run } = useToggle()
  if (pushAsked() || (st !== 'off' && st !== 'install')) return null
  return (
    <div className="ch-push" data-testid="push-banner">
      <BellOutlined />
      <span>{st === 'install' ? HELP.install : 'Nhận thông báo khi có tin mới, kể cả lúc đóng app.'}</span>
      {st === 'off' && <Button type="primary" loading={busy} onClick={() => run(true)}>Bật</Button>}
      <button className="ibtn" aria-label="Để sau" onClick={pushDismiss}><CloseOutlined /></button>
    </div>
  )
}

/** Công tắc trong menu tài khoản. */
export function PushSwitch() {
  const { can } = useAuth()
  const st = usePushState()
  const { busy, run } = useToggle()
  if (st === 'none' || !can('2101')) return null
  return (
    <div className="ch-psw" data-testid="push-switch">
      <BellOutlined />
      <span>Thông báo tin nhắn{(st === 'install' || st === 'denied') && <small>{HELP[st]}</small>}</span>
      <Switch checked={st === 'on'} loading={busy} disabled={st === 'install' || st === 'denied'} onChange={run} aria-label="Thông báo tin nhắn" />
    </div>
  )
}

/** Bấm vào thông báo khi app đang mở sẵn: chuyển tới đúng cuộc trò chuyện. */
export function PushOpen() {
  const nav = useNavigate()
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const f = (e: MessageEvent) => { const u = e.data?.open; if (typeof u === 'string' && /^\/(?!\/)/.test(u)) nav(u) }
    navigator.serviceWorker.addEventListener('message', f)
    return () => navigator.serviceWorker.removeEventListener('message', f)
  }, [nav])
  return null
}
