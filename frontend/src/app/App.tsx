import { Suspense, useEffect } from 'react'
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
import { Stage } from './motion'
import { ErrorBoundary } from './ErrorBoundary'
import { preload } from './screen'
import { pickTabs } from '../layout/pickTabs'
import { useChatSocket } from '../features/chat/socket'
import { PushOpen } from '../features/chat/push'
import { CallLayer } from '../features/call/CallLayer'

function FeatureRoute() {
  const { code = '' } = useParams()
  const { me, features, can, moduleOn } = useAuth()
  const f = features.find((x) => x.code === code)
  if (!f && /^\d{4}$/.test(code) && !moduleOn(code.slice(0, 2)))
    return <Result status="info" title="Phân hệ đang tắt" subTitle={`Màn ${code} thuộc phân hệ đang tắt. Liên hệ quản trị nếu cần dùng (màn 1008).`} />
  if (!f && me?.off?.includes(code)) return <Result status="info" title="Màn này đang tắt" subTitle={`Màn ${code} đã được tắt riêng. Liên hệ quản trị nếu cần dùng (màn 1008).`} />
  if (!f || !can(code)) return <Result status="403" title="Không có quyền" subTitle={`Bạn không có quyền xem tính năng ${code}, hoặc mã không tồn tại.`} />
  const Custom = CUSTOM_SCREENS[code]
  if (Custom) return <Custom />
  if (f.screen_type === 'META') return <CrudPage key={code} feature={code} title={f.name} />
  return <Result status="404" title="Chưa có màn hình" subTitle={`${code} · ${f.name}`} />
}

/** Một màn hỏng thì chỉ màn đó báo lỗi, vẫn quay lại hoặc sang tab khác được. */
function Guarded() {
  const { code } = useParams()
  return <ErrorBoundary key={code}><FeatureRoute /></ErrorBoundary>
}

export function App() {
  const { me, loading, logout, features, can } = useAuth()
  const mobile = useMobile()
  useChatSocket()
  const uid = me?.user_id
  const got = features.length > 0 // danh sách tính năng về sau thông tin người dùng: chờ có rồi mới tải trước
  useEffect(() => {
    if (!uid || !got) return
    const codes = [...pickTabs(me?.mobile_tabs, features).map((f) => f.code), ...features.map((f) => f.code).filter((c) => can(c))]
    return preload(codes.map((c) => CUSTOM_SCREENS[c]))
  }, [uid, got]) // eslint-disable-line react-hooks/exhaustive-deps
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
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <PushOpen />
      {can('2101') && <CallLayer />}
      <Shell>
        <Stage tabs={['/', ...pickTabs(me.mobile_tabs, features).map((f) => f.route || `/f/${f.code}`)]}>
        {/* Một Suspense chung cho mọi màn: đang tải gói của màn mới thì giữ màn cũ, không nháy vòng xoay */}
        <Suspense fallback={<div style={{ display: 'grid', placeItems: 'center', minHeight: 240 }}><Spin /></div>}>
        <Routes>
          <Route path="/" element={<ErrorBoundary key="home"><HomePage /></ErrorBoundary>} />
          <Route path="/f/:code" element={<Guarded />} />
          <Route path="*" element={<Result status="404" title="Không tìm thấy trang" />} />
        </Routes>
        </Suspense>
        </Stage>
      </Shell>
    </BrowserRouter>
  )
}
