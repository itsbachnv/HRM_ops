import { Button, Empty, Input, Segmented, Select, Space, Table, Tag } from 'antd'
import { PlusOutlined } from '@ant-design/icons'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { EmployeeSelect, StatusTag } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { fdate, PRIORITY, TASK_STATUS } from '../../../utils/format'
import { TaskDetail, TaskForm } from './TaskDetail'
import { Dock, Keep, Swap } from '../../../app/motion'

type Task = { id: number; task_no: string; title: string; priority: number; status: string; start_date: string; due_date: string; overdue: boolean; created_by_name: string; assignees: any[]; my_status: string | null; comment_count: number; check_total?: number; check_done?: number }

function useTaskState() {
  const [sp, setSp] = useSearchParams()
  const open = sp.get('task') ? Number(sp.get('task')) : null
  const setOpen = (id: number | null) => { const n = new URLSearchParams(sp); if (id) n.set('task', String(id)); else n.delete('task'); setSp(n, { replace: true }) }
  return { open, setOpen }
}

function TaskCard({ t, onClick }: { t: Task; onClick: () => void }) {
  return (
    <button className="m-row" onClick={onClick} data-testid="task-row">
      <div className="mid">
        <div className="tt">{t.title}</div>
        <div className="st">{t.task_no} · hạn <span style={{ color: t.overdue ? 'var(--bad)' : undefined, fontWeight: t.overdue ? 700 : undefined }}>{fdate(t.due_date)}</span> · {t.assignees.map((a) => a.name.split(' ').pop()).join(', ')}{t.check_total ? ` · ☑ ${t.check_done}/${t.check_total}` : ''}</div>
      </div>
      <div className="rt" style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
        <StatusTag map={TASK_STATUS} v={t.my_status ?? t.status} />
        {t.priority >= 3 && <Tag color={PRIORITY[t.priority].c} style={{ margin: 0 }}>{PRIORITY[t.priority].t}</Tag>}
      </div>
    </button>
  )
}

/** 1303 Việc của tôi */
export function MyTasksPage() {
  const mobile = useMobile()
  const { open, setOpen } = useTaskState()
  const [st, setSt] = useState('OPEN')
  const statusQ = st === 'OPEN' ? 'NEW,DOING' : st === 'ALL' ? '' : st
  const q = useQuery({ queryKey: ['tasks', 'mine', statusQ], queryFn: () => api.get<Task[]>('/tasks' + qs({ view: 'mine', status: statusQ })), placeholderData: keepPreviousData })
  const list = q.data ?? []
  return (
    <div>
      <PageHeader code="1303" title="Việc của tôi" desc="Việc được giao cho bạn. Bấm vào việc để cập nhật tiến độ hoặc bình luận." />
      <div className="chips">
        {[['OPEN', 'Đang mở'], ['DONE', 'Hoàn thành'], ['CANCEL', 'Hủy'], ['ALL', 'Tất cả']].map(([k, t]) => (
          <button key={k} className={'chip' + (st === k ? ' on' : '')} onClick={() => setSt(k)}>{t}</button>
        ))}
      </div>
      <Swap k={st} i={['OPEN', 'DONE', 'CANCEL', 'ALL'].indexOf(st)} busy={q.isPlaceholderData}>{list.length === 0 && !q.isLoading ? <Empty description="Không có việc" /> : (
        <div className={mobile ? 'm-card' : 'card'} style={mobile ? undefined : { overflow: 'hidden' }}>
          {list.map((t) => <TaskCard key={t.id} t={t} onClick={() => setOpen(t.id)} />)}
        </div>
      )}</Swap>
      <Keep>{open && <TaskDetail id={open} onClose={() => setOpen(null)} />}</Keep>
    </div>
  )
}

