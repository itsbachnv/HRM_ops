import { Alert, App, Button, DatePicker, Descriptions, Empty, Popconfirm, Space, Table, Tag } from 'antd'
import { Modal } from '../../../components/Modal'
import { DataTable } from '../../../components/DataTable'
import { CalculatorOutlined, DownloadOutlined, LockOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api, ApiError, download } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { EmployeeSelect } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { fdatetime, money, num } from '../../../utils/format'
import { sg, SuggestInput } from '../../../components/Suggest'
import { SideDrawer } from '../../../components/Popup'
import { Keep } from '../../../app/motion'

/** Trạng thái xác nhận phiếu lương của nhân viên. */
function AckTag({ l }: { l: any }) {
  if (l.ack_status === 'CONFIRMED') return <Tag color="green">Đã xác nhận</Tag>
  if (l.ack_status === 'FEEDBACK') return <Tag color={l.ack_reply ? 'blue' : 'red'}>{l.ack_reply ? 'Đã trả lời' : 'Có phản hồi'}</Tag>
  return <Tag>Chưa xem</Tag>
}

function Steps({ detail }: { detail: any }) {
  const steps: any[] = detail?.result?.steps ?? []
  const p = detail?.params ?? {}
  return (
    <div>
      <Descriptions size="small" column={1} bordered items={[
        { key: 'a', label: 'Kiểu lương', children: detail?.input?.SalaryType === 'DAY' ? 'Theo ngày' : 'Theo tháng' },
        { key: 'b', label: 'Lương CB / đơn giá ngày', children: money(detail?.input?.BaseSalary) },
        { key: 'c', label: 'Số công', children: num(detail?.input?.WorkDays) },
        { key: 'd', label: 'OT ngày thường / CN (giờ)', children: `${num(detail?.input?.OTNormalHours)} / ${num(detail?.input?.OTWeekendHours)}` },
        { key: 'e', label: 'Tham số', children: `công chuẩn ${p.std_days} · giờ chuẩn ${p.std_hours} · OT ×${p.ot_normal}/×${p.ot_weekend} · BH ${(p.ins_rate * 100).toFixed(1)}%` },
      ]} />
      <DataTable size="small" style={{ marginTop: 12 }} pagination={false} rowKey="name" dataSource={steps} columns={[
        { m: 'title', title: 'Bước', dataIndex: 'name' }, { m: 'sub', title: 'Công thức', dataIndex: 'formula', render: (v) => <span className="small muted">{v}</span> }, { m: 'right', title: 'Giá trị', dataIndex: 'value', align: 'right', render: money },
      ]} />
    </div>
  )
}

