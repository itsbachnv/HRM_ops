import { Alert, App, Button, DatePicker, Empty, Input, Segmented, Select, Spin, Tag } from 'antd'
import { NumInput } from '../../../components/NumInput'
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useRef, useState } from 'react'
import { api, download, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { Money, Sheet } from '../../../components/Sheet'
import { fdate, iso, money, unaccent } from '../../../utils/format'
import { newKey, useCustomers } from './OrderForm'
import { RangeChips, RANGES } from './Orders'
import { Keep, Swap } from '../../../app/motion'

import { usePrices } from './Prices'

type Debt = { customer_id: number; name: string; phone: string; address: string; opening_debt: number; term_days: number | null; sold: number; received: number; debt: number; overdue: number; last_order: string; last_receipt: string; credit_limit: number | null; price_list_id: number | null }

/** 2002 Công nợ khách hàng. */
export function DebtsPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const [show, setShow] = useState('owing')
  const [kw, setKw] = useState('')
  const [pay, setPay] = useState<Debt | null>(null)
  const [open, setOpen] = useState<Debt | null>(null)
  const [edit, setEdit] = useState<Debt | null>(null)
  const [adding, setAdding] = useState(false)
  const q = useQuery({ queryKey: ['sl-debts'], queryFn: () => api.get<Debt[]>('/sales/debts'), staleTime: 0 })
  const all = q.data ?? []
  const rows = all.filter((r) => (show === 'all' || (show === 'overdue' ? r.overdue > 0 : r.debt !== 0)) && unaccent(r.name + ' ' + r.phone).includes(unaccent(kw)))
  const refresh = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['sl-ledger'] }); qc.invalidateQueries({ queryKey: ['sl-customers'] }); qc.invalidateQueries({ queryKey: ['sl-orders'] }) }
  return (
    <div>
      <PageHeader code="2002" title="Công nợ khách hàng" desc="Còn nợ = nợ đầu kỳ + tiền hàng đã xuất − tiền đã thu."
        actions={can('2002', 'A') && can('2002', 'E') && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)} data-testid="sl-old-debt">Nhập nợ cũ của khách</Button>} />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="grid-stats" style={{ marginBottom: 12 }}>
        <div className="stat"><div className="l">Khách đang nợ</div><div className="v">{money(all.reduce((a, r) => a + Math.max(r.debt, 0), 0))}</div></div>
        <div className="stat"><div className="l">Trong đó quá hạn</div><div className="v" style={{ color: 'var(--bad)' }}>{money(all.reduce((a, r) => a + r.overdue, 0))}</div></div>
      </div>
      <Segmented block value={show} onChange={(v) => setShow(String(v))} style={{ marginBottom: 10 }} options={[{ value: 'owing', label: 'Còn nợ' }, { value: 'overdue', label: 'Quá hạn' }, { value: 'all', label: 'Tất cả' }]} />
      <Input size="large" allowClear placeholder="Tìm khách hàng…" value={kw} onChange={(e) => setKw(e.target.value)} style={{ marginBottom: 10 }} />
      <Swap k={show} i={['owing', 'overdue', 'all'].indexOf(show)}><div className="card">
        <DataTable rowKey="customer_id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 20 }} onRow={(r) => ({ onClick: () => setOpen(r), style: { cursor: 'pointer' } })} columns={[
          { title: 'Khách hàng', dataIndex: 'name', m: 'title' },
          { title: 'Điện thoại', dataIndex: 'phone', m: 'sub' },
          { title: 'Nợ đầu kỳ', dataIndex: 'opening_debt', align: 'right', render: money, mRender: (v) => (v ? money(v) : null) },
          { title: 'Đã bán', dataIndex: 'sold', align: 'right', render: money },
          { title: 'Đã thu', dataIndex: 'received', align: 'right', render: money },
          { title: 'Quá hạn', dataIndex: 'overdue', align: 'right', m: 'tag', render: (v) => (v > 0 ? <Tag color="red">Quá hạn {money(v)}</Tag> : null) },
          { title: 'Còn nợ', dataIndex: 'debt', align: 'right', m: 'right', render: (v) => <b style={{ color: v > 0 ? 'var(--warn)' : 'var(--ok)' }}>{v < 0 ? `Dư ${money(-v)}` : money(v)}</b> },
          { title: '', m: 'action', render: (_, r) => <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
            {can('2002', 'E') && <Button onClick={() => setEdit(r)}>Sửa</Button>}
            {can('2002', 'A') && <Button type="primary" onClick={() => setPay(r)} data-testid={`sl-pay-${r.customer_id}`}>Thu tiền</Button>}
          </div> },
        ]} />
      </div></Swap>
      {can('2002', 'X') && all.length > 0 && <Button block size="large" icon={<DownloadOutlined />} style={{ marginTop: 12 }} onClick={() => download('/sales/debts?format=xlsx').catch((e) => message.error(e.message))}>Xuất Excel công nợ</Button>}
      <Keep>{open && <Ledger d={open} onClose={() => setOpen(null)} onChanged={refresh} />}</Keep>
      <Keep>{adding && <PickCustomer skip={all.map((r) => r.customer_id)} onClose={() => setAdding(false)} onPick={(d) => { setAdding(false); setEdit(d) }} />}</Keep>
      <Keep>{pay && <ReceiptSheet d={pay} onClose={() => setPay(null)} onSaved={() => { setPay(null); refresh() }} />}</Keep>
      <Keep>{edit && <AccountSheet d={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}</Keep>
    </div>
  )
}

