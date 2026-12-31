import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, DatePicker, Form, Input, message, Select, Space, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { NumInput } from '../../components/NumInput'
import { DataTable } from '../../components/DataTable'
import dayjs, { type Dayjs } from 'dayjs'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type RequestItem = { id: number; description: string; quantity: number; unit: string; estimated_unit_price: number }
type PurchaseRequest = {
  id: number; request_no: string; needed_by: string; status: string; has_purchase_order: boolean; items: RequestItem[]
}
type QuoteItem = {
  request_item_id: number; description: string; quantity: number; unit: string
  estimated_unit_price: number; unit_price: number
}
type SupplierQuote = {
  id: number; quote_no: string; supplier_name: string; supplier_tax_code: string
  supplier_contact_name: string; supplier_phone: string; supplier_email: string; supplier_address: string
  valid_until: string; expected_delivery_date: string; payment_terms: string; note: string
  status: 'RECORDED' | 'SELECTED'; created_at: string; total: number; items: QuoteItem[]
}
type Supplier = { id: number; name: string; tax_code: string; payment_terms: string }
type QuoteFormValues = {
  supplier_id: number
  valid_until?: Dayjs | null
  expected_delivery_date?: Dayjs | null
  payment_terms?: string
  note?: string
  items: { request_item_id: number; unit_price: number }[]
}

const money = (value: number) => `${Number(value).toLocaleString('vi-VN')} đ`

