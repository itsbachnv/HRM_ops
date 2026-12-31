import { Button, Empty, Segmented, Space, Tag } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import dayjs, { type Dayjs } from 'dayjs'
import { useMemo, useState } from 'react'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { EmployeeSelect, StatusTag } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { ATT_STATUS, fdate, iso, TASK_STATUS } from '../../../utils/format'
import { TaskDetail } from '../tasks/TaskDetail'
import { Keep, Swap } from '../../../app/motion'

type Day = { date: string; scheduled: boolean; shift: any; att: any; tasks: any[] }

const DOW = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']

function gridDays(month: Dayjs) {
  const first = month.startOf('month')
  const start = first.subtract((first.day() + 6) % 7, 'day')
  return Array.from({ length: 42 }, (_, i) => start.add(i, 'day'))
}

/** 1301 Lịch của tôi: ca, chấm công, việc theo ngày. */
export function CalendarPage() {
  const { me, scope } = useAuth()
  const mobile = useMobile()
  const [month, setMonth] = useState(dayjs().startOf('month'))
  const [sel, setSel] = useState(dayjs())
  const [emp, setEmp] = useState<number | undefined>()
  const [task, setTask] = useState<number | null>(null)
  const days = gridDays(month)
  const q = useQuery({
    queryKey: ['calendar', emp, iso(days[0])],
    queryFn: () => api.get<{ employee_name: string; days: Day[] }>('/calendar' + qs({ employee_id: emp, from: iso(days[0]), to: iso(days[41]) })),
    enabled: !!me?.employee_id || !!emp,
  })
  const map = useMemo(() => Object.fromEntries((q.data?.days ?? []).map((d) => [d.date, d])), [q.data])
  const today = dayjs()
  const selDay = map[iso(sel)]
  if (!me?.employee_id && scope('1301') === 'SELF') return <Empty description="Tài khoản chưa gắn nhân viên" />

  const nav = (
    <Space>
      <Button icon={<LeftOutlined />} onClick={() => setMonth(month.subtract(1, 'month'))} aria-label="Tháng trước" />
      <b className="sg" style={{ minWidth: 120, display: 'inline-block', textAlign: 'center', fontSize: 16 }}>Tháng {month.format('MM/YYYY')}</b>
      <Button icon={<RightOutlined />} onClick={() => setMonth(month.add(1, 'month'))} aria-label="Tháng sau" />
      <Button onClick={() => { setMonth(dayjs().startOf('month')); setSel(dayjs()) }}>Hôm nay</Button>
    </Space>
  )
  const dayPanel = (
    <div>
      <h3 style={{ margin: '0 0 8px' }}>{sel.format('dddd, DD/MM/YYYY')}</h3>
      {selDay?.shift ? (
        <div style={{ marginBottom: 8 }}><Tag style={{ background: selDay.shift.color, color: selDay.shift.code === 'D' ? '#fff' : '#0f1e3a' }}>{selDay.shift.code}</Tag>{selDay.shift.name} {selDay.shift.start_time}–{selDay.shift.end_time}</div>
      ) : <div className="muted" style={{ marginBottom: 8 }}>{selDay?.scheduled ? 'Nghỉ (đã xếp)' : 'Chưa xếp ca'}</div>}
      {selDay?.att && (
        <div style={{ marginBottom: 8 }}>Chấm công: <StatusTag map={ATT_STATUS} v={selDay.att.status} /> {selDay.att.check_in && `vào ${selDay.att.check_in}`} {selDay.att.check_out && `· ra ${selDay.att.check_out}`} {selDay.att.ot_hours > 0 && `· OT ${selDay.att.ot_hours}h`}</div>
      )}
      <div style={{ fontWeight: 600, margin: '10px 0 4px' }}>Công việc</div>
      {(selDay?.tasks ?? []).length === 0 && <div className="muted">Không có việc</div>}
      <div className={mobile ? 'm-card' : ''}>
        {(selDay?.tasks ?? []).map((t) => (
          <button key={t.id} className="m-row" onClick={() => setTask(t.id)} style={{ minHeight: 52 }}>
            <div className="mid"><div className="tt">{t.title}</div><div className="st">{t.task_no} · hạn {fdate(t.due_date)}</div></div>
            <div className="rt">{t.overdue ? <Tag color="red">Quá hạn</Tag> : <StatusTag map={TASK_STATUS} v={t.my_status || t.status} />}</div>
          </button>
        ))}
      </div>
    </div>
  )
  const dots = (d: Day | undefined) => {
    const out: string[] = []
    if (d?.shift) out.push(d.shift.color || '#999')
    if (d?.att) out.push(d.att.status === 'ABSENT' ? 'var(--bad)' : d.att.status === 'LEAVE' ? 'var(--leave)' : 'var(--ok)')
    if (d?.tasks?.some((t) => t.overdue)) out.push('var(--bad)')
    else if (d?.tasks?.length) out.push('var(--half)')
    return out
  }
  if (mobile) {
    return (
      <div>
        {scope('1301') !== 'SELF' && <div style={{ marginBottom: 8 }}><EmployeeSelect feature="1301" value={emp} onChange={setEmp} placeholder="Xem lịch của…" style={{ width: '100%' }} /></div>}
        <div className="m-card" style={{ padding: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <button className="ibtn" onClick={() => setMonth(month.subtract(1, 'month'))} aria-label="Tháng trước"><LeftOutlined /></button>
            <b className="sg">Tháng {month.format('MM/YYYY')}</b>
            <button className="ibtn" onClick={() => setMonth(month.add(1, 'month'))} aria-label="Tháng sau"><RightOutlined /></button>
          </div>
          <Swap k={month.format('YYYY-MM')}><div className="mcal">
            {DOW.map((d) => <div key={d} className="small muted">{d}</div>)}
            {days.map((d) => {
              const k = iso(d)
              return (
                <div key={k} className={'d' + (d.month() !== month.month() ? ' out' : '') + (d.isSame(sel, 'day') ? ' sel' : '') + (d.isSame(today, 'day') ? ' today' : '')} onClick={() => setSel(d)}>
                  {d.date()}
                  <div className="dots">{dots(map[k]).map((c, i) => <i key={i} style={{ background: c }} />)}</div>
                </div>
              )
            })}
          </div></Swap>
        </div>
        <div className="m-card" style={{ padding: 14 }}><Swap k={iso(sel)}>{dayPanel}</Swap></div>
        <Keep>{task && <TaskDetail id={task} onClose={() => setTask(null)} />}</Keep>
      </div>
    )
  }
  return (
    <div>
      <PageHeader code="1301" title="Lịch của tôi" desc={q.data?.employee_name ? `Ca làm, chấm công và công việc của ${q.data.employee_name}` : 'Ca làm, chấm công và công việc theo ngày'}
        actions={<>{scope('1301') !== 'SELF' && <EmployeeSelect feature="1301" value={emp} onChange={setEmp} placeholder="Xem lịch của nhân viên…" />}{nav}</>} />
      <div className="grid2">
        <div className="card pad">
          <Swap k={month.format('YYYY-MM')}><div className="cal">
            {DOW.map((d) => <div key={d} className="dow">{d}</div>)}
            {days.map((d) => {
              const k = iso(d)
              const x = map[k]
              return (
                <div key={k} className={'d' + (d.month() !== month.month() ? ' out' : '') + (d.isSame(sel, 'day') ? ' sel' : '') + (d.isSame(today, 'day') ? ' today' : '')} onClick={() => setSel(d)} data-testid={`cal-${k}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="dn">{d.date()}</span>
                    {x?.att && <span className={`pill ${x.att.status === 'ABSENT' ? 'p-bad' : x.att.status === 'LEAVE' ? 'p-leave' : x.att.status === 'HALF' ? 'p-warn' : 'p-ok'}`}>{ATT_STATUS[x.att.status]?.sym}</span>}
                  </div>
                  {x?.shift && <span className="sh" style={{ background: x.shift.color, color: x.shift.code === 'D' ? '#fff' : '#0f1e3a' }}>{x.shift.code} {x.shift.start_time}</span>}
                  {x?.tasks?.slice(0, 2).map((t) => (
                    <div key={t.id} style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: t.overdue ? 'var(--bad)' : undefined }}>
                      <span className="dot" style={{ background: t.overdue ? 'var(--bad-f)' : t.status === 'DONE' ? 'var(--ok-f)' : 'var(--half-f)' }} />{t.title}
                    </div>
                  ))}
                  {(x?.tasks?.length ?? 0) > 2 && <div className="muted">+{x!.tasks.length - 2} việc</div>}
                </div>
              )
            })}
          </div></Swap>
        </div>
        <div className="card pad"><Swap k={iso(sel)}>{dayPanel}</Swap></div>
      </div>
      <Keep>{task && <TaskDetail id={task} onClose={() => setTask(null)} />}</Keep>
    </div>
  )
}

export { Segmented }
