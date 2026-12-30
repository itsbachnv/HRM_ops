import { Alert, App, Button, DatePicker, Empty, Input, Segmented, Spin, Tag } from 'antd'
import { DownloadOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { fdate, fdatetime, iso, money, num } from '../../../utils/format'
import { Money, Sheet } from '../../../components/Sheet'
import { EditWorker } from './WorkerSheet'
import { Keep, Swap } from '../../../app/motion'

type Range = [dayjs.Dayjs, dayjs.Dayjs]
const monday = (d: dayjs.Dayjs) => d.subtract((d.day() + 6) % 7, 'day')
const PRESETS: [string, () => Range][] = [
  ['Hôm nay', () => [dayjs(), dayjs()]],
  ['Tuần này', () => [monday(dayjs()), dayjs()]],
  ['Tuần trước', () => [monday(dayjs()).subtract(7, 'day'), monday(dayjs()).subtract(1, 'day')]],
  ['Tháng này', () => [dayjs().startOf('month'), dayjs()]],
  ['Tháng trước', () => [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')]],
]

/** 1605 Lương thời vụ: cộng tiền theo khoảng ngày bất kỳ, trả từng người, hủy phiếu khi trả nhầm. */
export function SeasonalPayPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [range, setRange] = useState<Range>(PRESETS[3][1])
  const [tab, setTab] = useState<'open' | 'paid'>('open')
  const [sel, setSel] = useState<any>(null)
  const [rateOf, setRateOf] = useState<number | null>(null)
  const [cancel, setCancel] = useState<any>(null)
  const [reason, setReason] = useState('')
  const p = { from: iso(range[0]), to: iso(range[1]) }
  const q = useQuery({ queryKey: ['tv-pay', p], queryFn: () => api.get<any[]>('/seasonal/pay' + qs(p)) })
  const hq = useQuery({ queryKey: ['tv-payments'], queryFn: () => api.get<any[]>('/seasonal/payments'), enabled: tab === 'paid' })
  const rows = q.data ?? []
  const sum = (k: string) => rows.reduce((a, r) => a + r[k], 0)
  const noRate = rows.filter((r) => r.no_rate)
  const doCancel = useMutation({
    mutationFn: () => api.post(`/seasonal/payments/${cancel.id}/cancel`, { note: reason }),
    onSuccess: () => { message.success('Đã hủy phiếu — các ngày công trở lại chưa trả'); setCancel(null); setReason(''); hq.refetch(); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <div>
      <PageHeader code="1605" title="Lương thời vụ" desc="Tiền = công × giá ngày + giờ OT × giá giờ + số kg × giá kg. Ngày đã trả sẽ khóa, không trả trùng." actions={<>
        <Segmented value={tab} onChange={(v) => setTab(v as any)} options={[{ value: 'open', label: 'Tính lương' }, { value: 'paid', label: 'Phiếu đã trả' }]} />
        {tab === 'open' && <DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as Range)} format="DD/MM/YYYY" allowClear={false} inputReadOnly />}
      </>} />
      <Swap k={tab} i={['open', 'paid'].indexOf(tab)}>{tab === 'open' ? <>
        <div className="chips">
          {PRESETS.map(([t, f]) => { const r = f(); const on = iso(r[0]) === p.from && iso(r[1]) === p.to; return <button key={t} className={'chip' + (on ? ' on' : '')} onClick={() => setRange(r)}>{t}</button> })}
        </div>
        {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
        {noRate.length > 0 && <Alert type="warning" showIcon style={{ marginBottom: 10 }} message={`${noRate.length} người có ngày công chưa có đơn giá: ${noRate.map((r) => r.full_name).join(', ')}`} description="Bấm “Đặt giá” trên thẻ của từng người." />}
        <div className="grid-stats" style={{ marginBottom: 12 }}>
          <div className="stat"><div className="l">Chưa trả</div><div className="v" style={{ color: 'var(--warn)' }}>{money(sum('unpaid'))}</div></div>
          <div className="stat"><div className="l">Đã trả</div><div className="v" style={{ color: 'var(--ok)' }}>{money(sum('paid'))}</div></div>
          <div className="stat"><div className="l">Tổng công</div><div className="v">{num(sum('work_days'))}</div></div>
          <div className="stat"><div className="l">Tổng kg</div><div className="v">{num(sum('kg'))}</div></div>
        </div>
        <div className="card">
          <DataTable rowKey="employee_id" loading={q.isFetching} dataSource={rows} pagination={false} columns={[
            { title: 'Mã', dataIndex: 'emp_code', width: 90, m: 'sub' },
            { title: 'Họ tên', dataIndex: 'full_name', m: 'title' },
            { title: 'Công', dataIndex: 'work_days', align: 'right', m: undefined, render: (v) => num(v) },
            { title: 'Số kg', dataIndex: 'kg', align: 'right', render: (v) => num(v) },
            { title: 'Giờ OT', dataIndex: 'ot_hours', align: 'right', render: (v) => num(v), mRender: (v) => (v ? num(v) : null) },
            { title: 'Tổng tiền', dataIndex: 'amount', align: 'right', render: money, mRender: (v, r: any) => (r.paid > 0 ? money(v) : null) },
            { title: 'Chưa trả', dataIndex: 'unpaid', align: 'right', m: 'right', render: (v) => <b style={{ color: v > 0 ? 'var(--warn)' : 'var(--ok)' }}>{money(v)}</b> },
            { title: '', m: 'action', render: (_, r: any) => <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              {can('1605', 'E') && can('1108', 'V') && <Button onClick={() => setRateOf(r.employee_id)}>Đặt giá</Button>}
              <Button type={r.unpaid > 0 ? 'primary' : 'default'} onClick={() => setSel(r)} data-testid={`tv-open-${r.emp_code}`}>{r.unpaid > 0 && can('1605', 'P') ? 'Xem & trả' : 'Xem ngày'}</Button>
            </div> },
          ]} />
        </div>
        {can('1605', 'X') && rows.length > 0 && <Button block size="large" icon={<DownloadOutlined />} style={{ marginTop: 12 }} onClick={() => download('/seasonal/pay' + qs({ ...p, format: 'xlsx' })).catch((e) => message.error(e.message))}>Xuất Excel chi tiết từng ngày</Button>}
      </> : (
        <div className="card">
          <DataTable rowKey="id" loading={hq.isFetching} dataSource={hq.data ?? []} pagination={{ pageSize: 20 }} columns={[
            { title: 'Phiếu', dataIndex: 'pay_no', m: 'sub' },
            { title: 'Họ tên', dataIndex: 'full_name', m: 'title' },
            { title: 'Từ – đến', m: 'wide', render: (_, r: any) => `${fdate(r.from_date)} – ${fdate(r.to_date)}` },
            { title: 'Công', dataIndex: 'work_days', align: 'right', render: (v) => num(v) },
            { title: 'Số kg', dataIndex: 'kg', align: 'right', render: (v) => num(v) },
            { title: 'Tiền công', dataIndex: 'gross', align: 'right', render: money },
            { title: 'Trừ', dataIndex: 'deduction', align: 'right', render: (v) => (v ? `−${money(v)}` : '') },
            { title: 'Thực trả', dataIndex: 'net', align: 'right', m: 'right', render: (v) => <b>{money(v)}</b> },
            { title: 'Người trả', m: 'wide', render: (_, r: any) => `${r.paid_by} · ${fdatetime(r.paid_at)}` },
            { title: 'Ghi chú', dataIndex: 'note', m: 'wide' },
            { title: 'Trạng thái', m: 'tag', render: (_, r: any) => (r.cancelled_at ? <Tag color="red" title={r.cancel_note}>Đã hủy</Tag> : <Tag color="green">Đã trả</Tag>) },
            { title: '', m: 'action', render: (_, r: any) => !r.cancelled_at && can('1605', 'P') && <Button danger onClick={() => setCancel(r)} data-testid={`tv-cancel-${r.pay_no}`}>Hủy phiếu</Button> },
          ]} />
        </div>
      )}</Swap>
      <Keep>{sel && <PaySheet row={sel} range={p} onClose={() => setSel(null)} onPaid={() => { setSel(null); q.refetch(); hq.refetch() }} />}</Keep>
      <Keep>{rateOf !== null && <EditWorker id={rateOf} onClose={() => setRateOf(null)} onSaved={() => { setRateOf(null); q.refetch() }} />}</Keep>
      <Keep>{cancel && (
        <Sheet title={`Hủy phiếu ${cancel.pay_no}?`} onClose={() => setCancel(null)} footer={<>
          <Button onClick={() => setCancel(null)}>Không</Button>
          <Button danger type="primary" disabled={!reason.trim()} loading={doCancel.isPending} onClick={() => doCancel.mutate()} data-testid="tv-cancel-ok">Hủy phiếu</Button>
        </>}>
          <p style={{ marginTop: 0 }}>{cancel.full_name} · {money(cancel.net)} đ. Các ngày công trong phiếu sẽ trở lại “chưa trả”.</p>
          <label className="tv-l">Lý do hủy<Input size="large" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="tv-cancel-reason" /></label>
        </Sheet>
      )}</Keep>
    </div>
  )
}

function PaySheet({ row, range, onClose, onPaid }: { row: any; range: { from: string; to: string }; onClose: () => void; onPaid: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [ded, setDed] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const q = useQuery({ queryKey: ['tv-pay-days', row.employee_id, range], queryFn: () => api.get<any[]>(`/seasonal/pay/${row.employee_id}` + qs(range)), staleTime: 0, gcTime: 0 })
  const days = (q.data ?? []).filter((d) => d.work_value > 0 || d.kg > 0 || d.note)
  const gross = (q.data ?? []).filter((d) => !d.pay_no).reduce((a, d) => a + d.amount, 0)
  const net = gross - (ded ?? 0)
  const pay = useMutation({
    mutationFn: () => api.post('/seasonal/payments', { employee_id: row.employee_id, ...range, expected: gross, deduction: ded ?? 0, note }),
    onSuccess: (r: any) => { message.success(`Đã trả ${money(r.net)} đ · phiếu ${r.pay_no}`); onPaid() },
    onError: (e: any) => { message.error(e.message); q.refetch() },
  })
  const canPay = can('1605', 'P') && gross > 0
  return (
    <Sheet title={`${row.full_name} · ${fdate(range.from).slice(0, 5)} – ${fdate(range.to).slice(0, 5)}`} onClose={onClose} footer={<>
      <Button onClick={onClose}>Đóng</Button>
      {canPay && <Button type="primary" loading={pay.isPending} disabled={net < 0 || q.isFetching} onClick={() => pay.mutate()} data-testid="tv-pay-ok">Trả {money(net)} đ</Button>}
    </>}>
      <Spin spinning={q.isLoading}>
        {days.map((d) => (
          <div key={d.work_date} className="tv-day">
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dayjs(d.work_date).day()]} {fdate(d.work_date).slice(0, 5)}</b>
              <div className="small muted">{[`${num(d.work_value)} công`, d.kg > 0 && `${num(d.kg)} kg`, d.ot_hours > 0 && `OT ${num(d.ot_hours)} giờ`, d.note].filter(Boolean).join(' · ')}</div>
            </div>
            <div style={{ textAlign: 'right' }}><b className="num">{money(d.amount)}</b>{d.pay_no && <div className="small" style={{ color: 'var(--ok)' }}>Đã trả {d.pay_no}</div>}</div>
          </div>
        ))}
        {q.data && days.length === 0 && <Empty description="Không có ngày công" />}
      </Spin>
      {canPay && <>
        <div className="tv-day" style={{ fontSize: 16 }}><b style={{ flex: 1 }}>Tiền công chưa trả</b><b data-testid="tv-gross">{money(gross)} đ</b></div>
        <label className="tv-l">Trừ tạm ứng / khoản khác<Money value={ded} onChange={setDed} testId="tv-deduct" /></label>
        <label className="tv-l">Ghi chú<Input size="large" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="tv-day sg" style={{ fontSize: 20, borderBottom: 0 }}><b style={{ flex: 1 }}>Thực trả</b><b style={{ color: net < 0 ? 'var(--bad)' : undefined }}>{money(net)} đ</b></div>
        {net < 0 && <div style={{ color: 'var(--bad)' }}>Khoản trừ lớn hơn tiền công.</div>}
      </>}
    </Sheet>
  )
}
