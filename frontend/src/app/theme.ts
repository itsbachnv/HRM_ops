import { theme as antd, type ThemeConfig } from 'antd'
import type { Look } from './look'

// Màu của Ant Design theo từng giao diện. Màu tương ứng cho CSS: biến ở đầu global.css (sửa thì sửa cả hai).
type Set = { brand: string; link: string; ok: string; okBg: string; okLine: string; warn: string; warnBg: string; warnLine: string; bad: string; badBg: string; badLine: string; info: string; infoLine: string; ink: string; muted: string; page: string; edge: string; line: string; hover: string; track: string }
const C: Record<Look, Set> = {
  light: { brand: '#1457d9', link: '#1457d9', ok: '#137a4b', okBg: '#e0f5ea', okLine: '#a5dcc0', warn: '#c27a00', warnBg: '#fff0d4', warnLine: '#f0d08f', bad: '#c4291d', badBg: '#fde6e3', badLine: '#f3b9b2', info: '#e3edfe', infoLine: '#b9d1fb', ink: '#0f1e3a', muted: '#53627c', page: '#f3f6fb', edge: '#cdd8e8', line: '#dfe6f1', hover: '#f3f7ff', track: '#e6edf8' },
  dark: { brand: '#2f6ae0', link: '#8ab4ff', ok: '#5cc993', okBg: '#143a2a', okLine: '#245f45', warn: '#e0a63c', warnBg: '#41310f', warnLine: '#6e5520', bad: '#ff8a7d', badBg: '#47211f', badLine: '#74352f', info: '#1d3159', infoLine: '#34528c', ink: '#e8edf7', muted: '#a3b1ca', page: '#0c1322', edge: '#3a4a6b', line: '#2a3753', hover: '#1c2945', track: '#0f182b' },
  tet: { brand: '#b8141f', link: '#ad101b', ok: '#1c6e42', okBg: '#e2f2e3', okLine: '#aed3b2', warn: '#b87400', warnBg: '#ffedc2', warnLine: '#efcd80', bad: '#a3221a', badBg: '#fbdfd9', badLine: '#efb4a8', info: '#fde8df', infoLine: '#f0b9a8', ink: '#33120f', muted: '#7b5449', page: '#fff6ec', edge: '#e3c6b3', line: '#f1dccd', hover: '#fff7f0', track: '#fbe9dc' },
}

export function themeOf(look: Look, still: boolean): ThemeConfig {
  const c = C[look], dark = look === 'dark'
  return {
    algorithm: dark ? antd.darkAlgorithm : antd.defaultAlgorithm,
    token: {
      colorPrimary: c.brand, colorInfo: c.brand, colorSuccess: c.ok, colorWarning: c.warn, colorError: c.bad, colorLink: c.link,
      // Nền nhãn trạng thái: khai tay, vì màu tự suy từ sắc đậm ra xám đục
      colorSuccessBg: c.okBg, colorSuccessBorder: c.okLine, colorWarningBg: c.warnBg, colorWarningBorder: c.warnLine,
      colorErrorBg: c.badBg, colorErrorBorder: c.badLine, colorInfoBg: c.info, colorInfoBorder: c.infoLine,
      colorText: c.ink, colorTextSecondary: c.muted,
      borderRadius: 10,
      fontFamily: '"Inter Variable", Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
      fontSize: 14,
      colorBgLayout: c.page, colorBorder: c.edge, colorBorderSecondary: c.line,
      ...(dark && { colorBgContainer: '#162036', colorBgElevated: '#1b2742', colorPrimaryBg: '#1d3159', colorPrimaryHover: '#6f9cf5', colorTextPlaceholder: '#8392b0' }),
      ...(look === 'tet' && { colorTextDescription: c.muted, colorTextPlaceholder: '#8d6a5f' }),
      ...(still && { motion: false }),
    },
    components: {
      Button: { controlHeight: 38, fontWeight: 600, primaryShadow: 'none', defaultShadow: 'none', dangerShadow: 'none', ...(dark && { dangerColor: '#2b0b07' }) },
      Table: { headerBg: dark ? '#1b2742' : c.page, headerColor: c.muted, rowHoverBg: c.hover },
      Card: { borderRadiusLG: 14 },
      Tag: { borderRadiusSM: 99 },
      Segmented: { itemSelectedBg: c.brand, itemSelectedColor: '#fff', trackBg: c.track },
      ...(dark && { Tabs: { itemSelectedColor: c.link, inkBarColor: c.link, itemHoverColor: c.link }, Pagination: { itemActiveBg: '#1d3159', colorPrimary: c.link }, Select: { optionSelectedColor: '#fff' } }),
    },
  }
}
