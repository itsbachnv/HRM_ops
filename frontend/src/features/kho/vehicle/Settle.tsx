import { Alert, App, Button, DatePicker, Empty, Image, Input, Segmented, Select, Space, Table, Tag, Tooltip } from 'antd'
import { Modal } from '../../../components/Modal'
import { NumInput } from '../../../components/NumInput'
import { DataTable } from '../../../components/DataTable'
import { CheckOutlined, DownloadOutlined, LockOutlined, UnlockOutlined, WarningOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, download, fileUrl, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { StatusTag } from '../../../components/common'
import { PageHeader } from '../../../components/PageHeader'
import { fdatetime, iso, money, num, VT_STATUS } from '../../../utils/format'
import { Dock, Swap } from '../../../app/motion'

export type Partner = { id: number; code: string; name: string; lo_mode: 'PER_UNIT' | 'PERCENT' | 'NONE'; lo_kg_each: number | null; lo_percent: number | null; unit_price: number | null; price_unit: 'KG' | 'TON' }

export function usePartners() {
  return useQuery({ queryKey: ['vt-partners'], queryFn: () => api.get<Partner[]>('/vehicle/partners'), staleTime: 60_000 })
}

const amt = (kg: number, price: number, unit: string) => Math.round(unit === 'KG' ? kg * price : (kg / 1000) * price)

/** Tính trừ lồ giống backend (Compute) để xem trước khi lưu. */
export function calcLo(v: Record<string, any>) {
  const has = (x: any) => x !== null && x !== undefined && x !== ''
  const loKg = has(v.lo_count) && has(v.lo_kg_each) ? Math.round(Number(v.lo_count) * Number(v.lo_kg_each) * 1000) / 1000 : has(v.lo_kg) ? Number(v.lo_kg) : null
  if (!has(v.net_kg)) return { loKg, netAfter: null, gross: null, loAmount: null, after: null }
  const netAfter = Number(v.net_kg) - (loKg ?? 0)
  if (!has(v.unit_price)) return { loKg, netAfter, gross: null, loAmount: null, after: null }
  const unit = v.price_unit ?? 'TON'
  const gross = has(v.amount) ? Number(v.amount) : amt(Number(v.net_kg), Number(v.unit_price), unit)
  const loAmount = amt(loKg ?? 0, Number(v.unit_price), unit)
  return { loKg, netAfter, gross, loAmount, after: gross - loAmount }
}

export function PartnerSelect({ value, onChange, disabled, allowUnassigned, style, size, testId }: {
  value?: number | null; onChange: (id: number | null, p?: Partner) => void; disabled?: boolean; allowUnassigned?: boolean; style?: any; size?: 'small' | 'middle'; testId?: string
}) {
  const q = usePartners()
  const opts = (q.data ?? []).map((p) => ({ value: p.id, label: p.name, p }))
  return (
    <Select allowClear showSearch optionFilterProp="label" size={size} placeholder="Chọn công ty" value={value ?? undefined} disabled={disabled} loading={q.isLoading}
      style={{ minWidth: 180, ...style }} data-testid={testId}
      notFoundContent={<span className="small muted">Chưa có công ty — thêm ở 1507</span>}
      options={allowUnassigned ? [{ value: 0, label: '(chưa gán công ty)' } as any, ...opts] : opts}
      onChange={(id) => onChange(id ?? null, (q.data ?? []).find((p) => p.id === id))} />
  )
}

/** Khối "Công ty & trừ lồ" trong màn soát 1502. */
export function PartnerLoBox({ v, set, editable, t }: { v: Record<string, any>; set: (f: string, x: any) => void; editable: boolean; t: any }) {
  const c = calcLo(v)
  const usePercent = v.lo_count === null || v.lo_count === undefined
  return (
    <div className="fld" style={{ background: 'var(--brand-tint-2)' }}>
      <b className="small">Công ty & trừ lồ</b>
      {(t.driver_lo_count != null || t.driver_note) && (
        <div className="small" style={{ margin: '4px 0' }}>Lái xe khai{t.uploaded_by ? ` (${t.uploaded_by})` : ''}: {t.driver_lo_count != null && <Tag>{num(t.driver_lo_count, 0)} lồ</Tag>}{t.driver_note}</div>
      )}
      {['lo_kg', 'lo_count'].filter((f) => t.confidence?.[f] !== undefined && !t.touched?.includes(f)).map((f) => (
        <div key={f} className="small" style={{ color: 'var(--warn)', margin: '4px 0' }}>
          AI đọc {f === 'lo_kg' ? 'số kg trừ' : 'số lồ'} từ chữ viết tay trên phiếu ({Math.round(t.confidence[f] * 100)}%) — đối chiếu ảnh trước khi duyệt.
        </div>
      ))}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginTop: 6 }}>
        <div style={{ gridColumn: '1 / -1' }}>
          <PartnerSelect value={v.partner_id} disabled={!editable} style={{ width: '100%' }} testId="vt-partner"
            onChange={(id, p) => {
              set('partner_id', id)
              if (p?.lo_mode === 'PER_UNIT' && p.lo_kg_each != null) set('lo_kg_each', p.lo_kg_each)
              if (p?.lo_mode === 'PERCENT' && p.lo_percent != null && v.net_kg) { set('lo_count', null); set('lo_kg', Math.round(v.net_kg * p.lo_percent * 10) / 1000) }
              if (p?.unit_price != null && (v.unit_price === null || v.unit_price === undefined)) { set('unit_price', p.unit_price); set('price_unit', p.price_unit) }
            }} />
          {!v.partner_id && v.customer && <div className="small muted">Trên phiếu ghi: “{v.customer}” — chọn công ty tương ứng (thêm tên này vào “Tên khác” ở 1507 để lần sau tự nhận).</div>}
        </div>
        <div><span className="small muted">Số lồ</span>
          <NumInput min={0} value={v.lo_count} onChange={(x) => set('lo_count', x)} disabled={!editable} style={{ width: '100%' }} inputMode="decimal" data-testid="vt-lo_count" /></div>
        <div><span className="small muted">Kg / lồ</span>
          <NumInput min={0} value={v.lo_kg_each} onChange={(x) => set('lo_kg_each', x)} disabled={!editable} style={{ width: '100%' }} inputMode="decimal" data-testid="vt-lo_kg_each" /></div>
        <div><span className="small muted">Trừ lồ (kg){!usePercent && ' = số lồ × kg/lồ'}</span>
          <NumInput min={0} value={usePercent ? v.lo_kg : c.loKg} onChange={(x) => set('lo_kg', x)} disabled={!editable || !usePercent} style={{ width: '100%' }}
            data-testid="vt-lo_kg" /></div>
      </div>
      <table className="small" style={{ width: '100%', marginTop: 8 }}>
        <tbody>
          <tr><td className="muted">KL cân tổng</td><td style={{ textAlign: 'right' }}>{num(v.net_kg, 2)} kg</td><td className="muted" style={{ paddingLeft: 12 }}>Thành tiền gốc</td><td style={{ textAlign: 'right' }}>{money(c.gross)}</td></tr>
          <tr><td className="muted">Trừ lồ</td><td style={{ textAlign: 'right' }}>− {num(c.loKg ?? 0, 2)} kg</td><td className="muted" style={{ paddingLeft: 12 }}>Tiền lồ</td><td style={{ textAlign: 'right' }}>− {money(c.loAmount ?? 0)}</td></tr>
          <tr><td><b>KL sau trừ lồ</b></td><td style={{ textAlign: 'right' }}><b data-testid="vt-net-after">{num(c.netAfter, 2)}</b> kg</td><td style={{ paddingLeft: 12 }}><b>Sau trừ lồ</b></td><td style={{ textAlign: 'right' }}><b data-testid="vt-amount-after">{money(c.after)}</b></td></tr>
        </tbody>
      </table>
    </div>
  )
}

