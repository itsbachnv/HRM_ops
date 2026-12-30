import { describe, expect, it } from 'vitest'
import { callText, clock } from './text'

describe('dòng cuộc gọi', () => {
  it('nói đúng theo từng phía', () => {
    const t = 'Cuộc gọi video'
    expect(callText('OK', true, 192, t)).toEqual({ t, s: 'Đã nói 03:12' })
    expect(callText('MISSED', true, 0, t)).toMatchObject({ s: 'Không ai nghe máy', again: true })
    for (const r of ['MISSED', 'CANCEL', 'BUSY']) expect(callText(r, false, 0, t)).toMatchObject({ t: 'Cuộc gọi nhỡ', s: 'Gọi video', bad: true })
    expect(callText('REJECT', false, 0, t).bad).toBeUndefined()
  })
  it('đếm giờ', () => { expect(clock(59)).toBe('00:59'); expect(clock(3725)).toBe('1:02:05') })
})
