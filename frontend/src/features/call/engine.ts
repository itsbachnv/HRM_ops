import { useSyncExternalStore } from 'react'
import { api, ApiError, getToken } from '../../api/client'
import { onChat } from '../chat/socket'
import { tone, type Tone } from './tone'

// Bộ máy gọi hai người, chạy ngoài React để đổi màn không đứt cuộc gọi.
// Máy chủ chỉ chuyển lời bắt tay; tiếng và hình đi thẳng giữa hai máy (WebRTC).
export type Peer = { id: number; name: string; dept: string }
export type Phase = 'ask' | 'ring' | 'join' | 'live' | 'end'
export type Call = {
  id: number; room: number; peer: Peer; mine: boolean; video: boolean; phase: Phase
  at: number // lúc nối được, để đếm giờ
  mic: boolean; cam: boolean; back: boolean // back: camera sau
  peerMic: boolean; peerCam: boolean; weak: boolean
  note: string // câu hiện khi kết thúc hoặc khi có trục trặc
}
type View = { id: number; room: number; video: boolean; state: 'ring' | 'live' | 'end'; mine: boolean; dev: string; peer: Peer; result?: string }
type Sig = { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit | null; restart?: 1; media?: { mic: boolean; cam: boolean } }
export type CallEvent = { call?: View; sig?: { call: number; dev: string; seq: number; data: Sig } }

const rand = () => Math.random().toString(36).slice(2, 12)
const DEV = Date.now().toString(36) + rand() // mã của lần mở app này

let cur: Call | null = null
let denied: 'mic' | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const patch = (p: Partial<Call>) => { if (cur) { cur = { ...cur, ...p }; emit() } }
const watch = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useCall = () => useSyncExternalStore(watch, () => cur)
export const useDenied = () => useSyncExternalStore(watch, () => denied)
export const clearDenied = () => { denied = null; emit() }

let pc: RTCPeerConnection | null = null
let ice: RTCIceServer[] = []
let local: MediaStream | null = null
let remote: MediaStream | null = null
let seq = 0
let chain = Promise.resolve()
let early: RTCIceCandidateInit[] = []
let timers: ReturnType<typeof setTimeout>[] = []
let beat: ReturnType<typeof setInterval> | undefined
let sound: Tone | null = null
let lock: WakeLockSentinel | null = null
let ever = false // đã từng nối được
// Đếm loại đường nối tìm được để biết vì sao không nối được. Chỉ gửi số đếm, không gửi địa chỉ.
type Paths = { kinds: Record<string, number>; pub: Set<string> }
const paths = (): Paths => ({ kinds: {}, pub: new Set() })
let mineP = paths(), peerP = paths(), unsent = 0
function note(p: Paths, c?: RTCIceCandidateInit | null) {
  const f = c?.candidate?.split(' ') ?? [], kind = f[7]
  if (!kind) return
  p.kinds[kind] = (p.kinds[kind] ?? 0) + 1
  if (kind === 'srflx' && !f[4].includes(':')) p.pub.add(f[4])
}
/** Hai máy ra Internet bằng cùng một địa chỉ, tức là chung một mạng. */
const sameNet = () => [...mineP.pub].some((x) => peerP.pub.has(x))
const why = () => `ice=${pc?.iceConnectionState ?? '-'} sdp=${pc?.signalingState ?? '-'}/${pc?.remoteDescription ? 1 : 0} may=${JSON.stringify(mineP.kinds)} kia=${JSON.stringify(peerP.kinds)} chung=${sameNet() ? 1 : 0} guihong=${unsent}`
export const localStream = () => local
export const remoteStream = () => remote

const later = (f: () => void, ms: number) => { const t = setTimeout(f, ms); timers.push(t); return t }
const quiet = () => { sound?.stop(); sound = null; navigator.vibrate?.(0) }

function send(data?: Sig) {
  if (!cur?.id) return Promise.resolve()
  return api.post(`/chat/calls/${cur.id}/signal`, { dev: DEV, data }).then(() => {}, (e) => {
    if (data) unsent++
    // Máy chủ không còn biết cuộc gọi (vừa khởi động lại): vẫn nói chuyện được vì hai máy nối thẳng, chỉ kết thúc khi mất hẳn
    if (e instanceof ApiError && e.status === 404 && cur && cur.phase !== 'live') finish('Cuộc gọi đã kết thúc')
  })
}

