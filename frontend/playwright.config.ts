import { defineConfig, devices } from '@playwright/test'

// E2E chạy trên app thật: backend :5100 + Vite :5200 + DB :5300 (xem README).
// Các spec đánh số chạy tuần tự: 01 dựng dữ liệu bằng giao diện, các spec sau dùng dữ liệu đó.
const desktop = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5200',
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  // Chuỗi phụ thuộc: dựng dữ liệu → nghiệp vụ → mobile → chốt kỳ (khóa công/lương làm sau cùng).
  projects: [
    { name: 'setup', use: desktop, testMatch: /[\/]01-.*\.spec\.ts/ },
    { name: 'ops', use: desktop, testMatch: /[\/]02-.*\.spec\.ts/, dependencies: ['setup'] },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /[\/]m01-.*\.spec\.ts/, dependencies: ['ops'] },
    { name: 'close', use: desktop, testMatch: /[\/]03-.*\.spec\.ts/, dependencies: ['mobile'] },
    { name: 'modules', use: desktop, testMatch: /[\/]04-.*\.spec\.ts/, dependencies: ['close'] },
    { name: 'chat', use: desktop, testMatch: /[\/](05|13)-.*\.spec\.ts/, dependencies: ['setup'] },
    { name: 'call', use: desktop, testMatch: /[\/]06-.*\.spec\.ts/, dependencies: ['setup'] },
    { name: 'kho', use: desktop, testMatch: /[\/](0[789]|1[0-2])-.*\.spec\.ts/ },
    { name: 'giao-dien', use: desktop, testMatch: /[\/]1[458]-.*\.spec\.ts/ },
    { name: 'quyen', use: desktop, testMatch: /[\/]1[67]-.*\.spec\.ts/, dependencies: ['setup'] },
    { name: 'motion', use: desktop, testMatch: /[\/]motion\.spec\.ts/ },
    // Rà bố cục mọi màn ở 4 độ rộng (chạy riêng, cần dữ liệu từ setup): npx playwright test --project=layout
    { name: 'popup', use: desktop, testMatch: /[\/]popup\.spec\.ts/, fullyParallel: true },
    { name: 'layout', use: desktop, testMatch: /[\/]layout\.spec\.ts/, fullyParallel: true },
  ],
})
