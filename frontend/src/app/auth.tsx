import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, getToken, onUnauthorized, setToken } from '../api/client'
import { pushLogout } from '../features/chat/pushClient'

export type Perm = { ops: string; scope: 'SELF' | 'DEPT' | 'ALL' }
export type Me = {
  user_id: number
  username: string
  must_change_pw: boolean
  employee_id: number | null
  employee_name: string
  dept_id: number | null
  roles: string[]
  perms: Record<string, Perm>
  modules: string[]
  /** Màn bị tắt riêng ở 1008 dù phân hệ vẫn chạy. */
  off?: string[]
  /** Ô mở nhanh tự chọn ở Trang chủ; null = theo mặc định. */
  home_quick: string[] | null
  /** Thanh dưới trên điện thoại, theo thứ tự ưu tiên (tham số MOBILE_TABS ở 1005) */
  mobile_tabs?: string[]
}
export type Feature = {
  code: string
  module_code: string
  module_name: string
  group_code: string
  group_name: string
  name: string
  route: string
  screen_type: string
  ops: string
}

type Ctx = {
  me: Me | null
  features: Feature[]
  loading: boolean
  login: (u: string, p: string) => Promise<void>
  logout: () => Promise<void>
  can: (code: string, op?: string) => boolean
  scope: (code: string) => string
  /** Phân hệ (2 số đầu của mã) đang bật — xem 1008. */
  moduleOn: (module: string) => boolean
  refreshMe: () => void
}

const AuthCtx = createContext<Ctx>(null as any)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [hasToken, setHasToken] = useState(!!getToken())
  const [tried, setTried] = useState(!!getToken())

  // Thử làm mới token từ cookie khi mở lại trình duyệt
  useEffect(() => {
    if (getToken()) return
    fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (r) => {
        if (r.ok) {
          setToken((await r.json()).access_token)
          setHasToken(true)
        }
      })
      .finally(() => setTried(true))
  }, [])

  useEffect(() => onUnauthorized(() => { setHasToken(false); qc.clear() }), [qc])

  // Làm mới mỗi phút để tab đang mở nhận thay đổi quyền / phân hệ (1002, 1008)
  const meQ = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/me'), enabled: hasToken, staleTime: 60_000, refetchInterval: 60_000 })
  const featQ = useQuery({ queryKey: ['features'], queryFn: () => api.get<Feature[]>('/features'), enabled: hasToken && !!meQ.data, staleTime: 60_000, refetchInterval: 60_000 })

  const login = useCallback(async (username: string, password: string) => {
    const r = await api.post<{ access_token: string }>('/auth/login', { username, password })
    setToken(r.access_token)
    qc.clear()
    setHasToken(true)
  }, [qc])

  const logout = useCallback(async () => {
    await pushLogout()
    try { await api.post('/auth/logout') } catch {}
    setToken(null)
    setHasToken(false)
    qc.clear()
  }, [qc])

  const me = hasToken ? meQ.data ?? null : null
  const value = useMemo<Ctx>(() => ({
    me,
    features: featQ.data ?? [],
    loading: !tried || (hasToken && (meQ.isLoading || (!!meQ.data && featQ.isLoading))),
    login,
    logout,
    can: (code, op = 'V') => !!me?.perms[code]?.ops.includes(op),
    moduleOn: (m) => !!me?.modules?.includes(m),
    scope: (code) => me?.perms[code]?.scope ?? 'SELF',
    refreshMe: () => { qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['features'] }) },
  }), [me, featQ.data, featQ.isLoading, tried, hasToken, meQ.isLoading, meQ.data, login, logout, qc])

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export const useAuth = () => useContext(AuthCtx)
