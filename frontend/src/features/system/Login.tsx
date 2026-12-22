import { App, Button, Form, Input } from 'antd'
import { useState } from 'react'
import { useAuth } from '../../app/auth'

export function LoginPage() {
  const { login } = useAuth()
  const { message } = App.useApp()
  const [busy, setBusy] = useState(false)
  return (
    <div className="login-wrap">
      <div className="login-side">
        <div className="brand"><i>HR</i><b>HRM-Ops</b></div>
        <div>
          <h1 style={{ color: '#fff', fontSize: 40, lineHeight: 1.1, margin: 0 }}>Nhân sự & vận hành<br />trong một chỗ.</h1>
          <p style={{ color: '#9ba49f', maxWidth: 420 }}>Lịch, công việc, chấm công, bốc xếp, phiếu cân xe hàng và lương nháp. Gõ mã tính năng (Ctrl+K) để mở nhanh.</p>
        </div>
        <div className="small" style={{ color: '#7f8883' }}>10 Hệ thống · 11 Chấm công · 12 Nhân sự · 13 Lịch & Công việc · 14 Bốc xếp · 15 Xe hàng · 16 Lương · 17 WMS</div>
      </div>
      <div className="login-form">
        <div style={{ width: '100%', maxWidth: 360 }}>
          <h2 style={{ fontSize: 28, margin: '0 0 6px' }}>Đăng nhập</h2>
          <p className="muted" style={{ marginTop: 0 }}>Dùng tài khoản do quản trị cấp.</p>
          <Form layout="vertical" size="large" onFinish={async (v) => {
            setBusy(true)
            try {
              await login(v.username.trim(), v.password)
            } catch (e: any) {
              message.error(e.message)
            } finally {
              setBusy(false)
            }
          }}>
            <Form.Item name="username" label="Tên đăng nhập" rules={[{ required: true, message: 'Nhập tên đăng nhập' }]}>
              <Input autoComplete="username" autoCapitalize="none" data-testid="login-username" />
            </Form.Item>
            <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, message: 'Nhập mật khẩu' }]}>
              <Input.Password autoComplete="current-password" data-testid="login-password" />
            </Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy} data-testid="login-submit" style={{ height: 48 }}>Đăng nhập</Button>
          </Form>
        </div>
      </div>
    </div>
  )
}
