import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, message, Segmented, Select, Space, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { NumInput } from '../../components/NumInput'
import { DataTable } from '../../components/DataTable'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { PageHeader } from '../../components/PageHeader'
import { Swap } from '../../app/motion'

type Customer = { id: number; name: string; phone: string; email: string; address: string; industry: string; owner_name: string }
type Opportunity = {
  id: number; customer_id: number; customer_name: string; title: string; stage: string; probability: number
  expected_value: number; expected_close_date: string; owner_name: string; notes: string; lost_reason: string
  priority_score: number; priority_reasons: string[]
}
type Activity = {
  id: number; opportunity_id: number; opportunity_title: string; customer_name: string; activity_type: string
  subject: string; due_at: string; note: string; assignee_name: string; done: boolean
}

const STAGES: Record<string, { title: string; color: string }> = {
  NEW: { title: 'Mới', color: 'blue' },
  QUALIFIED: { title: 'Đủ điều kiện', color: 'cyan' },
  PROPOSAL: { title: 'Đã báo giá', color: 'purple' },
  WON: { title: 'Thành công', color: 'green' },
  LOST: { title: 'Thất bại', color: 'red' },
}

export function CustomersPage() {
  const [open, setOpen] = useState(false)
  const [form] = Form.useForm()
  const qc = useQueryClient()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['crm-customers'], queryFn: () => api.get<Customer[]>('/crm/customers') })
  const create = useMutation({
    mutationFn: (values: Record<string, string>) => api.post('/crm/customers', values),
    onSuccess: () => { message.success('Đã thêm khách hàng'); setOpen(false); form.resetFields(); qc.invalidateQueries({ queryKey: ['crm-customers'] }) },
    onError: (e: Error) => message.error(e.message),
  })
  return (
    <div>
      <PageHeader code="1801" title="Khách hàng" desc="Danh bạ khách hàng dùng chung cho cơ hội bán hàng." actions={
        can('1801', 'A') && <Button type="primary" onClick={() => setOpen(true)}>Thêm khách hàng</Button>
      } />
      <div className="card pad">
        <DataTable rowKey="id" loading={q.isLoading} dataSource={q.data ?? []} pagination={{ pageSize: 10 }} scroll={{ x: 800 }} columns={[
          { m: 'title', title: 'Khách hàng', dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name) },
          { m: 'sub', title: 'Ngành', dataIndex: 'industry' },
          { title: 'Điện thoại', dataIndex: 'phone' },
          { m: 'wide', title: 'Email', dataIndex: 'email' },
          { m: 'wide', title: 'Địa chỉ', dataIndex: 'address' },
          { title: 'Phụ trách', dataIndex: 'owner_name' },
        ]} />
      </div>
      <Modal title="Thêm khách hàng" open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending} destroyOnClose>
        <Form form={form} layout="vertical" onFinish={(v) => create.mutate(v)}>
          <Form.Item name="name" label="Tên khách hàng / doanh nghiệp" rules={[{ required: true }]}><Input maxLength={200} /></Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="phone" label="Điện thoại"><Input /></Form.Item>
            <Form.Item name="email" label="Email" rules={[{ type: 'email' }]}><Input /></Form.Item>
          </Space>
          <Form.Item name="industry" label="Ngành hàng"><Input /></Form.Item>
          <Form.Item name="address" label="Địa chỉ"><Input /></Form.Item>
          <Form.Item name="notes" label="Ghi chú"><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

