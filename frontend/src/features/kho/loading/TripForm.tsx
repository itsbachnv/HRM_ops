import { Alert, App, Button, DatePicker, Divider, Form, Input, Popconfirm, Segmented, Select, Space, Spin, Tag } from 'antd'
import { NumInput } from '../../../components/NumInput'
import { DataTable } from '../../../components/DataTable'
import { Popup, SideDrawer } from '../../../components/Popup'
import { SheetHead } from '../../../components/Sheet'
import { useMutation, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { useMobile } from '../../../app/useMobile'
import { StatusTag, useCargoTypes, useEmployees } from '../../../components/common'
import { DIRECTION, money, TRIP_STATUS, UNIT } from '../../../utils/format'
import { sg, SuggestInput } from '../../../components/Suggest'

export type TripPrefill = Partial<{ trip_date: string; direction: string; vehicle_plate: string; driver_name: string; cargo_type_id: number | null; quantity: number; unit: string; vt_ticket_id: number; note: string }>

/** Form chuyến bốc xếp: tự tra đơn giá, xem trước chia tiền cho đội. */
export function TripForm({ id, prefill, onClose, onSaved }: { id: number | null; prefill?: TripPrefill; onClose: () => void; onSaved: (id?: number) => void }) {
  const { message } = App.useApp()
  const { can, moduleOn } = useAuth()
  const payroll = moduleOn('16') // lương tắt thì chỉ còn trả tiền mặt
  const mobile = useMobile()
  const [form] = Form.useForm()
  const cargo = useCargoTypes().data ?? []
  const loaders = useEmployees('1401', { type: 'LOADER' }).data ?? []
  const allEmp = useEmployees('1401').data ?? []
  const q = useQuery({ queryKey: ['trip', id], queryFn: () => api.get(`/loading/trips/${id}`), enabled: !!id, gcTime: 0 })
  useEffect(() => { if (q.error && !q.data) { message.error((q.error as Error).message); onClose() } }, [q.error]) // eslint-disable-line react-hooks/exhaustive-deps
  const [preview, setPreview] = useState<any>(null)
  const [override, setOverride] = useState(false)
  const values = Form.useWatch([], form)
  const readOnly = !!q.data && q.data.status !== 'DRAFT'
  useEffect(() => {
    if (!id) {
      form.setFieldsValue({ trip_date: dayjs(), direction: 'IN', unit: 'TON', split_method: 'EQUAL', pay_method: payroll ? 'PAYROLL' : 'CASH', workers: [], ...prefill, ...(prefill?.trip_date ? { trip_date: dayjs(prefill.trip_date) } : {}) })
    } else if (q.data) {
      const t = q.data
      form.setFieldsValue({ ...t, trip_date: dayjs(t.trip_date), workers: t.workers.map((w: any) => ({ employee_id: w.employee_id, ratio: w.ratio })), unit_price: t.price_override_reason ? t.unit_price : undefined })
      setOverride(!!t.price_override_reason)
    }
  }, [q.data, id])
  const body = (v: any) => ({
    trip_date: v.trip_date?.format('YYYY-MM-DD'), direction: v.direction, vehicle_plate: v.vehicle_plate ?? '', driver_name: v.driver_name ?? '',
    cargo_type_id: v.cargo_type_id ?? null, quantity: v.quantity ?? 0, unit: v.unit, unit_price: override ? v.unit_price ?? null : null,
    price_override_reason: override ? v.price_override_reason ?? '' : '', split_method: v.split_method, pay_method: v.pay_method,
    workers: (v.workers ?? []).map((w: any) => ({ employee_id: w.employee_id, ratio: w.ratio ?? 1 })), vt_ticket_id: prefill?.vt_ticket_id ?? q.data?.vt_ticket_id ?? null,
    wms_doc_no: v.wms_doc_no ?? '', note: v.note ?? '',
  })
  // Xem trước chia tiền (debounce)
  const key = JSON.stringify(values ? body(values) : null)
  useEffect(() => {
    if (!values || !values.quantity || !(values.workers ?? []).length || !values.cargo_type_id) { setPreview(null); return }
    const t = setTimeout(() => {
      api.post('/loading/split-preview', body(values)).then(setPreview).catch((e) => setPreview({ error: e.message }))
    }, 350)
    return () => clearTimeout(t)
  }, [key, override])
  const save = useMutation({
    mutationFn: async ({ v, confirm }: { v: any; confirm: boolean }) => {
      let tid = id
      if (!readOnly) {
        if (id) await api.put(`/loading/trips/${id}`, body(v))
        else tid = (await api.post('/loading/trips', body(v))).id
      }
      if (confirm) await api.post(`/loading/trips/${tid}/confirm`)
      return { tid, confirm }
    },
    onSuccess: ({ tid, confirm }) => { message.success(confirm ? 'Đã xác nhận chuyến' : 'Đã lưu chuyến'); onSaved(tid ?? undefined) },
    onError: (e: any) => message.error(e.message),
  })
  const cancel = useMutation({
    mutationFn: () => api.post(`/loading/trips/${id}/cancel`),
    onSuccess: () => { message.success('Đã hủy chuyến'); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  const workerOpts = useMemo(() => {
    const ids = new Set(loaders.map((e) => e.id))
    return [
      { label: 'Đội bốc xếp', options: loaders.map((e) => ({ value: e.id, label: e.label })) },
      { label: 'Nhân viên khác', options: allEmp.filter((e) => !ids.has(e.id)).map((e) => ({ value: e.id, label: e.label })) },
    ]
  }, [loaders, allEmp])
  const t = q.data
  const formBody = id && q.isLoading ? <Spin /> : (
    <Form form={form} layout="vertical" disabled={readOnly} onFinish={(v) => save.mutate({ v, confirm: false })}>
      {t && <div style={{ marginBottom: 10 }}><b className="mono">{t.trip_no}</b> <StatusTag map={TRIP_STATUS} v={t.status} /> {t.ticket_no && <Tag color="blue">Phiếu cân {t.ticket_no}</Tag>} {t.confirmed_by && <span className="small muted">xác nhận bởi {t.confirmed_by}</span>}</div>}
      {prefill?.vt_ticket_id && !id && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Đã điền sẵn từ phiếu cân — kiểm tra loại hàng, chọn đội rồi lưu." />}
      <Space wrap style={{ width: '100%' }}>
        <Form.Item name="trip_date" label="Ngày" rules={[{ required: true }]}><DatePicker format="DD/MM/YYYY" inputReadOnly={mobile} /></Form.Item>
        <Form.Item name="direction" label="Chiều" rules={[{ required: true }]}>
          <Segmented options={Object.entries(DIRECTION).map(([k, v]) => ({ value: k, label: v }))} />
        </Form.Item>
      </Space>
      <Space wrap style={{ width: '100%' }}>
        <Form.Item name="vehicle_plate" label="Biển số xe"><SuggestInput source={sg.key('trip.plate')} placeholder="29C-123.45" style={{ width: 170 }} /></Form.Item>
        <Form.Item name="driver_name" label="Tài xế"><SuggestInput source={sg.key('trip.driver')} style={{ width: 220 }} /></Form.Item>
      </Space>
      <Space wrap style={{ width: '100%' }}>
        <Form.Item name="cargo_type_id" label="Loại hàng" rules={[{ required: true, message: 'Chọn loại hàng' }]}>
          <Select style={{ width: 180 }} options={cargo.map((c) => ({ value: c.id, label: c.name }))} data-testid="trip-cargo" />
        </Form.Item>
        <Form.Item name="quantity" label="Khối lượng" rules={[{ required: true }]}><NumInput min={0} step={0.01} style={{ width: 130 }} inputMode="decimal" data-testid="trip-qty" /></Form.Item>
        <Form.Item name="unit" label="Đơn vị"><Select style={{ width: 110 }} options={Object.entries(UNIT).map(([k, v]) => ({ value: k, label: v }))} /></Form.Item>
      </Space>
      {can('1401', 'E') && !readOnly && (
        <div style={{ marginBottom: 10 }}>
          <Button size="small" type={override ? 'primary' : 'dashed'} onClick={() => setOverride(!override)}>{override ? 'Đang ghi đè đơn giá' : 'Ghi đè đơn giá…'}</Button>
        </div>
      )}
      {override && (
        <Space wrap>
          <Form.Item name="unit_price" label="Đơn giá ghi đè" rules={[{ required: true }]}><NumInput money min={0} style={{ width: 140 }} /></Form.Item>
          <Form.Item name="price_override_reason" label="Lý do ghi đè" rules={[{ required: true, whitespace: true }]}><SuggestInput source={sg.key('trip.override')} style={{ width: 280 }} /></Form.Item>
        </Space>
      )}
      <Divider style={{ margin: '6px 0 12px' }} />
      <Space wrap>
        <Form.Item name="split_method" label="Cách chia"><Segmented options={[{ value: 'EQUAL', label: 'Chia đều' }, { value: 'RATIO', label: 'Theo hệ số' }]} /></Form.Item>
        <Form.Item name="pay_method" label="Hình thức trả"><Segmented options={[...(payroll || q.data?.pay_method === 'PAYROLL' ? [{ value: 'PAYROLL', label: 'Vào lương' }] : []), { value: 'CASH', label: 'Tiền mặt' }]} /></Form.Item>
      </Space>
      <Form.Item label="Đội bốc xếp" required>
        <Form.List name="workers">
          {(fields, { add, remove }) => (
            <div>
              <Select mode="multiple" showSearch optionFilterProp="label" placeholder="Chọn người…" style={{ width: '100%' }} data-testid="trip-workers"
                value={(values?.workers ?? []).map((w: any) => w?.employee_id)}
                onChange={(ids: number[]) => {
                  const cur = form.getFieldValue('workers') ?? []
                  form.setFieldValue('workers', ids.map((eid) => cur.find((w: any) => w.employee_id === eid) ?? { employee_id: eid, ratio: 1 }))
                }}
                options={workerOpts} />
              {values?.split_method === 'RATIO' && fields.map((f) => {
                const eid = form.getFieldValue(['workers', f.name, 'employee_id'])
                const e = allEmp.find((x) => x.id === eid)
                return (
                  <Space key={f.key} style={{ display: 'flex', marginTop: 6 }}>
                    <span style={{ width: 200, display: 'inline-block' }}>{e?.full_name ?? eid}</span>
                    <Form.Item name={[f.name, 'ratio']} noStyle><NumInput min={0.1} step={0.1} style={{ width: 90 }} /></Form.Item>
                    <Button size="small" type="text" onClick={() => remove(f.name)}>×</Button>
                  </Space>
                )
              })}
              <span style={{ display: 'none' }} onClick={() => add()} />
            </div>
          )}
        </Form.List>
      </Form.Item>
      <Form.Item name="wms_doc_no" label="Số chứng từ WMS"><Input style={{ width: 220 }} /></Form.Item>
      <Form.Item name="note" label="Ghi chú"><SuggestInput textarea rows={2} source={sg.key('trip.note')} /></Form.Item>
      <div className="card pad" style={{ background: 'var(--panel)' }}>
        {preview?.error ? <span style={{ color: 'var(--bad)' }}>{preview.error}</span> : preview ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <span>Đơn giá: <b>{money(preview.unit_price)}</b> đ/{UNIT[values?.unit]?.toLowerCase()} {!preview.rate_id && !override && <Tag color="red">Chưa có bảng giá (1402)</Tag>}</span>
              <span>Thành tiền: <b className="sg" style={{ fontSize: 18 }} data-testid="trip-amount">{money(preview.amount)} đ</b></span>
            </div>
            <DataTable size="small" pagination={false} style={{ marginTop: 8 }} rowKey={(_, i) => String(i)}
              dataSource={(values?.workers ?? []).map((w: any, i: number) => ({ name: allEmp.find((e) => e.id === w?.employee_id)?.full_name, ratio: w?.ratio, amount: preview.parts?.[i] }))}
              columns={[{ title: 'Người', dataIndex: 'name' }, { title: 'Hệ số', dataIndex: 'ratio', width: 70 }, { title: 'Được chia', dataIndex: 'amount', align: 'right', render: money }]} />
          </>
        ) : t ? (
          <DataTable size="small" pagination={false} rowKey="id" dataSource={t.workers} columns={[
            { title: 'Người', dataIndex: 'full_name' }, { title: 'Hệ số', dataIndex: 'ratio', width: 70 },
            { title: 'Được chia', dataIndex: 'amount', align: 'right', render: money },
            { title: 'Trả', render: (_, w: any) => (w.paid_status === 'PAID' ? <Tag color="green">{w.pay_no ?? (w.via_payroll ? 'Qua lương' : 'Đã trả')}</Tag> : <Tag>Chưa trả</Tag>) },
          ]} />
        ) : <span className="muted">Chọn loại hàng, khối lượng và đội để xem chia tiền.</span>}
      </div>
    </Form>
  )
  const footer = (
    <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      {t && t.status !== 'CANCEL' && t.status !== 'PAID' && can('1401', 'E') && (
        <Popconfirm title="Hủy chuyến này?" onConfirm={() => cancel.mutate()}><Button danger>Hủy chuyến</Button></Popconfirm>
      )}
      <Button onClick={onClose}>Đóng</Button>
      {!readOnly && <Button loading={save.isPending} onClick={() => form.validateFields().then((v) => save.mutate({ v, confirm: false }))} data-testid="trip-save">Lưu nháp</Button>}
      {(!t || t.status === 'DRAFT') && can('1401', 'P') && (
        <Button type="primary" loading={save.isPending} onClick={() => form.validateFields().then((v) => save.mutate({ v, confirm: true }))} data-testid="trip-confirm">Lưu & xác nhận</Button>
      )}
    </div>
  )
  const title = id ? `Chuyến ${t?.trip_no ?? ''}` : 'Chuyến bốc xếp mới'
  if (mobile)
    return (
      <Popup onMaskClick={onClose} className="m-sheet" bodyStyle={{ height: '94vh', display: 'flex', flexDirection: 'column' }}>
        <SheetHead title={title} onClose={onClose} />
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>{formBody}</div>
        <div style={{ padding: '10px 16px calc(10px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)' }}>{footer}</div>
      </Popup>
    )
  return <SideDrawer width={680} title={title} onClose={onClose} footer={footer} destroyOnClose>{formBody}</SideDrawer>
}