/** Ô số sửa ngay trên bảng: lưu khi rời ô / Enter nếu giá trị đổi. */
function NumCell({ value, onSave, disabled, width = 90, money: isMoney }: { value: number | null; onSave: (v: number | null) => void; disabled?: boolean; width?: number; money?: boolean }) {
  const [v, setV] = useState<number | null>(value)
  useEffect(() => setV(value), [value])
  const commit = () => { if ((v ?? null) !== (value ?? null)) onSave(v ?? null) }
  if (disabled) return <span>{isMoney ? money(value) : num(value, 2)}</span>
  return <NumInput size="small" min={0} value={v} onChange={(x) => setV(x as number | null)} onBlur={commit} onPressEnter={commit} style={{ width }} money={isMoney} />
}

const SkippedList = ({ list }: { list: any[] }) => (
  <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 300, overflow: 'auto' }}>
    {list.map((s, i) => <li key={i}><b>{s.ticket_no || `#${s.id}`}</b>: {s.reason}</li>)}
  </ul>
)

/** 1505 Duyệt phiếu cuối ngày: sửa nhanh công ty / số lồ / đơn giá, chọn nhiều hoặc duyệt tất cả. */
export function DailyApprovePage() {
  const { message, modal } = App.useApp()
  const { can } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const mobile = useMobile()
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs(), dayjs()])
  const [status, setStatus] = useState('REVIEW')
  const [partner, setPartner] = useState<number | null>(null)
  const [sel, setSel] = useState<number[]>([])
  const p = { from: iso(range[0]), to: iso(range[1]), status: status === 'ALL' ? '' : status, partner_id: partner ?? '' }
  const q = useQuery({ queryKey: ['vt-daily', p], queryFn: () => api.get<any>('/vehicle/daily' + qs(p)), refetchInterval: 30000 })
  const rows: any[] = q.data?.rows ?? []
  useEffect(() => setSel((s) => s.filter((id) => rows.some((r) => r.id === id && r.status === 'REVIEW'))), [q.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const canEdit = can('1505', 'E')
  const canApprove = can('1505', 'P')
  const refresh = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['badges'] }); qc.invalidateQueries({ queryKey: ['vt-tickets'] }) }
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: any }) => api.patch(`/vehicle/tickets/${id}/quick`, body),
    onSuccess: () => q.refetch(),
    onError: (e: any) => { message.error(e.message); q.refetch() },
  })
  const approve = useMutation({
    mutationFn: (body: any) => api.post<{ approved: number; skipped: any[] }>('/vehicle/daily/approve', body),
    onSuccess: (r) => {
      setSel([])
      refresh()
      if (r.skipped.length) modal.warning({ title: `Đã duyệt ${r.approved} phiếu — ${r.skipped.length} phiếu chưa duyệt được`, content: <SkippedList list={r.skipped} />, width: 560 })
      else message.success(`Đã duyệt ${r.approved} phiếu`)
    },
    onError: (e: any) => message.error(e.message),
  })
  const extract = useMutation({
    mutationFn: () => api.post<{ count: number }>('/vehicle/uploads/extract'),
    onSuccess: (r) => { message.success(`Đang bóc tách ${r.count} ảnh`); refresh() },
    onError: (e: any) => message.error(e.message),
  })
  const waiting = rows.filter((r) => r.waiting)
  const review = rows.filter((r) => r.status === 'REVIEW')
  const confirmed = rows.filter((r) => r.status === 'CONFIRMED')
  const ready = (r: any) => r.status === 'REVIEW' && !r.issues.some((i: any) => i.hard) && r.partner_id && r.net_kg != null && (r.amount != null || r.unit_price != null)
  const sumAfter = confirmed.reduce((a, r) => a + (r.amount_after ?? 0), 0)
  const sumKg = confirmed.reduce((a, r) => a + (r.net_after_kg ?? 0), 0)
  const save = (id: number, body: any) => patch.mutate({ id, body })
  const older = q.data?.older_review ?? 0
  const b = q.data?.blockers

  const columns: any[] = [
    { title: '', m: 'media', dataIndex: 'file_id', width: 56, fixed: 'left', render: (v: number) => v ? <Image src={fileUrl(v)} width={44} height={44} style={{ objectFit: 'cover', borderRadius: 6 }} /> : null },
    { m: 'title', title: 'Mã phiếu', dataIndex: 'ticket_no', width: 120, fixed: 'left', render: (v: string, r: any) => <a onClick={() => nav(`/f/1502?id=${r.id}`)}>{v || `#${r.id}`}</a> },
    { m: 'sub', title: 'Giờ cân', dataIndex: 'weigh_time', width: 130, render: (v: string, r: any) => fdatetime(v || r.created_at) },
    { m: 'sub', title: 'Biển số', dataIndex: 'vehicle_plate', width: 105 },
    { m: 'wide', title: 'Công ty', dataIndex: 'partner_id', width: 200, render: (v: number, r: any) => r.status === 'REVIEW' && canEdit
      ? <PartnerSelect size="small" value={v} style={{ width: 190 }} onChange={(id) => save(r.id, { partner_id: id })} />
      : (r.partner_name ?? <Tag color="red">chưa gán</Tag>) },
    { m: 'sub', title: 'Hàng', dataIndex: 'goods_name', width: 120, ellipsis: true },
    { title: 'KL cân tổng (kg)', dataIndex: 'net_kg', width: 120, align: 'right', render: (v: number, r: any) => <NumCell value={v} disabled={r.status !== 'REVIEW' || !canEdit} width={105} money onSave={(x) => save(r.id, { net_kg: x })} /> },
    { title: 'Số lồ', dataIndex: 'lo_count', width: 85, align: 'right', render: (v: number, r: any) => <NumCell value={v} disabled={r.status !== 'REVIEW' || !canEdit} width={70} onSave={(x) => save(r.id, { lo_count: x })} /> },
    { title: 'Kg/lồ', dataIndex: 'lo_kg_each', width: 85, align: 'right', render: (v: number, r: any) => <NumCell value={v} disabled={r.status !== 'REVIEW' || !canEdit} width={70} onSave={(x) => save(r.id, { lo_kg_each: x })} /> },
    { m: undefined, title: 'Trừ lồ (kg)', dataIndex: 'lo_kg', width: 95, align: 'right', render: (v: number) => num(v, 2) },
    { title: 'KL sau trừ (kg)', dataIndex: 'net_after_kg', width: 115, align: 'right', render: (v: number) => <b>{num(v, 2)}</b> },
    { title: 'Đơn giá', dataIndex: 'unit_price', width: 125, align: 'right', render: (v: number, r: any) => <span><NumCell value={v} disabled={r.status !== 'REVIEW' || !canEdit} width={95} money onSave={(x) => save(r.id, { unit_price: x })} /><span className="small muted"> /{r.price_unit === 'KG' ? 'kg' : 'tấn'}</span></span> },
    { m: 'more', title: 'Tiền gốc', dataIndex: 'amount', width: 115, align: 'right', render: money },
    { m: 'more', title: 'Tiền lồ', dataIndex: 'lo_amount', width: 100, align: 'right', render: money },
    { m: 'right', title: 'Sau trừ lồ', dataIndex: 'amount_after', width: 125, align: 'right', render: (v: number) => <b>{money(v)}</b> },
    { title: 'Kiểm tra', m: 'wide', width: 210, mRender: (_: any, r: any) => r.waiting ? null : (r.status === 'REVIEW' && r.issues.length) || r.low_conf.length || r.driver_note ? (
      <div className="small">
        {r.status === 'REVIEW' && r.issues.map((i: any, k: number) => <div key={k} style={{ color: i.hard ? 'var(--bad)' : 'var(--warn)' }}>• {i.message}</div>)}
        {r.low_conf.length > 0 && <div style={{ color: 'var(--warn)' }}>• AI đọc kém: {r.low_conf.join(', ')} — mở phiếu để đối chiếu ảnh</div>}
        {r.driver_note && <div>Ghi chú: {r.driver_note}</div>}
      </div>
    ) : null, render: (_: any, r: any) => r.waiting ? null : (
      <Space size={2} wrap>
        {r.status === 'REVIEW' && (() => {
          const hard = r.issues.filter((i: any) => i.hard), soft = r.issues.filter((i: any) => !i.hard)
          const list = (xs: any[]) => <ul style={{ margin: 0, paddingLeft: 16 }}>{xs.map((i: any, k: number) => <li key={k}>{i.message}</li>)}</ul>
          return (<>
            {hard.length > 0 && <Tooltip title={list(hard)}><Tag color="red">{hard.length === 1 ? short(hard[0]) : `${hard.length} lỗi`}</Tag></Tooltip>}
            {soft.length > 0 && <Tooltip title={list(soft)}><Tag color="gold">{soft.length === 1 ? short(soft[0]) : `${soft.length} lưu ý`}</Tag></Tooltip>}
            {!hard.length && !soft.length && <Tag color="green">ổn</Tag>}
          </>)
        })()}
        {r.low_conf.length > 0 && <Tooltip title={`AI đọc kém: ${r.low_conf.join(', ')} — mở phiếu để đối chiếu ảnh`}><Tag icon={<WarningOutlined />} color="orange">đọc kém</Tag></Tooltip>}
        {r.driver_note && <Tooltip title={r.driver_note}><Tag>ghi chú</Tag></Tooltip>}
      </Space>
    ) },
    { m: 'more', title: 'Người gửi', dataIndex: 'uploaded_by', width: 100 },
    { m: 'tag', title: 'Trạng thái', dataIndex: 'status', width: 110, render: (v: string, r: any) => <span><StatusTag map={VT_STATUS} v={r.waiting ? 'WAITING' : v} />{r.settlement_code && <Tag icon={<LockOutlined />}>{r.settlement_code}</Tag>}</span> },
  ]

  return (
    <div>
      <PageHeader code="1505" title="Duyệt phiếu cuối ngày" desc="Kiểm tra công ty, số lồ, đơn giá rồi duyệt hàng loạt. Phiếu đã duyệt mới lên bảng kê hạch toán (1506)." actions={<>
        <DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as any)} format="DD/MM/YYYY" allowClear={false} />
        <Segmented value={status} onChange={(v) => setStatus(v as string)} options={[{ value: 'REVIEW', label: `Chờ duyệt` }, { value: 'CONFIRMED', label: 'Đã duyệt' }, { value: 'ALL', label: 'Tất cả' }]} />
        <PartnerSelect value={partner} allowUnassigned onChange={(id) => setPartner(id)} style={{ width: 200 }} />
      </>} />
      {older > 0 && (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={`Còn ${older} phiếu chờ duyệt của những ngày trước`}
          action={<Button size="small" onClick={() => { setRange([dayjs().subtract(60, 'day'), range[1]]); setStatus('REVIEW') }}>Xem tất cả</Button>} />
      )}
      {b && b.pending > 0 && <Alert type="info" showIcon style={{ marginBottom: 12 }} message={`${b.pending} ảnh đang được bóc tách — sẽ hiện ở đây khi xong`} />}
      {waiting.length > 0 && <Alert type="warning" showIcon style={{ marginBottom: 12 }} data-testid="vt-daily-waiting" message={`${waiting.length} phiếu mới có ảnh, chưa có số liệu`}
        description={<><div>{waiting.some((r) => r.can_extract) ? 'Bóc tách bằng AI, hoặc mở từng phiếu để nhập tay rồi duyệt.' : 'AI bóc tách đang tắt. Mở từng phiếu để nhập tay rồi duyệt.'}</div>
          {waiting.some((r) => r.can_extract) && (can('1501', 'A') || can('1502', 'E')) && <Button type="primary" style={{ marginTop: 8 }} loading={extract.isPending} onClick={() => extract.mutate()}>Bóc tách bằng AI</Button>}</>} />}
      <div className="grid-stats" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="l">Chờ duyệt</div><div className="v">{status === 'CONFIRMED' ? '—' : review.length}</div></div>
        <div className="stat"><div className="l">Sẵn sàng duyệt</div><div className="v">{review.filter(ready).length}</div></div>
        <div className="stat"><div className="l">Đã duyệt · KL sau trừ lồ</div><div className="v">{num(sumKg / 1000, 3)} tấn</div></div>
        <div className="stat"><div className="l">Đã duyệt · Thành tiền sau trừ lồ</div><div className="v">{money(sumAfter)}</div></div>
      </div>
      {canApprove && (
        <Space wrap style={{ marginBottom: 10 }}>
          {!mobile && <Button type="primary" icon={<CheckOutlined />} disabled={!sel.length} loading={approve.isPending && !approve.variables?.all}
            onClick={() => approve.mutate({ ids: sel })} data-testid="vt-approve-selected">Duyệt {sel.length || ''} phiếu đã chọn</Button>}
          <Button icon={<CheckOutlined />} disabled={!review.length} loading={approve.isPending && approve.variables?.all} data-testid="vt-approve-all"
            onClick={() => modal.confirm({
              title: `Duyệt tất cả phiếu chờ duyệt từ ${range[0].format('DD/MM')} đến ${range[1].format('DD/MM')}?`,
              content: 'Phiếu có lỗi, chưa có công ty hoặc thiếu số liệu sẽ được bỏ qua và liệt kê lý do.',
              okText: 'Duyệt tất cả', onOk: () => approve.mutateAsync({ all: true, from: iso(range[0]), to: iso(range[1]) }),
            })}>Duyệt tất cả ({review.length})</Button>
          {review.length > 0 && <Button type="link" onClick={() => setSel(review.filter(ready).map((r) => r.id))}>Chọn phiếu sẵn sàng ({review.filter(ready).length})</Button>}
        </Space>
      )}
      <Swap k={status} i={['REVIEW', 'CONFIRMED', 'ALL'].indexOf(status)}><div className="card">
        <DataTable rowKey="id" size="small" loading={q.isFetching && !q.data} dataSource={rows} columns={columns} scroll={{ x: 2100 }} pagination={{ pageSize: 100, hideOnSinglePage: true }}
          rowSelection={canApprove ? { selectedRowKeys: sel, onChange: (k) => setSel(k as number[]), getCheckboxProps: (r: any) => ({ disabled: r.status !== 'REVIEW' }) } : undefined}
          mSummary={[
            [`Cộng ${rows.length} phiếu · KL cân`, `${num(rows.reduce((a, r) => a + (r.net_kg ?? 0), 0), 2)} kg`],
            ['KL sau trừ lồ', `${num(rows.reduce((a, r) => a + (r.net_after_kg ?? 0), 0), 2)} kg`],
            ['Thành tiền sau trừ lồ', money(rows.reduce((a, r) => a + (r.amount_after ?? 0), 0))],
          ]}
          rowClassName={(r: any) => (r.issues.some((i: any) => i.hard) ? 'row-bad' : '')}
          summary={() => rows.length > 0 && (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={canApprove ? 7 : 6}><b>Cộng {rows.length} phiếu</b></Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right"><b>{num(rows.reduce((a, r) => a + (r.net_kg ?? 0), 0), 2)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="right">{num(rows.reduce((a, r) => a + (r.lo_count ?? 0), 0), 0)}</Table.Summary.Cell>
              <Table.Summary.Cell index={3} />
              <Table.Summary.Cell index={4} align="right">{num(rows.reduce((a, r) => a + (r.lo_kg ?? 0), 0), 2)}</Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="right"><b>{num(rows.reduce((a, r) => a + (r.net_after_kg ?? 0), 0), 2)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={6} />
              <Table.Summary.Cell index={7} align="right">{money(rows.reduce((a, r) => a + (r.amount ?? 0), 0))}</Table.Summary.Cell>
              <Table.Summary.Cell index={8} align="right">{money(rows.reduce((a, r) => a + (r.lo_amount ?? 0), 0))}</Table.Summary.Cell>
              <Table.Summary.Cell index={9} align="right"><b>{money(rows.reduce((a, r) => a + (r.amount_after ?? 0), 0))}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={10} colSpan={3} />
            </Table.Summary.Row>
          )} />
        {!rows.length && !q.isLoading && <Empty style={{ padding: 20 }} description={status === 'REVIEW' ? 'Không còn phiếu chờ duyệt 🎉' : 'Không có phiếu'} />}
      </div></Swap>
      {mobile && canApprove && sel.length > 0 && (
        <><div style={{ height: 76 }} /><Dock><div className="m-bar">
          <Button onClick={() => setSel([])}>Bỏ chọn</Button>
          <Button type="primary" icon={<CheckOutlined />} loading={approve.isPending && !approve.variables?.all} onClick={() => approve.mutate({ ids: sel })} data-testid="vt-approve-selected">Duyệt {sel.length} phiếu</Button>
        </div></Dock></>
      )}
    </div>
  )
}

