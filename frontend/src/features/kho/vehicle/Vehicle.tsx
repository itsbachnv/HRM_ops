import { Alert, App, Button, DatePicker, Empty, Input, Segmented, Select, Space, Spin, Table, Tag, Tooltip, Upload } from 'antd'
import { Modal } from '../../../components/Modal'
import { NumInput } from '../../../components/NumInput'
import { DataTable } from '../../../components/DataTable'
import { CameraOutlined, CheckOutlined, DownloadOutlined, InboxOutlined, ReloadOutlined, RotateRightOutlined, ZoomInOutlined, ZoomOutOutlined } from '@ant-design/icons'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, download, fileUrl, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { StatusTag } from '../../../components/common'
import { CameraCapture, canLiveCamera } from '../../../components/CameraCapture'
import { PartnerLoBox } from './Settle'
import { PageHeader } from '../../../components/PageHeader'
import { fdatetime, iso, money, num, VT_STATUS } from '../../../utils/format'
import { TripForm, type TripPrefill } from '../loading/TripForm'
import { sg, SuggestInput } from '../../../components/Suggest'
import { Keep, Swap } from '../../../app/motion'
import { useSubs } from '../../../app/history'

/** 1501 Tải phiếu cân: chụp/tải ảnh, theo dõi bóc tách. */
export function UploadPage() {
  const { message, modal } = App.useApp()
  const mobile = useMobile()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { can } = useAuth()
  const [unsent, setUnsent] = useState<File[]>([]) // ảnh gửi hỏng (mất mạng, máy chủ lỗi): giữ lại để gửi lại, không bắt chụp lại
  const [busy, setBusy] = useState(false)
  const camRef = useRef<HTMLInputElement>(null)
  const [camOpen, setCamOpen] = useState(false)
  const [loCount, setLoCount] = useState<number | null>(null)
  const [edit, setEdit] = useState<any | null>(null)
  // Mở camera trực tiếp; trình duyệt không cho (HTTP qua IP LAN…) thì dùng ô chụp của hệ điều hành
  const openCamera = () => (canLiveCamera() ? setCamOpen(true) : camRef.current?.click())
  const q = useQuery({
    queryKey: ['vt-uploads'],
    queryFn: () => api.get<any[]>('/vehicle/uploads'),
    refetchInterval: (qq) => ((qq.state.data ?? []).some((u: any) => u.status === 'QUEUED' || u.status === 'EXTRACTING') ? 3000 : 20000),
  })
  const showDups = (dups: any[]) =>
    modal.error({
      title: dups.length > 1 ? `${dups.length} ảnh bị trùng, không gửi` : 'Ảnh bị trùng, không gửi',
      content: <ul style={{ margin: 0, paddingLeft: 18 }}>{dups.map((d, i) => <li key={i}><b>{d.name}</b>: {d.message}</li>)}</ul>,
    })
  const send = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    try {
      const fd = new FormData()
      files.forEach((f) => fd.append('files', f))
      fd.append('source', mobile ? 'MOBILE' : 'WEB')
      if (loCount !== null) fd.append('lo_count', String(loCount))
      const r = await api.post<{ created: any[]; duplicates: any[]; extract: boolean }>('/vehicle/uploads', fd)
      if (r.created.length) message.success(`Đã lưu ${r.created.length} ảnh${r.extract ? ', đang bóc tách' : ''}`)
      setUnsent((o) => o.filter((f) => !files.includes(f)))
      if (r.duplicates?.length) showDups(r.duplicates)
      setLoCount(null)
      q.refetch()
      qc.invalidateQueries({ queryKey: ['badges'] })
    } catch (e: any) {
      if (e.code === 'DUPLICATE_IMAGE') {
        setUnsent((o) => o.filter((f) => !files.includes(f)))
        modal.error({ title: 'Ảnh bị trùng, không gửi', content: e.message })
      } else {
        setUnsent((o) => [...o.filter((f) => !files.includes(f)), ...files])
        message.error(e.message)
      }
    } finally {
      setBusy(false)
    }
  }
  const retry = useMutation({ mutationFn: (id: number) => api.post(`/vehicle/uploads/${id}/retry`), onSuccess: () => q.refetch(), onError: (e: any) => message.error(e.message) })
  const extractAll = useMutation({
    mutationFn: () => api.post<{ count: number }>('/vehicle/uploads/extract'),
    onSuccess: (r) => { message.success(`Đang bóc tách ${r.count} ảnh`); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const saveDriver = useMutation({
    mutationFn: (x: any) => api.put(`/vehicle/uploads/${x.id}/driver`, { lo_count: x.lo_count ?? null, note: x.driver_note ?? '' }),
    onSuccess: () => { message.success('Đã lưu'); setEdit(null); q.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const canReview = can('1502', 'V')
  const editable = (u: any) => u.ticket_status !== 'CONFIRMED' && u.ticket_status !== 'REJECTED' && (u.mine || can('1502', 'E'))
  const open = (u: any) => (canReview && u.ticket_id ? nav(`/f/1502?id=${u.ticket_id}`) : editable(u) ? setEdit({ ...u }) : undefined)
  const rows = q.data ?? []
  const loField = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
      <b className="small" style={{ whiteSpace: 'nowrap' }}>Số lồ trên xe</b>
      <NumInput min={0} value={loCount} onChange={(v) => setLoCount(v as number | null)} placeholder="nếu có" inputMode="numeric" style={{ width: mobile ? undefined : 110, flex: mobile ? 1 : undefined }} data-testid="vt-lo-count" />
      {!mobile && <span className="small muted">áp cho ảnh gửi tiếp theo</span>}
    </div>
  )
  const waiting = rows.filter((u) => u.waiting)
  const canExtract = waiting.some((u) => u.can_extract) && (can('1501', 'A') || can('1502', 'E'))
  const notes = (
    <>
      {unsent.length > 0 && <Alert type="error" showIcon style={{ marginBottom: 12 }} data-testid="vt-unsent" message={`${unsent.length} ảnh chưa gửi được`}
        description={<><div style={{ marginBottom: 8 }}>Ảnh đang giữ trên máy này. Đừng đóng app trước khi gửi lại.</div>
          <Space><Button type="primary" loading={busy} onClick={() => send(unsent)}>Gửi lại</Button><Button disabled={busy} onClick={() => setUnsent([])}>Bỏ</Button></Space></>} />}
      {waiting.length > 0 && <Alert type="info" showIcon style={{ marginBottom: 12 }} data-testid="vt-waiting" message={`${waiting.length} ảnh đã lưu, chưa bóc tách`}
        description={<><div>{canExtract ? 'Bóc tách bằng AI, hoặc mở từng phiếu để nhập tay.' : 'AI bóc tách đang tắt. Mở từng phiếu để nhập tay, hoặc để đó chờ bật AI.'}</div>
          {canExtract && <Button type="primary" style={{ marginTop: 8 }} loading={extractAll.isPending} onClick={() => extractAll.mutate()} data-testid="vt-extract-all">Bóc tách {waiting.length} ảnh</Button>}</>} />}
    </>
  )
  const upStatus = (u: any) => (u.waiting ? 'WAITING' : u.status)
  const badges = (u: any) => (
    <>
      {u.source === 'CHAT' && <Tag color="blue">Tin nhắn</Tag>}
      {u.source === 'ZALO' && <Tag color="cyan">Zalo OA</Tag>}
      {u.duplicate && <Tag color="red">trùng phiếu</Tag>}
      {u.lo_count != null && <Tag>{num(u.lo_count, 0)} lồ</Tag>}
      {u.partner_name && <Tag color="blue">{u.partner_name}</Tag>}
    </>
  )
  return (
    <div>
      <PageHeader code="1501" title="Tải phiếu cân" desc="Chụp hoặc tải ảnh phiếu cân xe hàng. Hệ thống tự bóc tách; cuối ngày quản lý duyệt ở 1505." />
      {can('1501', 'A') && (mobile ? (
        <>
          {loField}
          <Button type="primary" className="m-big" icon={<CameraOutlined />} loading={busy} onClick={openCamera} style={{ marginBottom: 10 }}>Chụp phiếu cân</Button>
          <Upload className="upload-block" multiple accept="image/*" showUploadList={false} beforeUpload={(_, list) => { send(list as any); return false }}>
            <Button block style={{ height: 48, marginBottom: 14 }}>Chọn ảnh từ thư viện</Button>
          </Upload>
        </>
      ) : (
        <>
          <Space wrap style={{ marginBottom: 2 }}>
            <Button type="primary" size="large" icon={<CameraOutlined />} loading={busy} onClick={openCamera} style={{ marginBottom: 10 }}>Chụp phiếu cân bằng camera</Button>
            {loField}
          </Space>
          <Upload.Dragger multiple accept="image/*" showUploadList={false} disabled={busy} beforeUpload={(f, list) => { if (f === list[list.length - 1]) send(list as any); return false }} style={{ marginBottom: 16 }}>
            <p className="ant-upload-drag-icon"><InboxOutlined /></p>
            <p className="ant-upload-text">Kéo thả ảnh phiếu cân vào đây, hoặc bấm để chọn (nhiều ảnh)</p>
            <p className="ant-upload-hint">JPG/PNG/HEIC chụp từ điện thoại đều được. Ảnh gửi trùng sẽ bị từ chối.</p>
          </Upload.Dragger>
        </>
      ))}
      {can('1501', 'A') && (
        <>
          {/* Dự phòng khi không mở được camera trực tiếp. Không đặt multiple: có multiple thì Android mở thư viện thay cho camera */}
          <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { send(Array.from(e.target.files ?? [])); e.target.value = '' }} data-testid="vt-camera" />
          <CameraCapture open={camOpen} title="Chụp phiếu cân" onClose={() => setCamOpen(false)} onDone={(fs) => { setCamOpen(false); send(fs) }} />
        </>
      )}
      {notes}
      <div className={mobile ? 'm-card' : 'card'}>
        {mobile ? rows.map((u) => (
          <button key={u.id} className="m-row" onClick={() => open(u)}>
            <img src={fileUrl(u.file_id)} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 8 }} />
            <div className="mid"><div className="tt">{u.ticket_no || u.name}</div><div className="st">{fdatetime(u.created_at)} · {u.uploaded_by} {badges(u)}</div></div>
            <div className="rt"><StatusTag map={VT_STATUS} v={u.ticket_status === 'CONFIRMED' || u.ticket_status === 'REJECTED' ? u.ticket_status : upStatus(u)} /></div>
          </button>
        )) : (
          <Table rowKey="id" size="middle" dataSource={rows} loading={q.isLoading} columns={[
            { title: '', dataIndex: 'file_id', width: 70, render: (v) => <img src={fileUrl(v)} alt="" style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 8 }} /> },
            { title: 'Tệp', dataIndex: 'name', render: (v, u) => <span>{v} {badges(u)}</span> },
            { title: 'Tải lúc', dataIndex: 'created_at', render: fdatetime },
            { title: 'Người tải', dataIndex: 'uploaded_by' },
            { title: 'Bóc tách', render: (_, u) => <span><StatusTag map={VT_STATUS} v={upStatus(u)} />{u.model && u.model !== 'none' && <span className="small muted">{u.model}</span>}{u.error && <Tooltip title={u.error}><Tag color="red">lỗi</Tag></Tooltip>}</span> },
            { title: 'Phiếu', render: (_, u) => u.ticket_id && (canReview
              ? <Button size="small" onClick={() => nav(`/f/1502?id=${u.ticket_id}`)}>{u.ticket_no || 'Mở phiếu'} · <StatusTag map={VT_STATUS} v={u.ticket_status} /></Button>
              : <StatusTag map={VT_STATUS} v={u.ticket_status} />) },
            { title: '', render: (_, u) => (
              <Space size={4}>
                {editable(u) && <Button size="small" onClick={() => setEdit({ ...u })}>Số lồ / ghi chú</Button>}
                {u.can_extract && <Button size="small" icon={<ReloadOutlined />} onClick={() => retry.mutate(u.id)}>Bóc tách</Button>}
              </Space>
            ) },
          ]} />
        )}
        {rows.length === 0 && mobile && <Empty style={{ padding: 20 }} description="Chưa có ảnh" />}
      </div>
      <Modal open={!!edit} title="Bổ sung thông tin phiếu" onCancel={() => setEdit(null)} onOk={() => saveDriver.mutate(edit)} okText="Lưu" confirmLoading={saveDriver.isPending}>
        {edit && (
          <>
            <img src={fileUrl(edit.file_id)} alt="" style={{ width: '100%', maxHeight: 260, objectFit: 'contain', background: 'var(--panel)', borderRadius: 8, marginBottom: 12 }} />
            <div className="fld"><b className="small">Số lồ</b>
              <NumInput min={0} value={edit.lo_count} onChange={(v) => setEdit({ ...edit, lo_count: v })} style={{ width: '100%' }} inputMode="numeric" data-testid="vt-driver-lo" />
            </div>
            <div className="fld"><b className="small">Ghi chú cho người duyệt</b>
              <Input.TextArea rows={2} value={edit.driver_note ?? ''} onChange={(e) => setEdit({ ...edit, driver_note: e.target.value })} placeholder="vd: lồ to, 2 lồ hỏng…" />
            </div>
          </>
        )}
      </Modal>
    </div>
  )
}

