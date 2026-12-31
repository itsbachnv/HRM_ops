import { Alert, App, Button, DatePicker, Empty, Form, Input, Segmented, Select, Space, Table, Tag, TimePicker } from 'antd'
import { Modal } from '../../../components/Modal'
import { NumInput } from '../../../components/NumInput'
import { PlusOutlined } from '@ant-design/icons'
import { Popup, SideDrawer } from '../../../components/Popup'
import { SheetHead } from '../../../components/Sheet'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api, fileUrl, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { EmployeeSelect, FileInput, StatusTag } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { ADJ_STATUS, ATT_STATUS, fdate, fdatetime, num } from '../../../utils/format'
import { sg, SuggestInput } from '../../../components/Suggest'
import { Dock, Keep, Swap } from '../../../app/motion'

function AdjustForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const { me, scope } = useAuth()
  const mobile = useMobile()
  const [form] = Form.useForm()
  const stReq = Form.useWatch('status_req', form)
  const empSel = Form.useWatch('employee_id', form)
  const lb = useQuery({
    queryKey: ['leave-balance', empSel ?? 'me'],
    queryFn: () => api.get<any>('/attendance/leave-balance' + qs({ employee_id: empSel })),
    enabled: stReq === 'LEAVE' && (!!empSel || !!me?.employee_id),
  })
  const save = useMutation({
    mutationFn: (v: any) => api.post('/attendance/adjust', {
      employee_id: v.employee_id ?? me?.employee_id, work_date: v.work_date.format('YYYY-MM-DD'), status_req: v.status_req,
      check_in: v.check_in ? v.check_in.format('HH:mm') : '', check_out: v.check_out ? v.check_out.format('HH:mm') : '',
      ot_hours: v.ot_hours ?? 0, reason: v.reason, file_id: v.file_id ?? null,
    }),
    onSuccess: (r: any) => { message.success(`Đã gửi yêu cầu ${r.req_no}`); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  const body = (
    <Form form={form} layout="vertical" initialValues={{ status_req: 'PRESENT', work_date: dayjs().subtract(1, 'day') }} onFinish={(v) => save.mutate(v)}>
      {scope('1102') !== 'SELF' && (
        <Form.Item name="employee_id" label="Nhân viên (để trống = bản thân)"><EmployeeSelect feature="1102" /></Form.Item>
      )}
      <Form.Item name="work_date" label="Ngày cần điều chỉnh" rules={[{ required: true }]}>
        <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} inputReadOnly={mobile} disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
      </Form.Item>
      <Form.Item name="status_req" label="Trạng thái đề nghị" rules={[{ required: true }]}>
        <Select options={Object.entries(ATT_STATUS).map(([k, v]) => ({ value: k, label: v.t }))} />
      </Form.Item>
      {stReq === 'LEAVE' && lb.data && (
        <Alert style={{ marginBottom: 12 }} showIcon type={lb.data.remaining - lb.data.pending <= 0 ? 'warning' : 'info'} data-testid="adj-leave-balance"
          message={`Phép năm ${lb.data.year}: còn ${num(lb.data.remaining)} / ${num(lb.data.entitled)} ngày${lb.data.pending ? ` (đang chờ duyệt ${num(lb.data.pending)})` : ''}`}
          description={lb.data.remaining - lb.data.pending <= 0 ? 'Đã hết phép năm — ngày nghỉ này có thể bị tính nghỉ không lương.' : undefined} />
      )}
      <Space wrap>
        <Form.Item name="check_in" label="Giờ vào"><TimePicker format="HH:mm" needConfirm={false} inputReadOnly={mobile} /></Form.Item>
        <Form.Item name="check_out" label="Giờ ra"><TimePicker format="HH:mm" needConfirm={false} inputReadOnly={mobile} /></Form.Item>
        <Form.Item name="ot_hours" label="Giờ OT"><NumInput min={0} max={16} step={0.5} /></Form.Item>
      </Space>
      <Form.Item name="reason" label="Lý do" rules={[{ required: true, whitespace: true, message: 'Bắt buộc ghi lý do' }]}><SuggestInput textarea rows={3} source={sg.key('adj.reason')} data-testid="adj-reason" /></Form.Item>
      <Form.Item name="file_id" label="Ảnh / giấy tờ minh chứng"><FileInput accept="image/*,.pdf" /></Form.Item>
    </Form>
  )
  const footer = (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
      <Button onClick={onClose} style={mobile ? { flex: 1, height: 48 } : undefined}>Hủy</Button>
      <Button type="primary" loading={save.isPending} onClick={() => form.submit()} style={mobile ? { flex: 1, height: 48 } : undefined} data-testid="adj-submit">Gửi yêu cầu</Button>
    </div>
  )
  if (mobile)
    return (
      <Popup onMaskClick={onClose} className="m-sheet" bodyStyle={{ height: '90vh', display: 'flex', flexDirection: 'column' }}>
        <SheetHead title="Xin điều chỉnh công" onClose={onClose} />
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>{body}</div>
        <div style={{ padding: '10px 16px calc(10px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)' }}>{footer}</div>
      </Popup>
    )
  return <SideDrawer width={480} title="Xin điều chỉnh công" onClose={onClose} footer={footer} destroyOnClose>{body}</SideDrawer>
}

function AdjustList({ rows, loading, actions }: { rows: any[]; loading?: boolean; actions?: (r: any) => React.ReactNode }) {
  const mobile = useMobile()
  if (mobile)
    return (
      <div className="m-card">
        {rows.map((r) => (
          <div key={r.id} className="m-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between' }}>
              <b>{r.full_name}</b><StatusTag map={ADJ_STATUS} v={r.status} />
            </div>
            <div className="small">Ngày {fdate(r.work_date)}: {r.current_status ? ATT_STATUS[r.current_status]?.t : 'chưa có'} → <b>{ATT_STATUS[r.status_req]?.t}</b> {r.check_in && `(${r.check_in}–${r.check_out ?? ''})`} {r.ot_hours > 0 && `OT ${r.ot_hours}h`}</div>
            <div className="small muted">“{r.reason}” · {r.req_no}</div>
            {r.reject_reason && <div className="small" style={{ color: 'var(--bad)' }}>Từ chối: {r.reject_reason}</div>}
            {actions?.(r)}
          </div>
        ))}
        {rows.length === 0 && <Empty style={{ padding: 20 }} description="Không có yêu cầu" />}
      </div>
    )
  return (
    <Table rowKey="id" size="middle" loading={loading} dataSource={rows} scroll={{ x: 'max-content' }} columns={[
      { title: 'Số', dataIndex: 'req_no', width: 120, render: (v) => <span className="mono">{v}</span> },
      { title: 'Nhân viên', render: (_, r) => <div><b>{r.full_name}</b><div className="small muted">{r.emp_code} · {r.dept_name}</div></div> },
      { title: 'Ngày', dataIndex: 'work_date', width: 100, render: fdate },
      { title: 'Hiện tại → Đề nghị', render: (_, r) => <span>{r.current_status ? <Tag>{ATT_STATUS[r.current_status]?.t} {num(r.current_work_value)}</Tag> : <Tag>—</Tag>}→ <Tag color={ATT_STATUS[r.status_req]?.c}>{ATT_STATUS[r.status_req]?.t}</Tag>{r.check_in && <span className="small">{r.check_in}–{r.check_out}</span>} {r.ot_hours > 0 && <span className="small">OT {r.ot_hours}h</span>}</span> },
      { title: 'Lý do', dataIndex: 'reason', render: (v, r) => <span>{v} {r.file_id && <a href={fileUrl(r.file_id)} target="_blank" rel="noreferrer">📎</a>}</span> },
      { title: 'Người tạo', dataIndex: 'created_by_name', width: 110 },
      { title: 'Trạng thái', width: 160, render: (_, r) => <div><StatusTag map={ADJ_STATUS} v={r.status} />{r.decided_at && <div className="small muted">{r.approver} · {fdatetime(r.decided_at)}</div>}{r.reject_reason && <div className="small" style={{ color: 'var(--bad)' }}>{r.reject_reason}</div>}</div> },
      ...(actions ? [{ title: '', width: 180, render: (_: any, r: any) => actions(r) }] : []),
    ]} />
  )
}

/** 1102 Điều chỉnh công */
export function AdjustRequestPage() {
  const mobile = useMobile()
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['adjust', 'mine'], queryFn: () => api.get<any[]>('/attendance/adjust') })
  return (
    <div>
      <PageHeader code="1102" title="Điều chỉnh công" desc="Xin sửa công khi quên chấm, sai giờ… Người duyệt (1103) không được là người tạo."
        actions={can('1102', 'A') && !mobile && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)} data-testid="adj-add">Tạo yêu cầu</Button>} />
      <div className={mobile ? '' : 'card'}><AdjustList rows={q.data ?? []} loading={q.isFetching} /></div>
      {can('1102', 'A') && mobile && <Dock><button className="m-fab" aria-label="Tạo yêu cầu" onClick={() => setOpen(true)}><PlusOutlined /></button></Dock>}
      <Keep>{open && <AdjustForm onClose={() => setOpen(false)} onSaved={() => { setOpen(false); q.refetch() }} />}</Keep>
    </div>
  )
}

