import { Suspense } from 'react'
import { Result, Spin, Button } from 'antd'
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom'
import { useAuth } from './auth'
import { useMobile } from './useMobile'
import { DesktopShell } from '../layout/DesktopShell'
import { MobileShell } from '../layout/MobileShell'
import { LoginPage } from '../features/system/Login'
import { ChangePasswordForm } from '../features/system/ChangePassword'
import { HomePage } from '../features/home/Home'
import { CrudPage } from '../components/CrudView/CrudView'
import { CUSTOM_SCREENS } from './routes'
import { useChatSocket } from '../features/chat/socket'
import { PushOpen } from '../features/chat/push'

function FeatureRoute() {
  const { code = '' } = useParams()
  const { features, can, moduleOn } = useAuth()
  const f = features.find((x) => x.code === code)
  if (!f && /^\d{4}$/.test(code) && !moduleOn(code.slice(0, 2)))
    return <Result status="info" title="Phân hệ đang tắt" subTitle={`Màn ${code} thuộc phân hệ đang tắt. Liên hệ quản trị nếu cần dùng (màn 1008).`} />
  if (!f || !can(code)) return <Result status="403" title="Không có quyền" subTitle={`Bạn không có quyền xem tính năng ${code}, hoặc mã không tồn tại.`} />
  const Custom = CUSTOM_SCREENS[code]
  if (Custom) return <Suspense fallback={<div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><Spin /></div>}><Custom /></Suspense>
  if (f.screen_type === 'META') return <CrudPage key={code} feature={code} title={f.name} />
  return <Result status="404" title="Chưa có màn hình" subTitle={`${code} · ${f.name}`} />
}

export function App() {
  const { me, loading, logout } = useAuth()
  const mobile = useMobile()
  useChatSocket()
  if (loading) return <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}><Spin size="large" /></div>
  if (!me) return <LoginPage />
  if (me.must_change_pw)
    return (
      <div className="auth-wrap">
        <div className="card pad" style={{ width: '100%', maxWidth: 400 }}>
          <h2 style={{ marginTop: 0 }}>Đổi mật khẩu</h2>
          <ChangePasswordForm forced />
          <Button type="link" block onClick={() => logout()} style={{ marginTop: 8 }}>Đăng xuất</Button>
        </div>
      </div>
    )
  const Shell = mobile ? MobileShell : DesktopShell
  return (
    <BrowserRouter>
      <PushOpen />
      <Shell>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/f/:code" element={<FeatureRoute />} />
          <Route path="*" element={<Result status="404" title="Không tìm thấy trang" />} />
        </Routes>
      </Shell>
    </BrowserRouter>
  )
}
