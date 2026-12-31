import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, message, Space, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { NumInput } from '../../components/NumInput'
import { DataTable } from '../../components/DataTable'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type OrderItem = {
  id: number; description: string; quantity: number; unit: string; unit_price: number; received_quantity: number
}
type Receipt = {
  id: number; receipt_no: string; wms_doc_no: string; note: string; received_at: string
  items: { description: string; quantity: number }[]
}
type PurchaseOrder = {
  id: number; order_no: string; request_id: number; request_no: string; quote_no: string; supplier_name: string
  supplier_tax_code: string; supplier_contact_name: string; supplier_phone: string; supplier_email: string
  supplier_address: string; expected_delivery_date: string; note: string
  status: string; department: string; requester: string; is_creator: boolean; items: OrderItem[]; receipts: Receipt[]
}
type ReceiveForm = { wms_doc_no?: string; note?: string; quantities: Record<number, number> }

const STATUS: Record<string, { label: string; color: string }> = {
  DRAFT: { label: 'Nháp', color: 'default' },
  ISSUED: { label: 'Đã phát hành', color: 'processing' },
  PARTIAL: { label: 'Nhận một phần', color: 'warning' },
  RECEIVED: { label: 'Đã nhận đủ', color: 'success' },
}
const money = (value: number) => `${Number(value).toLocaleString('vi-VN')} đ`

