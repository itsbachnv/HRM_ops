import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, message, Space, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { NumInput } from '../../components/NumInput'
import { DataTable } from '../../components/DataTable'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type Item = { id: number; description: string; quantity: number; unit: string; estimated_unit_price: number }
type PurchaseRequest = {
  id: number; request_no: string; department: string; requester: string; needed_by: string
  justification: string; status: string; review_note: string; is_creator: boolean; items: Item[]
}
type Review = { id: number; status: 'APPROVED' | 'REJECTED' }

const STATUS: Record<string, { label: string; color: string }> = {
  DRAFT: { label: 'Nháp', color: 'default' },
  SUBMITTED: { label: 'Chờ duyệt', color: 'processing' },
  APPROVED: { label: 'Đã duyệt', color: 'success' },
  REJECTED: { label: 'Từ chối', color: 'error' },
}

export function PurchaseRequestsPage() {
  const [form] = Form.useForm()
  const [reviewForm] = Form.useForm()
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const qc = useQueryClient()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['purchase-requests'], queryFn: () => api.get<PurchaseRequest[]>('/purchase-requests') })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['purchase-requests'] })
    qc.invalidateQueries({ queryKey: ['badges'] })
    qc.invalidateQueries({ queryKey: ['notifications'] })
  }
  const create = useMutation({
    mutationFn: (values: Record<string, unknown>) => api.post('/purchase-requests', values),
    onSuccess: () => { message.success('Đã lưu đề nghị mua hàng ở trạng thái nháp'); setOpen(false); form.resetFields(); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const submit = useMutation({
    mutationFn: (id: number) => api.post(`/purchase-requests/${id}/submit`, {}),
    onSuccess: () => { message.success('Đã gửi đề nghị chờ duyệt'); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const doReview = useMutation({
    mutationFn: (values: { status: string; note: string }) => api.post(`/purchase-requests/${review?.id}/review`, values),
    onSuccess: () => { message.success(review?.status === 'APPROVED' ? 'Đã duyệt đề nghị' : 'Đã từ chối đề nghị'); setReview(null); reviewForm.resetFields(); refresh() },
    onError: (e: Error) => message.error(e.message),
  })

  return (
    <div>
      <PageHeader code="1901" title="Đề nghị mua hàng" desc="Tạo yêu cầu mua sắm, gửi duyệt và theo dõi kết quả trong cùng một luồng." actions={
        can('1901', 'A') && <Button type="primary" onClick={() => setOpen(true)}>Tạo đề nghị</Button>
      } />
      <div className="card pad">
        <DataTable rowKey="id" loading={q.isLoading} dataSource={q.data ?? []} pagination={{ pageSize: 10 }} scroll={{ x: 1000 }} expandable={{
          expandedRowRender: (row) => <div>
            <p><b>Lý do:</b> {row.justification}</p>
            {row.review_note && <p><b>Ý kiến duyệt:</b> {row.review_note}</p>}
            <DataTable rowKey="id" size="small" pagination={false} dataSource={row.items} columns={[
              { title: 'Hàng hóa / dịch vụ', dataIndex: 'description' },
              { title: 'Số lượng', dataIndex: 'quantity', align: 'right' },
              { title: 'Đơn vị', dataIndex: 'unit' },
              { title: 'Đơn giá ước tính', dataIndex: 'estimated_unit_price', align: 'right', render: (v: number) => `${Number(v).toLocaleString('vi-VN')} đ` },
              { title: 'Thành tiền ước tính', align: 'right', render: (_, item) => `${(Number(item.quantity) * Number(item.estimated_unit_price)).toLocaleString('vi-VN')} đ` },
            ]} />
          </div>,
        }} columns={[
          { m: 'title', title: 'Số đề nghị', dataIndex: 'request_no' },
          { m: 'sub', title: 'Phòng ban', dataIndex: 'department' },
          { m: 'sub', title: 'Người đề nghị', dataIndex: 'requester' },
          { title: 'Cần trước ngày', dataIndex: 'needed_by' },
          { title: 'Dòng hàng', dataIndex: 'items', render: (items: Item[]) => items.length },
          { m: 'right', title: 'Tổng ước tính', dataIndex: 'items', align: 'right', render: (items: Item[]) => `${items.reduce((n, item) => n + Number(item.quantity) * Number(item.estimated_unit_price), 0).toLocaleString('vi-VN')} đ` },
          { m: 'tag', title: 'Trạng thái', dataIndex: 'status', render: (v: string) => <Tag color={STATUS[v]?.color}>{STATUS[v]?.label ?? v}</Tag> },
          { title: 'Thao tác', fixed: 'right', render: (_, row) => <Space wrap>
            {row.status === 'DRAFT' && row.is_creator && can('1901', 'E') && <Button size="small" loading={submit.isPending} onClick={() => submit.mutate(row.id)}>Gửi duyệt</Button>}
            {row.status === 'SUBMITTED' && can('1901', 'P') && <>
              <Button size="small" type="primary" onClick={() => { setReview({ id: row.id, status: 'APPROVED' }); reviewForm.resetFields() }}>Duyệt</Button>
              <Button size="small" danger onClick={() => { setReview({ id: row.id, status: 'REJECTED' }); reviewForm.resetFields() }}>Từ chối</Button>
            </>}
          </Space> },
        ]} />
      </div>
      <Modal title="Tạo đề nghị mua hàng" open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending} width={760} destroyOnClose>
        <Form form={form} layout="vertical" initialValues={{ items: [{ description: '', quantity: 1, unit: 'cái', estimated_unit_price: 0 }] }} onFinish={(v) => create.mutate(v)}>
          <Space style={{ display: 'flex' }} align="start">
            <Form.Item name="needed_by" label="Cần trước ngày" rules={[{ required: true }]}><Input type="date" /></Form.Item>
          </Space>
          <Form.Item name="justification" label="Lý do / mục đích mua" rules={[{ required: true }]}><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                {fields.map(({ key, name, ...rest }) => (
                  <Space key={key} align="baseline" style={{ display: 'flex' }}>
                    <Form.Item {...rest} name={[name, 'description']} rules={[{ required: true }]}><Input placeholder="Tên hàng hóa / dịch vụ" style={{ width: 235 }} /></Form.Item>
                    <Form.Item {...rest} name={[name, 'quantity']} rules={[{ required: true }]}><NumInput min={0.001} precision={3} placeholder="SL" /></Form.Item>
                    <Form.Item {...rest} name={[name, 'unit']} rules={[{ required: true }]}><Input placeholder="Đơn vị" style={{ width: 90 }} /></Form.Item>
                    <Form.Item {...rest} name={[name, 'estimated_unit_price']} rules={[{ required: true }]}><NumInput money min={0} precision={2} placeholder="Đơn giá" /></Form.Item>
                    <Button danger type="text" disabled={fields.length < 2} onClick={() => remove(name)}>Xóa</Button>
                  </Space>
                ))}
                <Button onClick={() => add({ quantity: 1, unit: 'cái', estimated_unit_price: 0 })}>Thêm dòng hàng</Button>
              </>
            )}
          </Form.List>
        </Form>
      </Modal>
      <Modal
        title={review?.status === 'APPROVED' ? 'Duyệt đề nghị' : 'Từ chối đề nghị'}
        open={review !== null}
        onCancel={() => setReview(null)}
        onOk={() => reviewForm.submit()}
        confirmLoading={doReview.isPending}
        destroyOnClose
      >
        <Form form={reviewForm} layout="vertical" onFinish={(v) => review && doReview.mutate({ status: review.status, note: v.note ?? '' })}>
          <Form.Item name="note" label={review?.status === 'REJECTED' ? 'Lý do từ chối' : 'Ghi chú duyệt'} rules={review?.status === 'REJECTED' ? [{ required: true }] : []}>
            <Input.TextArea rows={3} maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}
