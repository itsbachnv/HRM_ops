import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// Cổng dev 5200, backend 5100 (các cổng mặc định đã có dự án khác dùng)
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'HRM-Ops',
        short_name: 'HRM-Ops',
        description: 'Nhân sự & vận hành: lịch, công việc, chấm công, bốc xếp, xe hàng, lương nháp',
        lang: 'vi',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#1457d9',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['/push-sw.js'],
        globIgnores: ['push-sw.js'],
        // Kèm font tiếng Việt để mở app không cần mạng ngoài
        globPatterns: ['**/*.{js,css,html}', '**/*-{latin,vietnamese}-*.woff2'],
        // Chỉ cache giao diện, không cache dữ liệu nghiệp vụ
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/healthz/],
        runtimeCaching: [],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
    }),
  ],
  server: {
    port: 5200,
    strictPort: true,
    host: true,
    proxy: { '/api': { target: 'http://localhost:5100', ws: true } },
  },
  preview: { port: 5200, strictPort: true, proxy: { '/api': { target: 'http://localhost:5100', ws: true } } },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2500 },
})
