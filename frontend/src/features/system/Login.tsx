import { Mai } from '../../components/Tet'
import { App, Button, Form, Input } from 'antd'
import { useState } from 'react'
import { useAuth } from '../../app/auth'
import { Logo, LogoMark } from '../../components/Logo'

export function LoginPage() {
  const { login } = useAuth()
  const { message } = App.useApp()
  const [busy, setBusy] = useState(false)
  return (
    <div className="login-wrap">
      <div className="login-side">
        <Logo size={40} inverse />
        <div>
          <h1>Nhân sự & vận hành<br />trong một chỗ.</h1>
          <p>Lịch, công việc, chấm công, bốc xếp, phiếu cân xe hàng và lương nháp. Gõ mã tính năng (Ctrl+K) để mở nhanh.</p>
        </div>
        <Mai />
        <div className="wm"><LogoMark size={420} inverse /></div>
      </div>
      <div className="login-form">
        <div className="login-box">
          <h2>Đăng nhập</h2>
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
