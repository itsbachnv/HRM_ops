import { Dropdown } from 'antd'
import { DownOutlined, LogoutOutlined, KeyOutlined } from '@ant-design/icons'
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../app/auth'
import { api } from '../api/client'
import { grabKeyboard } from '../app/grabKeyboard'
import { FeatureSearch } from '../components/FeatureSearch'
import { LookPicker } from '../components/LookPicker'
import { Logo } from '../components/Logo'
import { groupFeatures } from './nav'
import { Fold, Keep } from '../app/motion'
import { PushSwitch } from '../features/chat/push'
import { ChangePasswordModal } from '../features/system/ChangePassword'

export function useBadges() {
  const { me } = useAuth()
  return useQuery({ queryKey: ['badges'], queryFn: () => api.get<Record<string, number>>('/badges'), enabled: !!me, refetchInterval: 60_000 })
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  return ((parts.length > 1 ? parts[parts.length - 2][0] : '') + (parts[parts.length - 1]?.[0] ?? '')).toUpperCase() || '?'
}

export function DesktopShell({ children }: { children: ReactNode }) {
  const { me, features, logout } = useAuth()
  const loc = useLocation()
  const nav = useNavigate()
  const [pal, setPal] = useState(false)
  const [pw, setPw] = useState(false)
  const groups = useMemo(() => groupFeatures(features), [features])
  const badges = useBadges().data ?? {}
  const curCode = /^\/f\/(\d{4})/.exec(loc.pathname)?.[1]
  const curModule = curCode?.slice(0, 2)
  const [open, setOpen] = useState<Record<string, boolean>>({})
  useEffect(() => { setPal(false); setPw(false) }, [loc.key]) // mở màn khác từ thông báo thì khung cũ không che màn mới
  useEffect(() => { if (curModule) setOpen((o) => ({ ...o, [curModule]: true })) }, [curModule])
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPal(true) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])
  const cur = features.find((f) => f.code === curCode)
  const name = me?.employee_name || me?.username || ''
  return (
    <div className="shell">
      <aside className="side">
        <button className="brand" aria-label="HRM-Ops, về trang tổng quan" onClick={() => nav('/')}><Logo size={34} /></button>
        <button className="codebox" onClick={() => { grabKeyboard(); setPal(true) }} data-testid="open-search">
          <span>Nhập mã hoặc tên…</span><span className="kbd">Ctrl K</span>
        </button>
        <nav className="nav">
          <Link to="/" className={loc.pathname === '/' ? 'on' : ''}><span className="c">00</span>Tổng quan</Link>
          {groups.map((g, i) => {
            const isOpen = open[g.code] ?? false
            const total = g.items.reduce((s, f) => s + (badges[f.code] ?? 0), 0)
            return (
              <Fragment key={g.code}>
              {g.group !== groups[i - 1]?.group && <div className="nav-group">{g.groupName}</div>}
              <div>
                <button className={'nav-h' + (isOpen ? ' open' : '') + (curModule === g.code ? ' cur' : '')} onClick={() => setOpen({ ...open, [g.code]: !isOpen })}>
                  <span className="c">{g.code}</span>{g.name}
                  {!isOpen && total > 0 && <span className="n">{total}</span>}
                  <DownOutlined className="cv" />
                </button>
                <Keep>{isOpen && (
                  <Fold><div className="nav-sub">
                    {g.items.map((f) => (
                      <Link key={f.code} to={f.route || `/f/${f.code}`} className={curCode === f.code ? 'on' : ''}>
                        <span className="c">{f.code}</span>{f.name}
                        {badges[f.code] ? <span className="n">{badges[f.code]}</span> : null}
                      </Link>
                    ))}
                  </div></Fold>
                )}</Keep>
              </div>
              </Fragment>
            )
          })}
        </nav>
        <div className="side-foot">HRM-Ops · v0.1</div>
      </aside>
      <div className="main">
        <header className="top">
          <div className="crumb">
            {cur ? <>{cur.module_name} / <b style={{ color: 'var(--ink)' }}>{cur.code} · {cur.name}</b></> : 'Tổng quan'}
          </div>
          <div className="user">
            <Dropdown dropdownRender={(menu) => <div className="user-pop">{menu}<LookPicker /><PushSwitch /></div>} menu={{ items: [
              { key: 'pw', icon: <KeyOutlined />, label: 'Đổi mật khẩu', onClick: () => setPw(true) },
              { key: 'out', icon: <LogoutOutlined />, label: 'Đăng xuất', onClick: () => logout() },
            ] }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} data-testid="user-menu">
                <div style={{ textAlign: 'right', lineHeight: 1.2 }}>
                  <div style={{ fontWeight: 600 }}>{name}</div>
                  <div className="small muted">{me?.roles.join(', ')}</div>
                </div>
                <div className="av">{initials(name)}</div>
              </div>
            </Dropdown>
          </div>
        </header>
        <main className={'page' + (curCode === '2101' ? ' flush' : '')}>{children}</main>
      </div>
      <FeatureSearch open={pal} onClose={() => setPal(false)} />
      <ChangePasswordModal open={pw} onClose={() => setPw(false)} />
    </div>
  )
}
