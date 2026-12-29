import { ArrowUpOutlined, MinusCircleFilled, PlusCircleFilled } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../api/client'
import type { Feature, Me } from '../../app/auth'
import { Sheet } from '../../components/Sheet'
import { FeatureIcon } from '../../layout/icons'

export const MAX_QUICK = 8

/** Chọn và sắp xếp ô mở nhanh ở Trang chủ; lưu theo tài khoản nên đổi máy vẫn giữ. */
export function QuickEditor({ all, current, onClose }: { all: Feature[]; current: string[]; onClose: () => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [sel, setSel] = useState(current)
  const [busy, setBusy] = useState(false)
  const byCode = new Map(all.map((f) => [f.code, f]))
  const rest = all.filter((f) => !sel.includes(f.code))
  const full = sel.length >= MAX_QUICK

  const save = async (codes: string[]) => {
    setBusy(true)
    try {
      const r = await api.put<{ home_quick: string[] | null }>('/me/quick', { codes })
      await qc.cancelQueries({ queryKey: ['me'] })
      qc.setQueryData<Me>(['me'], (m) => m && { ...m, home_quick: r.home_quick })
      message.success(codes.length ? 'Đã lưu ô mở nhanh' : 'Đã về mặc định')
      onClose()
    } catch (e: any) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="Tùy chỉnh ô mở nhanh" onClose={onClose} footer={(
      <>
        <Button onClick={() => save([])} disabled={busy}>Về mặc định</Button>
        <Button type="primary" onClick={() => save(sel)} loading={busy} disabled={sel.length === 0} data-testid="quick-save">Lưu</Button>
      </>
    )}>
      <div className="qe">
        <h4>Đang hiện ({sel.length}/{MAX_QUICK})</h4>
        <div className="m-card" data-testid="quick-selected">
          {sel.length === 0 && <div className="m-row muted">Chọn ít nhất một ô ở danh sách bên dưới</div>}
          {sel.map((c, i) => (
            <div className="m-row" key={c}>
              <span className="ic"><FeatureIcon code={c} /></span>
              <div className="mid">{byCode.get(c)?.name}</div>
              {i > 0 && <button className="ibtn" aria-label={`Đưa lên: ${byCode.get(c)?.name}`} onClick={() => setSel(sel.map((x, j) => (j === i - 1 ? c : j === i ? sel[i - 1] : x)))}><ArrowUpOutlined /></button>}
              <button className="ibtn del" aria-label={`Bỏ: ${byCode.get(c)?.name}`} onClick={() => setSel(sel.filter((x) => x !== c))}><MinusCircleFilled /></button>
            </div>
          ))}
        </div>
        <h4>Thêm vào</h4>
        {full && <p className="small muted">Đã đủ {MAX_QUICK} ô. Bỏ bớt một ô để thêm ô khác.</p>}
        <div className="m-card" data-testid="quick-rest">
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
