import { CloseOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import { NumInput } from './NumInput'
import { Popup } from 'antd-mobile'
import type { ReactNode } from 'react'
import { useMobile } from '../app/useMobile'
import {  } from '../utils/format'

/** Đầu của mọi khung trượt: tên và nút X. Khung nào dùng Popup trực tiếp cũng phải có (Sheet.test.ts kiểm tra). */
export function SheetHead({ title, onClose }: { title: ReactNode; onClose: () => void }) {
  return <div className="sg sheet-head"><span>{title}</span><button type="button" className="ibtn" aria-label="Đóng" data-testid="sheet-x" onClick={onClose}><CloseOutlined /></button></div>
}

/** Khung trượt từ dưới lên (mobile) / hộp giữa màn (desktop), nút luôn nằm trong tầm ngón cái. */
export function Sheet({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const mobile = useMobile()
  return (
    <Popup visible onMaskClick={onClose} className="m-sheet" bodyStyle={{ maxHeight: '92vh', display: 'flex', flexDirection: 'column', ...(mobile ? {} : { maxWidth: 560, margin: '0 auto', left: 0, right: 0 }) }}>
      <SheetHead title={title} onClose={onClose} />
      <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>{children}</div>
      <div className="tv-foot">{footer ?? <Button onClick={onClose}>Đóng</Button>}</div>
    </Popup>
  )
}

export function Money({ value, onChange, suffix = 'đ', testId, disabled }: { value: number | null; onChange: (v: number | null) => void; suffix?: string; testId?: string; disabled?: boolean }) {
  return <NumInput size="large" min={0} value={value} onChange={(v) => onChange(v as number | null)} style={{ width: '100%' }} addonAfter={suffix} disabled={disabled} money={suffix.startsWith('đ')}
    data-testid={testId} />
}
