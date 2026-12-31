import { App, Alert, Button, Table } from 'antd'
import { Modal } from '../../../components/Modal'
import { CopyOutlined, UserAddOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { CrudView } from '../../../components/CrudView/CrudView'
import { DataTable } from '../../../components/DataTable'

type Account = { employee_id: number; emp_code: string; full_name: string; username: string; password: string }
type Missing = { id: number; emp_code: string; full_name: string; emp_type: string; dept_name: string }

/** 1201 – Hồ sơ nhân sự: thêm hồ sơ là có tài khoản; mật khẩu tạm chỉ hiện một lần. */
export function EmployeesPage() {
  const { can } = useAuth()
  const [created, setCreated] = useState<Account[]>([])
  const [open, setOpen] = useState(false)
  return (
    <>
      <CrudView code="1201" onCreated={(res) => { if (res?.accounts?.length) setCreated(res.accounts) }}
        extraActions={can('1201', 'A') && <Button icon={<UserAddOutlined />} onClick={() => setOpen(true)} data-testid="acc-missing">Tạo tài khoản</Button>} />
      <MissingModal open={open} onClose={() => setOpen(false)} onCreated={setCreated} />
      <CreatedModal accounts={created} onClose={() => setCreated([])} />
    </>
  )
}

function MissingModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (a: Account[]) => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [sel, setSel] = useState<number[]>([])
  const q = useQuery({ queryKey: ['acc-missing'], queryFn: () => api.get<Missing[]>('/hr/accounts/missing'), enabled: open, gcTime: 0 })
  useEffect(() => { setSel((q.data ?? []).filter((e) => e.emp_type !== 'SEASONAL').map((e) => e.id)) }, [q.data])
  const run = useMutation({
    mutationFn: () => api.post('/hr/accounts', { ids: sel }),
    onSuccess: (r: any) => {
      onClose()
      onCreated(r.accounts)
      if (!r.accounts.length) message.info('Những người này đã có tài khoản')
      qc.invalidateQueries({ queryKey: ['crud', '1201'] })
    },
    onError: (e: any) => message.error(e.message),
  })
  return (
    <Modal open={open} onCancel={onClose} title="Tạo tài khoản đăng nhập" okText={`Tạo ${sel.length} tài khoản`} cancelText="Hủy"
      okButtonProps={{ disabled: !sel.length }} confirmLoading={run.isPending} onOk={() => run.mutate()}>
      <p className="muted" style={{ marginTop: 0 }}>Nhân viên đang làm chưa có tài khoản. Người thời vụ không chọn sẵn.</p>
      <Table size="small" rowKey="id" loading={q.isFetching} dataSource={q.data ?? []} pagination={false} scroll={{ y: 360 }}
        locale={{ emptyText: 'Ai cũng đã có tài khoản' }}
        rowSelection={{ selectedRowKeys: sel, onChange: (k) => setSel(k as number[]) }}
        columns={[{ title: 'Nhân viên', render: (_, r) => <><b>{r.full_name}</b><div className="small muted">{[r.emp_code, r.dept_name].filter(Boolean).join(' · ')}</div></> }]} />
    </Modal>
  )
}

function CreatedModal({ accounts, onClose }: { accounts: Account[]; onClose: () => void }) {
  const { message } = App.useApp()
  const line = (a: Account) => `${a.full_name} – Tên đăng nhập: ${a.username} – Mật khẩu tạm: ${a.password}`
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      message.success('Đã sao chép')
    } catch {
      message.error('Trình duyệt không cho sao chép, hãy chép tay')
    }
  }
  return (
    <Modal open={accounts.length > 0} title="Đã tạo tài khoản" onCancel={onClose} maskClosable={false} keyboard={false} destroyOnClose data-testid="acc-created"
      footer={[
        <Button key="c" icon={<CopyOutlined />} onClick={() => copy(accounts.map(line).join('\n'))}>Sao chép{accounts.length > 1 ? ' tất cả' : ''}</Button>,
        <Button key="ok" type="primary" onClick={onClose} data-testid="acc-close">Đã lưu lại</Button>,
      ]}>
      <Alert type="warning" showIcon style={{ marginBottom: 12 }} message="Mật khẩu tạm chỉ hiện một lần" description="Gửi riêng cho từng người. Lần đăng nhập đầu sẽ bắt đổi mật khẩu." />
      <DataTable size="small" rowKey="username" pagination={false} dataSource={accounts} columns={[
        { m: 'title', title: 'Nhân viên', dataIndex: 'full_name' },
        { title: 'Tên đăng nhập', dataIndex: 'username', render: (v) => <b className="mono">{v}</b> },
        { title: 'Mật khẩu tạm', dataIndex: 'password', render: (v) => <b className="mono" data-testid="acc-password">{v}</b> },
      ]} />
    </Modal>
  )
}
