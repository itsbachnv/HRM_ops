import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, message, Select, Space, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { NumInput } from '../../components/NumInput'
import { DataTable } from '../../components/DataTable'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type OrderItem = {
  id: number; description: string; quantity: number; unit: string; unit_price: number
  received_quantity: number; invoiced_quantity: number
}
type PurchaseOrder = { id: number; order_no: string; supplier_name: string; status: string; items: OrderItem[] }
type InvoiceItem = {
  purchase_order_item_id: number; description: string; quantity: number; unit: string
  unit_price: number; purchase_order_unit_price: number
}
type SupplierInvoice = {
  id: number; invoice_no: string; supplier_invoice_no: string; invoice_date: string; due_date: string
  total_amount: number; match_status: 'MATCHED' | 'EXCEPTION'; match_note: string; note: string
  created_at: string; items: InvoiceItem[]
}
type InvoiceFormValues = {
  supplier_invoice_no: string; invoice_date: string; due_date?: string; note?: string
  quantities: Record<number, number>; unit_prices: Record<number, number>
}

const money = (value: number) => `${Number(value).toLocaleString('vi-VN')} đ`

export function SupplierInvoicesPage() {
  const [form] = Form.useForm()
  const [selectedOrderID, setSelectedOrderID] = useState<number>()
  const [open, setOpen] = useState(false)
  const qc = useQueryClient()
  const { can } = useAuth()
  const orders = useQuery({
    queryKey: ['supplier-invoice-orders'],
    queryFn: () => api.get<PurchaseOrder[]>('/supplier-invoices/orders'),
  })
  const selectedOrder = (orders.data ?? []).find((order) => order.id === selectedOrderID)
  const invoices = useQuery({
    queryKey: ['supplier-invoices', selectedOrderID],
    queryFn: () => api.get<SupplierInvoice[]>(`/supplier-invoices?purchase_order_id=${selectedOrderID}`),
    enabled: selectedOrderID !== undefined,
  })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['supplier-invoices'] })
    qc.invalidateQueries({ queryKey: ['supplier-invoice-orders'] })
  }
  const create = useMutation({
    mutationFn: (values: InvoiceFormValues) => {
      if (!selectedOrder) throw new Error('Chưa chọn đơn đặt hàng')
      const items = selectedOrder.items.flatMap((item) => {
        const quantity = Number(values.quantities?.[item.id] ?? 0)
        return quantity > 0 ? [{
          purchase_order_item_id: item.id,
          quantity,
          unit_price: Number(values.unit_prices?.[item.id] ?? item.unit_price),
        }] : []
      })
      return api.post('/supplier-invoices', {
        purchase_order_id: selectedOrder.id,
        supplier_invoice_no: values.supplier_invoice_no,
        invoice_date: values.invoice_date,
        due_date: values.due_date ?? '',
        note: values.note ?? '',
        items,
      })
    },
    onSuccess: (result: { match_status: string }) => {
      message.success(result.match_status === 'MATCHED'
        ? 'Đã ghi nhận hóa đơn và khớp với đơn/phiếu nhận'
        : 'Đã ghi nhận hóa đơn có sai lệch; cần kiểm tra trước khi chuyển kế toán')
      setOpen(false)
      form.resetFields()
      refresh()
    },
    onError: (e: Error) => message.error(e.message),
  })
  const openForm = () => {
    if (!selectedOrder) return
    form.resetFields()
    form.setFieldsValue({
      quantities: Object.fromEntries(selectedOrder.items.map((item) => [item.id, 0])),
      unit_prices: Object.fromEntries(selectedOrder.items.map((item) => [item.id, Number(item.unit_price)])),
    })
    setOpen(true)
  }
  const invoiceData = invoices.data ?? []

  return <div>
    <PageHeader code="1905" title="Đối chiếu hóa đơn nhà cung cấp"
      desc="Đối chiếu hóa đơn với đơn đặt hàng và hàng đã nhận; hóa đơn sai lệch được giữ ở trạng thái ngoại lệ, chưa hạch toán hay thanh toán." />
    <div className="card pad">
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          style={{ width: 360, maxWidth: 'calc(100vw - 58px)' }}
          placeholder="Chọn đơn đặt hàng"
          loading={orders.isLoading}
          value={selectedOrderID}
          onChange={setSelectedOrderID}
          options={(orders.data ?? []).map((order) => ({
            value: order.id,
            label: `${order.order_no} · ${order.supplier_name}`,
          }))}
        />
        {selectedOrder && can('1905', 'A') &&
          <Button type="primary" onClick={openForm}>Ghi nhận hóa đơn</Button>}
      </Space>
      {orders.error && <Alert type="error" message={(orders.error as Error).message} style={{ marginBottom: 12 }} />}
      {invoices.error && <Alert type="error" message={(invoices.error as Error).message} style={{ marginBottom: 12 }} />}
      {selectedOrder && <p><b>{selectedOrder.order_no}</b> · Nhà cung cấp: {selectedOrder.supplier_name}</p>}
      {!selectedOrderID && <p className="small">Chọn đơn đặt hàng đã phát hành để xem và đối chiếu hóa đơn.</p>}
      {selectedOrderID && <DataTable
        rowKey="id"
        loading={invoices.isLoading}
        dataSource={invoiceData}
        pagination={{ pageSize: 10 }}
        expandable={{ expandedRowRender: (invoice) => <div>
          {invoice.match_note && <Alert type="warning" showIcon message="Hóa đơn có ngoại lệ" description={invoice.match_note} style={{ marginBottom: 12 }} />}
          {invoice.note && <p><b>Ghi chú:</b> {invoice.note}</p>}
          <DataTable rowKey="purchase_order_item_id" size="small" pagination={false} dataSource={invoice.items} columns={[
            { title: 'Hàng hóa / dịch vụ', dataIndex: 'description' },
            { title: 'Số lượng hóa đơn', dataIndex: 'quantity', align: 'right', render: (value: number, item: InvoiceItem) => `${Number(value).toLocaleString('vi-VN')} ${item.unit}` },
            { title: 'Đơn giá hóa đơn', dataIndex: 'unit_price', align: 'right', render: (value: number) => money(value) },
            { title: 'Đơn giá đặt mua', dataIndex: 'purchase_order_unit_price', align: 'right', render: (value: number) => money(value) },
            { title: 'Thành tiền', align: 'right', render: (_, item) => money(Number(item.quantity) * Number(item.unit_price)) },
          ]} />
        </div> }}
        columns={[
          { m: 'sub', title: 'Số hóa đơn nội bộ', dataIndex: 'invoice_no' },
          { m: 'title', title: 'Số hóa đơn NCC', dataIndex: 'supplier_invoice_no' },
          { title: 'Ngày hóa đơn', dataIndex: 'invoice_date' },
          { title: 'Hạn thanh toán', dataIndex: 'due_date', render: (value: string) => value || '—' },
          { m: 'right', title: 'Tổng tiền', dataIndex: 'total_amount', align: 'right', render: (value: number) => money(value) },
          { m: 'tag', title: 'Đối chiếu', dataIndex: 'match_status', render: (value: SupplierInvoice['match_status']) =>
            <Tag color={value === 'MATCHED' ? 'success' : 'warning'}>{value === 'MATCHED' ? 'Khớp' : 'Ngoại lệ'}</Tag> },
        ]}
      />}
      {selectedOrderID && !invoices.isLoading && invoiceData.length === 0 &&
        <p className="small">Chưa có hóa đơn cho đơn đặt hàng này.</p>}
    </div>
    <Modal title={`Ghi nhận hóa đơn${selectedOrder ? ` · ${selectedOrder.order_no}` : ''}`}
      open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending} destroyOnClose width={900}>
      {selectedOrder && <Form form={form} layout="vertical" onFinish={(values: InvoiceFormValues) => create.mutate(values)}>
        <Space style={{ display: 'flex' }} align="start">
          <Form.Item name="supplier_invoice_no" label="Số hóa đơn nhà cung cấp" rules={[{ required: true, max: 100 }]}>
            <Input maxLength={100} />
          </Form.Item>
          <Form.Item name="invoice_date" label="Ngày hóa đơn" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="due_date" label="Hạn thanh toán"><Input type="date" /></Form.Item>
        </Space>
        <b>Dòng hàng trên hóa đơn</b>
        {selectedOrder.items.map((item) => <Space key={item.id} align="baseline" style={{ display: 'flex' }}>
          <span style={{ width: 260 }}>{item.description} · đã nhận {Number(item.received_quantity).toLocaleString('vi-VN')} {item.unit} · đã lập HĐ {Number(item.invoiced_quantity).toLocaleString('vi-VN')}</span>
          <Form.Item name={['quantities', item.id]} label="SL hóa đơn" rules={[{ type: 'number', min: 0 }]}>
            <NumInput min={0} precision={3} />
          </Form.Item>
          <Form.Item name={['unit_prices', item.id]} label="Đơn giá hóa đơn" rules={[{ type: 'number', min: 0 }]}>
            <NumInput money min={0} precision={2} />
          </Form.Item>
          <span className="small">Đơn đặt: {money(item.unit_price)} / {Number(item.quantity).toLocaleString('vi-VN')} {item.unit}</span>
        </Space>)}
        <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <p className="small">Kiểm tra 3 chiều: số lượng hóa đơn không vượt số đặt và số đã nhận; đơn giá phải khớp PO. Ngoại lệ được lưu để xử lý nhưng không tự tạo bút toán hoặc thanh toán.</p>
      </Form>}
    </Modal>
  </div>
}