/** 1603 Bảng lương nháp */
export function PayrollPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [period, setPeriod] = useState(dayjs().startOf('month'))
  const [detail, setDetail] = useState<any>(null)
  const [replyTo, setReplyTo] = useState<any>(null)
  const [replyText, setReplyText] = useState('')
  const per = period.format('YYYY-MM')
  const q = useQuery({ queryKey: ['payroll', per], queryFn: () => api.get<any>(`/payroll/${per}`), retry: false })
  const notFound = q.error instanceof ApiError && q.error.status === 404
  const calc = useMutation({
    mutationFn: () => api.post(`/payroll/${per}/calculate`),
    onSuccess: (r: any) => { message.success(`Đã tính ${r.lines} dòng`); if (r.warning) message.warning(r.warning, 6); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const reply = useMutation({
    mutationFn: () => api.post(`/payroll/ack/${replyTo.ack_id}/reply`, { reply: replyText }),
    onSuccess: () => { message.success('Đã trả lời nhân viên'); setReplyTo(null); setReplyText(''); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const lock = useMutation({
    mutationFn: () => api.post(`/payroll/${per}/lock`),
    onSuccess: () => { message.success('Đã khóa bảng lương'); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const d = q.data
  const locked = d?.status === 'LOCKED'
  const tot = d?.totals ?? {}
  return (
    <div>
      <PageHeader code="1603" title="Bảng lương nháp" desc="Tính từ công đã khóa, phụ cấp, khấu trừ, tiền bốc xếp “vào lương”. Đây là số NHÁP, không phải số chi trả chính thức." actions={<>
        <DatePicker picker="month" value={period} onChange={(x) => x && setPeriod(x)} format="MM/YYYY" allowClear={false} />
        {(can('1603', 'A') || can('1603', 'E')) && !locked && <Button type="primary" icon={<CalculatorOutlined />} loading={calc.isPending} onClick={() => calc.mutate()} data-testid="payroll-calc">{d ? 'Tính lại' : 'Tính lương'}</Button>}
        {d && can('1603', 'X') && <Button icon={<DownloadOutlined />} onClick={() => download(`/payroll/${per}/export`).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
        {d && !locked && can('1603', 'P') && (
          <Popconfirm title={`Khóa bảng lương ${per}?`} description="Sau khi khóa: tiền bốc xếp vào lương được đánh dấu đã trả, nhân viên xem được phiếu lương." onConfirm={() => lock.mutate()}>
            <Button icon={<LockOutlined />} danger data-testid="payroll-lock">Khóa</Button>
          </Popconfirm>
        )}
      </>} />
      {notFound && <Empty description={`Chưa tính lương kỳ ${per}`} />}
      {d && (
        <>
          <Space wrap style={{ marginBottom: 12 }}>
            {locked ? <Tag color="red" icon={<LockOutlined />}>Đã khóa {fdatetime(d.locked_at)}</Tag> : <Tag color="gold">Nháp · tính lúc {fdatetime(d.calculated_at)}</Tag>}
            {!d.att_locked && <Alert type="warning" showIcon message={`Kỳ công ${per} chưa khóa (1106) — số công có thể còn thay đổi.`} style={{ padding: '2px 10px' }} />}
          </Space>
          <div className="grid-stats" style={{ marginBottom: 14 }}>
            <div className="stat"><div className="l">Nhân viên</div><div className="v">{d.lines.length}</div></div>
            <div className="stat"><div className="l">Lương theo công + OT</div><div className="v">{money((tot.salary_by_work ?? 0) + (tot.ot_amount ?? 0))}</div></div>
            <div className="stat"><div className="l">Bốc xếp vào lương</div><div className="v">{money(tot.loading_amount)}</div></div>
            <div className="stat"><div className="l">Thực lĩnh (nháp)</div><div className="v">{money(tot.net_amount)}</div></div>
          </div>
          <div className="card">
            <DataTable rowKey="id" size="middle" dataSource={d.lines} scroll={{ x: 'max-content' }} pagination={{ pageSize: 50 }}
              onRow={(r: any) => ({ onClick: () => setDetail(r), style: { cursor: 'pointer' } })}
              mSummary={[['Tổng lương công + OT', money((tot.salary_by_work ?? 0) + (tot.ot_amount ?? 0))], ['Tổng thực lĩnh (nháp)', money(tot.net_amount)]]}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={4}><b>Tổng</b></Table.Summary.Cell>
                  {['salary_by_work', 'ot_amount', 'allowance', 'loading_amount', 'insurance', 'deduction', 'net_amount'].map((k, i) => (
                    <Table.Summary.Cell key={k} index={i + 4} align="right"><b>{money(tot[k])}</b></Table.Summary.Cell>
                  ))}
                </Table.Summary.Row>
              )}
              columns={[
                { m: 'title', title: 'NV', render: (_, r: any) => <div><b>{r.full_name}</b><div className="small muted">{r.emp_code} · {r.dept_name}</div></div> },
                { m: 'more', title: 'Kiểu', dataIndex: 'salary_type', render: (v) => (v === 'DAY' ? 'Ngày' : 'Tháng') },
                { title: 'Công', dataIndex: 'work_days', align: 'right', render: (v) => num(v) },
                { title: 'OT', dataIndex: 'ot_hours', align: 'right', render: (v) => num(v) },
                { title: 'Lương công', dataIndex: 'salary_by_work', align: 'right', render: money },
                { title: 'Tiền OT', dataIndex: 'ot_amount', align: 'right', render: money },
                { m: 'more', title: 'Phụ cấp', dataIndex: 'allowance', align: 'right', render: money },
                { title: 'Bốc xếp', dataIndex: 'loading_amount', align: 'right', render: money },
                { m: 'more', title: 'BH', dataIndex: 'insurance', align: 'right', render: money },
                { m: 'more', title: 'Khấu trừ', dataIndex: 'deduction', align: 'right', render: money },
                { m: 'right', title: 'Thực lĩnh', dataIndex: 'net_amount', align: 'right', render: (v) => <b>{money(v)}</b> },
                ...(q.data?.status === 'LOCKED' ? [{ m: 'wide' as const, title: 'Nhân viên xác nhận', render: (_: any, r: any) => (
                  <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: 260 }}>
                    <AckTag l={r} />
                    {r.ack_feedback && <div className="small" style={{ marginTop: 4 }}>“{r.ack_feedback}”</div>}
                    {r.ack_reply && <div className="small muted">↳ {r.ack_reply}</div>}
                    {r.ack_status === 'FEEDBACK' && can('1603', 'E') && <Button size="small" type="link" style={{ padding: 0 }} onClick={() => { setReplyTo(r); setReplyText(r.ack_reply ?? '') }} data-testid={`ack-reply-${r.emp_code}`}>Trả lời</Button>}
                  </div>
                ) }] : []),
              ]} />
          </div>
        </>
      )}
      <Modal open={!!replyTo} title={replyTo ? `Trả lời phản hồi của ${replyTo.full_name}` : ''} onCancel={() => setReplyTo(null)} onOk={() => reply.mutate()} okText="Gửi" confirmLoading={reply.isPending}>
        {replyTo && <p>“{replyTo.ack_feedback}”</p>}
        <SuggestInput textarea rows={3} source={sg.key('payslip.reply')} value={replyText} onChange={setReplyText} placeholder="Nội dung trả lời" data-testid="ack-reply-text" />
      </Modal>
      <Keep>{detail && <SideDrawer onClose={() => setDetail(null)} width={560} title={`${detail.emp_code} · ${detail.full_name}`}>
        <Steps detail={detail.detail} /><h3 style={{ textAlign: 'right' }}>Thực lĩnh nháp: {money(detail.net_amount)} đ</h3>
      </SideDrawer>}</Keep>
    </div>
  )
}

/** 1604 Phiếu lương của tôi */
export function PayslipPage() {
  const { scope, me } = useAuth()
  const { message } = App.useApp()
  const [fbOpen, setFbOpen] = useState(false)
  const [fb, setFb] = useState('')
  const mobile = useMobile()
  const [period, setPeriod] = useState(dayjs().subtract(dayjs().date() < 10 ? 1 : 0, 'month').startOf('month'))
  const [emp, setEmp] = useState<number | undefined>()
  const per = period.format('YYYY-MM')
  const q = useQuery({ queryKey: ['payslip', per, emp], queryFn: () => api.get<any>(`/payroll/${per}/me${emp ? `?employee_id=${emp}` : ''}`), retry: false })
  const l = q.data?.line
  const mine = l && me?.employee_id === l.employee_id && q.data.status === 'LOCKED'
  const ack = useMutation({
    mutationFn: (v: { status: string; feedback?: string }) => api.post(`/payroll/${per}/me/ack`, v),
    onSuccess: (_: any, v) => { message.success(v.status === 'CONFIRMED' ? 'Đã xác nhận phiếu lương' : 'Đã gửi phản hồi cho kế toán'); setFbOpen(false); setFb(''); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <div>
      <PageHeader code="1604" title="Phiếu lương" desc="Phiếu lương nháp của kỳ đã khóa." />
      <Space wrap style={{ marginBottom: 12 }}>
        <DatePicker picker="month" value={period} onChange={(x) => x && setPeriod(x)} format="MM/YYYY" allowClear={false} inputReadOnly={mobile} />
        {scope('1604') !== 'SELF' && <EmployeeSelect feature="1604" value={emp} onChange={setEmp} placeholder="Nhân viên (mặc định: tôi)" />}
      </Space>
      {q.error && <Empty description={(q.error as any).message} />}
      {l && (
        <div className={mobile ? 'm-card' : 'card'} style={{ padding: 16, maxWidth: 560 }}>
          <div className="small muted">Kỳ {per} · {q.data.status === 'LOCKED' ? 'đã khóa' : 'NHÁP (chưa khóa)'}</div>
          <h2 style={{ margin: '4px 0' }}>{l.full_name}</h2>
          <div className="muted" style={{ marginBottom: 10 }}>{l.emp_code} · {l.dept_name}</div>
          {[
            ['Số công', num(l.work_days)], ['Giờ OT', num(l.ot_hours)], ['Lương theo công', money(l.salary_by_work)], ['Tiền OT', money(l.ot_amount)],
            ['Phụ cấp', money(l.allowance)], ['Tiền bốc xếp', money(l.loading_amount)], ['Bảo hiểm (trừ)', '−' + money(l.insurance)], ['Khấu trừ / tạm ứng', '−' + money(l.deduction)],
          ].map(([k, v]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--line)' }}><span>{k}</span><span className="num">{v}</span></div>
          ))}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 0 0', fontSize: 20 }} className="sg"><b>Thực lĩnh</b><b data-testid="payslip-net">{money(l.net_amount)} đ</b></div>
          {q.data.status === 'LOCKED' && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }} data-testid="payslip-ack">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <AckTag l={l} />
                {mine && (
                  <Space wrap>
                    {l.ack_status !== 'CONFIRMED' && <Button type="primary" loading={ack.isPending} onClick={() => ack.mutate({ status: 'CONFIRMED' })} data-testid="payslip-confirm">Xác nhận đúng</Button>}
                    <Button onClick={() => { setFb(l.ack_feedback ?? ''); setFbOpen(true) }} data-testid="payslip-feedback">Phản hồi / thắc mắc</Button>
                  </Space>
                )}
              </div>
              {l.ack_feedback && <div className="small" style={{ marginTop: 8 }}>Bạn phản hồi: “{l.ack_feedback}”</div>}
              {l.ack_reply && <Alert style={{ marginTop: 8 }} type="info" showIcon message="Kế toán trả lời" description={l.ack_reply} data-testid="payslip-reply" />}
            </div>
          )}
          <div className="small muted" style={{ marginTop: 10 }}>Số liệu nháp, chỉ để đối chiếu. Sai sót hãy bấm “Phản hồi” để kế toán kiểm tra.</div>
        </div>
      )}
      <Modal open={fbOpen} title="Phản hồi phiếu lương" onCancel={() => setFbOpen(false)} okText="Gửi kế toán" confirmLoading={ack.isPending}
        okButtonProps={{ disabled: !fb.trim(), 'data-testid': 'payslip-feedback-send' } as any} onOk={() => ack.mutate({ status: 'FEEDBACK', feedback: fb })}>
        <SuggestInput textarea rows={3} source={sg.key('payslip.feedback')} value={fb} onChange={setFb} placeholder="VD: thiếu 1 công ngày 15/12, thiếu phụ cấp xăng xe…" data-testid="payslip-feedback-text" />
      </Modal>
    </div>
  )
}