export function SupplierQuotesPage() {
  const [form] = Form.useForm()
  const [requestID, setRequestID] = useState<number>()
  const [open, setOpen] = useState(false)
  const qc = useQueryClient()
  const { can } = useAuth()
  const requests = useQuery({
    queryKey: ['purchase-requests', 'approved'],
    queryFn: () => api.get<PurchaseRequest[]>('/purchase-requests?status=APPROVED'),
  })
  const suppliers = useQuery({
    queryKey: ['suppliers', 'active'],
    queryFn: () => api.get<Supplier[]>('/suppliers'),
  })
  const selectedRequest = (requests.data ?? []).find((request) => request.id === requestID)
  const quotes = useQuery({
    queryKey: ['purchase-quotes', requestID],
    queryFn: () => api.get<SupplierQuote[]>(`/purchase-quotes?request_id=${requestID}`),
    enabled: requestID !== undefined,
  })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['purchase-quotes', requestID] })
    qc.invalidateQueries({ queryKey: ['purchase-requests'] })
    qc.invalidateQueries({ queryKey: ['purchase-orders'] })
    qc.invalidateQueries({ queryKey: ['notifications'] })
  }
  const addQuote = useMutation({
    mutationFn: (values: QuoteFormValues) => api.post('/purchase-quotes', {
      ...values,
      request_id: requestID,
      valid_until: values.valid_until ? dayjs(values.valid_until).format('YYYY-MM-DD') : '',
      expected_delivery_date: values.expected_delivery_date ? dayjs(values.expected_delivery_date).format('YYYY-MM-DD') : '',
    }),
    onSuccess: () => { message.success('Đã lưu báo giá nhà cung cấp'); setOpen(false); form.resetFields(); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const selectQuote = useMutation({
    mutationFn: (id: number) => api.post(`/purchase-quotes/${id}/select`, {}),
    onSuccess: () => { message.success('Đã chọn báo giá'); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const createOrder = useMutation({
    mutationFn: (quoteID: number) => api.post('/purchase-orders', { quote_id: quoteID }),
    onSuccess: () => { message.success('Đã lập đơn đặt hàng từ báo giá được chọn'); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const openForm = () => {
    if (!selectedRequest) return
    form.resetFields()
    form.setFieldsValue({
      supplier_id: undefined,
      payment_terms: '',
      items: selectedRequest.items.map((item) => ({
        request_item_id: item.id,
        unit_price: Number(item.estimated_unit_price),
      })),
    })
    setOpen(true)
  }
  const quotesData = quotes.data ?? []
  const selectedQuote = quotesData.find((quote) => quote.status === 'SELECTED')

  return <div>
    <PageHeader code="1903" title="So sánh báo giá" desc="Ghi nhận báo giá cho từng đề nghị đã duyệt, đối chiếu tổng giá và điều kiện giao hàng trước khi chọn nhà cung cấp." />
    <div className="card pad">
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          style={{ width: 300, maxWidth: 'calc(100vw - 58px)' }}
          placeholder="Chọn đề nghị đã duyệt"
          loading={requests.isLoading}
          value={requestID}
          onChange={setRequestID}
          options={(requests.data ?? []).map((request) => ({
            value: request.id,
            label: `${request.request_no}${request.has_purchase_order ? ' · Đã lập đơn' : ''}`,
          }))}
        />
        {selectedRequest && !selectedRequest.has_purchase_order && can('1903', 'A') &&
          <Button type="primary" disabled={suppliers.isLoading || !suppliers.data?.length} onClick={openForm}>Thêm báo giá</Button>}
        {selectedRequest?.has_purchase_order && <Tag color="blue">Đề nghị đã có đơn đặt hàng</Tag>}
      </Space>
      {suppliers.error && <Alert type="error" message={(suppliers.error as Error).message} style={{ marginBottom: 12 }} />}
      {selectedRequest && !selectedRequest.has_purchase_order && !suppliers.isLoading && suppliers.data?.length === 0 &&
        <p className="small">Cần thêm nhà cung cấp đang hoạt động trong tính năng 1904 trước khi nhập báo giá.</p>}
      {!requestID && <p className="small">Chọn một đề nghị đã duyệt để xem và so sánh báo giá.</p>}
      {requestID && <DataTable
        rowKey="id"
        loading={quotes.isLoading}
        dataSource={quotesData}
        pagination={false}
        scroll={{ x: 1000 }}
        expandable={{ expandedRowRender: (quote) => <div>
          <p><b>Liên hệ:</b> {quote.supplier_contact_name || '—'} · <b>Điện thoại:</b> {quote.supplier_phone || '—'} · <b>Email:</b> {quote.supplier_email || '—'}</p>
          {quote.supplier_address && <p><b>Địa chỉ:</b> {quote.supplier_address}</p>}
          {quote.note && <p><b>Ghi chú:</b> {quote.note}</p>}
          <DataTable rowKey="request_item_id" size="small" pagination={false} dataSource={quote.items} columns={[
            { title: 'Hàng hóa / dịch vụ', dataIndex: 'description' },
            { title: 'Số lượng', dataIndex: 'quantity', align: 'right', render: (value: number, item: QuoteItem) => `${Number(value).toLocaleString('vi-VN')} ${item.unit}` },
            { title: 'Giá ước tính', dataIndex: 'estimated_unit_price', align: 'right', render: (value: number) => money(value) },
            { title: 'Giá báo', dataIndex: 'unit_price', align: 'right', render: (value: number) => money(value) },
            { title: 'Thành tiền', align: 'right', render: (_, item) => money(Number(item.quantity) * Number(item.unit_price)) },
          ]} />
        </div> }}
        columns={[
          { m: 'sub', title: 'Số báo giá', dataIndex: 'quote_no' },
          { m: 'title', title: 'Nhà cung cấp', dataIndex: 'supplier_name' },
          { title: 'Mã số thuế', dataIndex: 'supplier_tax_code', render: (value: string) => value || '—' },
          { m: 'right', title: 'Tổng báo giá', dataIndex: 'total', align: 'right', render: (value: number) => money(value) },
          { title: 'Hiệu lực đến', dataIndex: 'valid_until', render: (value: string) => value || '—' },
          { title: 'Dự kiến giao', dataIndex: 'expected_delivery_date', render: (value: string) => value || '—' },
          { m: 'wide', title: 'Thanh toán', dataIndex: 'payment_terms', render: (value: string) => value || '—' },
          { m: 'tag', title: 'Trạng thái', dataIndex: 'status', render: (value: SupplierQuote['status']) =>
            <Tag color={value === 'SELECTED' ? 'success' : 'default'}>{value === 'SELECTED' ? 'Đã chọn' : 'Đã ghi nhận'}</Tag> },
          { title: 'Thao tác', fixed: 'right', render: (_, quote) => <Space wrap>
            {quote.status !== 'SELECTED' && !selectedRequest?.has_purchase_order && can('1903', 'P') &&
              <Button size="small" loading={selectQuote.isPending} onClick={() => selectQuote.mutate(quote.id)}>Chọn</Button>}
            {quote.status === 'SELECTED' && !selectedRequest?.has_purchase_order && can('1902', 'A') &&
              <Button size="small" type="primary" loading={createOrder.isPending} onClick={() => createOrder.mutate(quote.id)}>Lập đơn</Button>}
          </Space> },
        ]}
      />}
      {requestID && !quotes.isLoading && quotesData.length === 0 && <p className="small">Chưa có báo giá cho đề nghị này.</p>}
      {selectedQuote && <p className="small" style={{ marginTop: 12 }}>
        Đang chọn {selectedQuote.quote_no} · {selectedQuote.supplier_name} · {money(selectedQuote.total)}.
      </p>}
    </div>
    <Modal title={`Thêm báo giá${selectedRequest ? ` · ${selectedRequest.request_no}` : ''}`} open={open}
      onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={addQuote.isPending} destroyOnClose width={860}>
      {selectedRequest && <Form form={form} layout="vertical" onFinish={(values: QuoteFormValues) => addQuote.mutate(values)}>
        {suppliers.error && <Alert type="error" message={(suppliers.error as Error).message} />}
        <Form.Item name="supplier_id" label="Nhà cung cấp" rules={[{ required: true }]}>
          <Select loading={suppliers.isLoading} options={(suppliers.data ?? []).map((supplier) => ({
            value: supplier.id,
            label: supplier.tax_code ? `${supplier.name} · MST ${supplier.tax_code}` : supplier.name,
          }))} onChange={(id: number) => {
            const supplier = suppliers.data?.find((item) => item.id === id)
            form.setFieldValue('payment_terms', supplier?.payment_terms ?? '')
          }} />
        </Form.Item>
        <Space style={{ display: 'flex' }} align="start">
          <Form.Item name="valid_until" label="Báo giá có hiệu lực đến"><DatePicker /></Form.Item>
          <Form.Item name="expected_delivery_date" label="Dự kiến giao"><DatePicker /></Form.Item>
          <Form.Item name="payment_terms" label="Điều khoản thanh toán"><Input maxLength={200} /></Form.Item>
        </Space>
        <Form.List name="items">
          {(fields) => <div>
            <b>Giá theo từng dòng hàng</b>
            {fields.map(({ key, name }) => {
              const item = selectedRequest.items[name]
              if (!item) return null
              return <Space key={key} align="baseline" style={{ display: 'flex' }}>
                <span style={{ width: 260 }}>{item.description} · {Number(item.quantity).toLocaleString('vi-VN')} {item.unit}</span>
                <span className="small">Ước tính: {money(item.estimated_unit_price)}</span>
                <Form.Item name={[name, 'request_item_id']} hidden><NumInput /></Form.Item>
                <Form.Item name={[name, 'unit_price']} label="Giá báo / đơn vị"
                  rules={[{ required: true }, { type: 'number', min: 0, max: Number(item.estimated_unit_price) }]}>
                  <NumInput money min={0} max={Number(item.estimated_unit_price)} precision={2} />
                </Form.Item>
              </Space>
            })}
          </div>}
        </Form.List>
        <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
        <p className="small">Để bảo vệ ngân sách đã duyệt, giá báo từng dòng không được cao hơn giá ước tính. Báo giá đã lưu không sửa được; hãy thêm báo giá mới nếu nhà cung cấp cập nhật.</p>
      </Form>}
    </Modal>
  </div>
}
