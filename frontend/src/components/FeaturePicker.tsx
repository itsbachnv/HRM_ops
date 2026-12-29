import { ArrowUpOutlined, MinusCircleFilled, PlusCircleFilled } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useState, type ReactNode } from 'react'
import type { Feature } from '../app/auth'
import { FeatureIcon } from '../layout/icons'
import { Sheet } from './Sheet'

/** Chọn và sắp xếp một danh sách màn. onSave / onReset lỗi thì báo và giữ nguyên khung. */
export function FeaturePicker({ title, all, current, max, unit, note, selectedTitle, onSave, onReset, onClose }: {
  title: string
  all: Feature[]
  current: string[]
  max: number
  /** Cách gọi một mục: “ô”, “màn” */
  unit: string
  note?: ReactNode
  selectedTitle: string
  onSave: (codes: string[]) => Promise<unknown>
  onReset: () => Promise<unknown>
  onClose: () => void
}) {
  const { message } = App.useApp()
  const [sel, setSel] = useState(current)
  const [busy, setBusy] = useState(false)
  // Màn đã tắt hoặc người sửa không có quyền: vẫn giữ trong danh sách, chỉ không biết tên
  const name = (c: string) => all.find((f) => f.code === c)?.name ?? `${c} (đang tắt hoặc bạn không có quyền)`
  const rest = all.filter((f) => !sel.includes(f.code))
  const full = sel.length >= max

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      onClose()
    } catch (e: any) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title={title} onClose={onClose} footer={(
      <>
        <Button onClick={() => run(onReset)} disabled={busy}>Về mặc định</Button>
        <Button type="primary" onClick={() => run(() => onSave(sel))} loading={busy} disabled={sel.length === 0} data-testid="pick-save">Lưu</Button>
      </>
    )}>
      <div className="qe">
        {note && <p className="small muted" style={{ marginTop: 0 }}>{note}</p>}
        <h4>{selectedTitle} ({sel.length}/{max})</h4>
        <div className="m-card" data-testid="pick-selected">
          {sel.length === 0 && <div className="m-row muted">Chọn ít nhất một {unit} ở danh sách bên dưới</div>}
          {sel.map((c, i) => (
            <div className="m-row" key={c}>
              <span className="ic"><FeatureIcon code={c} /></span>
              <div className="mid">{name(c)}</div>
              {i > 0 && <button className="ibtn" aria-label={`Đưa lên: ${name(c)}`} onClick={() => setSel(sel.map((x, j) => (j === i - 1 ? c : j === i ? sel[i - 1] : x)))}><ArrowUpOutlined /></button>}
              <button className="ibtn del" aria-label={`Bỏ: ${name(c)}`} onClick={() => setSel(sel.filter((x) => x !== c))}><MinusCircleFilled /></button>
            </div>
          ))}
        </div>
        <h4>Thêm vào</h4>
        {full && <p className="small muted">Đã đủ {max} {unit}. Bỏ bớt một {unit} để thêm {unit} khác.</p>}
        <div className="m-card" data-testid="pick-rest">
          {rest.map((f) => (
            <div className="m-row" key={f.code}>
              <span className="ic"><FeatureIcon code={f.code} /></span>
              <div className="mid">{f.name}<div className="small muted">{f.module_name}</div></div>
              <button className="ibtn add" aria-label={`Thêm: ${f.name}`} disabled={full} onClick={() => setSel([...sel, f.code])}><PlusCircleFilled /></button>
            </div>
          ))}
        </div>
      </div>
    </Sheet>
  )
}
