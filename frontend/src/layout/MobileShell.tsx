import { TabBar, Popup } from 'antd-mobile'
import { MessageOutlined, CheckSquareOutlined, ClockCircleOutlined, CarOutlined, AppstoreOutlined, AppstoreFilled, MessageFilled, CheckSquareFilled, ClockCircleFilled, CarFilled, HomeOutlined, HomeFilled, SearchOutlined, LeftOutlined, KeyOutlined, LogoutOutlined, CloseOutlined } from '@ant-design/icons'
import { useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../app/auth'
import { FeatureSearch } from '../components/FeatureSearch'
import { Logo } from '../components/Logo'
import { groupFeatures } from './nav'
import { FeatureIcon } from './icons'
import { useBadges, initials } from './DesktopShell'
import { ChangePasswordModal } from '../features/system/ChangePassword'

const TABS = [
  { key: '/f/2101', code: '2101', title: 'Tin nhắn', icon: <MessageOutlined />, on: <MessageFilled /> },
  { key: '/f/1303', code: '1303', title: 'Công việc', icon: <CheckSquareOutlined />, on: <CheckSquareFilled /> },
  { key: '/f/1101', code: '1101', title: 'Chấm công', icon: <ClockCircleOutlined />, on: <ClockCircleFilled /> },
  { key: '/f/1501', code: '1501', title: 'Xe hàng', icon: <CarOutlined />, on: <CarFilled /> },
]
export const TAB_CODES = TABS.map((t) => t.code)

export function MobileShell({ children }: { children: ReactNode }) {
  const { me, features, can, logout } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const [pal, setPal] = useState(false)
  const [more, setMore] = useState(false)
  const [pw, setPw] = useState(false)
  const badges = useBadges().data ?? {}
  const groups = useMemo(() => groupFeatures(features), [features])
  const curCode = /^\/f\/(\d{4})/.exec(loc.pathname)?.[1]
  const cur = features.find((f) => f.code === curCode)
  const tabs = TABS.filter((t) => can(t.code))
  const home = loc.pathname === '/'
  const active = more ? 'more' : home ? '/' : tabs.find((t) => loc.pathname.startsWith(t.key))?.key ?? 'more'
  const isTab = home || tabs.some((t) => loc.pathname === t.key)
  const name = me?.employee_name || me?.username || ''
  return (
    <div className="m-app">
      <header className="m-top">
        {!isTab && <button className="ibtn" aria-label="Quay lại" onClick={() => nav(-1)}><LeftOutlined /></button>}
        {home ? <Logo size={32} inverse /> : (
          <div className="t">
            <b>{cur ? cur.name : 'HRM-Ops'}</b>
            {cur && <span>{cur.code} · {cur.module_name}</span>}
          </div>
        )}
        <button className="ibtn" aria-label="Tìm tính năng" onClick={() => setPal(true)}><SearchOutlined /></button>
        {home && <button className="av" aria-label="Tài khoản và tất cả tính năng" onClick={() => setMore(true)}>{initials(name)}</button>}
      </header>
      <main className="m-page">{children}</main>
      <div className="m-tabbar">
        <TabBar activeKey={active} onChange={(k) => { if (k !== 'more') { setMore(false); nav(k) } }}>
          <TabBar.Item key="/" icon={(on: boolean) => (on ? <HomeFilled /> : <HomeOutlined />)} title="Trang chủ" />
          {tabs.map((t) => (
            <TabBar.Item key={t.key} icon={(on: boolean) => (on ? t.on : t.icon)} title={t.title} badge={badges[t.code] ? badges[t.code] : undefined} />
          ))}
          {/* onClick, không dùng onChange: ở màn mở từ “Thêm” thì tab này đang chọn sẵn, onChange không chạy khi bấm lại */}
          <TabBar.Item key="more" onClick={() => setMore(true)} icon={(on: boolean) => (on ? <AppstoreFilled /> : <AppstoreOutlined />)} title="Thêm" />
        </TabBar>
      </div>
      <Popup visible={more} onMaskClick={() => setMore(false)} className="m-sheet" bodyClassName="m-more" bodyStyle={{ maxHeight: '86vh', overflowY: 'auto', padding: '8px 12px calc(24px + env(safe-area-inset-bottom))' }}>
        <div className="m-more-me">
          <div className="av">{initials(name)}</div>
          <div style={{ flex: 1, minWidth: 0 }}><b style={{ fontSize: 16 }}>{name}</b><div className="small muted">{me?.roles.join(', ')}</div></div>
          <button className="ibtn" aria-label="Đóng" onClick={() => setMore(false)}><CloseOutlined /></button>
        </div>
        {groups.map((g, i) => (
          <div key={g.code}>
            {g.group !== groups[i - 1]?.group && <h3>{g.groupName}</h3>}
            <h4><FeatureIcon code={g.code} />{g.code} · {g.name}</h4>
            <div className="m-card">
              {g.items.map((f) => (
                <button key={f.code} className="m-row" style={{ minHeight: 52 }} onClick={() => { setMore(false); nav(f.route || `/f/${f.code}`) }}>
                  <span className="m-code">{f.code}</span>
                  <div className="mid"><div className="tt" style={{ fontWeight: 500 }}>{f.name}</div></div>
                  {badges[f.code] ? <span className="pill p-bad">{badges[f.code]}</span> : null}
                </button>
              ))}
            </div>
          </div>
        ))}
        <div className="m-card">
          <button className="m-row" style={{ minHeight: 52 }} onClick={() => { setMore(false); setPw(true) }}><KeyOutlined /> Đổi mật khẩu</button>
          <button className="m-row" style={{ minHeight: 52, color: 'var(--bad)' }} onClick={() => logout()}><LogoutOutlined /> Đăng xuất</button>
        </div>
      </Popup>
      <FeatureSearch open={pal} onClose={() => setPal(false)} />
      <ChangePasswordModal open={pw} onClose={() => setPw(false)} />
    </div>
  )
}