/** Xin micro, camera. Không có camera thì vẫn gọi bằng tiếng. */
async function media(video: boolean, back = false) {
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
  const cam = { facingMode: back ? 'environment' : 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('mic')
  if (video) try { return await navigator.mediaDevices.getUserMedia({ audio, video: cam }) } catch { /* thử lại chỉ với tiếng */ }
  return navigator.mediaDevices.getUserMedia({ audio })
}
const camOf = () => local?.getVideoTracks()[0]
const micOf = () => local?.getAudioTracks()[0]

function release() {
  timers.forEach(clearTimeout); timers = []
  clearInterval(beat)
  quiet()
  if (pc) { pc.onconnectionstatechange = pc.onicecandidate = pc.ontrack = null; pc.close(); pc = null }
  local?.getTracks().forEach((t) => t.stop())
  local = remote = null
  lock?.release().catch(() => {}); lock = null
  early = []; seq = 0; ever = false; mineP = paths(); peerP = paths(); unsent = 0; ice = []; downAt = redo = 0
  chain = Promise.resolve()
}

/** Đóng cuộc gọi ở máy này; giữ màn thêm một nhịp để người dùng đọc lý do. */
function finish(note: string, hold = 1800) {
  if (!cur || cur.phase === 'end') return
  release()
  patch({ phase: 'end', note, cam: false, peerCam: false })
  const id = cur
  setTimeout(() => { if (cur?.phase === 'end' && cur.id === id.id) { cur = null; emit() } }, hold)
}

function base(v: { id: number; room: number; peer: Peer; mine: boolean; video: boolean }, phase: Phase): Call {
  return { ...v, phase, at: 0, mic: true, cam: false, back: false, peerMic: true, peerCam: false, weak: false, note: '' }
}
const free = () => !cur || cur.phase === 'end'

/** Gọi đi. Phải chạy ngay trong cú bấm để điện thoại cho hỏi micro. */
export async function dial(room: number, peer: Peer, video: boolean) {
  if (!free()) return
  release()
  const me = (cur = base({ id: 0, room, peer, mine: true, video }, 'ask'))
  emit()
  const mineStill = () => cur?.mine && cur.id === 0 && cur.room === me.room && cur.phase === 'ask'
  let s: MediaStream
  try { s = await media(video) } catch { if (mineStill()) { cur = null; denied = 'mic'; emit() } return }
  if (!mineStill()) { s.getTracks().forEach((t) => t.stop()); return }
  local = s
  patch({ cam: !!camOf(), note: video && !camOf() ? 'Chưa bật được camera, đang gọi bằng tiếng' : '' })
  try {
    const r = await api.post<{ busy?: boolean; call: View; ice: RTCIceServer[] }>('/chat/calls', { room_id: room, video, dev: DEV })
    if (!cur) { if (r.call) api.post(`/chat/calls/${r.call.id}/hang`, { dev: DEV }).catch(() => {}); return } // đã bấm hủy trong lúc chờ
    if (r.busy) { finish(`${peer.name} đang bận`, 2500); return }
    ice = r.ice
    patch({ id: r.call.id, phase: 'ring' })
    sound = tone('back')
    awake()
    // Người kia có thể đã nghe trước khi lệnh gọi trả về
    pull()
  } catch (e: any) { if (cur) finish(e.message, 3000) }
}

/** Nghe máy. */
export async function accept(video: boolean) {
  const c = cur
  if (!c || c.mine || c.phase !== 'ring') return
  quiet()
  patch({ phase: 'join' })
  let s: MediaStream
  try { s = await media(video) } catch {
    // Chưa cho dùng micro: để chuông kêu tiếp, còn kịp thì bấm nghe lại
    if (cur?.id === c.id && cur.phase === 'join') { patch({ phase: 'ring' }); denied = 'mic'; emit() }
    return
  }
  if (cur?.id !== c.id || cur.phase !== 'join') { s.getTracks().forEach((t) => t.stop()); return }
  local = s
  patch({ cam: !!camOf() })
  try {
    const r = await api.post<{ ice: RTCIceServer[] }>(`/chat/calls/${c.id}/answer`, { dev: DEV })
    if (cur?.id !== c.id) return
    ice = r.ice
    connect()
    pull()
  } catch (e: any) { if (cur?.id === c.id) finish(e.message) }
}

export function hang() {
  const c = cur
  if (!c || c.phase === 'end') return
  if (c.id) api.post(`/chat/calls/${c.id}/hang`, { dev: DEV, fail: c.phase === 'join' && !ever, why: c.phase === 'join' && !ever ? why() : undefined }).catch(() => {})
  if (c.phase === 'live') finish('Đã kết thúc', 900)
  else { release(); cur = null; emit() }
}

function lost() {
  const c = cur
  if (!c) return
  api.post(`/chat/calls/${c.id}/hang`, { dev: DEV, fail: !ever, why: ever ? undefined : why() }).catch(() => {})
  finish(ever ? 'Mất kết nối' : sameNet() ? 'Hai máy chung mạng nhưng không nối được với nhau. Wi-Fi có thể đang chặn các máy liên lạc; thử tắt VPN hoặc đổi mạng.' : 'Không nối được hai máy. Thử cho hai máy vào chung một Wi-Fi rồi gọi lại.', ever ? 2500 : 4500)
}

/** Dựng đường nối. Người gọi gửi lời mời trước; hai luồng tiếng, hình mở sẵn nên bật tắt camera không phải bắt tay lại. */
function connect() {
  if (pc || !cur) return
  quiet()
  const p = (pc = new RTCPeerConnection({ iceServers: ice }))
  remote = new MediaStream()
  p.ontrack = (e) => { remote!.addTrack(e.track); emit() }
  p.onicecandidate = (e) => { note(mineP, e.candidate); send({ ice: e.candidate?.toJSON() ?? null }) }
  p.onconnectionstatechange = () => {
    if (p !== pc) return
    if (p.connectionState === 'connected') {
      if (!ever) { ever = true; patch({ phase: 'live', at: Date.now(), weak: false, note: '' }); send({ media: { mic: cur!.mic, cam: cur!.cam } }) } else { downAt = 0; patch({ weak: false }) }
    } else if (p.connectionState === 'disconnected') patch({ weak: true })
    else if (p.connectionState === 'failed') again()
  }
  beat = setInterval(() => send(), 15_000)
  later(() => { if (!ever) lost() }, 25_000)
  awake()
  if (cur.mine) {
    p.addTransceiver(micOf() ?? 'audio', { direction: 'sendrecv', streams: [local!] })
    p.addTransceiver(camOf() ?? 'video', { direction: 'sendrecv', streams: [local!] })
    offer()
  }
}

async function offer(restart = false) {
  const p = pc
  if (!p) return
  try {
    await p.setLocalDescription(await p.createOffer({ iceRestart: restart }))
    if (p === pc) send({ sdp: p.localDescription!.toJSON() })
  } catch { /* đường nối vừa đóng */ }
}

/** Đổi mạng (Wi-Fi sang 4G…): tìm lại đường. Chỉ người gọi mời lại để hai bên không mời chồng nhau. */
let redo = 0
let downAt = 0
function again() {
  const p = pc
  if (!p || !cur) return
  patch({ weak: true })
  downAt ||= Date.now()
  if (Date.now() - redo > 4000) { redo = Date.now(); if (cur.mine) offer(true); else send({ restart: 1 }) }
  later(() => {
    if (p !== pc || p.connectionState === 'connected') return
    if (Date.now() - downAt > 25_000) lost(); else again()
  }, 5000)
}

async function onSig(d: Sig) {
  if (!cur || cur.phase === 'end') return
  if (d.media) { patch({ peerMic: d.media.mic, peerCam: d.media.cam }); return }
  if (!pc) return
  const p = pc
  if (d.restart) { if (cur.mine) { redo = Date.now(); await offer(true) } return }
  if (d.sdp) {
    await p.setRemoteDescription(d.sdp)
    if (d.sdp.type === 'offer') {
      const [a, v] = p.getTransceivers()
      a.direction = v.direction = 'sendrecv'
      if (micOf()) await a.sender.replaceTrack(micOf()!)
      if (camOf()) await v.sender.replaceTrack(camOf()!)
      await p.setLocalDescription(await p.createAnswer())
      if (p === pc) send({ sdp: p.localDescription!.toJSON() })
    }
    const l = early; early = []
    for (const c of l) await p.addIceCandidate(c).catch(() => {})
  } else if (d.ice) { note(peerP, d.ice); if (p.remoteDescription) await p.addIceCandidate(d.ice).catch(() => {}); else early.push(d.ice) }
}
const take = (n: number, d: Sig) => {
  if (n <= seq || !pc) return // chưa dựng đường nối: connect() sẽ lấy bù
  if (n > seq + 1) { pull(); return } // thiếu ở giữa: lấy bù theo đúng thứ tự
  seq = n
  chain = chain.then(() => onSig(d)).catch(() => {})
}

/** Mở app, nối lại mạng, hoặc nghi sót: hỏi máy chủ đang có cuộc gọi nào. */
let pulling = false, more = false
async function pull() {
  if (pulling) { more = true; return }
  pulling = true
  try {
    const r = await api.get<{ call: View | null; signals?: { seq: number; data: Sig }[] }>(`/chat/calls/now?dev=${DEV}&after=${seq}`)
    if (r.call) onView(r.call)
    else if (cur?.id && cur.phase !== 'live' && cur.phase !== 'end') finish('Cuộc gọi đã kết thúc')
    r.signals?.forEach((x) => take(x.seq, x.data))
  } catch { /* có mạng lại sẽ hỏi tiếp */ } finally { pulling = false; if (more) { more = false; pull() } }
}

const DONE: Record<string, string> = { MISSED: 'Không ai nghe máy', REJECT: 'Đang bận, không nghe được', CANCEL: 'Cuộc gọi đã kết thúc', OK: 'Đã kết thúc', FAIL: 'Không nối được hai máy' }

function onView(v: View) {
  if (v.state === 'end') {
    if (cur?.id !== v.id || cur.phase === 'end') return
    if (!v.mine && cur.phase === 'ring') { release(); cur = null; emit(); return } // người gọi đã tắt
    finish(DONE[v.result ?? ''] ?? 'Đã kết thúc')
    return
  }
  if (v.state === 'ring') {
    if (v.mine || !free()) return
    release()
    cur = base(v, 'ring')
    emit()
    sound = tone('ring')
    navigator.vibrate?.([600, 400, 600, 400, 600, 400, 600, 400, 600])
    return
  }
  // live
  if (cur?.id !== v.id) return
  if (v.dev !== DEV) { release(); cur = null; emit(); return } // đã nghe ở máy khác
  if (v.mine && cur.phase === 'ring') { patch({ phase: 'join' }); connect() }
}

export const toggleMic = () => {
  const t = micOf()
  if (!t || !cur) return
  t.enabled = !t.enabled
  patch({ mic: t.enabled })
  tellMedia()
}
const tellMedia = () => { if (cur && ever) send({ media: { mic: cur.mic, cam: cur.cam } }) }
const camSend = () => pc?.getTransceivers().find((t) => t.receiver.track.kind === 'video')?.sender

async function swapCam(back: boolean) {
  camOf()?.stop()
  const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: back ? 'environment' : 'user', width: { ideal: 1280 }, height: { ideal: 720 } } })
  const t = s.getVideoTracks()[0]
  if (!local || !cur || cur.phase === 'end') { t.stop(); return }
  camOf() && local.removeTrack(camOf()!)
  local.addTrack(t)
  await camSend()?.replaceTrack(t)
  patch({ cam: true, back, note: '' })
}
let working = false
const once = (f: () => Promise<void>) => async () => { if (working || !cur) return; working = true; try { await f() } finally { working = false } }
export const toggleCam = once(async () => {
  if (cur!.cam) {
    const t = camOf()
    await camSend()?.replaceTrack(null)
    if (t) { t.stop(); local?.removeTrack(t) }
    patch({ cam: false })
  } else try { await swapCam(cur!.back) } catch { patch({ note: 'Chưa bật được camera. Kiểm tra quyền camera trong cài đặt máy.' }); later(() => patch({ note: '' }), 4000) }
  tellMedia()
})
export const flip = once(async () => {
  const to = !cur!.back
  try { await swapCam(to) } catch { await swapCam(!to).catch(() => patch({ cam: false })); tellMedia() }
})

