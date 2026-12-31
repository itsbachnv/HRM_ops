import { App, Button, Empty, Popover, Space, Table, Tag, Tooltip } from 'antd'
import { LeftOutlined, RightOutlined, SaveOutlined, CopyOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { DeptSelect, useShifts } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { iso } from '../../../utils/format'
import { Dock } from '../../../app/motion'

type Row = { employee_id: number; emp_code: string; full_name: string; dept_name: string; cells: Record<string, number> }

/** 1304 Xếp ca: lưới nhân viên × ngày (tuần). Bấm ô chọn ca, có thể chọn ca rồi "tô" nhiều ô. */
export function ScheduleBoardPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const mobile = useMobile()
  const [from, setFrom] = useState(dayjs().startOf('week').add(dayjs().day() === 0 ? -6 : 1, 'day'))
  const [dept, setDept] = useState<number | undefined>()
  const [brush, setBrush] = useState<number | null | undefined>(undefined)
  const [changes, setChanges] = useState<Record<string, number | null>>({})
  const shifts = useShifts().data ?? []
  const days = Array.from({ length: 7 }, (_, i) => from.add(i, 'day'))
  const q = useQuery({
    queryKey: ['schedule', iso(from), dept],
    queryFn: () => api.get<{ rows: Row[] }>('/schedule' + qs({ from: iso(from), to: iso(days[6]), dept_id: dept })),
  })
  useEffect(() => setChanges({}), [q.data])
  const canEdit = can('1304', 'E') || can('1304', 'A')
  const shiftById = useMemo(() => Object.fromEntries(shifts.map((s) => [s.id, s])), [shifts])
  const key = (e: number, d: string) => `${e}|${d}`
  const cellVal = (r: Row, d: string): number | null | undefined => {
    const k = key(r.employee_id, d)
    if (k in changes) return changes[k]
    return d in (r.cells ?? {}) ? (r.cells[d] === 0 ? null : r.cells[d]) : undefined
  }
  const setCell = (e: number, d: string, v: number | null) => setChanges((c) => ({ ...c, [key(e, d)]: v }))
  const save = async () => {
    const body = Object.entries(changes).map(([k, v]) => {
      const [e, d] = k.split('|')
      return { employee_id: Number(e), work_date: d, shift_id: v }
    })
    try {
      const r = await api.put('/schedule', body)
      message.success(`Đã lưu ${r.count} ô`)
      q.refetch()
    } catch (e: any) {
      message.error(e.message)
    }
  }
  const copyPrev = async () => {
    try {
      const prev = await api.get<{ rows: Row[] }>('/schedule' + qs({ from: iso(from.subtract(7, 'day')), to: iso(from.subtract(1, 'day')), dept_id: dept }))
      const c: Record<string, number | null> = {}
      prev.rows.forEach((r) => Object.entries(r.cells ?? {}).forEach(([d, v]) => { c[key(r.employee_id, iso(dayjs(d).add(7, 'day')))] = v === 0 ? null : v }))
      setChanges(c)
      message.info('Đã chép lịch tuần trước vào lưới — kiểm tra rồi bấm Lưu')
    } catch (e: any) {
      message.error(e.message)
    }
  }
  const nChanges = Object.keys(changes).length
  const cellView = (v: number | null | undefined) => {
    if (v === undefined) return <span className="muted">·</span>
    if (v === null) return <span className="muted small">Nghỉ</span>
    const s = shiftById[v]
    return <Tag style={{ background: s?.color, color: s?.is_night ? '#fff' : s?.color && '#0f1e3a', margin: 0, minWidth: 34, textAlign: 'center' }}>{s?.code ?? v}</Tag>
  }
  const picker = (r: Row, d: string) => (
    <Space wrap style={{ maxWidth: 260 }}>
      {shifts.map((s) => <Button key={s.id} size="small" onClick={() => setCell(r.employee_id, d, s.id)} style={{ background: s.color, color: s.is_night ? '#fff' : '#0f1e3a' }}>{s.code} {s.start_time}</Button>)}
      <Button size="small" onClick={() => setCell(r.employee_id, d, null)}>Nghỉ</Button>
    </Space>
  )
  const cell = (r: Row, d: dayjs.Dayjs) => {
    const k = iso(d)
    const v = cellVal(r, k)
    const changed = key(r.employee_id, k) in changes
    const content = <div style={{ cursor: canEdit ? 'pointer' : undefined, padding: 4, borderRadius: 6, outline: changed ? '2px dashed var(--half)' : undefined }} data-testid={`cell-${r.employee_id}-${k}`}
      onClick={() => { if (canEdit && brush !== undefined) setCell(r.employee_id, k, brush) }}>{cellView(v)}</div>
    if (!canEdit || brush !== undefined) return <Tooltip title={changed ? 'Chưa lưu' : undefined}>{content}</Tooltip>
    return <Popover trigger="click" content={picker(r, k)}>{content}</Popover>
  }
  return (
    <div>
      <PageHeader code="1304" title="Xếp ca" desc="Chọn “cọ” ca rồi bấm vào các ô để tô nhanh, hoặc bấm từng ô để chọn. Thay đổi chỉ ghi khi bấm Lưu."
        actions={<>
          <DeptSelect feature="1304" value={dept} onChange={setDept} />
          <Button icon={<LeftOutlined />} onClick={() => setFrom(from.subtract(7, 'day'))} aria-label="Tuần trước" />
          <b className="sg" style={{ alignSelf: 'center' }}>{from.format('DD/MM')} – {days[6].format('DD/MM/YYYY')}</b>
          <Button icon={<RightOutlined />} onClick={() => setFrom(from.add(7, 'day'))} aria-label="Tuần sau" />
        </>} />
      {canEdit && (
        <div className="card pad" style={{ marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <b>Cọ:</b>
          <Button type={brush === undefined ? 'primary' : 'default'} size="small" onClick={() => setBrush(undefined)}>Tắt (chọn từng ô)</Button>
          {shifts.map((s) => (
            <Button key={s.id} size="small" onClick={() => setBrush(s.id)} data-testid={`brush-${s.code}`}
              style={{ background: s.color, color: s.is_night ? '#fff' : '#0f1e3a', outline: brush === s.id ? '2px solid var(--brand)' : undefined }}>{s.code} · {s.name}</Button>
          ))}
          <Button size="small" onClick={() => setBrush(null)} style={{ outline: brush === null ? '2px solid var(--brand)' : undefined }}>Nghỉ</Button>
          <span style={{ flex: 1 }} />
          <Button icon={<CopyOutlined />} onClick={copyPrev}>Chép tuần trước</Button>
          {!mobile && nChanges > 0 && <Button onClick={() => setChanges({})}>Bỏ thay đổi</Button>}
          {!mobile && <Button type="primary" icon={<SaveOutlined />} disabled={!nChanges} onClick={save} data-testid="schedule-save">Lưu {nChanges ? `(${nChanges})` : ''}</Button>}
        </div>
      )}
      <div className="card">
        {(q.data?.rows ?? []).length === 0 && !q.isLoading ? <Empty style={{ padding: 30 }} description="Không có nhân viên trong phạm vi" /> : mobile ? (
          <div className="dt">
            {(q.data?.rows ?? []).map((r) => (
              <div key={r.employee_id} className="dt-card">
                <b>{r.full_name}</b> <span className="small muted">{r.emp_code} · {r.dept_name}</span>
                <div className="wkm">
                  {days.map((d) => (
                    <div key={iso(d)}>
                      <div className="dh" style={{ color: d.day() === 0 ? 'var(--bad)' : undefined }}>{['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.day()]}<br />{d.date()}</div>
                      <div className="cellbox">{cell(r, d)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Table rowKey="employee_id" size="small" pagination={false} loading={q.isFetching} dataSource={q.data?.rows ?? []} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Nhân viên', fixed: 'left', width: 220, render: (_, r) => <div><b>{r.full_name}</b><div className="small muted">{r.emp_code} · {r.dept_name}</div></div> },
              ...days.map((d) => ({
                title: <div style={{ textAlign: 'center', color: d.day() === 0 ? 'var(--bad)' : undefined }}>{['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.day()]}<div className="small">{d.format('DD/MM')}</div></div>,
                width: 86,
                align: 'center' as const,
                render: (_: any, r: Row) => cell(r, d),
              })),
            ]} />
        )}
      </div>
      {mobile && nChanges > 0 && (
        <><div style={{ height: 76 }} /><Dock><div className="m-bar">
          <Button onClick={() => setChanges({})}>Bỏ thay đổi</Button>
          <Button type="primary" icon={<SaveOutlined />} onClick={save} data-testid="schedule-save">Lưu {nChanges} ô</Button>
        </div></Dock></>
      )}
    </div>
  )
}
