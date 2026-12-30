import { TabBar } from 'antd-mobile'
import { AppstoreOutlined, AppstoreFilled, HomeOutlined, HomeFilled, SearchOutlined, LeftOutlined, KeyOutlined, LogoutOutlined, CloseOutlined } from '@ant-design/icons'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../app/auth'
import { FeatureSearch } from '../components/FeatureSearch'
import { Logo } from '../components/Logo'
import { Popup } from '../components/Popup'
import { groupFeatures } from './nav'
import { FeatureIcon } from './icons'
import { tabIcon, tabTitle, useMobileTabs } from './tabs'
import { useBack } from '../app/motion'
import { useBadges, initials } from './DesktopShell'
import { PushSwitch } from '../features/chat/push'
import { ChangePasswordModal } from '../features/system/ChangePassword'

export function MobileShell({ children }: { children: ReactNode }) {
  const { me, features, logout } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const back = useBack()
  const [pal, setPal] = useState(false)
  const [more, setMore] = useState(false)
  const [pw, setPw] = useState(false)
  const badges = useBadges().data ?? {}
  const groups = useMemo(() => groupFeatures(features), [features])
  const curCode = /^\/f\/(\d{4})/.exec(loc.pathname)?.[1]
  const cur = features.find((f) => f.code === curCode)
  const tabs = useMobileTabs().map((f) => ({ key: f.route || `/f/${f.code}`, code: f.code, title: tabTitle(f) }))
  const home = loc.pathname === '/'
  // Bấm là tab sáng ngay, không chờ màn mới tải xong
  const [tap, setTap] = useState<string>()
  // Đổi màn (kể cả do bấm thông báo) thì đóng các khung đang mở, không để khung cũ che màn mới
  useEffect(() => { setTap(undefined); setMore(false); setPal(false); setPw(false) }, [loc.key])
  const active = more ? 'more' : tap ? tap : home ? '/' : tabs.find((t) => loc.pathname.startsWith(t.key))?.key ?? 'more'
  const at = active === 'more' ? tabs.length + 1 : active === '/' ? 0 : tabs.findIndex((t) => t.key === active) + 1
  const isTab = home || tabs.some((t) => loc.pathname === t.key)
  const chat = curCode === '2101' // màn Tin nhắn có đầu trang riêng, nền trắng
  const name = me?.employee_name || me?.username || ''
  return (
    <div className={'m-app' + (chat ? ' m-chat' : '')}>
      {!chat && <header className="m-top">
        {!isTab && <button className="ibtn" aria-label="Quay lại" onClick={back}><LeftOutlined /></button>}
        {home ? <Logo size={32} inverse /> : (
          <div className="t">
            <b>{cur ? cur.name : 'HRM-Ops'}</b>
            {cur && <span>{cur.code} · {cur.module_name}</span>}
          </div>
        )}
        <button className="ibtn" aria-label="Tìm tính năng" onClick={() => setPal(true)}><SearchOutlined /></button>
        {home && <button className="av" aria-label="Tài khoản và tất cả tính năng" onClick={() => setMore(true)}>{initials(name)}</button>}
      </header>}
      <main className="m-page">{children}</main>
      <div className="m-tabbar">
        <i className="m-pill" style={{ width: `${100 / (tabs.length + 2)}%`, transform: `translateX(${at * 100}%)` }} />
        <TabBar activeKey={active} onChange={(k) => { if (k !== 'more') { setMore(false); setTap(k); nav(k) } }}>
          <TabBar.Item key="/" icon={(on: boolean) => (on ? <HomeFilled /> : <HomeOutlined />)} title="Trang chủ" />
          {tabs.map((t) => (
            <TabBar.Item key={t.key} icon={(on: boolean) => tabIcon(t.code, on)} title={t.title} badge={badges[t.code] ? badges[t.code] : undefined} />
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
          <PushSwitch />
          <button className="m-row" style={{ minHeight: 52 }} onClick={() => { setMore(false); setPw(true) }}><KeyOutlined /> Đổi mật khẩu</button>
          <button className="m-row" style={{ minHeight: 52, color: 'var(--bad)' }} onClick={() => logout()}><LogoutOutlined /> Đăng xuất</button>
        </div>
      </Popup>
      <FeatureSearch open={pal} onClose={() => setPal(false)} />
      <ChangePasswordModal open={pw} onClose={() => setPw(false)} />
    </div>
  )
}