/** 1103 Duyệt điều chỉnh công */
export function AdjustApprovePage() {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [view, setView] = useState<'pending' | 'decided'>('pending')
  const [reject, setReject] = useState<any>(null)
  const [reason, setReason] = useState('')
  const q = useQuery({ queryKey: ['adjust', view], queryFn: () => api.get<any[]>('/attendance/adjust' + qs({ view })), placeholderData: keepPreviousData })
  const done = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['badges'] }) }
  const approve = useMutation({
    mutationFn: (id: number) => api.post(`/attendance/adjust/${id}/approve`),
    onSuccess: () => { message.success('Đã duyệt — công đã được cập nhật'); done() },
    onError: (e: any) => message.error(e.message),
  })
  const rej = useMutation({
    mutationFn: () => api.post(`/attendance/adjust/${reject.id}/reject`, { reason }),
    onSuccess: () => { message.success('Đã từ chối'); setReject(null); setReason(''); done() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <div>
      <PageHeader code="1103" title="Duyệt điều chỉnh công" desc="Yêu cầu trong phạm vi của bạn. Không hiện yêu cầu do chính bạn tạo." actions={
        <Segmented value={view} onChange={(v) => setView(v as any)} options={[{ value: 'pending', label: 'Chờ duyệt' }, { value: 'decided', label: 'Đã xử lý' }]} />
      } />
      <Swap k={view} i={['pending', 'decided'].indexOf(view)} busy={q.isPlaceholderData}><div className="card">
        <AdjustList rows={q.data ?? []} loading={q.isFetching} actions={view === 'pending' ? (r) => (
          <Space>
            <Button type="primary" size="small" onClick={() => approve.mutate(r.id)} loading={approve.isPending} data-testid={`approve-${r.req_no}`}>Duyệt</Button>
            <Button danger size="small" onClick={() => setReject(r)}>Từ chối</Button>
          </Space>
        ) : undefined} />
      </div></Swap>
      <Modal open={!!reject} title={`Từ chối ${reject?.req_no ?? ''}`} onCancel={() => setReject(null)} onOk={() => rej.mutate()} okButtonProps={{ danger: true, disabled: !reason.trim(), loading: rej.isPending }} okText="Từ chối">
        <SuggestInput textarea rows={3} source={sg.key('adj.reject')} value={reason} onChange={setReason} placeholder="Lý do từ chối (bắt buộc)" data-testid="adj-reject-reason" />
      </Modal>
    </div>
  )
}
