import { TabBar, Popup } from 'antd-mobile'
import { CalendarOutlined, CheckSquareOutlined, ClockCircleOutlined, CarOutlined, AppstoreOutlined, SearchOutlined, LeftOutlined, KeyOutlined, LogoutOutlined } from '@ant-design/icons'
import { useMemo, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../app/auth'
import { FeatureSearch } from '../components/FeatureSearch'
import { groupFeatures } from './nav'
import { useBadges, initials } from './DesktopShell'
import { ChangePasswordModal } from '../features/system/ChangePassword'

const TABS = [
  { key: '/f/1301', code: '1301', title: 'Lịch', icon: <CalendarOutlined /> },
  { key: '/f/1303', code: '1303', title: 'Công việc', icon: <CheckSquareOutlined /> },
  { key: '/f/1101', code: '1101', title: 'Chấm công', icon: <ClockCircleOutlined /> },
  { key: '/f/1501', code: '1501', title: 'Xe hàng', icon: <CarOutlined /> },
]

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
  const active = tabs.find((t) => loc.pathname.startsWith(t.key))?.key ?? (more ? 'more' : loc.pathname === '/' ? '/' : 'more')
  const isTab = loc.pathname === '/' || tabs.some((t) => loc.pathname === t.key)
  const name = me?.employee_name || me?.username || ''
  return (
    <div className="m-app">
      <header className="m-top">
        {!isTab ? (
          <button className="ibtn" aria-label="Quay lại" onClick={() => nav(-1)}><LeftOutlined /></button>
        ) : (
          <div className="av" style={{ margin: '0 4px' }}>{initials(name)}</div>
        )}
        <div className="t">
          <b>{cur ? cur.name : 'Xin chào, ' + (name.split(' ').pop() ?? '')}</b>
          <span>{cur ? `${cur.code} · ${cur.module_name}` : 'HRM-Ops'}</span>
        </div>
        <button className="ibtn" aria-label="Tìm tính năng" onClick={() => setPal(true)}><SearchOutlined /></button>
      </header>
      <main className="m-page">{children}</main>
      <div className="m-tabbar">
        <TabBar activeKey={active} onChange={(k) => { if (k === 'more') setMore(true); else { setMore(false); nav(k) } }}>
          {tabs.map((t) => (
            <TabBar.Item key={t.key} icon={t.icon} title={t.title} badge={badges[t.code] ? badges[t.code] : undefined} />
          ))}
          <TabBar.Item key="more" icon={<AppstoreOutlined />} title="Thêm" />
        </TabBar>
      </div>
      <Popup visible={more} onMaskClick={() => setMore(false)} className="m-sheet" bodyStyle={{ maxHeight: '86vh', overflowY: 'auto', padding: '8px 12px 24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 4px 14px' }}>
          <div className="av">{initials(name)}</div>
          <div style={{ flex: 1 }}><b>{name}</b><div className="small muted">{me?.roles.join(', ')}</div></div>
        </div>
        {groups.map((g, i) => (
          <div key={g.code} style={{ marginBottom: 10 }}>
            {g.group !== groups[i - 1]?.group && <div style={{ fontWeight: 700, margin: '14px 6px 2px' }}>{g.groupName}</div>}
            <div className="small muted" style={{ fontWeight: 700, margin: '6px 6px' }}>{g.code} · {g.name.toUpperCase()}</div>
            <div className="m-card">
              {g.items.map((f) => (
                <button key={f.code} className="m-row" style={{ minHeight: 52 }} onClick={() => { setMore(false); nav(f.route || `/f/${f.code}`) }}>
                  <span className="mono small" style={{ background: 'var(--mint)', borderRadius: 6, padding: '1px 6px', fontWeight: 700 }}>{f.code}</span>
                  <div className="mid"><div className="tt" style={{ fontWeight: 500 }}>{f.name}</div></div>
                  {badges[f.code] ? <span className="pill p-warn">{badges[f.code]}</span> : null}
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
