import { Button, InputNumber } from 'antd'
import { Popup } from 'antd-mobile'
import type { ReactNode } from 'react'
import { useMobile } from '../app/useMobile'
import { fmtNumInput, parseNumVN } from '../utils/format'

/** Khung trượt từ dưới lên (mobile) / hộp giữa màn (desktop), nút luôn nằm trong tầm ngón cái. */
export function Sheet({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const mobile = useMobile()
  return (
    <Popup visible onMaskClick={onClose} className="m-sheet" bodyStyle={{ maxHeight: '92vh', display: 'flex', flexDirection: 'column', ...(mobile ? {} : { maxWidth: 560, margin: '0 auto', left: 0, right: 0 }) }}>
      <div className="sg" style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)', fontWeight: 700, fontSize: 17 }}>{title}</div>
      <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>{children}</div>
      <div className="tv-foot">{footer ?? <Button onClick={onClose}>Đóng</Button>}</div>
    </Popup>
  )
}

export function Money({ value, onChange, suffix = 'đ', testId, disabled }: { value: number | null; onChange: (v: number | null) => void; suffix?: string; testId?: string; disabled?: boolean }) {
  return <InputNumber size="large" min={0} value={value} onChange={(v) => onChange(v as number | null)} inputMode="decimal" style={{ width: '100%' }} addonAfter={suffix} disabled={disabled}
    formatter={(x) => fmtNumInput(x as any)} parser={(x) => parseNumVN(x) as any} data-testid={testId} />
}
