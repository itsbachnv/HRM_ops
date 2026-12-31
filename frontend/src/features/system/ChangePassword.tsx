import { App, Button, Form, Input } from 'antd'
import { Modal } from '../../components/Modal'
import { useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'

export function ChangePasswordForm({ onDone, forced }: { onDone?: () => void; forced?: boolean }) {
  const { message } = App.useApp()
  const { refreshMe } = useAuth()
  const [busy, setBusy] = useState(false)
  return (
    <Form layout="vertical" onFinish={async (v) => {
      setBusy(true)
      try {
        await api.post('/auth/change-password', { old_password: v.old_password, new_password: v.new_password })
        message.success('Đã đổi mật khẩu')
        refreshMe()
        onDone?.()
      } catch (e: any) {
        message.error(e.message)
      } finally {
        setBusy(false)
      }
    }}>
      {forced && <p className="muted">Lần đầu đăng nhập: vui lòng đổi mật khẩu trước khi sử dụng.</p>}
      <Form.Item name="old_password" label="Mật khẩu hiện tại" rules={[{ required: true }]}><Input.Password data-testid="pw-old" /></Form.Item>
      <Form.Item name="new_password" label="Mật khẩu mới" rules={[{ required: true }, { min: 6, message: 'Tối thiểu 6 ký tự' }]}><Input.Password data-testid="pw-new" /></Form.Item>
      <Form.Item name="confirm" label="Nhập lại mật khẩu mới" dependencies={['new_password']} rules={[{ required: true }, ({ getFieldValue }) => ({
        validator: (_, v) => (!v || v === getFieldValue('new_password') ? Promise.resolve() : Promise.reject(new Error('Mật khẩu nhập lại không khớp'))),
      })]}><Input.Password data-testid="pw-confirm" /></Form.Item>
      <Button type="primary" htmlType="submit" block loading={busy} data-testid="pw-submit">Đổi mật khẩu</Button>
    </Form>
  )
}

export function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onCancel={onClose} footer={null} title="Đổi mật khẩu" destroyOnClose>
      <ChangePasswordForm onDone={onClose} />
    </Modal>
  )
}
