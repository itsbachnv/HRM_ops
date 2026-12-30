import { Alert, App, Button, DatePicker, Empty, Input, Select, Spin } from 'antd'
import { NumInput } from '../../../components/NumInput'
import { EditOutlined, LeftOutlined, LockOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { PageHeader } from '../../../components/PageHeader'
import { iso, money, num, unaccent } from '../../../utils/format'
import { AddWorkers, EditWorker, type Rates } from './WorkerSheet'
import { Dock, Keep } from '../../../app/motion'

type Row = {
  employee_id: number; emp_code: string; full_name: string; is_active: boolean; work_value: number | null; ot_hours: number; kg: number; note: string
  paid: boolean; month_days: number; month_kg: number; rates?: Rates
}
type Val = { work_value: number | null; ot_hours: number; kg: number; note: string }
const WORK: [number, string, string][] = [[0, 'Nghỉ', 'ABSENT'], [0.5, '½ công', 'HALF'], [1, '1 công', 'PRESENT']]
const DOW = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']

/** 1108 Chấm công thời vụ: mỗi người một thẻ — công, số kg, OT, ghi chú. */
export function SeasonalDailyPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const mobile = useMobile()
  const [date, setDate] = useState(dayjs())
  const [edits, setEdits] = useState<Record<number, Val>>({})
  const [kw, setKw] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [noteFor, setNoteFor] = useState<number | null>(null)
  const q = useQuery({ queryKey: ['tv-days', iso(date)], queryFn: () => api.get<{ rows: Row[]; editable: boolean; reason: string }>('/seasonal/days' + qs({ date: iso(date) })) })
  useEffect(() => setEdits({}), [date])
  const rows = q.data?.rows ?? []
  const editable = !!q.data?.editable && can('1108', 'E')
  const n = Object.keys(edits).length
  const today = date.isSame(dayjs(), 'day')
  const val = (r: Row): Val => edits[r.employee_id] ?? { work_value: r.work_value, ot_hours: r.ot_hours, kg: r.kg, note: r.note }
  const set = (r: Row, p: Partial<Val>) => {
    const v = { ...val(r), ...p }
    if (((p.kg ?? 0) > 0 || (p.ot_hours ?? 0) > 0) && !v.work_value) v.work_value = 1 // có kg / OT nghĩa là có đi làm
    if (!v.work_value) { v.kg = 0; v.ot_hours = 0 }
    setEdits((e) => ({ ...e, [r.employee_id]: v }))
  }
  const go = (d: dayjs.Dayjs) => { if (!n || confirm('Bỏ thay đổi chưa lưu?')) setDate(d) }
  const save = useMutation({
    mutationFn: () => api.put('/seasonal/days', { date: iso(date), items: Object.entries(edits).map(([id, v]) => ({ employee_id: Number(id), ...v })) }),
    onSuccess: async (r: any) => { message.success(`Đã lưu ${r.count} người`); await q.refetch(); setEdits({}) },
    onError: (e: any) => message.error(e.message),
  })
  const list = useMemo(() => rows.filter((r) => unaccent(r.full_name + ' ' + r.emp_code).includes(unaccent(kw))), [rows, kw])
  const unmarked = rows.filter((r) => val(r).work_value === null && !r.paid && r.is_active)
  const sum = rows.reduce((a, r) => { const v = val(r); return { came: a.came + (v.work_value ? 1 : 0), work: a.work + (v.work_value ?? 0), kg: a.kg + v.kg } }, { came: 0, work: 0, kg: 0 })
  const amount = (r: Row) => { const v = val(r); return r.rates ? Math.round((v.work_value ?? 0) * r.rates.day_rate + v.ot_hours * r.rates.ot_rate + v.kg * r.rates.kg_rate) : 0 }
  const saveBtn = <Button type="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="tv-save">Lưu {n} người</Button>
  return (
    <div style={{ paddingBottom: mobile ? 80 : 0 }}>
      <PageHeader code="1108" title="Chấm công thời vụ" desc="Người làm thời vụ không cần tài khoản: chấm công và ghi số kg làm được mỗi ngày. Trả lương ở 1605."
        actions={!mobile && <>{can('1108', 'A') && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Thêm người</Button>}{n > 0 && <><Button onClick={() => setEdits({})}>Bỏ thay đổi</Button>{saveBtn}</>}</>} />
      <div className="tv-date">
        <Button icon={<LeftOutlined />} aria-label="Ngày trước" onClick={() => go(date.subtract(1, 'day'))} />
        <DatePicker value={date} onChange={(d) => d && go(d)} format={(d) => `${d.isSame(dayjs(), 'day') ? 'Hôm nay' : DOW[d.day()]}, ${d.format('DD/MM/YYYY')}`} allowClear={false} inputReadOnly disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
        <Button icon={<RightOutlined />} aria-label="Ngày sau" disabled={today} onClick={() => go(date.add(1, 'day'))} />
      </div>
      {q.data && !q.data.editable && <Alert type="warning" showIcon style={{ marginBottom: 10 }} message={q.data.reason} />}
      {q.error && <Alert type="error" showIcon style={{ marginBottom: 10 }} message={(q.error as any).message} />}
      {rows.length > 0 && (
        <div className="tv-sum">
          <div><b>{sum.came}/{rows.length}</b><span>người đi làm</span></div>
          <div><b>{num(sum.work)}</b><span>công</span></div>
          <div><b data-testid="tv-total-kg">{num(sum.kg)}</b><span>kg</span></div>
        </div>
      )}
      {rows.length > 8 && <Input allowClear size="large" placeholder="Tìm tên…" value={kw} onChange={(e) => setKw(e.target.value)} style={{ marginBottom: 10 }} />}
      {editable && unmarked.length > 0 && (
        <Button block size="large" style={{ marginBottom: 10 }} data-testid="tv-all"
          onClick={() => setEdits((e) => ({ ...e, ...Object.fromEntries(unmarked.map((r) => [r.employee_id, { ...val(r), work_value: 1 }])) }))}>1 công cho {unmarked.length} người chưa chấm</Button>
      )}
      <Spin spinning={q.isLoading}>
        <div className="tv-list">
          {list.map((r) => {
            const v = val(r)
            const off = !editable || r.paid
            return (
              <div key={r.employee_id} className={'m-card tv-card' + (edits[r.employee_id] ? ' dirty' : '')} data-testid={`tv-${r.emp_code}`}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <button className="tv-name" onClick={() => setEditing(r.employee_id)}>
                    <b>{r.full_name}</b> <EditOutlined className="muted" />
                    <div className="small muted">Tháng {date.format('M')}: {num(r.month_days)} công · {num(r.month_kg)} kg</div>
                  </button>
                  {r.paid ? <span className="pill p-ok"><LockOutlined /> Đã trả</span>
                    : r.rates && !r.rates.day_rate && !r.rates.kg_rate ? <span className="pill p-warn">Chưa có giá</span>
                    : r.rates && <b className="sg" style={{ fontSize: 16 }}>{money(amount(r))} đ</b>}
                </div>
                <div className="att-btns" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
                  {WORK.map(([w, t, c]) => <button key={w} disabled={off} aria-pressed={v.work_value === w} className={(v.work_value === w ? 'on ' : '') + c}
                    onClick={() => set(r, { work_value: v.work_value === w ? null : w })}>{t}</button>)}
                </div>
                {(!off || !!v.work_value) && v.work_value !== 0 && (
                  <div className="tv-in">
                    <label>Số kg làm được
                      <NumInput size="large" min={0} max={1000000} inputMode="decimal" disabled={off} value={v.kg || null} placeholder="0" addonAfter="kg" style={{ width: '100%' }}
                        onChange={(x) => set(r, { kg: Number(x ?? 0) })} data-testid={`tv-kg-${r.emp_code}`} /></label>
                    <label>Tăng ca
                      <Select size="large" disabled={off} value={v.ot_hours} onChange={(x) => set(r, { ot_hours: x })} style={{ width: '100%' }} aria-label="Giờ tăng ca"
                        options={[...new Set([...Array.from({ length: 17 }, (_, i) => i / 2), v.ot_hours])].sort((a, b) => a - b).map((x) => ({ value: x, label: x ? `${num(x)} giờ` : 'Không' }))} /></label>
                  </div>
                )}
                {noteFor === r.employee_id && !off
                  ? <Input size="large" autoFocus maxLength={300} style={{ marginTop: 8 }} placeholder="Ghi chú" value={v.note} onChange={(e) => set(r, { note: e.target.value })} onBlur={() => setNoteFor(null)} />
                  : (v.note || (!off && v.work_value !== null)) && <button className="tv-note" disabled={off} onClick={() => setNoteFor(r.employee_id)}>{v.note ? `“${v.note}”` : '+ Ghi chú'}</button>}
              </div>
            )
          })}
        </div>
      </Spin>
      {q.data && rows.length === 0 && <Empty style={{ padding: 30 }} description="Chưa có người thời vụ nào">{can('1108', 'A') && <Button type="primary" size="large" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Thêm người</Button>}</Empty>}
      {mobile && n > 0 && <Dock><div className="m-bar"><Button onClick={() => setEdits({})}>Bỏ</Button>{saveBtn}</div></Dock>}
      {mobile && !n && rows.length > 0 && can('1108', 'A') && <Dock><button className="m-fab" aria-label="Thêm người" onClick={() => setAdding(true)}><PlusOutlined /></button></Dock>}
      <Keep>{adding && <AddWorkers onClose={() => setAdding(false)} onSaved={() => { setAdding(false); q.refetch() }} />}</Keep>
      <Keep>{editing !== null && <EditWorker id={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); q.refetch() }} />}</Keep>
    </div>
  )
}
