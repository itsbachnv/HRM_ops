import { App, Button, Checkbox, DatePicker, Empty, Input, Select, Space, Table, Tag } from 'antd'
import { Modal } from '../../../components/Modal'
import { DataTable } from '../../../components/DataTable'
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { StatusTag } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { DIRECTION, fdate, fdatetime, iso, money, num, TRIP_STATUS, UNIT } from '../../../utils/format'
import { TripForm } from './TripForm'
import { sg, SuggestInput } from '../../../components/Suggest'
import { Dock, Keep } from '../../../app/motion'

/** 1401 Chuyến bốc xếp */
export function TripsPage() {
  const { can } = useAuth()
  const mobile = useMobile()
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().startOf('month'), dayjs()])
  const [status, setStatus] = useState<string>('')
  const [kw, setKw] = useState('')
  const [sp, setSp] = useSearchParams()
  const link = Number(sp.get('id')) || null // mở từ thẻ trong tin nhắn
  const [open, setOpenState] = useState<{ id: number | null } | null>(link ? { id: link } : null)
  const setOpen = (v: { id: number | null } | null) => { setOpenState(v); if (!v && link) setSp({}, { replace: true }) }
  const q = useQuery({ queryKey: ['trips', iso(range[0]), iso(range[1]), status, kw], queryFn: () => api.get<any[]>('/loading/trips' + qs({ from: iso(range[0]), to: iso(range[1]), status, q: kw })) })
  const rows = q.data ?? []
  const total = rows.filter((r) => r.status !== 'CANCEL').reduce((s, r) => s + r.amount, 0)
  const filters = (
    <Space wrap style={{ marginBottom: mobile ? 10 : 0 }}>
      <DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as any)} format="DD/MM/YYYY" allowClear={false} inputReadOnly={mobile} />
      <Select allowClear placeholder="Trạng thái" value={status || undefined} onChange={(v) => setStatus(v ?? '')} style={{ width: 150 }} options={Object.entries(TRIP_STATUS).map(([k, v]) => ({ value: k, label: v.t }))} />
      <Input.Search allowClear placeholder="Số chuyến / biển số" onSearch={setKw} style={{ width: 200 }} />
    </Space>
  )
  return (
    <div>
      <PageHeader code="1401" title="Chuyến bốc xếp" desc="Ghi nhận chuyến hàng, đơn giá tự tra theo bảng giá 1402, tiền chia cho đội." actions={can('1401', 'A') && !mobile && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen({ id: null })} data-testid="trip-add">Thêm chuyến</Button>} />
      {mobile ? (
        <>
          {filters}
          <div className="small muted" style={{ margin: '0 4px 6px' }}>{rows.length} chuyến · {money(total)} đ</div>
          <div className="m-card">
            {rows.map((r) => (
              <button key={r.id} className="m-row" onClick={() => setOpen({ id: r.id })}>
                <div className="mid">
                  <div className="tt">{r.vehicle_plate || r.trip_no} · {r.cargo_name}</div>
                  <div className="st">{fdate(r.trip_date)} · {r.direction === 'IN' ? 'Nhập' : 'Xuất'} {num(r.quantity)} {UNIT[r.unit]?.toLowerCase()} · {r.worker_count} người</div>
                </div>
                <div className="rt"><b>{money(r.amount)}</b><div><StatusTag map={TRIP_STATUS} v={r.status} /></div></div>
              </button>
            ))}
          </div>
          {rows.length === 0 && <Empty description="Chưa có chuyến" />}
          {can('1401', 'A') && <Dock><button className="m-fab" aria-label="Thêm chuyến" onClick={() => setOpen({ id: null })}><PlusOutlined /></button></Dock>}
        </>
      ) : (
        <div className="card">
          <div className="filters">{filters}<span style={{ marginLeft: 'auto' }}>Tổng: <b>{money(total)} đ</b></span></div>
          <Table rowKey="id" size="middle" loading={q.isFetching} dataSource={rows} scroll={{ x: 'max-content' }}
            onRow={(r) => ({ onClick: () => setOpen({ id: r.id }), style: { cursor: 'pointer' } })}
            columns={[
              { title: 'Số', dataIndex: 'trip_no', render: (v) => <span className="mono">{v}</span> },
              { title: 'Ngày', dataIndex: 'trip_date', render: fdate },
              { title: 'Chiều', dataIndex: 'direction', render: (v) => <Tag color={v === 'IN' ? 'blue' : 'purple'}>{v === 'IN' ? 'Nhập' : 'Xuất'}</Tag> },
              { title: 'Xe', dataIndex: 'vehicle_plate' },
              { title: 'Hàng', dataIndex: 'cargo_name' },
              { title: 'KL', align: 'right', render: (_, r) => `${num(r.quantity)} ${UNIT[r.unit]?.toLowerCase()}` },
              { title: 'Đơn giá', dataIndex: 'unit_price', align: 'right', render: (v, r) => <span>{money(v)}{r.price_overridden && <Tag color="orange" style={{ marginLeft: 4 }}>ghi đè</Tag>}</span> },
              { title: 'Thành tiền', dataIndex: 'amount', align: 'right', render: (v) => <b>{money(v)}</b> },
              { title: 'Đội', dataIndex: 'worker_count', align: 'right' },
              { title: 'Trả', dataIndex: 'pay_method', render: (v) => (v === 'CASH' ? 'Tiền mặt' : 'Vào lương') },
              { title: 'Phiếu cân', dataIndex: 'ticket_no' },
              { title: 'Trạng thái', dataIndex: 'status', render: (v) => <StatusTag map={TRIP_STATUS} v={v} /> },
            ]} />
        </div>
      )}
      <Keep>{open && <TripForm id={open.id} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); q.refetch() }} />}</Keep>
    </div>
  )
}

