import { useSyncExternalStore } from 'react'
import { api } from '../../api/client'

/** on: máy này đang nhận; install: iPhone chưa thêm app vào màn hình chính; none: trình duyệt không hỗ trợ. */
export type PushState = 'on' | 'off' | 'denied' | 'install' | 'none'

const KEY = 'hrm-push' // '1' bật, '0' đã tắt; nhớ theo máy
const pref = () => { try { return localStorage.getItem(KEY) } catch { return null } }
const setPref = (v: string) => { try { localStorage.setItem(KEY, v) } catch { /* chế độ riêng tư */ } }
const subs = new Set<() => void>()
let id = 0
let state: PushState = first()

function first(): PushState {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const app = window.matchMedia('(display-mode: standalone)').matches
  if (!window.isSecureContext) return 'none'
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return ios && !app ? 'install' : 'none'
  return Notification.permission === 'denied' ? 'denied' : 'off'
}
const set = (s: PushState) => { state = s; subs.forEach((f) => f()) }
export const usePushState = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => state)
/** Mã đăng ký của máy này, báo cho máy chủ để khỏi đẩy thông báo khi đang mở app. */
export const pushId = () => id
export const pushAsked = () => pref() !== null

const ready = () => Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, no) => setTimeout(() => no(new Error('App chưa sẵn sàng nhận thông báo, tải lại trang rồi thử lại')), 10_000))])
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const same = (a: ArrayBuffer | null | undefined, b: Uint8Array) => { const x = a && new Uint8Array(a); return !!x && x.length === b.length && x.every((v, i) => v === b[i]) }

async function register(hello: boolean) {
  const reg = await ready()
  const key = bytes((await api.get<{ key: string }>('/push/key')).key)
  let sub = await reg.pushManager.getSubscription()
  if (sub && !same(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null } // máy chủ đổi khóa
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const j = sub.toJSON()
  id = (await api.post<{ id: number }>('/push/subscribe', { endpoint: sub.endpoint, keys: j.keys, hello })).id
  set('on')
}

/** Phải gọi ngay trong lúc bấm nút, iPhone mới cho hỏi quyền. */
export async function pushOn() {
  if (await Notification.requestPermission() !== 'granted') {
    set(Notification.permission === 'denied' ? 'denied' : 'off')
    throw new Error('Bạn chưa cho phép thông báo')
  }
  await register(true)
  setPref('1')
}

async function drop(forget: boolean) {
  if (state !== 'on') return
  const sub = await (await ready()).pushManager.getSubscription()
  if (sub) {
    await api.post('/push/unsubscribe', { endpoint: sub.endpoint })
    if (forget) await sub.unsubscribe()
  }
  id = 0
  set('off')
}
export async function pushOff() { setPref('0'); await drop(true) }
export const pushDismiss = () => { setPref('0'); set(state) }

/** Mở app: đăng ký lại cho đúng người đang đăng nhập (địa chỉ đẩy có thể đã đổi). */
export async function pushResume() {
  if (state === 'off' && pref() === '1' && Notification.permission === 'granted') await register(false).catch(() => {})
}
/** Đăng xuất: máy này thôi nhận tin của người cũ. */
export async function pushLogout() {
  await Promise.race([drop(false).catch(() => {}), new Promise((ok) => setTimeout(ok, 3000))])
}
/** Đã đọc phòng thì gỡ thông báo của phòng đó. */
export async function pushClear(room: number) {
  if (state !== 'on') return
  const l = await (await ready()).getNotifications({ tag: `room-${room}` })
  l.forEach((n) => n.close())
}
