import type { ThemeConfig } from 'antd'

// Bộ nhận diện trắng – xanh dương. Màu tương ứng cho CSS: biến ở đầu global.css (sửa thì sửa cả hai).
export const theme: ThemeConfig = {
  token: {
    colorPrimary: '#1457d9',
    colorInfo: '#1457d9',
    colorSuccess: '#137a4b',
    colorWarning: '#c27a00',
    colorError: '#c4291d',
    colorLink: '#1457d9',
    // Nền nhãn trạng thái: khai tay, vì màu tự suy từ sắc đậm ra xám đục
    colorSuccessBg: '#e0f5ea',
    colorSuccessBorder: '#a5dcc0',
    colorWarningBg: '#fff0d4',
    colorWarningBorder: '#f0d08f',
    colorErrorBg: '#fde6e3',
    colorErrorBorder: '#f3b9b2',
    colorInfoBg: '#e3edfe',
    colorInfoBorder: '#b9d1fb',
    colorText: '#0f1e3a',
    colorTextSecondary: '#53627c',
    borderRadius: 10,
    fontFamily: '"Inter Variable", Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    fontSize: 14,
    colorBgLayout: '#f3f6fb',
    colorBorder: '#cdd8e8',
    colorBorderSecondary: '#dfe6f1',
  },
  components: {
    Button: { controlHeight: 38, fontWeight: 600, primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none' },
    Table: { headerBg: '#f3f6fb', headerColor: '#53627c', rowHoverBg: '#f3f7ff' },
    Card: { borderRadiusLG: 14 },
    Tag: { borderRadiusSM: 99 },
    Segmented: { itemSelectedBg: '#1457d9', itemSelectedColor: '#fff', trackBg: '#e6edf8' },
  },
}