/** Khách chưa có trong sổ nợ: chọn từ danh bạ hoặc thêm mới, rồi nhập nợ đầu kỳ. */
function PickCustomer({ skip, onClose, onPick }: { skip: number[]; onClose: () => void; onPick: (d: Debt) => void }) {
  const { message } = App.useApp()
  const cq = useCustomers()
  const [id, setId] = useState<number | null>(null)
  const [name, setName] = useState('')
  const open = (c: { id: number; name: string; phone: string; address: string }) =>
    onPick({ customer_id: c.id, name: c.name, phone: c.phone, address: c.address, opening_debt: 0, term_days: null, sold: 0, received: 0, debt: 0, overdue: 0, last_order: '', last_receipt: '', credit_limit: null, price_list_id: null })
  const add = useMutation({
    mutationFn: () => api.post<any>('/sales/customers', { name }),
    onSuccess: (r) => { cq.refetch(); open({ id: r.id, name: name.trim(), phone: '', address: '' }) },
    onError: (e: any) => message.error(e.message),
  })
  const old = cq.data?.find((c) => c.id === id)
  return (
    <Sheet title="Nhập nợ cũ của khách" onClose={onClose} footer={<><Button onClick={onClose}>Hủy</Button>
      <Button type="primary" disabled={!old && !name.trim()} loading={add.isPending} onClick={() => (name.trim() ? add.mutate() : open(old!))} data-testid="sl-old-next">Tiếp tục</Button></>}>
      <label className="tv-l">Khách mới<Input size="large" value={name} onChange={(e) => { setName(e.target.value); setId(null) }} placeholder="Tên công ty / khách" data-testid="sl-old-name" /></label>
      <label className="tv-l">Hoặc chọn khách đã có<Select size="large" showSearch allowClear style={{ width: '100%' }} value={id} onChange={(x) => { setId(x ?? null); setName('') }} placeholder="Chọn khách hàng"
        filterOption={(kw, o) => unaccent(String(o?.label ?? '')).includes(unaccent(kw))} options={(cq.data ?? []).filter((c) => !skip.includes(c.id)).map((c) => ({ value: c.id, label: c.name }))} /></label>
      <div className="small muted">Khách đã có trong danh sách nợ thì bấm “Sửa” trên thẻ của khách đó.</div>
    </Sheet>
  )
}