const FIELD_LABEL: Record<string, string> = {
  ticket_no: 'Mã phiếu cân', weigh_time: 'Ngày giờ cân', vehicle_plate: 'Biển số xe', driver_name: 'Tài xế', customer: 'Khách hàng',
  goods_name: 'Tên hàng', gross_kg: 'KL tổng (kg)', tare_kg: 'KL bì (kg)', net_kg: 'KL hàng (kg)', unit_price: 'Đơn giá', amount: 'Thành tiền',
}
const NUM_FIELDS = new Set(['gross_kg', 'tare_kg', 'net_kg', 'unit_price', 'amount'])

/** 1502 Soát phiếu cân: ảnh bên trái, trường bên phải tô màu theo độ tin cậy. */
export function ReviewPage() {
  const [sp] = useSearchParams(), steps = useSubs()
  const id = sp.get('id') ? Number(sp.get('id')) : null
  const [status, setStatus] = useState('REVIEW')
  const q = useQuery({ queryKey: ['vt-tickets', status], queryFn: () => api.get<any[]>('/vehicle/tickets' + qs({ status })), refetchInterval: 15000, placeholderData: keepPreviousData })
  const mobile = useMobile()
  if (id) return <TicketReview id={id} queue={(q.data ?? []).map((t) => t.id)} onGo={(n) => (n ? steps.open({ id: String(n) }, { replace: true }) : steps.close())} />
  return (
    <div>
      <PageHeader code="1502" title="Soát phiếu cân" desc="Phiếu chờ soát. Ô đỏ phải kiểm tra (bấm ✓ hoặc sửa) trước khi xác nhận." actions={
        <Segmented value={status} onChange={(v) => setStatus(v as string)} options={[{ value: 'REVIEW', label: 'Chờ soát' }, { value: 'CONFIRMED', label: 'Đã xác nhận' }, { value: 'REJECTED', label: 'Từ chối' }]} />
      } />
      <Swap k={status} i={['REVIEW', 'CONFIRMED', 'REJECTED'].indexOf(status)} busy={q.isPlaceholderData}><div className={mobile ? 'm-card' : 'card'}>
        {mobile ? (q.data ?? []).map((t) => (
          <button key={t.id} className="m-row" onClick={() => steps.open({ id: String(t.id) })}>
            <div className="mid"><div className="tt">{t.ticket_no || `Phiếu #${t.id}`}</div><div className="st">{t.vehicle_plate || '—'} · {fdatetime(t.weigh_time)}</div></div>
            <div className="rt">{t.waiting ? <StatusTag map={VT_STATUS} v="WAITING" /> : t.issue_count > 0 ? <Tag color="red">{t.issue_count} lỗi</Tag> : <StatusTag map={VT_STATUS} v={t.status} />}</div>
          </button>
        )) : (
          <Table rowKey="id" size="middle" loading={q.isFetching} dataSource={q.data ?? []} onRow={(t) => ({ onClick: () => steps.open({ id: String(t.id) }), style: { cursor: 'pointer' } })} columns={[
            { title: '#', dataIndex: 'id', width: 70 },
            { title: 'Mã phiếu', dataIndex: 'ticket_no' },
            { title: 'Biển số', dataIndex: 'vehicle_plate' },
            { title: 'Giờ cân', dataIndex: 'weigh_time', render: fdatetime },
            { title: 'Cảnh báo', dataIndex: 'issue_count', render: (v) => (v > 0 ? <Tag color="red">{v}</Tag> : <Tag color="green">0</Tag>) },
            { title: 'Bóc tách', dataIndex: 'upload_status', render: (v, t) => <StatusTag map={VT_STATUS} v={t.waiting ? 'WAITING' : v} /> },
            { title: 'Trạng thái', dataIndex: 'status', render: (v) => <StatusTag map={VT_STATUS} v={v} /> },
            { title: 'Tạo lúc', dataIndex: 'created_at', render: fdatetime },
          ]} />
        )}
        {(q.data ?? []).length === 0 && !q.isLoading && <Empty style={{ padding: 20 }} description="Không có phiếu" />}
      </div></Swap>
    </div>
  )
}

