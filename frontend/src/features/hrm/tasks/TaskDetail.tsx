import { App, Button, Checkbox, DatePicker, Empty, Form, Input, List, Popconfirm, Progress, Select, Space, Spin, Tag } from 'antd'
import { Popup, SideDrawer } from '../../../components/Popup'
import { SheetHead } from '../../../components/Sheet'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useState } from 'react'
import { api, fileUrl } from '../../../api/client'
import { useMobile } from '../../../app/useMobile'
import { EmployeeSelect, FileInput, StatusTag } from '../../../components/common'
import { fdate, fdatetime, PRIORITY, TASK_STATUS } from '../../../utils/format'
import { useAuth } from '../../../app/auth'
import { sg, SuggestInput } from '../../../components/Suggest'

export const PRIORITY_OPTS = [1, 2, 3, 4].map((v) => ({ value: v, label: PRIORITY[v].t }))

/** heading: tiêu đề riêng khi mở từ tin nhắn; khi đó form chiếm kín màn hình điện thoại như các màn khác của phần chat. */
export function TaskForm({ id, init, heading, onClose, onSaved }: { id: number | null; heading?: string; init?: { title: string; description: string }; onClose: () => void; onSaved: (created?: { id: number; task_no: string }) => void }) {
  const { message } = App.useApp()
  const mobile = useMobile()
  const [form] = Form.useForm()
  const q = useQuery({ queryKey: ['task', id], queryFn: () => api.get(`/tasks/${id}`), enabled: !!id, gcTime: 0 })
  useEffect(() => {
    if (!id) form.setFieldsValue({ ...init, priority: 2, dates: [dayjs(), dayjs().add(1, 'day')] })
    else if (q.data) form.setFieldsValue({ ...q.data, dates: [dayjs(q.data.start_date), dayjs(q.data.due_date)], assignee_ids: q.data.assignees.map((a: any) => a.employee_id) })
  }, [q.data, id])
  const save = useMutation({
    mutationFn: (v: any) => {
      const body = { title: v.title, description: v.description ?? '', priority: v.priority, start_date: v.dates[0].format('YYYY-MM-DD'), due_date: v.dates[1].format('YYYY-MM-DD'), assignee_ids: v.assignee_ids ?? [] }
      return id ? api.put(`/tasks/${id}`, body) : api.post('/tasks', body)
    },
    onSuccess: (r: any) => { message.success(id ? 'Đã lưu' : `Đã giao việc ${r.task_no}`); onSaved(id ? undefined : r) },
    onError: (e: any) => message.error(e.message),
  })
  const body = (
    <Form form={form} layout="vertical" onFinish={(v) => save.mutate(v)}>
      <Form.Item name="title" label="Tiêu đề" rules={[{ required: true, message: 'Nhập tiêu đề' }]}><SuggestInput source={sg.key('task.title')} data-testid="task-title" /></Form.Item>
      <Form.Item name="description" label="Mô tả"><SuggestInput textarea rows={3} source={sg.key('task.description')} data-testid="task-desc" /></Form.Item>
      <Form.Item name="assignee_ids" label="Người thực hiện" rules={[{ required: true, message: 'Chọn ít nhất 1 người' }]}>
        <EmployeeSelect feature="1302" multiple testId="task-assignees" />
      </Form.Item>
      <Space wrap>
        <Form.Item name="dates" label="Bắt đầu – Hạn" rules={[{ required: true }]}><DatePicker.RangePicker format="DD/MM/YYYY" inputReadOnly={mobile} /></Form.Item>
        <Form.Item name="priority" label="Ưu tiên"><Select options={PRIORITY_OPTS} style={{ width: 150 }} /></Form.Item>
      </Space>
    </Form>
  )
  const footer = (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
      <Button onClick={onClose} style={mobile ? { flex: 1, height: 48 } : undefined}>Hủy</Button>
      <Button type="primary" loading={save.isPending} onClick={() => form.submit()} style={mobile ? { flex: 1, height: 48 } : undefined} data-testid="task-save">{id ? 'Lưu' : 'Giao việc'}</Button>
    </div>
  )
  if (mobile)
    return (
      <Popup onMaskClick={onClose} className={heading ? 'ch-task' : 'm-sheet'} bodyStyle={{ height: heading ? '100dvh' : '90vh', display: 'flex', flexDirection: 'column' }}>
        <SheetHead title={heading ?? (id ? 'Sửa việc' : 'Giao việc mới')} onClose={onClose} />
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>{q.isLoading ? <Spin /> : body}</div>
        <div style={{ padding: '10px 16px calc(10px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)' }}>{footer}</div>
      </Popup>
    )
  return <SideDrawer width={560} title={heading ?? (id ? 'Sửa việc' : 'Giao việc mới')} onClose={onClose} footer={footer} destroyOnClose>{q.isLoading ? <Spin /> : body}</SideDrawer>
}