function ReceiptSheet({ d, onClose, onSaved }: { d: Debt; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const key = useRef(newKey())
  const [amount, setAmount] = useState<number | null>(null)
  const [method, setMethod] = useState('BANK')
  const [on, setOn] = useState(dayjs())
  const [note, setNote] = useState('')
  const left = d.debt - (amount ?? 0)
  const save = useMutation({
    mutationFn: () => api.post('/sales/receipts', { client_key: key.current, customer_id: d.customer_id, received_on: iso(on), amount, method, note }),
    onSuccess: (r: any) => { message.success(`Đã thu ${money(amount)} đ · phiếu ${r.receipt_no}`); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <Sheet title={`Thu tiền · ${d.name}`} onClose={onClose} footer={<>
      <Button onClick={onClose}>Hủy</Button>
      <Button type="primary" disabled={!amount} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-receipt-save">Thu {amount ? `${money(amount)} đ` : ''}</Button>
    </>}>
      <div className="sl-total" style={{ marginBottom: 14 }}><div className="big"><span>{d.debt < 0 ? 'Đang dư' : 'Đang nợ'}</span><b>{money(Math.abs(d.debt))} đ</b></div></div>
      <label className="tv-l">Số tiền thu<Money value={amount} onChange={setAmount} testId="sl-receipt-amount" /></label>
      {d.debt > 0 && <Button style={{ marginBottom: 12 }} onClick={() => setAmount(d.debt)}>Thu hết nợ</Button>}
      <div className="tv-l">Hình thức<Segmented block size="large" style={{ marginTop: 4 }} value={method} onChange={(x) => setMethod(String(x))} options={[{ value: 'BANK', label: 'Chuyển khoản' }, { value: 'CASH', label: 'Tiền mặt' }]} /></div>
      <label className="tv-l">Ngày thu<DatePicker size="large" style={{ width: '100%' }} value={on} onChange={(x) => x && setOn(x)} format="DD/MM/YYYY" allowClear={false} inputReadOnly disabledDate={(x) => x.isAfter(dayjs(), 'day')} /></label>
      <label className="tv-l">Ghi chú<Input size="large" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {!!amount && <div className="muted">{left >= 0 ? `Sau khi thu còn nợ ${money(left)} đ` : `Khách trả dư ${money(-left)} đ, sẽ trừ vào lần mua sau`}</div>}
    </Sheet>
  )
}

function AccountSheet({ d, onClose, onSaved }: { d: Debt; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const [v, setV] = useState({ opening_debt: d.opening_debt as number | null, term_days: d.term_days, phone: d.phone, address: d.address, credit_limit: d.credit_limit, price_list_id: d.price_list_id })
  const lists = usePrices().data?.lists.filter((l) => l.is_active || l.id === d.price_list_id) ?? []
  const save = useMutation({
    mutationFn: () => api.put(`/sales/debts/${d.customer_id}`, { ...v, opening_debt: v.opening_debt ?? 0 }),
    onSuccess: () => { message.success('Đã lưu'); onSaved() },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <Sheet title={d.name} onClose={onClose} footer={<><Button onClick={onClose}>Hủy</Button><Button type="primary" loading={save.isPending} onClick={() => save.mutate()}>Lưu</Button></>}>
      <label className="tv-l">Nợ đầu kỳ<Money value={v.opening_debt} onChange={(x) => setV({ ...v, opening_debt: x })} /><span className="small muted">Số khách còn nợ từ trước khi dùng phần mềm.</span></label>
      <label className="tv-l">Hạn thanh toán<NumInput size="large" min={0} max={365} precision={0} inputMode="numeric" value={v.term_days} onChange={(x) => setV({ ...v, term_days: x })} addonAfter="ngày" style={{ width: '100%' }} /><span className="small muted">Để trống nếu không theo dõi quá hạn.</span></label>
      <label className="tv-l">Hạn mức nợ<Money value={v.credit_limit} onChange={(x) => setV({ ...v, credit_limit: x })} testId="sl-limit" /><span className="small muted">Để trống nếu không giới hạn. Đơn ở 2010 làm khách nợ quá mức này thì phải chờ duyệt.</span></label>
      {lists.length > 0 && <label className="tv-l">Bảng giá<Select size="large" allowClear style={{ width: '100%' }} value={v.price_list_id} onChange={(x) => setV({ ...v, price_list_id: x ?? null })} options={lists.map((l) => ({ value: l.id, label: l.name }))} placeholder="Giá niêm yết" /></label>}
      <label className="tv-l">Điện thoại<Input size="large" inputMode="tel" value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></label>
      <label className="tv-l">Địa chỉ<Input size="large" value={v.address} onChange={(e) => setV({ ...v, address: e.target.value })} /></label>
    </Sheet>
  )
}

function Ledger({ d, onClose, onChanged }: { d: Debt; onClose: () => void; onChanged: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const [range, setRange] = useState(RANGES[4][1])
  const [cancel, setCancel] = useState<any>(null)
  const [reason, setReason] = useState('')
  const p = { from: iso(range[0]), to: iso(range[1]) }
  const q = useQuery({ queryKey: ['sl-ledger', d.customer_id, p], queryFn: () => api.get<any>(`/sales/debts/${d.customer_id}` + qs(p)), staleTime: 0 })
  const doCancel = useMutation({
    mutationFn: () => api.post(`/sales/receipts/${cancel.id}/cancel`, { note: reason }),
    onSuccess: () => { message.success('Đã hủy phiếu thu'); setCancel(null); setReason(''); onChanged() },
    onError: (e: any) => message.error(e.message),
  })
  if (cancel) return (
    <Sheet title={`Hủy phiếu thu ${cancel.no}?`} onClose={() => setCancel(null)} footer={<><Button onClick={() => setCancel(null)}>Không</Button>
      <Button danger type="primary" disabled={!reason.trim()} loading={doCancel.isPending} onClick={() => doCancel.mutate()}>Hủy phiếu thu</Button></>}>
      <p style={{ marginTop: 0 }}>Công nợ của {d.name} sẽ tăng lại {money(cancel.credit)} đ.</p>
      <label className="tv-l">Lý do<Input size="large" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
    </Sheet>
  )
  return (
    <Sheet title={d.name} onClose={onClose} footer={<><Button onClick={onClose}>Đóng</Button>
      {can('2002', 'X') && <Button icon={<DownloadOutlined />} onClick={() => download(`/sales/debts/${d.customer_id}` + qs({ ...p, format: 'xlsx' })).catch((e) => message.error(e.message))}>Excel đối chiếu</Button>}</>}>
      <RangeChips value={range} onChange={setRange} />
      <Spin spinning={q.isFetching}>
        {q.data && <>
          <div className="tv-day"><span className="muted" style={{ flex: 1 }}>Nợ đầu kỳ ({fdate(p.from)})</span><b className="num">{money(q.data.opening)}</b></div>
          {q.data.entries.map((e: any) => (
            <div key={e.kind + e.id} className="tv-day">
              <div style={{ flex: 1, minWidth: 0 }}><b>{{ ORDER: 'Xuất hàng', DELIVERY: 'Giao hàng', POS: 'Mua tại quầy', RETURN: 'Trả hàng', RECEIPT: 'Thu tiền', PAY: e.debit > 0 ? 'Hoàn tiền' : 'Thu tiền' }[e.kind as string]}</b> <span className="small muted">{fdate(e.date)} · {e.no}</span>
                <div className="small muted" style={{ overflowWrap: 'anywhere' }}>{e.info}</div>
                {e.kind === 'RECEIPT' && can('2002', 'D') && <Button size="small" type="link" danger style={{ padding: 0 }} onClick={() => setCancel(e)}>Hủy phiếu thu</Button>}</div>
              <div style={{ textAlign: 'right' }}><b className="num" style={{ color: e.credit ? 'var(--ok)' : undefined }}>{e.credit ? `−${money(e.credit)}` : `+${money(e.debit)}`}</b><div className="small muted num">còn {money(e.balance)}</div></div>
            </div>
          ))}
          {q.data.entries.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có phát sinh trong khoảng này" />}
          <div className="sl-total" style={{ marginTop: 12 }}><div className="big"><span>Còn nợ đến {fdate(p.to)}</span><b>{money(q.data.closing)} đ</b></div></div>
        </>}
      </Spin>
    </Sheet>
  )
}
