import { createContext, useContext } from 'react'
import dayjs from 'dayjs'
import { useAuth } from '../../app/auth'
import { Ic } from '../chat/ic'
import type { Msg } from '../chat/types'
import { callText } from './text'

/** Gọi người trong phòng đang mở; null = phòng này không gọi được. */
export const CallTo = createContext<((video: boolean) => void) | null>(null)

export function CallLine({ m }: { m: Msg }) {
  const { me } = useAuth()
  const call = useContext(CallTo)
  const c = m.card!
  const video = c.title.includes('video')
  const x = callText(c.sub, m.sender_id === me?.user_id, Number(c.rows?.[0]?.[1]) || 0, c.title)
  return (
    <div className={'cl-line' + (x.bad ? ' bad' : '')} data-testid="call-line">
      <span className="h"><i><Ic n={video ? 'video' : 'phone'} s={21} /></i><span><b>{x.t}</b><small>{x.s} · {dayjs(m.created_at).format('HH:mm')}</small></span></span>
      {x.again && call && <button onClick={() => call(video)}>Gọi lại</button>}
    </div>
  )
}
