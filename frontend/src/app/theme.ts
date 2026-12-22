import type { ThemeConfig } from 'antd'

export const theme: ThemeConfig = {
  token: {
    colorPrimary: '#0b0b0c',
    colorInfo: '#3b4a8f',
    colorSuccess: '#137141',
    colorWarning: '#c27a00',
    colorError: '#b0261c',
    colorLink: '#137141',
    borderRadius: 10,
    fontFamily: 'Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    fontSize: 14,
    colorBgLayout: '#ffffff',
    colorBorderSecondary: '#e3e6e4',
  },
  components: {
    Button: { controlHeight: 38, fontWeight: 600, primaryShadow: 'none', defaultShadow: 'none' },
    Table: { headerBg: '#f5f6f5', headerColor: '#5b625e', rowHoverBg: '#e9fbf0' },
    Card: { borderRadiusLG: 14 },
    Tag: { borderRadiusSM: 99 },
    Segmented: { itemSelectedBg: '#0b0b0c', itemSelectedColor: '#fff' },
  },
}