/** Checklist (việc con): tick hoàn thành, thêm/xóa mục. */
function Checklist({ id, items, editable, onChange }: { id: number; items: any[]; editable: boolean; onChange: () => void }) {
  const { message } = App.useApp()
  const [txt, setTxt] = useState('')
  const err = (e: any) => message.error(e.message)
  const add = useMutation({ mutationFn: () => api.post(`/tasks/${id}/checks`, { content: txt }), onSuccess: () => { setTxt(''); onChange() }, onError: err })
  const tick = useMutation({ mutationFn: (x: { cid: number; done: boolean }) => api.put(`/tasks/${id}/checks/${x.cid}`, { done: x.done }), onSuccess: onChange, onError: err })
  const del = useMutation({ mutationFn: (cid: number) => api.del(`/tasks/${id}/checks/${cid}`), onSuccess: onChange, onError: err })
  const done = items.filter((x) => x.done).length
  if (!items.length && !editable) return null
  return (
    <div style={{ marginBottom: 12 }} data-testid="task-checklist">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <h4 style={{ margin: '8px 0' }}>Checklist</h4>
        {items.length > 0 && <Progress percent={Math.round((done / items.length) * 100)} size="small" style={{ flex: 1, margin: 0 }} format={() => `${done}/${items.length}`} />}
      </div>
      {items.map((x) => (
        <div key={x.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
          <Checkbox checked={x.done} disabled={!editable} onChange={(e) => tick.mutate({ cid: x.id, done: e.target.checked })} data-testid={`check-${x.id}`} />
          <div style={{ flex: 1 }}>
            <span style={{ textDecoration: x.done ? 'line-through' : undefined, color: x.done ? 'var(--muted)' : undefined }}>{x.content}</span>
            {x.done && x.done_by && <div className="small muted">{x.done_by} · {fdatetime(x.done_at)}</div>}
          </div>
          {editable && <Popconfirm title="Xóa mục này?" onConfirm={() => del.mutate(x.id)}><Button size="small" type="text" danger>×</Button></Popconfirm>}
        </div>
      ))}
      {editable && (
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <SuggestInput source={sg.key('task.check')} value={txt} onChange={setTxt} placeholder="Thêm mục cần làm…" data-testid="check-new"
            onPressEnter={() => txt.trim() && add.mutate()} />
          <Button disabled={!txt.trim()} loading={add.isPending} onClick={() => add.mutate()} data-testid="check-add">Thêm</Button>
        </div>
      )}
    </div>
  )
}

export function TaskDetail({ id, onClose, onEdit }: { id: number; onClose: () => void; onEdit?: () => void }) {
  const { message } = App.useApp()
  const { me } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['task', id], queryFn: () => api.get(`/tasks/${id}`) })
  // Mở từ thẻ trong tin nhắn: việc đã xóa hoặc không có quyền xem
  useEffect(() => { if (q.error && !q.data) { message.error((q.error as Error).message); onClose() } }, [q.error]) // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState('')
  const [file, setFile] = useState<number | null>(null)
  const refresh = () => { qc.invalidateQueries({ queryKey: ['task', id] }); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['badges'] }); qc.invalidateQueries({ queryKey: ['calendar'] }) }
  const setStatus = useMutation({
    mutationFn: (b: { status: string; target: string }) => api.post(`/tasks/${id}/status`, b),
    onSuccess: () => { message.success('Đã cập nhật'); refresh() },
    onError: (e: any) => message.error(e.message),
  })
  const comment = useMutation({
    mutationFn: () => api.post(`/tasks/${id}/comments`, { content: text, file_id: file }),
    onSuccess: () => { setText(''); setFile(null); refresh() },
    onError: (e: any) => message.error(e.message),
  })
  const del = useMutation({
    mutationFn: () => api.del(`/tasks/${id}`),
    onSuccess: () => { message.success('Đã xóa'); refresh(); onClose() },
    onError: (e: any) => message.error(e.message),
  })
  const t = q.data
  const mine = t?.assignees.find((a: any) => a.employee_id === me?.employee_id)
  const body = !t ? <Spin /> : (
    <div>
      <div className="small muted mono">{t.task_no}</div>
      <h2 style={{ margin: '2px 0 8px', overflowWrap: 'anywhere' }}>{t.title}</h2>
      <Space wrap style={{ marginBottom: 10 }}>
        <StatusTag map={TASK_STATUS} v={t.status} />
        <Tag color={PRIORITY[t.priority]?.c}>{PRIORITY[t.priority]?.t}</Tag>
        <span className="small muted">{fdate(t.start_date)} → <b style={{ color: dayjs(t.due_date).isBefore(dayjs(), 'day') && !['DONE', 'CANCEL'].includes(t.status) ? 'var(--bad)' : undefined }}>{fdate(t.due_date)}</b></span>
        <span className="small muted">giao bởi {t.created_by_name}</span>
      </Space>
      {t.description && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t.description}</p>}
      {mine && !['DONE', 'CANCEL'].includes(t.status) && (
        <div className="card pad" style={{ marginBottom: 12, background: 'var(--brand-tint-2)' }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>Phần của tôi: <StatusTag map={TASK_STATUS} v={mine.status} /></div>
          <Space wrap>
            {mine.status === 'NEW' && <Button onClick={() => setStatus.mutate({ status: 'DOING', target: 'me' })} data-testid="task-start">Bắt đầu làm</Button>}
            {mine.status !== 'DONE' && <Button type="primary" onClick={() => setStatus.mutate({ status: 'DONE', target: 'me' })} data-testid="task-done">Hoàn thành phần của tôi</Button>}
          </Space>
        </div>
      )}
      {t.is_creator || t.can_edit ? (
        <Space wrap style={{ marginBottom: 12 }}>
          {onEdit && t.can_edit && <Button onClick={onEdit}>Sửa</Button>}
          {t.status !== 'DONE' && <Button onClick={() => setStatus.mutate({ status: 'DONE', target: 'task' })}>Đóng việc (xong)</Button>}
          {t.status !== 'CANCEL' && t.status !== 'DONE' && <Button danger onClick={() => setStatus.mutate({ status: 'CANCEL', target: 'task' })}>Hủy việc</Button>}
          {['DONE', 'CANCEL'].includes(t.status) && <Button onClick={() => setStatus.mutate({ status: 'DOING', target: 'task' })}>Mở lại</Button>}
          {t.can_delete && <Popconfirm title="Xóa việc này?" onConfirm={() => del.mutate()}><Button danger type="text">Xóa</Button></Popconfirm>}
        </Space>
      ) : null}
      <Checklist id={id} items={t.checks ?? []} editable={!!(mine || t.is_creator || t.can_edit) && !['DONE', 'CANCEL'].includes(t.status)} onChange={refresh} />
      <h4>Người thực hiện</h4>
      <List size="small" dataSource={t.assignees} renderItem={(a: any) => (
        <List.Item><span>{a.emp_code} · {a.name}</span><span><StatusTag map={TASK_STATUS} v={a.status} />{a.done_at && <span className="small muted">{fdatetime(a.done_at)}</span>}</span></List.Item>
      )} />
      <h4>Trao đổi</h4>
      {t.comments.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có bình luận" />}
      {t.comments.map((c: any) => (
        <div key={c.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
          <div className="small muted"><b style={{ color: 'var(--ink)' }}>{c.user}</b> · {fdatetime(c.created_at)}</div>
          <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.content}</div>
          {c.file_id && <a href={fileUrl(c.file_id)} target="_blank" rel="noreferrer"><img src={fileUrl(c.file_id)} alt="đính kèm" style={{ maxWidth: 200, maxHeight: 160, borderRadius: 8, marginTop: 4 }} onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} /> Tệp đính kèm</a>}
        </div>
      ))}
      <div style={{ marginTop: 10 }}>
        <SuggestInput textarea rows={2} source={sg.key('task.comment')} value={text} onChange={setText} placeholder="Viết bình luận / báo cáo tiến độ…" data-testid="task-comment" />
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, gap: 8, flexWrap: 'wrap' }}>
          <FileInput value={file} onChange={setFile} accept="image/*,.pdf" />
          <Button type="primary" disabled={!text.trim()} loading={comment.isPending} onClick={() => comment.mutate()} data-testid="task-comment-send">Gửi</Button>
        </div>
      </div>
    </div>
  )
  if (mobile)
    return (
      <Popup onMaskClick={onClose} className="m-sheet" bodyStyle={{ height: '92vh', display: 'flex', flexDirection: 'column' }}>
        <SheetHead title="Chi tiết công việc" onClose={onClose} />
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 16px calc(16px + env(safe-area-inset-bottom))' }}>{body}</div>
      </Popup>
    )
  return <SideDrawer width={600} onClose={onClose} title="Chi tiết công việc" destroyOnClose>{body}</SideDrawer>
}
