import { MobileOutlined } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth, type Me } from '../../app/auth'
import { CrudView } from '../../components/CrudView/CrudView'
import { FeaturePicker } from '../../components/FeaturePicker'
import { DEFAULT_TABS, MAX_TABS, SHOWN_TABS } from '../../layout/pickTabs'
import { Keep } from '../../app/motion'

/** 1005 – Tham số hệ thống, kèm bảng chọn cho thanh menu dưới trên điện thoại (tham số MOBILE_TABS). */
export function ParamsPage() {
  const { can, me, features } = useAuth()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const save = async (codes: string[], done: string) => {
    await api.put('/crud/1005/MOBILE_TABS', { value: codes.join(',') })
    await qc.cancelQueries({ queryKey: ['me'] })
    qc.setQueryData<Me>(['me'], (m) => m && { ...m, mobile_tabs: codes })
    qc.invalidateQueries({ queryKey: ['crud', '1005'] })
    message.success(done)
  }
  return (
    <>
      <CrudView code="1005" extraActions={can('1005', 'E') && <Button icon={<MobileOutlined />} onClick={() => setOpen(true)} data-testid="tabs-open">Thanh menu điện thoại</Button>} />
      <Keep>{open && (
        <FeaturePicker title="Thanh menu dưới trên điện thoại" selectedTitle="Thứ tự ưu tiên" unit="màn" max={MAX_TABS}
          note={`Áp dụng cho mọi người. Mỗi người thấy ${SHOWN_TABS} màn đầu tiên mà mình có quyền; thiếu quyền màn nào thì màn kế tiếp thay vào. Trang chủ và Thêm luôn cố định.`}
          all={features.filter((f) => f.screen_type !== 'PERM')} current={me?.mobile_tabs ?? DEFAULT_TABS}
          onSave={(c) => save(c, 'Đã lưu thanh menu. Máy đang mở app sẽ đổi trong khoảng 1 phút')} onReset={() => save(DEFAULT_TABS, 'Đã về mặc định')} onClose={() => setOpen(false)} />
      )}</Keep>
    </>
  )
}