/** Màn hình không tự tắt khi đang gọi. */
async function awake() {
  if (lock || document.visibilityState !== 'visible') return
  try { const l = await navigator.wakeLock.request('screen'); if (free()) l.release(); else { lock = l; l.addEventListener('release', () => { if (lock === l) lock = null }) } } catch { /* máy không hỗ trợ */ }
}

/** Gắn một lần khi đăng nhập xong. */
export function callStart() {
  const off = onChat((e) => {
    if (e.t === 'ready') pull()
    if (e.t === 'call' && e.call) onView(e.call)
    if (e.t === 'sig' && e.sig && e.sig.dev === DEV && e.sig.call === cur?.id) take(e.sig.seq, e.sig.data)
  })
  const net = () => { if (cur?.phase === 'live' && pc?.connectionState !== 'connected') { redo = 0; again() } }
  const show = () => { if (document.visibilityState === 'visible' && !free()) awake() }
  // Đóng app giữa chừng: báo để bên kia không phải chờ
  const bye = (e: PageTransitionEvent) => {
    if (e.persisted || !cur?.id || cur.phase === 'end' || (!cur.mine && cur.phase === 'ring')) return
    fetch(`/api/chat/calls/${cur.id}/hang`, { method: 'POST', keepalive: true, headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ dev: DEV }) }).catch(() => {})
  }
  window.addEventListener('online', net)
  window.addEventListener('pagehide', bye)
  document.addEventListener('visibilitychange', show)
  return () => {
    off()
    window.removeEventListener('online', net)
    window.removeEventListener('pagehide', bye)
    document.removeEventListener('visibilitychange', show)
    if (cur) { hang(); release(); cur = null; emit() }
  }
}