/** 1302 Giao việc */
export function AssignTasksPage() {
  const { can } = useAuth()
  const mobile = useMobile()
  const { open, setOpen } = useTaskState()
  const [form, setForm] = useState<{ id: number | null } | null>(null)
  const [mode, setMode] = useState<'list' | 'kanban'>('list')
  const [view, setView] = useState('')
  const [status, setStatus] = useState<string>('')
  const [emp, setEmp] = useState<number | undefined>()
  const [kw, setKw] = useState('')
  const [overdue, setOverdue] = useState(false)
  const q = useQuery({
    queryKey: ['tasks', 'assign', view, status, emp, kw, overdue],
    queryFn: () => api.get<Task[]>('/tasks' + qs({ view, status, employee_id: emp, q: kw, overdue: overdue ? 1 : '' })),
    placeholderData: keepPreviousData,
  })
  const list = q.data ?? []
  const canAdd = can('1302', 'A')
  const header = (
    <PageHeader code="1302" title="Giao việc" desc="Tạo việc, giao cho một hoặc nhiều người, theo dõi tiến độ." actions={
      <>
        {!mobile && <Segmented value={mode} onChange={(v) => setMode(v as any)} options={[{ value: 'list', label: 'Danh sách' }, { value: 'kanban', label: 'Kanban' }]} />}
        {canAdd && !mobile && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ id: null })} data-testid="task-add">Giao việc</Button>}
      </>
    } />
  )
  const filters = (
    <div className={mobile ? '' : 'filters'} style={mobile ? { display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 } : undefined}>
      <Input.Search allowClear placeholder="Tìm tiêu đề / số việc" onSearch={setKw} style={{ maxWidth: mobile ? undefined : 260 }} />
      <Select value={view} onChange={setView} style={{ minWidth: 160 }} options={[{ value: '', label: 'Tất cả việc thấy được' }, { value: 'created', label: 'Việc tôi giao' }, { value: 'mine', label: 'Việc giao cho tôi' }]} />
      <Select allowClear placeholder="Trạng thái" value={status || undefined} onChange={(v) => setStatus(v ?? '')} style={{ minWidth: 140 }}
        options={Object.entries(TASK_STATUS).map(([k, v]) => ({ value: k, label: v.t }))} />
      <EmployeeSelect feature="1302" value={emp} onChange={setEmp} placeholder="Người thực hiện" />
      <Button type={overdue ? 'primary' : 'default'} danger={overdue} onClick={() => setOverdue(!overdue)}>Quá hạn</Button>
    </div>
  )
  return (
    <div>
      {header}
      <Swap k={mode} i={['list', 'kanban'].indexOf(mode)}>{mobile ? (
        <>
          {filters}
          <div className="m-card">{list.map((t) => <TaskCard key={t.id} t={t} onClick={() => setOpen(t.id)} />)}</div>
          {list.length === 0 && <Empty description="Không có việc" />}
          {canAdd && <Dock><button className="m-fab" aria-label="Giao việc" onClick={() => setForm({ id: null })}><PlusOutlined /></button></Dock>}
        </>
      ) : mode === 'kanban' ? (
        <>
          <div className="card" style={{ marginBottom: 14 }}>{filters}</div>
          <div className="kanban">
            {Object.entries(TASK_STATUS).map(([k, v]) => {
              const col = list.filter((t) => t.status === k)
              return (
                <div key={k} className="card" style={{ background: 'var(--panel)', padding: 10, minHeight: 300 }}>
                  <div style={{ fontWeight: 700, marginBottom: 8 }}>{v.t} <span className="muted">({col.length})</span></div>
                  {col.map((t) => (
                    <div key={t.id} className="card pad" style={{ marginBottom: 8, cursor: 'pointer', padding: 10 }} onClick={() => setOpen(t.id)}>
                      <div style={{ fontWeight: 600 }}>{t.title}</div>
                      <div className="small muted">{t.task_no} · {fdate(t.due_date)} {!!t.check_total && `· ☑ ${t.check_done}/${t.check_total}`} {t.overdue && <Tag color="red">Quá hạn</Tag>}</div>
                      <div className="small">{t.assignees.map((a) => a.name).join(', ')}</div>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </>
      ) : (
        <div className="card">
          {filters}
          <Table rowKey="id" loading={q.isFetching} dataSource={list} size="middle" scroll={{ x: 'max-content' }}
            onRow={(r) => ({ onClick: () => setOpen(r.id), style: { cursor: 'pointer' } })}
            columns={[
              { title: 'Số', dataIndex: 'task_no', width: 120, render: (v) => <span className="mono">{v}</span> },
              { title: 'Tiêu đề', dataIndex: 'title', render: (v, r) => <span>{v} {r.comment_count > 0 && <span className="small muted">💬{r.comment_count}</span>} {!!r.check_total && <span className="small muted">☑ {r.check_done}/{r.check_total}</span>}</span> },
              { title: 'Người thực hiện', dataIndex: 'assignees', render: (a: any[]) => a.map((x) => <Tag key={x.employee_id} color={x.status === 'DONE' ? 'green' : undefined}>{x.name}</Tag>) },
              { title: 'Ưu tiên', dataIndex: 'priority', width: 110, render: (v) => <Tag color={PRIORITY[v]?.c}>{PRIORITY[v]?.t}</Tag> },
              { title: 'Hạn', dataIndex: 'due_date', width: 110, render: (v, r) => <span style={{ color: r.overdue ? 'var(--bad)' : undefined, fontWeight: r.overdue ? 700 : undefined }}>{fdate(v)}</span> },
              { title: 'Trạng thái', dataIndex: 'status', width: 120, render: (v) => <StatusTag map={TASK_STATUS} v={v} /> },
              { title: 'Người giao', dataIndex: 'created_by_name', width: 120 },
            ]} />
        </div>
      )}</Swap>
      <Keep>{open && <TaskDetail id={open} onClose={() => setOpen(null)} onEdit={() => { setForm({ id: open }); setOpen(null) }} />}</Keep>
      <Keep>{form && <TaskForm id={form.id} onClose={() => setForm(null)} onSaved={() => { setForm(null); q.refetch() }} />}</Keep>
    </div>
  )
}
