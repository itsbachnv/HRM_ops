import { BellOutlined, MobileOutlined } from '@ant-design/icons'
import { Alert, App, Button, Spin, Switch } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth, type Me } from '../../app/auth'
import { CrudView } from '../../components/CrudView/CrudView'
import { Sheet } from '../../components/Sheet'
import { FeaturePicker } from '../../components/FeaturePicker'
import { DEFAULT_TABS, MAX_TABS, SHOWN_TABS } from '../../layout/pickTabs'
import { Keep } from '../../app/motion'

/** 1005 – Tham số hệ thống, kèm bảng chọn cho thanh menu dưới trên điện thoại (tham số MOBILE_TABS). */
export function ParamsPage() {
  const { can, me, features } = useAuth()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [push, setPush] = useState(false)
  const save = async (codes: string[], done: string) => {
    await api.put('/crud/1005/MOBILE_TABS', { value: codes.join(',') })
    await qc.cancelQueries({ queryKey: ['me'] })
    qc.setQueryData<Me>(['me'], (m) => m && { ...m, mobile_tabs: codes })
    qc.invalidateQueries({ queryKey: ['crud', '1005'] })
    message.success(done)
  }
  return (
    <>
      <CrudView code="1005" extraActions={can('1005', 'E') && <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 8 }}>
        <Button icon={<BellOutlined />} onClick={() => setPush(true)} data-testid="push-text-open">Thông báo tin nhắn</Button>
        <Button icon={<MobileOutlined />} onClick={() => setOpen(true)} data-testid="tabs-open">Thanh menu điện thoại</Button>
      </span>} />
      <Keep>{push && <PushText onClose={() => setPush(false)} />}</Keep>
      <Keep>{open && (
        <FeaturePicker title="Thanh menu dưới trên điện thoại" selectedTitle="Thứ tự ưu tiên" unit="màn" max={MAX_TABS}
          note={`Áp dụng cho mọi người. Mỗi người thấy ${SHOWN_TABS} màn đầu tiên mà mình có quyền; thiếu quyền màn nào thì màn kế tiếp thay vào. Trang chủ và Thêm luôn cố định.`}
          all={features.filter((f) => f.screen_type !== 'PERM')} current={me?.mobile_tabs ?? DEFAULT_TABS}
          onSave={(c) => save(c, 'Đã lưu thanh menu. Máy đang mở app sẽ đổi trong khoảng 1 phút')} onReset={() => save(DEFAULT_TABS, 'Đã về mặc định')} onClose={() => setOpen(false)} />
      )}</Keep>
    </>
  )
}

/** Thông báo tin nhắn mới có kèm nội dung hay không (tham số CHAT_PUSH_TEXT, áp dụng cho mọi người). */
function PushText({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['crud', '1005', 'CHAT_PUSH_TEXT'], queryFn: () => api.get<{ value: string | null }>('/crud/1005/CHAT_PUSH_TEXT') })
  const save = useMutation({
    mutationFn: (on: boolean) => api.put('/crud/1005/CHAT_PUSH_TEXT', { value: on ? '1' : '0' }),
    onSuccess: async (_, on) => { await qc.invalidateQueries({ queryKey: ['crud', '1005'] }); message.success(on ? 'Đã bật xem trước tin nhắn' : 'Đã tắt xem trước tin nhắn') },
    onError: (e: any) => message.error(e.message),
  })
  const on = q.data?.value === '1'
  return (
    <Sheet title="Thông báo tin nhắn" onClose={onClose}>
      {q.isLoading ? <Spin style={{ display: 'block', margin: 32 }} /> : q.error ? <Alert type="error" showIcon message={(q.error as any).message} /> : <>
        <label className="pt-sw"><span><b>Xem trước nội dung tin nhắn</b><span className="small muted">Áp dụng cho mọi người, từ tin nhắn kế tiếp.</span></span>
          <Switch checked={on} loading={save.isPending || q.isFetching} onChange={(v) => save.mutate(v)} data-testid="push-text" /></label>
        <div className="small muted">Thông báo sẽ hiện như sau</div>
        <div className="pt-demo" data-testid="push-text-demo"><img src="/icon-192.png" alt="" /><div><b>Nguyễn Văn An</b><span>{on ? 'Xe 29C-123.45 đã tới cổng, anh ra nhận hàng nhé' : 'Có tin nhắn mới'}</span></div></div>
        <div className="small muted">{on ? 'Nội dung hiện cả khi điện thoại đang khóa, người đứng cạnh có thể đọc được.' : 'Chỉ hiện tên người hoặc đội gửi, không lộ nội dung trên màn hình khóa.'}</div>
      </>}
    </Sheet>
  )
}