function TicketReview({ id, queue, onGo }: { id: number; queue: number[]; onGo: (id: number | null) => void }) {
  const { message, modal } = App.useApp()
  const { can } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['vt-ticket', id], queryFn: () => api.get<any>(`/vehicle/tickets/${id}`), gcTime: 0,
    refetchInterval: (qq) => (['QUEUED', 'EXTRACTING'].includes(qq.state.data?.upload_status) ? 3000 : false) })
  const extract = useMutation({
    mutationFn: () => api.post(`/vehicle/uploads/${q.data?.upload_id}/retry`),
    onSuccess: () => { q.refetch(); qc.invalidateQueries({ queryKey: ['vt-uploads'] }) },
    onError: (e: any) => message.error(e.message),
  })
  const [v, setV] = useState<Record<string, any>>({})
  const [touched, setTouched] = useState<Set<string>>(new Set())
  const [zoom, setZoom] = useState(1)
  const [rot, setRot] = useState(0)
  const [trip, setTrip] = useState<TripPrefill | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [rejectNote, setRejectNote] = useState('')
  const t = q.data
  useEffect(() => {
    if (!t) return
    setV({ ...t, weigh_time: t.weigh_time ? dayjs(t.weigh_time) : null })
    setTouched(new Set(t.touched ?? []))
    setZoom(1); setRot(0)
  }, [t])
  const issuesBy = useMemo(() => {
    const m: Record<string, any[]> = {}
    ;(t?.issues ?? []).forEach((is: any) => (m[is.field] = [...(m[is.field] ?? []), is]))
    return m
  }, [t])
  const color = (f: string) => {
    const c = t?.confidence?.[f] ?? 0
    if (issuesBy[f]?.length || c < (t?.thresholds?.yellow ?? 0.6)) return 'r'
    if (c < (t?.thresholds?.green ?? 0.9)) return 'y'
    return 'g'
  }
  const body = () => ({
    ticket_no: v.ticket_no ?? null, weigh_time_str: v.weigh_time ? v.weigh_time.format('YYYY-MM-DDTHH:mm') : '', vehicle_plate: v.vehicle_plate ?? null,
    driver_name: v.driver_name ?? null, customer: v.customer ?? null, goods_name: v.goods_name ?? null,
    gross_kg: v.gross_kg ?? null, tare_kg: v.tare_kg ?? null, net_kg: v.net_kg ?? null, unit_price: v.unit_price ?? null,
    price_unit: v.price_unit ?? 'TON', amount: v.amount ?? null, wms_doc_no: v.wms_doc_no ?? null, note: v.note ?? null, touched: [...touched],
    partner_id: v.partner_id ?? null, lo_count: v.lo_count ?? null, lo_kg_each: v.lo_kg_each ?? null, lo_kg: v.lo_kg ?? null,
  })
  const refresh = () => { qc.invalidateQueries({ queryKey: ['vt-tickets'] }); qc.invalidateQueries({ queryKey: ['badges'] }) }
  const next = () => { const i = queue.indexOf(id); const n = queue.filter((x) => x !== id)[i >= 0 ? i : 0]; onGo(n ?? null) }
  const save = useMutation({
    mutationFn: () => api.put(`/vehicle/tickets/${id}`, body()),
    onSuccess: (r: any) => { message.success('Đã lưu — đã kiểm tra lại quy tắc'); qc.setQueryData(['vt-ticket', id], r) },
    onError: (e: any) => message.error(e.message),
  })
  const confirm = useMutation({
    mutationFn: () => api.post(`/vehicle/tickets/${id}/confirm`, body()),
    onSuccess: () => {
      refresh()
      modal.confirm({
        title: 'Đã xác nhận phiếu cân', content: can('1401', 'A') ? 'Tạo chuyến bốc xếp từ phiếu này?' : undefined, okText: can('1401', 'A') ? 'Tạo chuyến' : 'Phiếu tiếp', cancelText: 'Phiếu tiếp',
        onOk: async () => {
          if (can('1401', 'A')) setTrip(await api.post(`/vehicle/tickets/${id}/create-trip`))
          else next()
        },
        onCancel: next,
      })
    },
    onError: (e: any) => { message.error(e.message); q.refetch() },
  })
  const reject = useMutation({
    mutationFn: () => api.post(`/vehicle/tickets/${id}/reject`, { note: rejectNote }),
    onSuccess: () => { message.success('Đã từ chối phiếu'); setRejecting(false); refresh(); next() },
    onError: (e: any) => message.error(e.message),
  })
  if (q.isLoading || !t) return <Spin />
  const extracting = t.status === 'REVIEW' && ['QUEUED', 'EXTRACTING'].includes(t.upload_status)
  const editable = t.status === 'REVIEW' && !extracting && (can('1502', 'E') || can('1502', 'P'))
  const set = (f: string, x: any) => { setV((o) => ({ ...o, [f]: x })); setTouched((s) => new Set(s).add(f)) }
  const mark = (f: string) => setTouched((s) => new Set(s).add(f))
  const redLeft = Object.keys(FIELD_LABEL).filter((f) => color(f) === 'r' && !touched.has(f))
  const hard = (t.issues ?? []).filter((i: any) => i.hard)
  const fieldInput = (f: string) => {
    if (f === 'weigh_time') return <DatePicker showTime format="DD/MM/YYYY HH:mm" value={v.weigh_time} onChange={(d) => set(f, d)} disabled={!editable} style={{ width: '100%' }} inputReadOnly={mobile} data-testid={`vt-${f}`} />
    if (NUM_FIELDS.has(f)) return <NumInput value={v[f]} onChange={(x) => set(f, x)} disabled={!editable} style={{ width: '100%' }} inputMode="decimal" data-testid={`vt-${f}`}
      money={f === 'unit_price' || f === 'amount'}
      addonAfter={f === 'unit_price' ? <Select value={v.price_unit ?? 'TON'} onChange={(u) => set('price_unit', u)} disabled={!editable} options={[{ value: 'TON', label: 'đ/tấn' }, { value: 'KG', label: 'đ/kg' }]} style={{ width: 86 }} /> : undefined} />
    const key = ({ customer: 'vt.customer', goods_name: 'vt.goods', driver_name: 'vt.driver' } as Record<string, string>)[f]
    return <SuggestInput source={key ? sg.key(key) : null} value={v[f] ?? ''} onChange={(x) => set(f, x)} disabled={!editable} data-testid={`vt-${f}`} />
  }
  return (
    <div>
      <PageHeader code="1502" title={`Soát phiếu ${t.ticket_no || '#' + t.id}`} desc={<span><StatusTag map={VT_STATUS} v={t.status} /> {t.model && t.model !== 'none' && <span className="small muted">bóc tách: {t.model}</span>} {t.trip_no && <Tag color="blue">Chuyến {t.trip_no}</Tag>}</span>} actions={
        <>
          <Button onClick={() => onGo(null)}>← Danh sách</Button>
          {t.status === 'CONFIRMED' && !t.ld_trip_id && can('1401', 'A') && <Button onClick={async () => setTrip(await api.post(`/vehicle/tickets/${id}/create-trip`))}>Tạo chuyến bốc xếp</Button>}
        </>
      } />
      {extracting && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Đang bóc tách ảnh, kết quả sẽ tự hiện ở đây" />}
      {!extracting && (t.waiting || t.upload_error) && <Alert type={t.upload_error ? 'warning' : 'info'} showIcon style={{ marginBottom: 12 }} data-testid="vt-wait" message={t.upload_error ? 'AI bóc tách bị lỗi, ảnh vẫn được lưu' : 'Ảnh đã lưu, chưa bóc tách'}
        description={<><div>{t.can_extract ? 'Nhìn ảnh rồi nhập tay, hoặc bóc tách bằng AI.' : 'Nhìn ảnh rồi nhập tay.'}</div>{t.upload_error && <div className="small muted" style={{ overflowWrap: 'anywhere' }}>{t.upload_error}</div>}
          {t.can_extract && <Button style={{ marginTop: 8 }} loading={extract.isPending} onClick={() => extract.mutate()} data-testid="vt-extract">Bóc tách bằng AI</Button>}</>} />}
      <div className="review">
        <div className="imgbox" style={mobile ? { position: 'relative', top: 0, maxHeight: '45vh' } : undefined}>
          <div style={{ position: 'sticky', top: 0, zIndex: 2, display: 'flex', gap: 4, padding: 6, background: 'rgba(0,0,0,.5)' }}>
            <Button size="small" icon={<ZoomInOutlined />} onClick={() => setZoom(zoom + 0.25)} aria-label="Phóng to" />
            <Button size="small" icon={<ZoomOutOutlined />} onClick={() => setZoom(Math.max(0.5, zoom - 0.25))} aria-label="Thu nhỏ" />
            <Button size="small" icon={<RotateRightOutlined />} onClick={() => setRot((rot + 90) % 360)} aria-label="Xoay" />
            <a href={t.file_id ? fileUrl(t.file_id) : undefined} target="_blank" rel="noreferrer" style={{ color: '#fff', marginLeft: 'auto', fontSize: 12, alignSelf: 'center' }}>Mở ảnh gốc</a>
          </div>
          {t.file_id ? <img src={fileUrl(t.file_id)} alt="Phiếu cân" style={{ width: `${zoom * 100}%`, transform: `rotate(${rot}deg)` }} /> : <Empty description="Không có ảnh" />}
        </div>
        <div>
          {hard.length > 0 && <Alert type="error" showIcon style={{ marginBottom: 10 }} message="Lỗi phải sửa" description={<ul style={{ margin: 0, paddingLeft: 18 }}>{hard.map((i: any, k: number) => <li key={k}>{i.message}</li>)}</ul>} />}
          <div className="small muted" style={{ marginBottom: 8 }}>
            <span className="pill p-ok">xanh ≥ {t.thresholds.green}</span> <span className="pill p-warn">vàng</span> <span className="pill p-bad">đỏ: phải kiểm tra</span>
          </div>
          {Object.keys(FIELD_LABEL).map((f) => {
            const c = color(f)
            return (
              <div key={f} className={`fld ${c}` + (touched.has(f) ? ' touched' : '')}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <b className="small">{FIELD_LABEL[f]}</b>
                  <span className="small muted">
                    {t.confidence?.[f] !== undefined && `${Math.round((t.confidence[f] ?? 0) * 100)}%`}
                    {editable && c === 'r' && !touched.has(f) && <Button size="small" type="link" icon={<CheckOutlined />} onClick={() => mark(f)} data-testid={`vt-ok-${f}`}>Đúng</Button>}
                    {touched.has(f) && <CheckOutlined style={{ color: 'var(--ok)', marginLeft: 6 }} />}
                  </span>
                </div>
                {fieldInput(f)}
                {(issuesBy[f] ?? []).map((is: any, k: number) => <div key={k} className="small" style={{ color: is.hard ? 'var(--bad)' : 'var(--warn)', marginTop: 2 }}>{is.message}</div>)}
              </div>
            )
          })}
          <PartnerLoBox v={v} set={set} editable={editable} t={t} />
          {t.settlement_code && <Alert type="info" showIcon style={{ marginBottom: 10 }} message={`Đã hạch toán trong kỳ ${t.settlement_code}`} />}
          <div className="fld"><b className="small">Số chứng từ WMS</b><Input value={v.wms_doc_no ?? ''} onChange={(e) => setV({ ...v, wms_doc_no: e.target.value })} disabled={!editable} /></div>
          <div className="fld"><b className="small">Ghi chú</b><SuggestInput textarea rows={2} source={sg.key('vt.note')} value={v.note ?? ''} onChange={(x) => setV({ ...v, note: x })} disabled={!editable} /></div>
          {editable && (
            <div style={{ position: mobile ? 'sticky' : 'static', bottom: mobile ? 66 : undefined, background: 'var(--card)', padding: '10px 0', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button danger onClick={() => setRejecting(true)}>Từ chối</Button>
              <Button onClick={() => save.mutate()} loading={save.isPending} data-testid="vt-save">Lưu & kiểm tra</Button>
              {can('1502', 'P') && (
                <Tooltip title={redLeft.length ? `Còn ${redLeft.length} ô đỏ chưa kiểm tra` : undefined}>
                  <Button type="primary" style={{ flex: 1 }} disabled={redLeft.length > 0} loading={confirm.isPending} onClick={() => confirm.mutate()} data-testid="vt-confirm">
                    Xác nhận {redLeft.length ? `(còn ${redLeft.length} ô đỏ)` : ''}
                  </Button>
                </Tooltip>
              )}
            </div>
          )}
          {t.net_kg && t.unit_price && <div className="small muted">Thành tiền kỳ vọng ≈ {money(t.price_unit === 'KG' ? t.net_kg * t.unit_price : (t.net_kg / 1000) * t.unit_price)} đ</div>}
        </div>
      </div>
      <Modal open={rejecting} title="Từ chối phiếu" onCancel={() => setRejecting(false)} onOk={() => reject.mutate()} okButtonProps={{ danger: true, disabled: !rejectNote.trim() }}>
        <SuggestInput textarea rows={3} source={sg.key('vt.note')} value={rejectNote} onChange={setRejectNote} placeholder="Lý do (ảnh mờ, phiếu trùng, không phải phiếu cân…)" />
      </Modal>
      <Keep>{trip && <TripForm id={null} prefill={trip} onClose={() => { setTrip(null); q.refetch() }} onSaved={() => { setTrip(null); message.success('Đã tạo chuyến bốc xếp'); q.refetch(); next() }} />}</Keep>
    </div>
  )
}

/** 1504 Báo cáo xe hàng */
export function VehicleReportPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const nav = useNavigate()
  const [range, setRange] = useState<[dayjs.Dayjs, dayjs.Dayjs]>([dayjs().startOf('month'), dayjs()])
  const [group, setGroup] = useState('day')
  const p = { from: iso(range[0]), to: iso(range[1]), group }
  const q = useQuery({ queryKey: ['vt-report', p], queryFn: () => api.get<any>('/vehicle/report' + qs(p)) })
  const rows = q.data?.rows ?? []
  const tot = rows.reduce((a: any, r: any) => ({ tickets: a.tickets + r.tickets, tons: a.tons + r.tons, amount: a.amount + r.amount }), { tickets: 0, tons: 0, amount: 0 })
  return (
    <div>
      <PageHeader code="1504" title="Báo cáo xe hàng" desc="Từ phiếu cân đã xác nhận." actions={<>
        <DatePicker.RangePicker value={range} onChange={(r) => r && setRange(r as any)} format="DD/MM/YYYY" allowClear={false} />
        <Segmented value={group} onChange={(v) => setGroup(v as string)} options={[{ value: 'day', label: 'Theo ngày' }, { value: 'partner', label: 'Công ty' }, { value: 'customer', label: 'Khách hàng' }, { value: 'goods', label: 'Mặt hàng' }]} />
        {can('1504', 'X') && <Button icon={<DownloadOutlined />} onClick={() => download('/vehicle/report' + qs({ ...p, format: 'xlsx' })).catch((e) => message.error(e.message))}>Xuất Excel</Button>}
      </>} />
      <div className="grid-stats" style={{ marginBottom: 14 }}>
        <div className="stat"><div className="l">Số phiếu</div><div className="v">{tot.tickets}</div></div>
        <div className="stat"><div className="l">Khối lượng</div><div className="v">{num(tot.tons, 2)} tấn</div></div>
        <div className="stat"><div className="l">Thành tiền</div><div className="v">{money(tot.amount)}</div></div>
      </div>
      <Swap k={group} i={['day', 'partner', 'customer', 'goods'].indexOf(group)}><div className="card" style={{ marginBottom: 16 }}>
        <DataTable rowKey="key" size="middle" loading={q.isFetching} dataSource={rows} pagination={false} columns={[
          { title: group === 'day' ? 'Ngày' : group === 'customer' ? 'Khách hàng' : group === 'partner' ? 'Công ty' : 'Mặt hàng', dataIndex: 'key', render: (v) => (group === 'day' ? dayjs(v).format('DD/MM/YYYY') : v || '(trống)') },
          { title: 'Số phiếu', dataIndex: 'tickets', align: 'right' },
          { title: 'Số xe', dataIndex: 'vehicles', align: 'right' },
          { title: 'Tấn', dataIndex: 'tons', align: 'right', render: (v) => num(v, 3) },
          { title: 'Trừ lồ (tấn)', dataIndex: 'lo_tons', align: 'right', render: (v) => num(v, 3) },
          { title: 'Thành tiền gốc', dataIndex: 'amount', align: 'right', render: (v) => money(v) },
          { m: 'right', title: 'Sau trừ lồ', dataIndex: 'amount_after', align: 'right', render: (v) => <b>{money(v)}</b> },
          { title: 'Chưa có chuyến BX', dataIndex: 'unlinked', align: 'right', render: (v) => (v > 0 ? <Tag color="gold">{v}</Tag> : 0) },
        ]} />
      </div></Swap>
      {(q.data?.unlinked ?? []).length > 0 && (
        <>
          <h3>Phiếu đã xác nhận nhưng chưa tạo chuyến bốc xếp</h3>
          <div className="card">
            <DataTable rowKey="id" size="small" dataSource={q.data.unlinked} onRow={(r: any) => ({ onClick: () => nav(`/f/1502?id=${r.id}`), style: { cursor: 'pointer' } })} columns={[
              { m: 'title', title: 'Mã phiếu', dataIndex: 'ticket_no' }, { m: 'sub', title: 'Biển số', dataIndex: 'vehicle_plate' }, { m: 'sub', title: 'Giờ cân', dataIndex: 'weigh_time', render: fdatetime },
              { title: 'Hàng', dataIndex: 'goods_name' }, { title: 'KL (kg)', dataIndex: 'net_kg', align: 'right', render: (v) => num(v, 0) }, { m: 'right', title: 'Thành tiền', dataIndex: 'amount', align: 'right', render: money },
            ]} />
          </div>
        </>
      )}
    </div>
  )
}
