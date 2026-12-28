import { lazy } from 'react'
import type { Screens } from '../../app/routes'

// Khối Kho: 14 Bốc xếp · 15 Kiểm kê xe hàng · 17 Kho (WMS) · 20 Xuất bán hàng.
const loading = () => import('./loading/Loading')
const vehicle = () => import('./vehicle/Vehicle')
const settle = () => import('./vehicle/Settle')
const wms = () => import('./wms/Wms')

export const KHO_SCREENS: Screens = {
  '1401': lazy(() => loading().then((m) => ({ default: m.TripsPage }))),
  '1403': lazy(() => loading().then((m) => ({ default: m.LoadingSummaryPage }))),
  '1404': lazy(() => loading().then((m) => ({ default: m.LoadingPayPage }))),
  '1501': lazy(() => vehicle().then((m) => ({ default: m.UploadPage }))),
  '1502': lazy(() => vehicle().then((m) => ({ default: m.ReviewPage }))),
  '1504': lazy(() => vehicle().then((m) => ({ default: m.VehicleReportPage }))),
  '1505': lazy(() => settle().then((m) => ({ default: m.DailyApprovePage }))),
  '1506': lazy(() => settle().then((m) => ({ default: m.StatementPage }))),
  '1701': lazy(() => wms().then((m) => ({ default: m.WmsLinkPage }))),
  '1702': lazy(() => wms().then((m) => ({ default: m.WmsSyncPage }))),
  '2001': lazy(() => import('./sales/Orders').then((m) => ({ default: m.SalesOrdersPage }))),
  '2002': lazy(() => import('./sales/Debts').then((m) => ({ default: m.DebtsPage }))),
}
