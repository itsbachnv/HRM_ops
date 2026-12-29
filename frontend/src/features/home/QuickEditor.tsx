import { App } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import type { Feature, Me } from '../../app/auth'
import { FeaturePicker } from '../../components/FeaturePicker'

export const MAX_QUICK = 8

/** Chọn và sắp xếp ô mở nhanh ở Trang chủ; lưu theo tài khoản nên đổi máy vẫn giữ. */
export function QuickEditor({ all, current, onClose }: { all: Feature[]; current: string[]; onClose: () => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const save = async (codes: string[]) => {
    const r = await api.put<{ home_quick: string[] | null }>('/me/quick', { codes })
    await qc.cancelQueries({ queryKey: ['me'] })
    qc.setQueryData<Me>(['me'], (m) => m && { ...m, home_quick: r.home_quick })
    message.success(codes.length ? 'Đã lưu ô mở nhanh' : 'Đã về mặc định')
  }
  return <FeaturePicker title="Tùy chỉnh ô mở nhanh" selectedTitle="Đang hiện" unit="ô" max={MAX_QUICK} all={all} current={current} onSave={save} onReset={() => save([])} onClose={onClose} />
}
