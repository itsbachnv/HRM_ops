export const clock = (s: number) => (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(Math.floor(s) % 60).padStart(2, '0')

/** Một dòng cuộc gọi trong đoạn chat, nói theo phía người đang xem. */
export function callText(result: string, mine: boolean, sec: number, title: string): { t: string; s: string; bad?: boolean; again?: boolean } {
  if (result === 'OK') return { t: title, s: 'Đã nói ' + clock(sec) }
  if (result === 'FAIL') return { t: title, s: 'Không nối được hai máy', again: true }
  if (mine) return { t: title, again: true, s: { MISSED: 'Không ai nghe máy', CANCEL: 'Bạn đã hủy', REJECT: 'Người kia không nghe', BUSY: 'Người kia đang bận' }[result] ?? '' }
  if (result === 'REJECT') return { t: title, s: 'Bạn đã từ chối', again: true }
  return { t: 'Cuộc gọi nhỡ', s: title.replace('Cuộc gọi', 'Gọi'), bad: true, again: true }
}
