import { App, Button, DatePicker, Empty, Popconfirm, Space, Table, Tag } from 'antd'
import { DownloadOutlined, LockOutlined, UnlockOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { DeptSelect } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { fdatetime, num } from '../../../utils/format'

/** 1104 Bảng công tháng */
export function TimesheetPage() {
  const { can } = useAuth()
  const { message } = App.useApp()
  const [period, setPeriod] = useState(dayjs().startOf('month'))
  const [dept, setDept] = useState<number | undefined>()
  const per = period.format('YYYY-MM')
  const q = useQuery({ queryKey: ['timesheet', per, dept], queryFn: () => api.get<any>('/attendance/timesheet' + qs({ period: per, dept_id: dept })) })
  const days: string[] = q.data?.days ?? []
  return (
    <div>
      <PageHeader code="1104" title="Bảng công tháng" desc="X = có mặt · / = nửa công · V = vắng · P = phép. Ô trống = chưa có dữ liệu." actions={<>
        <DatePicker picker="month" value={period} onChange={(d) => d && setPeriod(d)} format="MM/YYYY" allowClear={false} />
        <DeptSelect feature="1104" value={dept} onChange={setDept} />
        {can('1104', 'X') && <Button icon={<DownloadOutlined />} onClick={() => download('/attendance/timesheet' + qs({ period: per, dept_id: dept, format: 'xlsx' })).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
      </>} />
      {q.data?.locked && <Tag color="red" icon={<LockOutlined />} style={{ marginBottom: 10 }}>Kỳ {per} đã khóa</Tag>}
      <div className="card">
        <Table className="ts" rowKey="employee_id" size="small" pagination={false} loading={q.isFetching} dataSource={q.data?.rows ?? []} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Nhân viên', fixed: 'left', width: 200, render: (_, r: any) => <div><b>{r.full_name}</b><div className="small muted">{r.emp_code}</div></div> },
            ...days.map((d) => {
              const dj = dayjs(d)
              const wk = dj.day() === 0
              return {
                title: <div style={{ color: wk ? 'var(--bad)' : undefined }}>{dj.date()}</div>,
                className: 'c' + (wk ? ' wk' : ''),
                render: (_: any, r: any) => {
                  const v = r.cells?.[d] ?? ''
                  return <span className={v === '/' ? 'H' : v}>{v}</span>
                },
              }
            }),
            { title: 'Công', fixed: 'right', width: 60, align: 'right', render: (_, r: any) => <b>{num(r.work_days)}</b> },
            { title: 'OT', fixed: 'right', width: 50, align: 'right', render: (_, r: any) => num(r.ot_hours) },
            { title: 'P', fixed: 'right', width: 40, align: 'right', dataIndex: 'leave' },
            { title: 'V', fixed: 'right', width: 40, align: 'right', dataIndex: 'absent' },
          ]} />
      </div>
    </div>
  )
}

/** 1106 Khóa kỳ công */
export function PeriodLockPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['att-periods'], queryFn: () => api.get<any[]>('/attendance/periods') })
  const act = useMutation({
    mutationFn: ({ per, op }: { per: string; op: 'lock' | 'unlock' }) => api.post(`/attendance/periods/${per}/${op}`),
    onSuccess: (_, v) => { message.success(v.op === 'lock' ? `Đã khóa kỳ ${v.per}` : `Đã mở khóa kỳ ${v.per}`); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <div>
      <PageHeader code="1106" title="Khóa kỳ công" desc="Khóa kỳ trước khi tính lương. Sau khi khóa: không sửa chấm công, không duyệt điều chỉnh của kỳ đó." />
      <div className="card">
        {(q.data ?? []).length === 0 && !q.isLoading ? <Empty /> : (
          <Table rowKey="period" pagination={false} dataSource={q.data ?? []} loading={q.isFetching} columns={[
            { title: 'Kỳ', dataIndex: 'period', render: (v) => <b className="mono">{v}</b> },
            { title: 'Bản ghi công', dataIndex: 'records', align: 'right' },
            { title: 'Điều chỉnh chờ duyệt', dataIndex: 'pending_adjust', align: 'right', render: (v) => (v > 0 ? <Tag color="gold">{v}</Tag> : 0) },
            { title: 'Trạng thái', dataIndex: 'status', render: (v, r: any) => (v === 'LOCKED' ? <span><Tag color="red" icon={<LockOutlined />}>Đã khóa</Tag><span className="small muted">{r.locked_by} · {fdatetime(r.locked_at)}</span></span> : <Tag color="green">Đang mở</Tag>) },
            { title: '', render: (_, r: any) => can('1106', 'P') && (
              <Space>
                {r.status !== 'LOCKED' ? (
                  <Popconfirm title={`Khóa kỳ ${r.period}?`} description={r.pending_adjust > 0 ? `Còn ${r.pending_adjust} yêu cầu chờ duyệt!` : undefined} onConfirm={() => act.mutate({ per: r.period, op: 'lock' })}>
                    <Button icon={<LockOutlined />} data-testid={`lock-${r.period}`}>Khóa</Button>
                  </Popconfirm>
                ) : (
                  <Popconfirm title={`Mở khóa kỳ ${r.period}?`} onConfirm={() => act.mutate({ per: r.period, op: 'unlock' })}>
                    <Button icon={<UnlockOutlined />}>Mở khóa</Button>
                  </Popconfirm>
                )}
              </Space>
            ) },
          ]} />
        )}
      </div>
    </div>
  )
}
