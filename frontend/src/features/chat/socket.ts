import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { api, getToken } from '../../api/client'
import { useAuth } from '../../app/auth'
import { pushId, pushResume } from './pushClient'
import type { CallEvent } from '../call/engine'

export type ChatEvent = { t: 'ready' | 'room' | 'read' | 'list' | 'call' | 'sig'; room?: number } & CallEvent

const subs = new Set<(e: ChatEvent) => void>()
const stateSubs = new Set<() => void>()
let live = false
const setLive = (v: boolean) => { if (live !== v) { live = v; stateSubs.forEach((f) => f()) } }

/** Nghe sự kiện chat; 'ready' bắn sau mỗi lần nối (lại) để lấy phần tin bị lỡ. */
export function onChat(fn: (e: ChatEvent) => void) { subs.add(fn); return () => { subs.delete(fn) } }
/** Đang nối trực tiếp hay không; mất kết nối thì các màn tự hỏi máy chủ định kỳ. */
export const useChatLive = () => useSyncExternalStore((f) => { stateSubs.add(f); return () => { stateSubs.delete(f) } }, () => live)

/** Mở một kết nối cho cả app (đặt ở App), tự nối lại, cập nhật danh sách phòng và số chưa đọc. */
export function useChatSocket() {
  const { me, can } = useAuth()
  const qc = useQueryClient()
  const on = !!me && !me.must_change_pw && can('2101')
  const uid = me?.user_id
  useEffect(() => {
    if (!on) return
    let ws: WebSocket | null = null
    // Tải sẵn danh sách phòng, để mở Tin nhắn là thấy ngay
    const early = setTimeout(() => qc.prefetchQuery({ queryKey: ['chat', 'rooms'], queryFn: () => api.get('/chat/rooms') }), 1500)
    let retry: ReturnType<typeof setTimeout> | undefined
    let soon: ReturnType<typeof setTimeout> | undefined
    let wait = 1000
    let dead = false
    // Báo máy chủ biết app có đang hiện và có người dùng không, để khỏi đẩy thông báo thừa
    let used = Date.now()
    const touch = () => { const idle = Date.now() - used > 60_000; used = Date.now(); if (idle) report() }
    const report = () => {
      if (ws?.readyState !== WebSocket.OPEN || !live) return
      const v = document.visibilityState === 'visible'
      ws.send(JSON.stringify({ v, s: pushId(), a: v && Date.now() - used < 60_000 }))
    }
    const beat = setInterval(() => { if (document.visibilityState === 'visible') report() }, 30_000)
    const refreshList = () => {
      clearTimeout(soon)
      soon = setTimeout(() => {
        qc.invalidateQueries({ queryKey: ['chat', 'rooms'] })
        qc.invalidateQueries({ queryKey: ['badges'] })
      }, 250)
    }
    const again = () => { clearTimeout(retry); if (!dead) { retry = setTimeout(open, wait); wait = Math.min(wait * 2, 30_000) } }
    const open = async () => {
      if (dead || (ws && ws.readyState <= WebSocket.OPEN)) return
      const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/chat/ws`)
      ws = s
      s.onopen = () => s.send(getToken() ?? '')
      s.onmessage = (ev) => {
        let e: ChatEvent
        try { e = JSON.parse(ev.data) } catch { return }
        if (e.t === 'ready') { wait = 1000; setLive(true); report(); pushResume().then(report) }
        if (e.t !== 'call' && e.t !== 'sig') refreshList()
        subs.forEach((f) => f(e))
      }
      s.onclose = async (ev) => {
        if (ws !== s) return
        ws = null
        setLive(false)
        if (dead) return
        // Token hết hạn: gọi một API thường để lấy token mới (hoặc bị đưa về màn đăng nhập)
        if (ev.code === 4401) await api.get('/me').catch(() => {})
        again()
      }
    }
    // Điện thoại mở lại app: nối ngay, không chờ hết giờ hẹn
    const wake = () => { report(); if (document.visibilityState === 'visible' && !ws) { clearTimeout(retry); wait = 1000; open() } }
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('pointerdown', touch)
    window.addEventListener('keydown', touch)
    window.addEventListener('online', wake)
    open()
    return () => {
      dead = true
      clearTimeout(early)
      clearTimeout(retry); clearTimeout(soon); clearInterval(beat)
      window.removeEventListener('pointerdown', touch)
      window.removeEventListener('keydown', touch)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', wake)
      const s = ws
      ws = null
      s?.close()
      setLive(false)
    }
  }, [on, uid, qc])
}