function short(i: any) {
  const m: Record<string, string> = { DUPLICATE: 'trùng phiếu', PARTNER: 'chưa có công ty', LO_TOO_BIG: 'trừ lồ quá lớn', LO_NEGATIVE: 'số âm', LO_KG_EACH: 'thiếu kg/lồ',
    REQUIRED: 'thiếu ' + (({ ticket_no: 'mã phiếu', net_kg: 'KL', vehicle_plate: 'biển số', weigh_time: 'giờ cân' } as any)[i.field] ?? i.field),
    PLATE_FORMAT: 'biển số', GROSS_MINUS_TARE: 'tổng−bì', AMOUNT: 'thành tiền', NEAR_DUPLICATE: 'nghi trùng xe', TOO_OLD: 'phiếu cũ', FUTURE: 'ngày tương lai', POSITIVE: 'KL ≤ 0' }
  return m[i.rule] ?? i.rule
}

/** 1506 Bảng kê theo công ty, xuất Excel, chốt / hủy chốt hạch toán. */
export function StatementPage() {
  const { message, modal } = App.useApp()
  const { can } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().startOf('month'), dayjs()])
  const [partner, setPartner] = useState<number | null>(null)
  const [scope, setScope] = useState('open')
  const [closing, setClosing] = useState(false)
  const [note, setNote] = useState('')
  const [cancelId, setCancelId] = useState<number | null>(null)
  const [cancelNote, setCancelNote] = useState('')
  const p = { from: iso(range[0]), to: iso(range[1]), partner_id: partner ?? '', settled: scope === 'all' ? 'all' : '' }
  const q = useQuery({ queryKey: ['vt-statement', p], queryFn: () => api.get<any>('/vehicle/statement' + qs(p)) })
  const sq = useQuery({ queryKey: ['vt-settlements'], queryFn: () => api.get<any[]>('/vehicle/settlements') })
  const rows: any[] = q.data?.rows ?? []
  const groups: any[] = q.data?.groups ?? []
  const total = q.data?.total
  const b = q.data?.blockers
  const blocked = b && (b.review + b.pending + b.no_partner + b.no_amount > 0)
  const openRows = rows.filter((r) => !r.settlement_code)
  const refresh = () => { q.refetch(); sq.refetch(); qc.invalidateQueries({ queryKey: ['vt-daily'] }) }
  const close = useMutation({
    mutationFn: () => api.post<any>('/vehicle/settlements', { from: iso(range[0]), to: iso(range[1]), partner_id: partner && partner > 0 ? partner : null, note }),
    onSuccess: (r) => { setClosing(false); setNote(''); refresh(); message.success(`Đã chốt kỳ hạch toán ${r.code}`) },
    onError: (e: any) => message.error(e.message),
  })
  const cancel = useMutation({
    mutationFn: () => api.post(`/vehicle/settlements/${cancelId}/cancel`, { note: cancelNote }),
    onSuccess: () => { setCancelId(null); setCancelNote(''); refresh(); message.success('Đã hủy chốt — các phiếu trở lại chưa hạch toán') },
    onError: (e: any) => message.error(e.message),
  })
  const partnerName = useMemo(() => groups.length === 1 ? groups[0].partner_name : 'tất cả công ty', [groups])
  const exportXlsx = (extra: any = {}) => download('/vehicle/statement' + qs({ ...p, ...extra, format: 'xlsx' })).catch((e) => message.error(e.message))
  const sumCols: any[] = [
    { m: 'title', title: 'Công ty', dataIndex: 'partner_name', render: (v: string, r: any) => r.partner_id ? <a onClick={() => setPartner(r.partner_id)}>{v}</a> : <Tag color="red">{v}</Tag> },
    { title: 'Số phiếu', dataIndex: 'tickets', align: 'right' },
    { title: 'KL cân tổng (kg)', dataIndex: 'net_kg', align: 'right', render: (v: number) => num(v, 2) },
    { title: 'Trừ lồ (kg)', dataIndex: 'lo_kg', align: 'right', render: (v: number) => num(v, 2) },
    { title: 'KL sau trừ lồ (kg)', dataIndex: 'net_after_kg', align: 'right', render: (v: number) => <b>{num(v, 2)}</b> },
    { title: 'Thành tiền gốc', dataIndex: 'amount', align: 'right', render: money },
    { title: 'Tiền lồ', dataIndex: 'lo_amount', align: 'right', render: money },
    { m: 'right', title: 'Sau trừ lồ', dataIndex: 'amount_after', align: 'right', render: (v: number) => <b>{money(v)}</b> },
  ]
  return (
    <div>
      <PageHeader code="1506" title="Bảng kê & hạch toán" desc="Tổng hợp phiếu đã duyệt theo công ty: KL cân tổng, trừ lồ, thành tiền gốc / sau trừ lồ. Xuất Excel và chốt kỳ bất kỳ lúc nào." actions={<>
        <DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as any)} format="DD/MM/YYYY" allowClear={false}
          presets={[{ label: 'Tháng này', value: [dayjs().startOf('month'), dayjs()] }, { label: 'Tháng trước', value: [dayjs().subtract(1, 'month').startOf('month'), dayjs().subtract(1, 'month').endOf('month')] }]} />
        <PartnerSelect value={partner} onChange={(id) => setPartner(id)} style={{ width: 200 }} />
        <Segmented value={scope} onChange={(v) => setScope(v as string)} options={[{ value: 'open', label: 'Chưa hạch toán' }, { value: 'all', label: 'Tất cả' }]} />
        {can('1506', 'X') && <Button icon={<DownloadOutlined />} onClick={() => exportXlsx()} disabled={!rows.length} data-testid="vt-stmt-xlsx">Xuất Excel</Button>}
        {can('1506', 'P') && <Button type="primary" icon={<LockOutlined />} disabled={!openRows.length || blocked} onClick={() => setClosing(true)} data-testid="vt-settle">Chốt hạch toán</Button>}
      </>} />
      {blocked && (
        <Alert type="error" showIcon style={{ marginBottom: 12 }} data-testid="vt-blockers"
          message="Chưa chốt hạch toán được — tất cả phiếu trong khoảng ngày phải được duyệt"
          description={<ul style={{ margin: 0, paddingLeft: 18 }}>
            {b.review > 0 && <li>{b.review} phiếu chưa duyệt</li>}
            {b.pending > 0 && <li>{b.pending} ảnh đang bóc tách</li>}
            {b.no_partner > 0 && <li>{b.no_partner} phiếu đã duyệt nhưng chưa gán công ty</li>}
            {b.no_amount > 0 && <li>{b.no_amount} phiếu thiếu khối lượng / thành tiền</li>}
          </ul>}
          action={can('1505', 'V') && <Button onClick={() => nav('/f/1505')}>Đi duyệt (1505)</Button>} />
      )}
      <Swap k={scope} i={['open', 'all'].indexOf(scope)}>{total && (
        <div className="grid-stats" style={{ marginBottom: 14 }}>
          <div className="stat"><div className="l">Số phiếu</div><div className="v">{total.tickets}</div></div>
          <div className="stat"><div className="l">KL sau trừ lồ</div><div className="v">{num(total.net_after_kg / 1000, 3)} tấn</div></div>
          <div className="stat"><div className="l">Tiền lồ</div><div className="v">{money(total.lo_amount)}</div></div>
          <div className="stat"><div className="l">Thành tiền sau trừ lồ</div><div className="v">{money(total.amount_after)}</div></div>
        </div>
      )}
      <h3>Tổng hợp theo công ty</h3>
      <div className="card" style={{ marginBottom: 16 }}>
        <DataTable rowKey="partner_name" size="middle" loading={q.isFetching} dataSource={groups} pagination={false} columns={sumCols} scroll={{ x: 900 }}
          mSummary={total && groups.length > 1 ? [['Tổng số phiếu', total.tickets], ['KL sau trừ lồ', `${num(total.net_after_kg, 2)} kg`], ['Sau trừ lồ', money(total.amount_after)]] : undefined}
          summary={() => total && groups.length > 1 && (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0}><b>TỔNG CỘNG</b></Table.Summary.Cell>
              <Table.Summary.Cell index={1} align="right"><b>{total.tickets}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={2} align="right">{num(total.net_kg, 2)}</Table.Summary.Cell>
              <Table.Summary.Cell index={3} align="right">{num(total.lo_kg, 2)}</Table.Summary.Cell>
              <Table.Summary.Cell index={4} align="right"><b>{num(total.net_after_kg, 2)}</b></Table.Summary.Cell>
              <Table.Summary.Cell index={5} align="right">{money(total.amount)}</Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="right">{money(total.lo_amount)}</Table.Summary.Cell>
              <Table.Summary.Cell index={7} align="right"><b>{money(total.amount_after)}</b></Table.Summary.Cell>
            </Table.Summary.Row>
          )} />
      </div>
      <h3>Chi tiết phiếu ({rows.length})</h3>
      <div className="card" style={{ marginBottom: 16 }}>
        <DataTable rowKey="id" size="small" loading={q.isFetching} dataSource={rows} scroll={{ x: 1500 }} pagination={{ pageSize: 50, hideOnSinglePage: true }}
          onRow={(r: any) => ({ onClick: () => nav(`/f/1502?id=${r.id}`), style: { cursor: 'pointer' } })} columns={[
            { m: 'sub', title: 'Ngày cân', dataIndex: 'weigh_time', width: 130, render: (v: string, r: any) => fdatetime(v || r.created_at) },
            { m: 'title', title: 'Mã phiếu', dataIndex: 'ticket_no', width: 110 },
            { m: 'wide', title: 'Công ty', dataIndex: 'partner_name', width: 180 },
            { m: 'sub', title: 'Biển số', dataIndex: 'vehicle_plate', width: 100 },
            { m: 'sub', title: 'Hàng', dataIndex: 'goods_name', width: 120, ellipsis: true },
            { title: 'KL cân tổng', dataIndex: 'net_kg', align: 'right', render: (v: number) => num(v, 2) },
            { m: 'more', title: 'Số lồ', dataIndex: 'lo_count', align: 'right', render: (v: number) => num(v, 0) },
            { title: 'Trừ lồ', dataIndex: 'lo_kg', align: 'right', render: (v: number) => num(v, 2) },
            { title: 'KL sau trừ', dataIndex: 'net_after_kg', align: 'right', render: (v: number) => num(v, 2) },
            { m: undefined, title: 'Đơn giá', dataIndex: 'unit_price', align: 'right', render: money },
            { m: 'more', title: 'Tiền gốc', dataIndex: 'amount', align: 'right', render: money },
            { m: 'more', title: 'Tiền lồ', dataIndex: 'lo_amount', align: 'right', render: money },
            { m: 'right', title: 'Sau trừ lồ', dataIndex: 'amount_after', align: 'right', render: (v: number) => <b>{money(v)}</b> },
            { m: 'tag', title: 'Kỳ HT', dataIndex: 'settlement_code', width: 110, render: (v: string) => v && <Tag icon={<LockOutlined />}>{v}</Tag> },
          ]} />
      </div>
      </Swap>
      <h3>Các kỳ đã chốt</h3>
      <div className="card">
        <DataTable rowKey="id" size="small" loading={sq.isFetching} dataSource={sq.data ?? []} scroll={{ x: 1100 }} pagination={{ pageSize: 20, hideOnSinglePage: true }} columns={[
          { m: 'title', title: 'Mã kỳ', dataIndex: 'code', render: (v: string, r: any) => <span>{v} {r.status === 'CANCELLED' && <Tooltip title={`${r.cancelled_by}: ${r.cancel_note}`}><Tag color="red">đã hủy</Tag></Tooltip>}</span> },
          { m: 'sub', title: 'Khoảng ngày', render: (_: any, r: any) => `${dayjs(r.date_from).format('DD/MM/YYYY')} – ${dayjs(r.date_to).format('DD/MM/YYYY')}` },
          { m: 'sub', title: 'Công ty', dataIndex: 'partner_name', render: (v: string) => v || 'Tất cả' },
          { title: 'Số phiếu', dataIndex: 'ticket_count', align: 'right' },
          { title: 'KL sau trừ lồ (kg)', dataIndex: 'net_after_kg', align: 'right', render: (v: number) => num(v, 2) },
          { m: 'right', title: 'Sau trừ lồ', dataIndex: 'amount_after', align: 'right', render: (v: number) => <b>{money(v)}</b> },
          { m: 'wide', title: 'Chốt bởi', render: (_: any, r: any) => `${r.created_by ?? ''} · ${fdatetime(r.created_at)}` },
          { title: '', render: (_: any, r: any) => (
            <Space size={4}>
              {can('1506', 'X') && <Button size="small" icon={<DownloadOutlined />} onClick={() => download('/vehicle/statement' + qs({ settlement_id: r.id, format: 'xlsx' })).catch((e) => message.error(e.message))}>Excel</Button>}
              {can('1506', 'P') && r.status === 'CLOSED' && <Button size="small" danger icon={<UnlockOutlined />} onClick={() => setCancelId(r.id)}>Hủy chốt</Button>}
            </Space>
          ) },
        ]} />
      </div>
      <Modal open={closing} title="Chốt kỳ hạch toán" okText="Chốt" onCancel={() => setClosing(false)} onOk={() => close.mutate()} confirmLoading={close.isPending}>
        <p>Chốt <b>{openRows.length}</b> phiếu chưa hạch toán của <b>{partner ? partnerName : 'tất cả công ty'}</b> từ <b>{range[0].format('DD/MM/YYYY')}</b> đến <b>{range[1].format('DD/MM/YYYY')}</b>.</p>
        <p className="small muted">Phiếu đã chốt không đưa vào kỳ khác. Có thể hủy chốt nếu cần làm lại.</p>
        <Input.TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ghi chú (vd: Hạch toán tháng 12)" />
      </Modal>
      <Modal open={cancelId !== null} title="Hủy chốt kỳ hạch toán" okText="Hủy chốt" okButtonProps={{ danger: true, disabled: !cancelNote.trim() }} onCancel={() => setCancelId(null)} onOk={() => cancel.mutate()} confirmLoading={cancel.isPending}>
        <Input.TextArea rows={2} value={cancelNote} onChange={(e) => setCancelNote(e.target.value)} placeholder="Lý do hủy chốt" />
      </Modal>
    </div>
  )
}