export function PurchaseOrdersPage() {
  const [receiptForm] = Form.useForm()
  const [receiving, setReceiving] = useState<PurchaseOrder | null>(null)
  const qc = useQueryClient()
  const { can } = useAuth()
  const orders = useQuery({ queryKey: ['purchase-orders'], queryFn: () => api.get<PurchaseOrder[]>('/purchase-orders') })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['purchase-orders'] })
    qc.invalidateQueries({ queryKey: ['purchase-requests'] })
    qc.invalidateQueries({ queryKey: ['badges'] })
    qc.invalidateQueries({ queryKey: ['notifications'] })
  }
  const issue = useMutation({
    mutationFn: (id: number) => api.post(`/purchase-orders/${id}/issue`, {}),
    onSuccess: () => { message.success('Đã phát hành đơn đặt hàng'); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const receive = useMutation({
    mutationFn: (values: ReceiveForm) => {
      if (!receiving) throw new Error('Chưa chọn đơn đặt hàng')
      const items = receiving.items.flatMap((item) => {
        const quantity = Number(values.quantities?.[item.id] ?? 0)
        return quantity > 0 ? [{ purchase_order_item_id: item.id, quantity }] : []
      })
      return api.post(`/purchase-orders/${receiving.id}/receipts`, { wms_doc_no: values.wms_doc_no ?? '', note: values.note ?? '', items })
    },
    onSuccess: () => { message.success('Đã ghi nhận đợt nhận hàng'); setReceiving(null); receiptForm.resetFields(); refresh() },
    onError: (e: Error) => message.error(e.message),
  })

  const openReceipt = (order: PurchaseOrder) => {
    setReceiving(order)
    receiptForm.resetFields()
    receiptForm.setFieldsValue({
      quantities: Object.fromEntries(order.items.map((item) => [item.id, 0])),
    })
  }

  return <div>
    <PageHeader code="1902" title="Đơn đặt hàng & nhận hàng" desc="Phát hành đơn từ báo giá đã chọn, theo dõi nhận từng đợt và lưu tham chiếu chứng từ WMS." />
    <div className="card pad">
      <DataTable rowKey="id" loading={orders.isLoading} dataSource={orders.data ?? []} pagination={{ pageSize: 10 }} scroll={{ x: 1100 }}
        expandable={{ expandedRowRender: (order) => <div>
          <p><b>Đề nghị:</b> {order.request_no} · <b>Phòng ban:</b> {order.department} · <b>Người đề nghị:</b> {order.requester}</p>
          <p><b>Nhà cung cấp:</b> {order.supplier_name} · <b>MST:</b> {order.supplier_tax_code || '—'} · <b>Liên hệ:</b> {order.supplier_contact_name || '—'} · <b>Điện thoại:</b> {order.supplier_phone || '—'} · <b>Email:</b> {order.supplier_email || '—'}</p>
          {order.supplier_address && <p><b>Địa chỉ:</b> {order.supplier_address}</p>}
          {order.note && <p><b>Ghi chú:</b> {order.note}</p>}
          <DataTable rowKey="id" size="small" pagination={false} dataSource={order.items} columns={[
            { title: 'Hàng hóa / dịch vụ', dataIndex: 'description' },
            { title: 'Đặt mua', dataIndex: 'quantity', align: 'right', render: (v: number, item: OrderItem) => `${Number(v).toLocaleString('vi-VN')} ${item.unit}` },
            { m: 'right', title: 'Đơn giá', dataIndex: 'unit_price', align: 'right', render: (v: number) => money(v) },
            { title: 'Đã nhận', dataIndex: 'received_quantity', align: 'right', render: (v: number, item: OrderItem) => `${Number(v).toLocaleString('vi-VN')} / ${Number(item.quantity).toLocaleString('vi-VN')} ${item.unit}` },
          ]} />
          {order.receipts.length > 0 && <div style={{ marginTop: 16 }}>
            <b>Lịch sử nhận hàng</b>
            {order.receipts.map((receipt) => <div key={receipt.id} className="small" style={{ marginTop: 8 }}>
              <Tag>{receipt.receipt_no}</Tag>{new Date(receipt.received_at).toLocaleString('vi-VN')}
              {receipt.wms_doc_no && <> · Chứng từ WMS: {receipt.wms_doc_no}</>}
              {receipt.note && <> · {receipt.note}</>}
              <div>{receipt.items.map((item) => `${item.description}: ${Number(item.quantity).toLocaleString('vi-VN')}`).join(' · ')}</div>
            </div>)}
          </div>}
        </div> }}
        columns={[
          { m: 'title', title: 'Số đơn', dataIndex: 'order_no' },
          { m: 'sub', title: 'Nhà cung cấp', dataIndex: 'supplier_name' },
          { title: 'Báo giá', dataIndex: 'quote_no', render: (v: string) => v || '—' },
          { title: 'Số đề nghị', dataIndex: 'request_no' },
          { title: 'Dự kiến giao', dataIndex: 'expected_delivery_date', render: (v: string) => v || '—' },
          { m: 'right', title: 'Tổng đơn', dataIndex: 'items', align: 'right', render: (items: OrderItem[]) => money(items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unit_price), 0)) },
          { m: 'tag', title: 'Trạng thái', dataIndex: 'status', render: (v: string) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.label ?? v}</Tag> },
          { title: 'Thao tác', fixed: 'right', render: (_, order) => <Space wrap>
            {order.status === 'DRAFT' && order.is_creator && can('1902', 'E') && <Button size="small" loading={issue.isPending} onClick={() => issue.mutate(order.id)}>Phát hành</Button>}
            {(order.status === 'ISSUED' || order.status === 'PARTIAL') && can('1902', 'A') && <Button size="small" type="primary" onClick={() => openReceipt(order)}>Nhận hàng</Button>}
          </Space> },
        ]} />
    </div>
    <Modal title={`Nhận hàng${receiving ? ` · ${receiving.order_no}` : ''}`} open={receiving !== null} onCancel={() => setReceiving(null)} onOk={() => receiptForm.submit()} confirmLoading={receive.isPending} destroyOnClose width={760}>
      {receiving && <Form form={receiptForm} layout="vertical" onFinish={(values) => receive.mutate(values)}>
        {receiving.items.map((item) => {
          const remaining = Number(item.quantity) - Number(item.received_quantity)
          return remaining > 0 && <Space key={item.id} align="baseline" style={{ display: 'flex' }}>
            <span style={{ width: 260 }}>{item.description} · còn {remaining.toLocaleString('vi-VN')} {item.unit}</span>
            <Form.Item name={['quantities', item.id]} label="Nhận đợt này" rules={[{ type: 'number', min: 0, max: remaining }]}>
              <NumInput min={0} max={remaining} precision={3} />
            </Form.Item>
          </Space>
        })}
        <Form.Item name="wms_doc_no" label="Số chứng từ WMS (tham chiếu)"><Input maxLength={100} /></Form.Item>
        <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <p className="small">Ghi nhận tiến độ nhận hàng tại HRM-Ops; trường WMS chỉ lưu số tham chiếu, không tự thay đổi tồn kho trên hệ thống WMS.</p>
      </Form>}
    </Modal>
  </div>
}

