import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, message, Space, Switch, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { DataTable } from '../../components/DataTable'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type Supplier = {
  id: number; name: string; tax_code: string; contact_name: string; phone: string; email: string
  address: string; payment_terms: string; note: string; is_active: boolean
}
type SupplierFormValues = Omit<Supplier, 'id' | 'is_active'>

export function SuppliersPage() {
  const [form] = Form.useForm<SupplierFormValues>()
  const [editing, setEditing] = useState<Supplier | null>(null)
  const [open, setOpen] = useState(false)
  const [includeInactive, setIncludeInactive] = useState(false)
  const qc = useQueryClient()
  const { can } = useAuth()
  const queryKey = ['suppliers', includeInactive]
  const suppliers = useQuery({
    queryKey,
    queryFn: () => api.get<Supplier[]>(`/suppliers${includeInactive ? '?include_inactive=true' : ''}`),
  })
  const refresh = () => qc.invalidateQueries({ queryKey: ['suppliers'] })
  const save = useMutation({
    mutationFn: (values: SupplierFormValues) => editing
      ? api.put(`/suppliers/${editing.id}`, values)
      : api.post('/suppliers', values),
    onSuccess: () => {
      message.success(editing ? 'Đã cập nhật nhà cung cấp' : 'Đã thêm nhà cung cấp')
      setOpen(false)
      setEditing(null)
      form.resetFields()
      refresh()
    },
    onError: (e: Error) => message.error(e.message),
  })
  const setActive = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) => api.post(`/suppliers/${id}/active`, { active }),
    onSuccess: (_, values) => { message.success(values.active ? 'Đã kích hoạt nhà cung cấp' : 'Đã ngừng nhà cung cấp'); refresh() },
    onError: (e: Error) => message.error(e.message),
  })
  const create = () => {
    setEditing(null)
    form.resetFields()
    setOpen(true)
  }
  const edit = (supplier: Supplier) => {
    setEditing(supplier)
    form.setFieldsValue({
      name: supplier.name, tax_code: supplier.tax_code, contact_name: supplier.contact_name,
      phone: supplier.phone, email: supplier.email, address: supplier.address,
      payment_terms: supplier.payment_terms, note: supplier.note,
    })
    setOpen(true)
  }

  return <div>
    <PageHeader code="1904" title="Danh mục nhà cung cấp" desc="Quản lý thông tin liên hệ và điều khoản dùng chung cho báo giá mua hàng." actions={
      can('1904', 'A') && <Button type="primary" onClick={create}>Thêm nhà cung cấp</Button>
    } />
    <div className="card pad">
      <Space style={{ marginBottom: 16 }}>
        <span>Hiện cả nhà cung cấp đã ngừng</span>
        <Switch checked={includeInactive} onChange={setIncludeInactive} />
      </Space>
      {suppliers.error && <Alert type="error" message={(suppliers.error as Error).message} style={{ marginBottom: 12 }} />}
      <DataTable
        rowKey="id"
        loading={suppliers.isLoading}
        dataSource={suppliers.data ?? []}
        pagination={{ pageSize: 10 }}
        scroll={{ x: 1000 }}
        columns={[
          { m: 'title', title: 'Nhà cung cấp', dataIndex: 'name' },
          { m: 'sub', mRender: (value: string) => value && `MST ${value}`, title: 'Mã số thuế', dataIndex: 'tax_code', render: (value: string) => value || '—' },
          { title: 'Người liên hệ', dataIndex: 'contact_name', render: (value: string) => value || '—' },
          { title: 'Điện thoại', dataIndex: 'phone', render: (value: string) => value || '—' },
          { m: 'wide', title: 'Email', dataIndex: 'email', render: (value: string) => value || '—' },
          { m: 'wide', title: 'Điều khoản thanh toán', dataIndex: 'payment_terms', render: (value: string) => value || '—' },
          { m: 'tag', title: 'Trạng thái', dataIndex: 'is_active', render: (active: boolean) =>
            <Tag color={active ? 'success' : 'default'}>{active ? 'Đang hoạt động' : 'Đã ngừng'}</Tag> },
          { title: 'Thao tác', fixed: 'right', render: (_, supplier) => <Space>
            {can('1904', 'E') && <Button size="small" onClick={() => edit(supplier)}>Sửa</Button>}
            {can('1904', 'E') && <Button size="small" loading={setActive.isPending}
              onClick={() => setActive.mutate({ id: supplier.id, active: !supplier.is_active })}>
              {supplier.is_active ? 'Ngừng' : 'Kích hoạt'}
            </Button>}
          </Space> },
        ]}
      />
    </div>
    <Modal title={editing ? 'Sửa nhà cung cấp' : 'Thêm nhà cung cấp'} open={open}
      onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={save.isPending} destroyOnClose>
      <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
        <Form.Item name="name" label="Tên nhà cung cấp" rules={[{ required: true, max: 200 }]}>
          <Input maxLength={200} />
        </Form.Item>
        <Space style={{ display: 'flex' }} align="start">
          <Form.Item name="tax_code" label="Mã số thuế"><Input maxLength={40} /></Form.Item>
          <Form.Item name="contact_name" label="Người liên hệ"><Input maxLength={200} /></Form.Item>
        </Space>
        <Space style={{ display: 'flex' }} align="start">
          <Form.Item name="phone" label="Điện thoại"><Input maxLength={40} /></Form.Item>
          <Form.Item name="email" label="Email" rules={[{ type: 'email' }]}><Input type="email" maxLength={200} /></Form.Item>
        </Space>
        <Form.Item name="address" label="Địa chỉ"><Input maxLength={500} /></Form.Item>
        <Form.Item name="payment_terms" label="Điều khoản thanh toán mặc định"><Input maxLength={200} /></Form.Item>
        <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  </div>
}
