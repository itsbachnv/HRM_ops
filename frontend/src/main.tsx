import React from 'react'
import ReactDOM from 'react-dom/client'
import { App as AntApp, ConfigProvider } from 'antd'
import viVN from 'antd/locale/vi_VN'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import 'dayjs/locale/vi'
import dayjs from 'dayjs'
import customParseFormat from 'dayjs/plugin/customParseFormat'
import { App } from './app/App'
import { ErrorBoundary } from './app/ErrorBoundary'
import { AuthProvider } from './app/auth'
import { theme } from './app/theme'
import '@fontsource-variable/inter/wght.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/be-vietnam-pro/700.css'
import './app/global.css'

dayjs.extend(customParseFormat)
dayjs.locale('vi')

const qc = new QueryClient({
  defaultOptions: {
    queries: { retry: (n, e: any) => n < 1 && !(e?.status >= 400 && e?.status < 500), refetchOnWindowFocus: false, staleTime: 10_000 },
  },
})

// Vừa cập nhật bản mới thì file JS của màn chưa mở có thể không còn → tải lại trang (tối đa 1 lần / 30 giây)
window.addEventListener('vite:preloadError', () => {
  const last = Number(sessionStorage.getItem('reloaded_at') ?? 0)
  if (Date.now() - last < 30_000) return
  sessionStorage.setItem('reloaded_at', String(Date.now()))
  location.reload()
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider locale={viVN} theme={theme}>
      <AntApp>
        <QueryClientProvider client={qc}>
          <ErrorBoundary>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ErrorBoundary>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
)