/** 1403 Tổng hợp tiền bốc xếp */
export function LoadingSummaryPage() {
  const { can } = useAuth()
  const { message } = App.useApp()
  const [period, setPeriod] = useState(dayjs().startOf('month'))
  const per = period.format('YYYY-MM')
  const q = useQuery({ queryKey: ['ld-summary', per], queryFn: () => api.get<any>('/loading/summary' + qs({ period: per })) })
  const rows = q.data?.rows ?? []
  const sum = (k: string) => rows.reduce((s: number, r: any) => s + r[k], 0)
  return (
    <div>
      <PageHeader code="1403" title="Tổng hợp tiền bốc xếp" desc="Theo người, chỉ tính chuyến đã xác nhận / đã trả." actions={<>
        <DatePicker picker="month" value={period} onChange={(d) => d && setPeriod(d)} format="MM/YYYY" allowClear={false} />
        {can('1403', 'X') && <Button icon={<DownloadOutlined />} onClick={() => download('/loading/summary' + qs({ period: per, format: 'xlsx' })).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
      </>} />
      <div className="grid-stats" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="l">Tổng tiền</div><div className="v">{money(sum('total'))}</div></div>
        <div className="stat"><div className="l">Đã trả</div><div className="v" style={{ color: 'var(--ok)' }}>{money(sum('paid'))}</div></div>
        <div className="stat"><div className="l">Chưa trả</div><div className="v" style={{ color: 'var(--warn)' }}>{money(sum('unpaid'))}</div></div>
      </div>
      <div className="card">
        <DataTable rowKey="employee_id" size="middle" loading={q.isFetching} dataSource={rows} pagination={false} columns={[
          { m: 'sub', title: 'Mã', dataIndex: 'emp_code', width: 90 },
          { m: 'title', title: 'Họ tên', dataIndex: 'full_name' },
          { title: 'Số chuyến', dataIndex: 'trips', align: 'right' },
          { title: 'Khối lượng', dataIndex: 'quantity', align: 'right', render: (v) => num(v) },
          { m: 'right', title: 'Tổng tiền', dataIndex: 'total', align: 'right', render: (v) => <b>{money(v)}</b> },
          { title: 'Đã trả', dataIndex: 'paid', align: 'right', render: money },
          { title: 'Chưa trả', dataIndex: 'unpaid', align: 'right', render: (v) => <span style={{ color: v > 0 ? 'var(--warn)' : undefined }}>{money(v)}</span> },
        ]} />
      </div>
    </div>
  )
}

/** 1404 Chi trả tiền mặt bốc xếp */
export function LoadingPayPage() {
  const { message } = App.useApp()
  const { can, moduleOn } = useAuth()
  // Lương tắt thì dòng “vào lương” không còn đường nào khác để trả → cho chi tiền mặt
  const payable = (l: any) => l.pay_method === 'CASH' || !moduleOn('16')
  const [pm, setPm] = useState('CASH')
  const [sel, setSel] = useState<number[]>([])
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState<{ emp: number; name: string; ids: number[]; total: number } | null>(null)
  const uq = useQuery({ queryKey: ['ld-unpaid', pm], queryFn: () => api.get<any[]>('/loading/unpaid' + qs({ pay_method: pm })) })
  const pq = useQuery({ queryKey: ['ld-payments'], queryFn: () => api.get<any[]>('/loading/payments') })
  const groups = useMemo(() => {
    const m = new Map<number, { employee_id: number; emp_code: string; full_name: string; lines: any[] }>()
    ;(uq.data ?? []).forEach((l) => {
      if (!m.has(l.employee_id)) m.set(l.employee_id, { employee_id: l.employee_id, emp_code: l.emp_code, full_name: l.full_name, lines: [] })
      m.get(l.employee_id)!.lines.push(l)
    })
    return [...m.values()]
  }, [uq.data])
  const pay = useMutation({
    mutationFn: () => api.post('/loading/payments', { employee_id: confirm!.emp, worker_line_ids: confirm!.ids, note }),
    onSuccess: (r: any) => { message.success(`Đã lập phiếu chi ${r.pay_no}: ${money(r.total)} đ`); setConfirm(null); setSel([]); setNote(''); uq.refetch(); pq.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <div>
      <PageHeader code="1404" title="Chi trả bốc xếp" desc="Chọn các dòng chưa trả của một người → lập phiếu chi. Dòng “vào lương” sẽ được đánh dấu khi khóa bảng lương (1603)." actions={
        <Select value={pm} onChange={(v) => { setPm(v); setSel([]) }} style={{ width: 200 }} options={[{ value: 'CASH', label: 'Trả tiền mặt' }, { value: 'PAYROLL', label: moduleOn('16') ? 'Vào lương (chỉ xem)' : 'Vào lương' }, { value: '', label: 'Tất cả' }]} />
      } />
      {groups.length === 0 && !uq.isLoading && <Empty description="Không còn dòng chưa trả" />}
      {groups.map((g) => {
        const ids = g.lines.map((l) => l.id)
        const chosen = ids.filter((i) => sel.includes(i))
        const total = g.lines.filter((l) => chosen.includes(l.id)).reduce((s, l) => s + l.amount, 0)
        const all = g.lines.reduce((s, l) => s + l.amount, 0)
        return (
          <div key={g.employee_id} className="card" style={{ marginBottom: 12 }}>
            <div className="filters" style={{ justifyContent: 'space-between' }}>
              <Checkbox checked={chosen.length === ids.length} indeterminate={chosen.length > 0 && chosen.length < ids.length}
                onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...ids])] : sel.filter((i) => !ids.includes(i)))}>
                <b>{g.full_name}</b> <span className="muted">{g.emp_code} · {g.lines.length} dòng · {money(all)} đ</span>
              </Checkbox>
              {can('1404', 'A') && (
                <Button type="primary" disabled={!chosen.length || g.lines.some((l) => chosen.includes(l.id) && !payable(l))} data-testid={`pay-${g.emp_code}`}
                  onClick={() => setConfirm({ emp: g.employee_id, name: g.full_name, ids: chosen, total })}>Chi {chosen.length ? money(total) + ' đ' : ''}</Button>
              )}
            </div>
            <DataTable size="small" rowKey="id" pagination={false} dataSource={g.lines}
              rowSelection={{ selectedRowKeys: chosen, onChange: (keys) => setSel([...sel.filter((i) => !ids.includes(i)), ...(keys as number[])]), getCheckboxProps: (l: any) => ({ disabled: !payable(l) }) }}
              columns={[
                { m: 'sub', title: 'Chuyến', dataIndex: 'trip_no', render: (v) => <span className="mono">{v}</span> },
                { m: 'sub', title: 'Ngày', dataIndex: 'trip_date', render: fdate },
                { m: 'sub', title: 'Chiều', dataIndex: 'direction', render: (v) => DIRECTION[v] },
                { m: 'title', title: 'Hàng', dataIndex: 'cargo_name' },
                { m: 'tag', title: 'Hình thức', dataIndex: 'pay_method', render: (v) => (v === 'CASH' ? 'Tiền mặt' : <Tag>Vào lương</Tag>) },
                { m: 'right', title: 'Số tiền', dataIndex: 'amount', align: 'right', render: money },
              ]} />
          </div>
        )
      })}
      <h3>Phiếu chi gần đây</h3>
      <div className="card">
        <DataTable rowKey="id" size="small" dataSource={pq.data ?? []} pagination={{ pageSize: 10 }} columns={[
          { m: 'sub', title: 'Số phiếu', dataIndex: 'pay_no', render: (v) => <span className="mono">{v}</span> },
          { m: 'title', title: 'Người nhận', render: (_, r: any) => `${r.emp_code} · ${r.full_name}` },
          { title: 'Số dòng', dataIndex: 'lines', align: 'right' },
          { m: 'right', title: 'Tổng', dataIndex: 'total', align: 'right', render: (v) => <b>{money(v)}</b> },
          { m: 'sub', title: 'Thời gian', dataIndex: 'paid_at', render: fdatetime },
          { title: 'Người chi', dataIndex: 'paid_by' },
          { m: 'wide', title: 'Ghi chú', dataIndex: 'note' },
        ]} />
      </div>
      <Modal open={!!confirm} title="Xác nhận chi tiền" onCancel={() => setConfirm(null)} onOk={() => pay.mutate()} okText="Lập phiếu chi" okButtonProps={{ loading: pay.isPending, 'data-testid': 'pay-ok' } as any}>
        <p>Chi cho <b>{confirm?.name}</b>: <b className="sg" style={{ fontSize: 20 }}>{money(confirm?.total)} đ</b> ({confirm?.ids.length} dòng).</p>
        <SuggestInput source={sg.key('pay.note')} placeholder="Ghi chú (tùy chọn)" value={note} onChange={setNote} />
      </Modal>
    </div>
  )
}
