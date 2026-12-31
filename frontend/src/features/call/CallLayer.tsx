import { App } from 'antd'
import { Modal } from '../../components/Modal'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api } from '../../api/client'
import { Keep, useClosing } from '../../app/motion'
import { useMobile } from '../../app/useMobile'
import { Ic, type IcName } from '../chat/ic'
import { newKey } from '../chat/logic'
import { Avatar } from '../chat/ui'
import { uploadFiles } from '../chat/upload'
import { accept, callStart, clearDenied, flip, hang, localStream, remoteStream, toggleCam, toggleMic, useCall, useDenied, type Call } from './engine'
import { clock } from './text'
import { useBackClose } from '../../app/history'

/** Hình của một máy. Tạo luồng mới theo từng track, vì Safari không tự cập nhật khi đổi camera. */
function Vid({ track, flip: mirror, id }: { track?: MediaStreamTrack; flip?: boolean; id?: string }) {
  const el = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = el.current!
    v.srcObject = track ? new MediaStream([track]) : null
    if (track) v.play().catch(() => {})
    return () => { v.srcObject = null }
  }, [track])
  return <video ref={el} muted playsInline autoPlay data-testid={id} className={mirror ? 'mir' : ''} />
}
/** Tiếng bên kia: đặt ở gốc, thu nhỏ hay phóng to cuộc gọi không làm ngắt. */
function Sound({ track }: { track?: MediaStreamTrack }) {
  const el = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    const a = el.current!
    if (!track) return
    a.srcObject = new MediaStream([track])
    const play = () => a.play().catch(() => {})
    play()
    window.addEventListener('pointerdown', play) // trình duyệt chặn tự phát: chạm vào màn hình là có tiếng
    return () => { window.removeEventListener('pointerdown', play); a.srcObject = null }
  }, [track])
  return <audio ref={el} autoPlay />
}

function useClock(c: Call) {
  const [, tick] = useState(0)
  useEffect(() => { if (c.phase !== 'live') return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t) }, [c.phase])
  return c.at ? clock((Date.now() - c.at) / 1000) : ''
}
const status = (c: Call, time: string) => c.phase === 'end' ? c.note : c.weak ? 'Mạng yếu, đang nối lại…' : c.phase === 'live' ? time : c.phase === 'join' ? 'Đang nối…' : c.phase === 'ring' ? 'Đang đổ chuông…' : 'Đang gọi…'

function Btn({ n, t, on, red, off, id, onClick }: { n: IcName; t: string; on?: boolean; red?: boolean; off?: boolean; id?: string; onClick: () => void }) {
  return <button className={'cl-b' + (on ? ' on' : '') + (red ? ' red' : '')} onClick={onClick} disabled={off} aria-pressed={on} data-testid={id}><span><Ic n={n} s={27} /></span>{t}</button>
}

function Incoming({ c }: { c: Call }) {
  const mobile = useMobile()
  const out = useClosing()
  const { message } = App.useApp()
  const later = () => {
    hang()
    api.post(`/chat/rooms/${c.room}/messages`, { body: 'Tôi gọi lại sau', client_key: newKey(), file_ids: [] }).catch((e) => message.error(e.message))
  }
  return createPortal(
    <div className={'cl' + (mobile ? ' big' : ' card in') + (out ? ' leaving' : '')} role="dialog" aria-modal={mobile} aria-label={`${c.peer.name} đang gọi`} aria-hidden={out || undefined} data-testid="call-in">
      <div className="cl-who"><span className="cl-ring"><Avatar id={c.peer.id} name={c.peer.name} size={mobile ? 140 : 60} /></span>
        <div><h1>{c.peer.name}</h1><p>{c.peer.dept ? c.peer.dept + ', đ' : 'Đ'}ang gọi {c.video ? 'video' : 'thoại'} cho bạn</p></div></div>
      <div className="cl-ans">
        <button className="cl-later" onClick={later} data-testid="call-later"><Ic n="chat" s={21} />Nhắn “Tôi gọi lại sau”</button>
        <div>
          <Btn n="phone" t="Từ chối" red id="call-reject" onClick={hang} />
          <button className="cl-b white" onClick={() => accept(false)} data-testid="call-accept"><span><Ic n="phone" s={27} /></span>{c.video ? 'Chỉ nghe' : 'Nghe'}</button>
          {c.video && <button className="cl-b green" onClick={() => accept(true)} data-testid="call-accept-video"><span><Ic n="video" s={29} /></span>Bật video</button>}
        </div>
      </div>
    </div>, document.body)
}

