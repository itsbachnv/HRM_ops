import { App, Button, Input, Select, Spin, Switch } from 'antd'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Money, Sheet } from '../../../components/Sheet'

export type Rates = { day_rate: number; ot_rate: number; kg_rate: number }

function RateFields({ v, set }: { v: Rates; set: (r: Rates) => void }) {
  return (
    <>
      <label className="tv-l">Tiền 1 ngày công<Money value={v.day_rate} onChange={(x) => set({ ...v, day_rate: x ?? 0 })} testId="tv-day-rate" /></label>
      <label className="tv-l">Tiền 1 giờ tăng ca (OT)<Money value={v.ot_rate} onChange={(x) => set({ ...v, ot_rate: x ?? 0 })} /></label>
      <label className="tv-l">Tiền 1 kg<Money value={v.kg_rate} onChange={(x) => set({ ...v, kg_rate: x ?? 0 })} suffix="đ/kg" testId="tv-kg-rate" />
        <span className="small muted">Để 0 nếu số kg chỉ để ghi nhận, không tính tiền.</span></label>
    </>
  )
}

const NO_RATE: Rates = { day_rate: 0, ot_rate: 0, kg_rate: 0 }

/** Thêm người: gõ mỗi dòng một tên, không cần tài khoản. */
export function AddWorkers({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [text, setText] = useState('')
  const [phone, setPhone] = useState('')
  const [rates, setRates] = useState(NO_RATE)
  const [ids, setIds] = useState<number[]>([])
  const cand = useQuery({ queryKey: ['tv-candidates'], queryFn: () => api.get<any[]>('/seasonal/candidates') })
  const names = text.split('\n').map((x) => x.trim()).filter(Boolean)
  const total = names.length + ids.length
  const save = useMutation({
    mutationFn: () => api.post('/seasonal/workers', { names, employee_ids: ids, phone, ...rates }),
    onSuccess: (r: any) => { message.success(`Đã thêm ${r.count} người`); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <Sheet title="Thêm người thời vụ" onClose={onClose} footer={<>
      <Button onClick={onClose}>Hủy</Button>
      <Button type="primary" disabled={!total} loading={save.isPending} onClick={() => save.mutate()} data-testid="tv-add-save">Thêm {total || ''} người</Button>
    </>}>
      <label className="tv-l">Họ tên (mỗi dòng một người)
        <Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Nguyễn Văn A\nTrần Thị B'} data-testid="tv-names" /></label>
      {names.length === 1 && <label className="tv-l">Số điện thoại (không bắt buộc)<Input size="large" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>}
      {(cand.data ?? []).length > 0 && (
        <label className="tv-l">Hoặc chọn người đã có trong hồ sơ nhân sự
          <Select mode="multiple" size="large" style={{ width: '100%' }} value={ids} onChange={setIds} optionFilterProp="label" placeholder="Chọn người"
            options={cand.data!.map((c) => ({ value: c.id, label: `${c.emp_code} · ${c.full_name}` }))} />
          <span className="small muted">Người được chuyển sẽ trả lương ở 1605 và không còn tính ở bảng lương 1603.</span></label>
      )}
      {can('1605', 'E') ? <><h3 style={{ margin: '18px 0 4px' }}>Đơn giá chung</h3><RateFields v={rates} set={setRates} /></>
        : <p className="small muted">Kế toán sẽ đặt đơn giá cho người mới thêm.</p>}
    </Sheet>
  )
}

/** Sửa thông tin, đơn giá, cho nghỉ. */
export function EditWorker({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['tv-workers'], queryFn: () => api.get<any[]>('/seasonal/workers'), staleTime: 0 })
  const [v, setV] = useState<any>(null)
  const [apply, setApply] = useState(true)
  const src = q.data?.find((x) => x.employee_id === id)
  useEffect(() => { if (src && !q.isFetching) setV({ ...src, rates: src.rates && { ...src.rates } }) }, [src, q.isFetching])
  const canRate = can('1605', 'E')
  const rateChanged = canRate && v?.rates && src?.rates && (['day_rate', 'ot_rate', 'kg_rate'] as const).some((k) => v.rates[k] !== src.rates[k])
  const save = useMutation({
    mutationFn: () => api.put(`/seasonal/workers/${id}`, { full_name: v.full_name, phone: v.phone, id_number: v.id_number, note: v.note, is_active: v.is_active,
      rates: rateChanged ? v.rates : undefined, apply_unpaid: apply }),
    onSuccess: () => { message.success('Đã lưu'); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  const ro = !can('1108', 'E')
  return (
    <Sheet title={v ? `${v.emp_code} · ${v.full_name}` : 'Người thời vụ'} onClose={onClose} footer={<>
      <Button onClick={onClose}>{ro ? 'Đóng' : 'Hủy'}</Button>
      {!ro && <Button type="primary" disabled={!v?.full_name?.trim()} loading={save.isPending} onClick={() => save.mutate()} data-testid="tv-edit-save">Lưu</Button>}
    </>}>
      {!v ? <Spin /> : <>
        <label className="tv-l">Họ tên<Input size="large" disabled={ro} value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></label>
        <label className="tv-l">Số điện thoại<Input size="large" disabled={ro} inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></label>
        <label className="tv-l">Số CCCD<Input size="large" disabled={ro} inputMode="numeric" value={v.id_number} onChange={(e) => setV({ ...v, id_number: e.target.value })} /></label>
        <label className="tv-l">Ghi chú<Input size="large" disabled={ro} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
        {canRate && v.rates && <><h3 style={{ margin: '18px 0 4px' }}>Đơn giá</h3><RateFields v={v.rates} set={(rates) => setV({ ...v, rates })} /></>}
        {rateChanged && <div className="tv-sw"><div>Áp giá mới cho cả ngày chưa trả<div className="small muted">Tắt: chỉ áp cho những ngày chấm từ bây giờ.</div></div><Switch checked={apply} onChange={setApply} /></div>}
        <div className="tv-sw"><div>Đang làm<div className="small muted">Tắt khi người này nghỉ hẳn. Công và tiền chưa trả vẫn giữ.</div></div><Switch disabled={ro} checked={v.is_active} onChange={(x) => setV({ ...v, is_active: x })} /></div>
      </>}
    </Sheet>
  )
}
