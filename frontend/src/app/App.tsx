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

function FeatureRoute() {
  const { code = '' } = useParams()
  const { features, can } = useAuth()
  const f = features.find((x) => x.code === code)
  if (!f || !can(code)) return <Result status="403" title="Không có quyền" subTitle={`Bạn không có quyền xem tính năng ${code}, hoặc mã không tồn tại.`} />
  const custom = CUSTOM_SCREENS[code]
  if (custom) return <>{custom()}</>
  if (f.screen_type === 'META') return <CrudPage key={code} feature={code} title={f.name} />
  return <Result status="404" title="Chưa có màn hình" subTitle={`${code} · ${f.name}`} />
}

export function App() {
  const { me, loading, logout } = useAuth()
  const mobile = useMobile()
  if (loading) return <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}><Spin size="large" /></div>
  if (!me) return <LoginPage />
  if (me.must_change_pw)
    return (
      <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', padding: 16 }}>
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