export function SalesPipelinePage() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const [form] = Form.useForm()
  const [activityForm] = Form.useForm()
  const [opOpen, setOpOpen] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
  const mobile = useMobile()
  const [mStage, setMStage] = useState('NEW')
  const [viewMode, setViewMode] = useState<'BOARD' | 'TABLE'>('BOARD')
  const [lostReason, setLostReason] = useState('')
  const [lostTarget, setLostTarget] = useState<number | null>(null)
  const customers = useQuery({ queryKey: ['crm-customers'], queryFn: () => api.get<Customer[]>('/crm/customers') })
  const opps = useQuery({ queryKey: ['crm-opportunities'], queryFn: () => api.get<Opportunity[]>('/crm/opportunities') })
  const activities = useQuery({ queryKey: ['crm-activities'], queryFn: () => api.get<Activity[]>('/crm/activities') })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['crm-opportunities'] })
    qc.invalidateQueries({ queryKey: ['crm-activities'] })
    qc.invalidateQueries({ queryKey: ['badges'] })
  }
  const createOpp = useMutation({
    mutationFn: (values: Record<string, unknown>) => api.post('/crm/opportunities', values),
    onSuccess: () => { message.success('Đã tạo cơ hội'); setOpOpen(false); form.resetFields(); qc.invalidateQueries({ queryKey: ['crm-opportunities'] }) },
    onError: (e: Error) => message.error(e.message),
  })
  const stageMutation = useMutation({
    mutationFn: ({ id, stage, reason }: { id: number; stage: string; reason?: string }) => api.patch(`/crm/opportunities/${id}/stage`, { stage, lost_reason: reason }),
    onSuccess: () => { message.success('Đã cập nhật giai đoạn'); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const createActivity = useMutation({
    mutationFn: (values: Record<string, unknown>) => api.post('/crm/activities', values),
    onSuccess: () => { message.success('Đã lên lịch theo dõi'); setActivityOpen(false); activityForm.resetFields(); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const completeActivity = useMutation({
    mutationFn: (id: number) => api.post(`/crm/activities/${id}/complete`, {}),
    onSuccess: refresh,
    onError: (e: Error) => message.error(e.message),
  })
  const moveOpportunity = (item: Opportunity, stage: string) => {
    if (stage === item.stage) return
    if (stage === 'LOST') {
      setLostTarget(item.id)
      setLostReason('')
      return
    }
    stageMutation.mutate({ id: item.id, stage })
  }
  const activeOpportunities = (opps.data ?? []).filter((o) => !['WON', 'LOST'].includes(o.stage))
  const weightedForecast = activeOpportunities.reduce((sum, o) => sum + Number(o.expected_value || 0) * Number(o.probability || 0) / 100, 0)

  return (
    <div>
      <PageHeader code="1802" title="Cơ hội & chăm sóc khách hàng" desc="Theo dõi pipeline bán hàng, dự báo doanh thu và lịch follow-up." actions={
        <>
          {can('1802', 'A') && <Button onClick={() => setActivityOpen(true)}>Lên lịch chăm sóc</Button>}
          {can('1802', 'A') && <Button type="primary" onClick={() => setOpOpen(true)}>Tạo cơ hội</Button>}
        </>
      } />
      <div className="grid-stats" style={{ marginBottom: 16 }}>
        <div className="stat"><div className="l">Pipeline đang mở</div><div className="v">{activeOpportunities.length}</div><div className="small muted">Cơ hội chưa thắng/thua</div></div>
        <div className="stat"><div className="l">Dự báo có trọng số</div><div className="v">{weightedForecast.toLocaleString('vi-VN')} đ</div><div className="small muted">Giá trị × xác suất</div></div>
        {Object.entries(STAGES).map(([key, stage]) => {
          const data = (opps.data ?? []).filter((o) => o.stage === key)
          const value = data.reduce((n, o) => n + Number(o.expected_value || 0), 0)
          return <div className="stat" key={key}><div className="l">{stage.title}</div><div className="v">{data.length}</div><div className="small muted">Giá trị dự kiến: {value.toLocaleString('vi-VN')} đ</div></div>
        })}
      </div>
      <div className="card pad" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>Pipeline bán hàng</h3>
            <span className="small muted">Điểm ưu tiên là gợi ý theo xác suất, hạn chốt và lịch follow-up; không phải dự đoán AI.</span>
          </div>
          <Segmented value={viewMode} onChange={(v) => setViewMode(v as 'BOARD' | 'TABLE')} options={[{ value: 'BOARD', label: 'Kanban' }, { value: 'TABLE', label: 'Bảng' }]} />
        </div>
        {viewMode === 'BOARD' && mobile && (
          <div className="chips">
            {Object.entries(STAGES).map(([k, s]) => <button key={k} className={'chip' + (mStage === k ? ' on' : '')} onClick={() => setMStage(k)}>{s.title} {(opps.data ?? []).filter((o) => o.stage === k).length}</button>)}
          </div>
        )}
        <Swap k={viewMode + (mobile ? mStage : '')} i={(viewMode === 'BOARD' ? 0 : 100) + (mobile ? Object.keys(STAGES).indexOf(mStage) : 0)}>{viewMode === 'BOARD' ? (
          <div style={{ display: 'grid', gridTemplateColumns: mobile ? 'minmax(0, 1fr)' : 'repeat(5, minmax(220px, 1fr))', gap: 10, overflowX: mobile ? undefined : 'auto', paddingBottom: 8 }}>
            {Object.entries(STAGES).filter(([k]) => !mobile || k === mStage).map(([stageKey, stage]) => {
              const items = (opps.data ?? []).filter((o) => o.stage === stageKey)
              return <section key={stageKey} onDragOver={(e) => e.preventDefault()} onDrop={(e) => {
                e.preventDefault()
                const id = Number(e.dataTransfer.getData('text/plain'))
                const item = (opps.data ?? []).find((o) => o.id === id)
                if (item) moveOpportunity(item, stageKey)
              }} style={{ minHeight: 200, background: 'var(--panel)', borderRadius: 10, padding: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <b>{stage.title}</b><Tag color={stage.color}>{items.length}</Tag>
                </div>
                <div style={{ display: 'grid', gap: 8 }}>
                  {items.map((o) => (
                    <article key={o.id} draggable={!mobile && can('1802', 'E')} onDragStart={(e) => e.dataTransfer.setData('text/plain', String(o.id))}
                      style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 8, padding: 10, cursor: can('1802', 'E') ? 'grab' : 'default' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                        <b>{o.title}</b><Tag color={o.priority_score >= 75 ? 'red' : o.priority_score >= 50 ? 'orange' : 'green'} title={o.priority_reasons.join(' · ')}>{o.priority_score}</Tag>
                      </div>
                      <div className="small muted" style={{ marginTop: 4 }}>{o.customer_name}</div>
                      <div style={{ marginTop: 8 }}>{Number(o.expected_value).toLocaleString('vi-VN')} đ · {o.probability}%</div>
                      <div className="small muted" style={{ marginTop: 4 }}>{o.expected_close_date ? `Dự kiến ${o.expected_close_date}` : 'Chưa có ngày chốt'}</div>
                      {!!o.priority_reasons.length && <div className="small" style={{ color: 'var(--warn)', marginTop: 5 }}>{o.priority_reasons.join(' · ')}</div>}
                      {mobile && can('1802', 'E') && <Select value={o.stage} style={{ width: '100%', marginTop: 8 }} onChange={(s) => moveOpportunity(o, s)} aria-label="Chuyển giai đoạn"
                        options={Object.entries(STAGES).map(([value, x]) => ({ value, label: x.title }))} />}
                    </article>
                  ))}
                  {items.length === 0 && <div className="small muted" style={{ padding: '12px 4px' }}>{mobile ? 'Chưa có cơ hội ở giai đoạn này' : 'Thả cơ hội vào đây'}</div>}
                </div>
              </section>
            })}
          </div>
        ) : <DataTable rowKey="id" loading={opps.isLoading} dataSource={opps.data ?? []} pagination={{ pageSize: 8 }} scroll={{ x: 1050 }} columns={[
          { m: 'title', title: 'Cơ hội', dataIndex: 'title', fixed: 'left', width: 200 },
          { m: 'sub', title: 'Khách hàng', dataIndex: 'customer_name' },
          { m: 'wide', title: 'Giai đoạn', dataIndex: 'stage', render: (v: string, row: Opportunity) => can('1802', 'E') ? (
            <Select value={v} style={{ minWidth: 145 }} onChange={(stage) => {
              moveOpportunity(row, stage)
            }} options={Object.entries(STAGES).map(([value, x]) => ({ value, label: x.title }))} />
          ) : <Tag color={STAGES[v]?.color}>{STAGES[v]?.title ?? v}</Tag> },
          { m: 'tag', title: 'Ưu tiên', dataIndex: 'priority_score', render: (score: number, row: Opportunity) => <Tag color={score >= 75 ? 'red' : score >= 50 ? 'orange' : 'green'} title={row.priority_reasons.join(' · ')}>{score}</Tag> },
          { title: 'Xác suất', dataIndex: 'probability', render: (v: number) => `${v}%` },
          { m: 'right', title: 'Giá trị', dataIndex: 'expected_value', align: 'right', render: (v: number) => `${Number(v).toLocaleString('vi-VN')} đ` },
          { title: 'Ngày dự kiến', dataIndex: 'expected_close_date' },
          { title: 'Phụ trách', dataIndex: 'owner_name' },
        ]} />}</Swap>
      </div>
      <div className="card pad">
        <h3 style={{ marginTop: 0 }}>Lịch chăm sóc tiếp theo</h3>
        <DataTable rowKey="id" loading={activities.isLoading} dataSource={activities.data ?? []} pagination={{ pageSize: 6 }} scroll={{ x: 800 }} columns={[
          { m: 'sub', title: 'Hạn', dataIndex: 'due_at' },
          { m: 'sub', title: 'Loại', dataIndex: 'activity_type', render: (v: string) => ({ CALL: 'Gọi điện', MEETING: 'Cuộc họp', EMAIL: 'Email', TASK: 'Việc cần làm' }[v] ?? v) },
          { m: 'title', title: 'Nội dung', dataIndex: 'subject' },
          { title: 'Khách hàng', dataIndex: 'customer_name' },
          { title: 'Cơ hội', dataIndex: 'opportunity_title' },
          { title: 'Phụ trách', dataIndex: 'assignee_name' },
          { m: 'action', title: 'Trạng thái', dataIndex: 'done', render: (done: boolean, row: Activity) => done ? <Tag color="green">Hoàn tất</Tag> : can('1802', 'E') && <Button size="small" onClick={() => completeActivity.mutate(row.id)}>Hoàn tất</Button> },
        ]} />
      </div>
      <Modal title="Tạo cơ hội bán hàng" open={opOpen} onCancel={() => setOpOpen(false)} onOk={() => form.submit()} confirmLoading={createOpp.isPending} destroyOnClose>
        <Form form={form} layout="vertical" initialValues={{ stage: 'NEW', probability: 10, expected_value: 0 }} onFinish={(v) => createOpp.mutate(v)}>
          <Form.Item name="customer_id" label="Khách hàng" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={(customers.data ?? []).map((c) => ({ value: c.id, label: c.name }))} /></Form.Item>
          <Form.Item name="title" label="Tên cơ hội" rules={[{ required: true }]}><Input maxLength={200} /></Form.Item>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="stage" label="Giai đoạn"><Select options={Object.entries(STAGES).filter(([k]) => k !== 'LOST').map(([value, x]) => ({ value, label: x.title }))} /></Form.Item>
            <Form.Item name="probability" label="Xác suất (%)"><NumInput min={0} max={100} style={{ width: '100%' }} /></Form.Item>
          </Space>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="expected_value" label="Giá trị dự kiến"><NumInput money min={0} style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="expected_close_date" label="Ngày dự kiến chốt"><Input type="date" /></Form.Item>
          </Space>
          <Form.Item name="notes" label="Ghi chú"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
      <Modal title="Lên lịch chăm sóc" open={activityOpen} onCancel={() => setActivityOpen(false)} onOk={() => activityForm.submit()} confirmLoading={createActivity.isPending} destroyOnClose>
        <Form form={activityForm} layout="vertical" onFinish={(v) => createActivity.mutate(v)}>
          <Form.Item name="opportunity_id" label="Cơ hội" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={(opps.data ?? []).filter((o) => !['WON', 'LOST'].includes(o.stage)).map((o) => ({ value: o.id, label: `${o.customer_name} — ${o.title}` }))} /></Form.Item>
          <Form.Item name="activity_type" label="Loại" initialValue="CALL"><Select options={[['CALL','Gọi điện'],['MEETING','Cuộc họp'],['EMAIL','Email'],['TASK','Việc cần làm']].map(([value,label]) => ({ value, label }))} /></Form.Item>
          <Form.Item name="subject" label="Nội dung theo dõi" rules={[{ required: true }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="due_at" label="Ngày giờ hẹn" rules={[{ required: true }]}><Input type="datetime-local" /></Form.Item>
          <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
      <Modal title="Đánh dấu cơ hội thất bại" open={lostTarget !== null} onCancel={() => setLostTarget(null)} onOk={() => {
        if (!lostReason.trim()) { message.error('Cần ghi lý do thất bại'); return }
        stageMutation.mutate({ id: lostTarget!, stage: 'LOST', reason: lostReason })
        setLostTarget(null)
      }}>
        <Input.TextArea value={lostReason} onChange={(e) => setLostReason(e.target.value)} placeholder="Lý do thất bại" rows={3} />
      </Modal>
    </div>
  )
}
