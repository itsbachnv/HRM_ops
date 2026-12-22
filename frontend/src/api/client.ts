// Client gọi API: gắn access token, tự làm mới token qua cookie refresh khi 401.
let accessToken: string | null = sessionStorage.getItem('hrm_at')
let refreshing: Promise<boolean> | null = null
const listeners = new Set<() => void>()

export function setToken(t: string | null) {
  accessToken = t
  if (t) sessionStorage.setItem('hrm_at', t)
  else sessionStorage.removeItem('hrm_at')
}
export function getToken() {
  return accessToken
}
export function onUnauthorized(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function refresh(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (r) => {
        if (!r.ok) return false
        const j = await r.json()
        setToken(j.access_token)
        return true
      })
      .catch(() => false)
      .finally(() => setTimeout(() => (refreshing = null), 0))
  }
  return refreshing
}

export async function request<T = any>(method: string, path: string, body?: any, opts: { raw?: boolean } = {}): Promise<T> {
  const doFetch = () => {
    const headers: Record<string, string> = {}
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    let payload: BodyInit | undefined
    if (body instanceof FormData) payload = body
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    return fetch('/api' + path, { method, headers, body: payload, credentials: 'include' })
  }
  let res = await doFetch()
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (await refresh()) res = await doFetch()
  }
  if (res.status === 401 && !path.startsWith('/auth/login')) {
    setToken(null)
    listeners.forEach((f) => f())
  }
  if (!res.ok) {
    let code = 'HTTP_' + res.status
    let message = res.statusText || 'Lỗi kết nối'
    try {
      const j = await res.json()
      code = j.error?.code ?? code
      message = j.error?.message ?? message
    } catch {}
    throw new ApiError(res.status, code, message)
  }
  if (opts.raw) return res as any
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('application/json')) return res.json()
  return res.text() as any
}

export const api = {
  get: <T = any>(p: string) => request<T>('GET', p),
  post: <T = any>(p: string, b?: any) => request<T>('POST', p, b ?? {}),
  put: <T = any>(p: string, b?: any) => request<T>('PUT', p, b ?? {}),
  patch: <T = any>(p: string, b?: any) => request<T>('PATCH', p, b ?? {}),
  del: <T = any>(p: string) => request<T>('DELETE', p),
}

/** Tải file (Excel) về máy. */
export async function download(path: string, fallbackName = 'export.xlsx') {
  const res: Response = await request('GET', path, undefined, { raw: true })
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const m = /filename\*=UTF-8''([^;]+)/.exec(cd)
  const name = m ? decodeURIComponent(m[1]) : fallbackName
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** URL xem file (ảnh) có kèm token. */
export function fileUrl(id: number | string) {
  return `/api/files/${id}?access_token=${encodeURIComponent(accessToken ?? '')}`
}

export function qs(params: Record<string, any>) {
  const u = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') u.set(k, String(v))
  })
  const s = u.toString()
  return s ? '?' + s : ''
}
