import { App } from 'antd'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { CODE, type DocHead, type Kind, type Status } from './wh'

export type Step = 'submit' | 'approve' | 'finish' | 'back'
export const NEXT: Partial<Record<Status, { step: Step; t: string }>> = { DRAFT: { step: 'submit', t: 'Gửi duyệt' }, PENDING: { step: 'approve', t: 'Duyệt' }, READY: { step: 'finish', t: 'Hoàn tất' } }
export const FROM: Record<Step, Status[]> = { submit: ['DRAFT'], approve: ['PENDING'], finish: ['READY'], back: ['PENDING', 'READY'] }

/** Người này làm được bước này không (khớp stepDocs ở máy chủ). */
export function useMay(kind: Kind) {
  const { can } = useAuth()
  const c = CODE[kind]
  return (s: Step) => (s === 'submit' ? can(c, 'E') || can(c, 'A') : can(c, 'E') && can(c, 'P') && !(s === 'back' && kind === 'MOVE'))
}

/** Hỏi lại khi máy chủ trả CONFIRM_ORDER: lấy hàng sai thứ tự xuất hoặc hàng hết hạn. */
export function useAsk() {
  const { modal } = App.useApp()
  return (title: string, text: string, ok = 'Vẫn tiếp tục') => new Promise<boolean>((done) => {
    modal.confirm({ title, content: <div style={{ whiteSpace: 'pre-line', maxHeight: '50vh', overflowY: 'auto' }}>{text}</div>, okText: ok, cancelText: 'Xem lại', onOk: () => done(true), onCancel: () => done(false) })
  })
}
export function useConfirmed() {
  const ask = useAsk()
  return async <T,>(send: (confirm: boolean) => Promise<T>): Promise<T | null> => {
    try { return await send(false) } catch (e: any) {
      if (e.code !== 'CONFIRM_ORDER') throw e
      return (await ask('Lấy hàng chưa đúng thứ tự xuất', e.message)) ? send(true) : null
    }
  }
}

/** Chuyển bước một hoặc nhiều phiếu; phiếu sai trạng thái được bỏ qua, một phiếu lỗi thì không phiếu nào đổi. */
export function useSteps(kind: Kind) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const ask = useAsk()
  const confirmed = useConfirmed()
  return useMutation({
    mutationFn: async ({ step, docs }: { step: Step; docs: Pick<DocHead, 'id' | 'code' | 'status' | 'stay'>[] }) => {
      const fit = docs.filter((d) => FROM[step].includes(d.status))
      if (!fit.length) throw new Error('Không phiếu nào đang ở đúng trạng thái để chuyển')
      const stay = fit.filter((d) => d.stay)
      if (kind === 'MOVE' && step !== 'finish' && stay.length && !(await ask('Có dòng chưa chọn vị trí đến', `${stay.map((d) => `${d.code}: ${d.stay} dòng`).join('\n')}\nHàng của các dòng này sẽ ở lại chỗ cũ.`))) return null
      if (step === 'finish' && !(await ask(`Hoàn tất ${fit.length > 1 ? `${fit.length} phiếu` : fit[0].code}?`, 'Tồn kho thay đổi ngay và phiếu không sửa lại được nữa.', 'Hoàn tất'))) return null
      return confirmed((confirm) => api.post<{ count: number; codes: string[] }>('/wh/docs/step', { ids: fit.map((d) => d.id), kind, step, confirm }))
    },
    onSuccess: (r, v) => { if (r) message.success(`${{ submit: 'Đã gửi duyệt', approve: 'Đã duyệt', finish: 'Đã hoàn tất', back: 'Đã trả về' }[v.step]} ${r.count > 1 ? `${r.count} phiếu` : r.codes[0]}`); qc.invalidateQueries({ queryKey: ['wh'] }) },
    onError: (e: any) => { message.error(e.message, 6) },
  })
}
