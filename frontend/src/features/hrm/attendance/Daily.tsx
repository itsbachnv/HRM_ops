import { TeamOutlined } from '@ant-design/icons'
import { useNavigate } from 'react-router-dom'
import { Alert, App, Button, DatePicker, Empty, Input, Segmented, Space, Table, Tag, TimePicker } from 'antd'
import { NumInput } from '../../../components/NumInput'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { DeptSelect, StatusTag } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { ATT_STATUS, fdate, iso, num } from '../../../utils/format'
import { sg, SuggestInput } from '../../../components/Suggest'
import { Dock, Swap } from '../../../app/motion'

type Geo = { in: string | null; in_dist: number | null; in_site: string | null; out: string | null; out_dist: number | null; out_site: string | null }
type Row = { geo?: Geo; employee_id: number; emp_code: string; full_name: string; dept_name: string; emp_type: string; shift_code: string | null; shift_start: string | null; shift_end: string | null; day_off: boolean; status: string | null; check_in: string | null; check_out: string | null; work_value: number | null; ot_hours: number | null; source: string | null; note: string | null }
type Edit = { status?: string; check_in?: string; check_out?: string; ot_hours?: number; note?: string }

/** Lấy vị trí hiện tại (tối đa 8 giây). Không cho phép / không có GPS → trả rỗng, máy chủ quyết định theo ATT_GEO_MODE. */
function getPosition(): Promise<{ lat?: number; lng?: number; acc?: number }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({})
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      () => resolve({}),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
    )
  })
}

/** Nhãn vị trí khi chấm công: trong vùng / ngoài vùng / không có GPS. */
export function GeoTag({ st, dist, site }: { st?: string | null; dist?: number | null; site?: string | null }) {
  if (!st) return null
  if (st === 'OK') return <Tag color="green" title={site ?? ''}>📍 {site ?? 'trong vùng'}</Tag>
  if (st === 'OUTSIDE') return <Tag color="red" title={`Cách ${site} ${dist} m`}>📍 ngoài vùng {dist != null ? `${dist} m` : ''}</Tag>
  return <Tag color="orange">📍 không có GPS</Tag>
}