function Active({ c, big, onBig }: { c: Call; big: boolean; onBig: (v: boolean) => void }) {
  const mobile = useMobile()
  const out = useClosing()
  const { message } = App.useApp()
  const time = useClock(c)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const rv = c.peerCam ? remoteStream()?.getVideoTracks()[0] : undefined
  const lv = c.cam ? localStream()?.getVideoTracks()[0] : undefined
  const live = c.phase === 'live'
  // Khung hình bên kia đang hiện, gửi thẳng vào cuộc trò chuyện
  const shot = async () => {
    const v = box.current?.querySelector<HTMLVideoElement>('.cl-far video')
    if (!v?.videoWidth || busy) return
    setBusy(true)
    try {
      const k = document.createElement('canvas')
      k.width = v.videoWidth; k.height = v.videoHeight
      k.getContext('2d')!.drawImage(v, 0, 0)
      const b = await new Promise<Blob | null>((ok) => k.toBlob(ok, 'image/jpeg', 0.92))
      if (!b) throw new Error('Chưa chụp được hình')
      const f = await uploadFiles([new File([b], `goi-video-${Date.now()}.jpg`, { type: 'image/jpeg' })])
      await api.post(`/chat/rooms/${c.room}/messages`, { body: '', client_key: newKey(), file_ids: f.map((x) => x.id) })
      message.success('Đã gửi ảnh vào cuộc trò chuyện')
    } catch (e: any) { message.error(e.message) } finally { setBusy(false) }
  }
  const mic = <Btn n={c.mic ? 'mic' : 'micoff'} t={c.mic ? 'Tắt tiếng' : 'Bật tiếng'} on={!c.mic} off={!localStream()} id="call-mic" onClick={toggleMic} />
  const cam = <Btn n={c.cam ? 'video' : 'videooff'} t="Video" on={c.cam} off={!live} id="call-cam" onClick={toggleCam} />
  const end = <Btn n="phone" t={c.phase === 'end' ? 'Đóng' : 'Kết thúc'} red off={c.phase === 'end'} id="call-hang" onClick={hang} />
  const st = <span className="cl-st" role="status" data-testid="call-status">{status(c, time)}</span>
  const far = rv && <div className="cl-far"><Vid track={rv} id="call-far" /></div>
  const near = lv && <div className="cl-near"><Vid track={lv} flip={!c.back} id="call-near" /></div>
  const note = c.note && c.phase !== 'end' && <p className="cl-note" role="alert">{c.note}</p>

  useBackClose(big && !out, () => onBig(false))
  if (mobile && !big) return createPortal(
    <button className={'cl-mini' + (rv ? ' v' : '') + (out ? ' leaving' : '')} onClick={() => onBig(true)} aria-label={`Về cuộc gọi với ${c.peer.name}`} data-testid="call-mini">
      {rv ? <Vid track={rv} /> : <Ic n="phone" s={18} />}<span>{rv ? '' : c.peer.name.split(' ').pop() + ' · '}{live && !c.weak ? time : c.weak ? 'nối lại…' : 'đang gọi…'}</span>
    </button>, document.body)
  return createPortal(
    <div ref={box} className={'cl' + (mobile || big ? ' big' : ' card') + (c.mine ? '' : ' on') + (rv ? ' v' : '') + (out ? ' leaving' : '')} role="dialog" aria-label={`Cuộc gọi với ${c.peer.name}`} aria-hidden={out || undefined} data-testid="call-on">
      {far}{(rv || mobile || big || !lv) ? near : <div className="cl-far own">{near}</div>}
      <header>
        <button className="cl-ib" aria-label={mobile || big ? 'Thu nhỏ cuộc gọi' : 'Phóng to'} onClick={() => onBig(!big)} data-testid="call-size"><Ic n={mobile || big ? 'mini' : 'full'} s={mobile || big ? 26 : 20} w={2.2} /></button>
        {rv && (mobile || big) && <div className="cl-tag"><b>{c.peer.name}</b>{st}</div>}
      </header>
      {!(rv && (mobile || big)) && <div className="cl-who"><span className={'cl-ring' + (c.phase === 'live' || c.phase === 'end' ? ' off' : '')}><Avatar id={c.peer.id} name={c.peer.name} size={mobile || big ? 132 : 44} /></span>
        <div><h1>{c.peer.name}</h1>{st}</div></div>}
      {!c.peerMic && live && <p className="cl-note"><Ic n="micoff" s={17} /> {c.peer.name.split(' ').pop()} đang tắt tiếng</p>}
      {note}
      {rv && <button className="cl-shot" onClick={shot} disabled={busy} data-testid="call-shot"><Ic n="img" s={23} /><span>{busy ? 'Đang gửi…' : 'Chụp gửi vào chat'}</span></button>}
      <footer>{mic}{c.cam && mobile && <Btn n="flip" t="Đổi camera" off={!live} id="call-flip" onClick={flip} />}{cam}{end}</footer>
    </div>, document.body)
}

/** Lớp cuộc gọi phủ trên mọi màn; đổi màn, thu nhỏ đều không đứt. */
export function CallLayer() {
  const c = useCall()
  const no = useDenied()
  const [big, setBig] = useState(true)
  const mobile = useMobile()
  useEffect(callStart, [])
  useEffect(() => { setBig(mobile) }, [c?.room, !c, mobile]) // eslint-disable-line react-hooks/exhaustive-deps
  const inn = !!c && !c.mine && c.phase === 'ring'
  const at = remoteStream()?.getAudioTracks()[0]
  const wait: ReactNode = useMemo(() => <Sound track={at} />, [at])
  return (
    <>
      <Keep>{inn && <Incoming c={c} />}</Keep>
      <Keep>{c && !inn && <Active c={c} big={big} onBig={setBig} />}</Keep>
      {c && at && wait}
      <Modal open={!!no} zIndex={1300} title="Chưa bật được micro" okText="Đã hiểu" cancelButtonProps={{ style: { display: 'none' } }} onOk={clearDenied} onCancel={clearDenied}>
        Máy đang chặn micro với HRM-Ops. Mở cài đặt của máy hoặc trình duyệt, cho phép Micro, rồi gọi lại.
      </Modal>
    </>
  )
}
