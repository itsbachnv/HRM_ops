import { App, Button, DatePicker, Empty, Popconfirm, Space, Spin, Table, Tag } from 'antd'
import { DataTable } from '../../../components/DataTable'
import { DownloadOutlined, DownOutlined, LockOutlined, UnlockOutlined, UpOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { DeptSelect } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { fdatetime, num } from '../../../utils/format'
import { Fold, Keep } from '../../../app/motion'

/** Bảng công trên mobile: mỗi người một dòng tổng, chạm để mở lịch tháng 7 cột. */
function TimesheetMobile({ rows, days }: { rows: any[]; days: string[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const lead = days.length ? (dayjs(days[0]).day() + 6) % 7 : 0
  return (
    <div className="m-card">
      {rows.map((r) => {
        const isOpen = open === r.employee_id || rows.length === 1
        return (
          <div key={r.employee_id} style={{ borderBottom: '1px solid var(--line)' }}>
            <button className="m-row" style={{ borderBottom: 0 }} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.employee_id)}>
              <div className="mid"><div className="tt">{r.full_name}</div>
                <div className="st">{r.emp_code} · OT {num(r.ot_hours) || 0}h · Phép {r.leave ?? 0} · Vắng {r.absent ?? 0}</div></div>
              <div className="rt"><b className="sg" style={{ fontSize: 18 }}>{num(r.work_days) || 0}</b><div className="small muted">công</div></div>
              {isOpen ? <UpOutlined className="muted" /> : <DownOutlined className="muted" />}
            </button>
            <Keep>{isOpen && (<Fold>
              <div className="tsm">
                {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((x) => <div key={x} className={'dow' + (x === 'CN' ? ' sun' : '')}>{x}</div>)}
                {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
                {days.map((d) => {
                  const v = r.cells?.[d] ?? ''
                  return <div key={d} className={'d ' + (v === '/' ? 'H' : v)}>{dayjs(d).date()}<b>{v || ' '}</b></div>
                })}
              </div>
            </Fold>)}</Keep>
          </div>
        )
      })}
      {rows.length === 0 && <Empty style={{ padding: 24 }} description="Không có dữ liệu" />}
    </div>
  )
}

/** 1104 Bảng công tháng */
export function TimesheetPage() {
  const { can } = useAuth()
  const { message } = App.useApp()
  const mobile = useMobile()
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
      {mobile ? <>
        <div className="small muted" style={{ margin: '0 4px 8px' }}>X có mặt · / nửa công · V vắng · P phép. Chạm vào tên để xem từng ngày.</div>
        <Spin spinning={q.isFetching}><TimesheetMobile rows={q.data?.rows ?? []} days={days} /></Spin>
      </> : <div className="card">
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
      </div>}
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
          <DataTable rowKey="period" pagination={false} dataSource={q.data ?? []} loading={q.isFetching} columns={[
            { m: 'title', title: 'Kỳ', dataIndex: 'period', render: (v) => <b className="mono">{v}</b> },
            { m: undefined, title: 'Bản ghi công', dataIndex: 'records', align: 'right' },
            { m: undefined, title: 'Điều chỉnh chờ duyệt', dataIndex: 'pending_adjust', align: 'right', render: (v) => (v > 0 ? <Tag color="gold">{v}</Tag> : 0) },
            { m: 'wide', title: 'Trạng thái', dataIndex: 'status', render: (v, r: any) => (v === 'LOCKED' ? <span><Tag color="red" icon={<LockOutlined />}>Đã khóa</Tag><span className="small muted">{r.locked_by} · {fdatetime(r.locked_at)}</span></span> : <Tag color="green">Đang mở</Tag>) },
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