/** Thẻ "Chấm công của tôi": nút vào/ra ca lớn, giờ server, vị trí GPS, quỹ phép năm. */
export function MyAttendanceCard() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['att-me'], queryFn: () => api.get<any>('/attendance/me?days=7') })
  const [now, setNow] = useState(dayjs())
  useEffect(() => { const t = setInterval(() => setNow(dayjs()), 1000); return () => clearInterval(t) }, [])
  const act = useMutation({
    mutationFn: async (k: 'check-in' | 'check-out') => {
      const pos = q.data?.geo_mode && q.data.geo_mode !== 'OFF' ? await getPosition() : {}
      return api.post(`/attendance/${k}`, pos)
    },
    onSuccess: (r: any) => {
      const where = r.geo?.status === 'OUTSIDE' ? ` — ngoài vùng chấm công (cách ${r.geo.site} ${r.geo.dist_m} m), quản lý sẽ thấy cảnh báo` : r.geo?.status === 'NO_GPS' ? ' — không lấy được vị trí' : ''
      const txt = r.check_in ? `Đã vào ca lúc ${r.check_in}` : `Đã ra ca lúc ${r.check_out}${r.ot_hours ? ` · OT ${r.ot_hours}h` : ''}`
      if (where) message.warning(txt + where, 6)
      else message.success(txt)
      qc.invalidateQueries({ queryKey: ['att-me'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); qc.invalidateQueries({ queryKey: ['att-daily'] })
    },
    onError: (e: any) => message.error(e.message),
  })
  const rows: any[] = q.data?.rows ?? []
  const today = rows.find((r) => r.date === iso(dayjs()))
  const canAct = can('1101', 'A')
  return (
    <div>
      <div className="m-card" style={{ padding: 18, textAlign: 'center' }}>
        <div className="muted small">{now.format('dddd, DD/MM/YYYY')}</div>
        <div className="m-clock" style={{ margin: '6px 0' }}>{now.format('HH:mm:ss')}</div>
        <div style={{ marginBottom: 12 }}>{q.data?.today_shift ? <Tag color="blue">Ca {q.data.today_shift}</Tag> : <Tag>Hôm nay không có lịch ca</Tag>}</div>
        {canAct && (!today?.check_in ? (
          <Button type="primary" className="m-big" loading={act.isPending} onClick={() => act.mutate('check-in')} data-testid="check-in">VÀO CA</Button>
        ) : !today?.check_out ? (
          <>
            <div style={{ marginBottom: 8 }}>Đã vào lúc <b>{today.check_in}</b></div>
            <Button type="primary" className="m-big" danger loading={act.isPending} onClick={() => act.mutate('check-out')} data-testid="check-out">RA CA</Button>
          </>
        ) : (
          <div className="pill p-ok" style={{ fontSize: 15, padding: '8px 14px' }}>Đã chấm công hôm nay: {today.check_in} → {today.check_out}{today.ot_hours ? ` · OT ${today.ot_hours}h` : ''}</div>
        ))}
        <div className="small muted" style={{ marginTop: 10 }}>Giờ ghi nhận theo giờ máy chủ{q.data?.geo_mode && q.data.geo_mode !== 'OFF' ? ' · cần bật định vị (GPS)' : ''}.</div>
      </div>
      {q.data?.leave && (
        <div className="m-card" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }} data-testid="leave-balance">
          <span><b>Phép năm {q.data.leave.year}</b><div className="small muted">được {num(q.data.leave.entitled)} · đã nghỉ {num(q.data.leave.used)}{q.data.leave.pending ? ` · chờ duyệt ${num(q.data.leave.pending)}` : ''}</div></span>
          <span style={{ fontSize: 22, fontWeight: 700, color: q.data.leave.remaining <= 0 ? 'var(--bad)' : 'var(--ok)' }}>{num(q.data.leave.remaining)}<span className="small muted" style={{ fontWeight: 400 }}> ngày còn</span></span>
        </div>
      )}
      <div className="small muted" style={{ margin: '4px 6px 6px', fontWeight: 700 }}>7 NGÀY GẦN ĐÂY</div>
      <div className="m-card">
        {rows.map((r) => (
          <div key={r.date} className="m-row" style={{ minHeight: 54 }}>
            <div className="mid">
              <div className="tt">{dayjs(r.date).format('ddd DD/MM')} {r.shift_code && <span className="small muted">· ca {r.shift_code}</span>}</div>
              <div className="st">{r.check_in ? `${r.check_in} → ${r.check_out ?? '…'}` : '—'}{r.ot_hours > 0 ? ` · OT ${r.ot_hours}h` : ''}{r.adjust_status === 'PENDING' ? ' · đang xin điều chỉnh' : ''}</div>
            </div>
            <div className="rt">{r.status ? <StatusTag map={ATT_STATUS} v={r.status} /> : <span className="muted small">chưa có</span>}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Điểm danh theo ngày cho tổ / phòng (desktop: bảng; mobile: thẻ với 4 nút trạng thái). */
export function DailyBoard() {
  const { message } = App.useApp()
  const mobile = useMobile()
  const { can } = useAuth()
  const [date, setDate] = useState(dayjs())
  const [dept, setDept] = useState<number | undefined>()
  const [kw, setKw] = useState('')
  const [edits, setEdits] = useState<Record<number, Edit>>({})
  const q = useQuery({ queryKey: ['att-daily', iso(date), dept], queryFn: () => api.get<any>('/attendance/daily' + qs({ date: iso(date), dept_id: dept })) })
  useEffect(() => setEdits({}), [q.data])
  const rows: Row[] = q.data?.rows ?? []
  const editable = q.data?.editable && can('1101', 'E')
  const list = useMemo(() => rows.filter((r) => !kw || (r.full_name + r.emp_code).toLowerCase().includes(kw.toLowerCase())), [rows, kw])
  const val = (r: Row) => ({ status: r.status ?? undefined, check_in: r.check_in ?? undefined, check_out: r.check_out ?? undefined, ot_hours: r.ot_hours ?? 0, note: r.note ?? '', ...edits[r.employee_id] })
  const set = (id: number, e: Edit) => setEdits((x) => ({ ...x, [id]: { ...x[id], ...e } }))
  const save = useMutation({
    mutationFn: () => api.put('/attendance/daily', {
      date: iso(date),
      items: Object.entries(edits).map(([id, e]) => {
        const r = rows.find((x) => x.employee_id === Number(id))!
        const v = { ...val(r), ...e }
        return { employee_id: Number(id), status: v.status, check_in: v.check_in ?? '', check_out: v.check_out ?? '', ot_hours: v.ot_hours ?? 0, note: v.note ?? '' }
      }).filter((x) => x.status),
    }),
    onSuccess: (r: any) => { message.success(`Đã lưu ${r.count} người`); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const allPresent = () => {
    const e: Record<number, Edit> = { ...edits }
    rows.forEach((r) => { if (!r.status && !e[r.employee_id]?.status && !r.day_off) e[r.employee_id] = { ...e[r.employee_id], status: 'PRESENT' } })
    setEdits(e)
  }
  const n = Object.keys(edits).length
  const stats = rows.reduce((a, r) => { const s = val(r).status ?? 'NONE'; a[s] = (a[s] ?? 0) + 1; return a }, {} as Record<string, number>)
  const head = (
    <Space wrap style={{ marginBottom: 12 }}>
      <DatePicker value={date} onChange={(d) => d && setDate(d)} format="DD/MM/YYYY" allowClear={false} inputReadOnly={mobile} disabledDate={(d) => d.isAfter(dayjs(), 'day')} />
      <DeptSelect feature="1101" value={dept} onChange={setDept} style={mobile ? { width: '100%' } : undefined} />
      <Input.Search allowClear placeholder="Tìm tên / mã" onChange={(e) => setKw(e.target.value)} style={{ width: mobile ? '100%' : 200 }} />
    </Space>
  )
  const warn = q.data && !q.data.editable && <Alert type={q.data.locked ? 'error' : 'warning'} showIcon style={{ marginBottom: 12 }} message={q.data.reason || 'Không sửa được ngày này'} />
  const summary = (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
      <span className="pill p-mute">Tổng {rows.length}</span>
      <span className="pill p-ok">Có mặt {stats.PRESENT ?? 0}</span>
      <span className="pill p-warn">Nửa {stats.HALF ?? 0}</span>
      <span className="pill p-bad">Vắng {stats.ABSENT ?? 0}</span>
      <span className="pill p-leave">Phép {stats.LEAVE ?? 0}</span>
      <span className="pill p-mute">Chưa chấm {stats.NONE ?? 0}</span>
    </div>
  )
  if (mobile) {
    return (
      <div style={{ paddingBottom: n ? 70 : 0 }}>
        {head}{warn}{summary}
        {editable && <Button block onClick={allPresent} style={{ marginBottom: 10, height: 44 }}>Đánh “Có mặt” cho người chưa chấm</Button>}
        {list.map((r) => {
          const v = val(r)
          return (
            <div key={r.employee_id} className="m-card" style={{ padding: 12, outline: edits[r.employee_id] ? '2px dashed var(--half)' : undefined }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <div><b>{r.full_name}</b><div className="small muted">{r.emp_code} · {r.shift_code ? `ca ${r.shift_code} ${r.shift_start}` : r.day_off ? 'nghỉ' : 'chưa xếp ca'}</div></div>
                <div className="small muted" style={{ textAlign: 'right' }}>{v.check_in && `${v.check_in}→${v.check_out ?? ''}`}<div><GeoTag st={r.geo?.in} dist={r.geo?.in_dist} site={r.geo?.in_site} /></div></div>
              </div>
              <div className="att-btns">
                {Object.entries(ATT_STATUS).map(([k, s]) => (
                  <button key={k} disabled={!editable} className={(v.status === k ? 'on ' : '') + k} onClick={() => set(r.employee_id, { status: k })}>{s.t}</button>
                ))}
              </div>
            </div>
          )
        })}
        {list.length === 0 && <Empty description="Không có nhân viên" />}
        {n > 0 && (
          <Dock><div className="m-bar">
            <Button onClick={() => setEdits({})}>Bỏ</Button>
            <Button type="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="att-save">Lưu {n} người</Button>
          </div></Dock>
        )}
      </div>
    )
  }
  const tp = (v?: string) => (v ? dayjs(v, 'HH:mm') : null)
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        {head}
        <Space>
          {editable && <Button onClick={allPresent}>Có mặt cho người chưa chấm</Button>}
          {n > 0 && <Button onClick={() => setEdits({})}>Bỏ thay đổi</Button>}
          <Button type="primary" disabled={!n || !editable} loading={save.isPending} onClick={() => save.mutate()} data-testid="att-save">Lưu {n ? `(${n})` : ''}</Button>
        </Space>
      </div>
      {warn}{summary}
      <div className="card">
        <Table rowKey="employee_id" size="small" pagination={false} dataSource={list} loading={q.isFetching} scroll={{ x: 'max-content' }}
          rowClassName={(r) => (edits[r.employee_id] ? 'ant-table-row-selected' : '')}
          columns={[
            { title: 'Nhân viên', width: 220, render: (_, r) => <div><b>{r.full_name}</b><div className="small muted">{r.emp_code} · {r.dept_name}</div></div> },
            { title: 'Ca', width: 110, render: (_, r) => (r.shift_code ? <Tag>{r.shift_code} {r.shift_start}–{r.shift_end}</Tag> : r.day_off ? <span className="muted">Nghỉ</span> : <span className="muted">—</span>) },
            { title: 'Trạng thái', width: 330, render: (_, r) => (
              <Segmented size="small" disabled={!editable} value={val(r).status ?? ''} onChange={(s) => set(r.employee_id, { status: s as string })}
                options={Object.entries(ATT_STATUS).map(([k, s]) => ({ value: k, label: s.t, className: `seg-${k}` }))} data-testid={`att-${r.emp_code}`} />
            ) },
            { title: 'Vị trí', width: 130, render: (_, r) => <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}><GeoTag st={r.geo?.in} dist={r.geo?.in_dist} site={r.geo?.in_site} />{r.geo?.out && r.geo.out !== r.geo.in && <GeoTag st={r.geo.out} dist={r.geo.out_dist} site={r.geo.out_site} />}</div> },
            { title: 'Vào', width: 110, render: (_, r) => <TimePicker size="small" format="HH:mm" disabled={!editable} value={tp(val(r).check_in)} onChange={(t) => set(r.employee_id, { check_in: t ? t.format('HH:mm') : '' })} needConfirm={false} /> },
            { title: 'Ra', width: 110, render: (_, r) => <TimePicker size="small" format="HH:mm" disabled={!editable} value={tp(val(r).check_out)} onChange={(t) => set(r.employee_id, { check_out: t ? t.format('HH:mm') : '' })} needConfirm={false} /> },
            { title: 'OT (giờ)', width: 90, render: (_, r) => <NumInput size="small" min={0} max={16} step={0.5} disabled={!editable} value={val(r).ot_hours} onChange={(v) => set(r.employee_id, { ot_hours: v ?? 0 })} style={{ width: 70 }} /> },
            { title: 'Công', width: 60, align: 'right', render: (_, r) => num(r.work_value) },
            { title: 'Nguồn', width: 90, dataIndex: 'source', render: (v) => v && <span className="small muted">{({ SELF: 'Tự chấm', MANAGER: 'Quản lý', ADJUST: 'Điều chỉnh', IMPORT: 'Import' } as Record<string, string>)[v] ?? v}</span> },
            { title: 'Ghi chú', render: (_, r) => <SuggestInput size="small" source={sg.key('att.note')} disabled={!editable} value={val(r).note} onChange={(v) => set(r.employee_id, { note: v })} style={{ minWidth: 160 }} /> },
          ]} />
      </div>
    </div>
  )
}

/** 1101 Chấm công ngày */
export function AttendancePage() {
  const { me, scope, can } = useAuth()
  const mobile = useMobile()
  const nav = useNavigate()
  const team = scope('1101') !== 'SELF' && can('1101', 'E')
  const [tab, setTab] = useState<'me' | 'team'>(me?.employee_id ? 'me' : 'team')
  if (mobile) {
    return (
      <div>
        {can('1108') && <Button block size="large" icon={<TeamOutlined />} style={{ marginBottom: 12 }} onClick={() => nav('/f/1108')}>Chấm công thời vụ</Button>}
        {team && me?.employee_id && (
          <Segmented block value={tab} onChange={(v) => setTab(v as any)} style={{ marginBottom: 12 }} size="large"
            options={[{ value: 'me', label: 'Của tôi' }, { value: 'team', label: 'Điểm danh tổ' }]} />
        )}
        <Swap k={tab} i={['me', 'team'].indexOf(tab)}>{tab === 'me' && me?.employee_id ? <MyAttendanceCard /> : team ? <DailyBoard /> : <Empty description="Tài khoản chưa gắn nhân viên" />}</Swap>
      </div>
    )
  }
  return (
    <div>
      <PageHeader code="1101" title="Chấm công ngày" desc={team ? 'Điểm danh theo ngày cho nhân viên trong phạm vi của bạn. Ô viền vàng = chưa lưu.' : 'Vào/ra ca của bạn.'} />
      {team ? (
        <div className="grid2" style={{ gridTemplateColumns: me?.employee_id ? 'minmax(0,1fr) 340px' : 'minmax(0,1fr)' }}>
          <DailyBoard />
          {me?.employee_id && <div><MyAttendanceCard /></div>}
        </div>
      ) : me?.employee_id ? <div style={{ maxWidth: 460 }}><MyAttendanceCard /></div> : <Empty description="Tài khoản chưa gắn nhân viên" />}
      <div className="small muted" style={{ marginTop: 12 }}>Hôm nay {fdate(new Date())}</div>
    </div>
  )
}
