import { screen } from '../../app/screen'
import type { Screens } from '../../app/routes'

// Khối Kho: 14 Bốc xếp · 15 Kiểm kê xe hàng · 17 Kho (WMS) · 20 Xuất bán hàng.
const loading = () => import('./loading/Loading')
const vehicle = () => import('./vehicle/Vehicle')
const settle = () => import('./vehicle/Settle')
const wms = () => import('./wms/Wms')
const docs = () => import('./wms/Docs')

export const KHO_SCREENS: Screens = {
  '1401': screen(() => loading().then((m) => ({ default: m.TripsPage }))),
  '1403': screen(() => loading().then((m) => ({ default: m.LoadingSummaryPage }))),
  '1404': screen(() => loading().then((m) => ({ default: m.LoadingPayPage }))),
  '1501': screen(() => vehicle().then((m) => ({ default: m.UploadPage }))),
  '1502': screen(() => vehicle().then((m) => ({ default: m.ReviewPage }))),
  '1504': screen(() => vehicle().then((m) => ({ default: m.VehicleReportPage }))),
  '1505': screen(() => settle().then((m) => ({ default: m.DailyApprovePage }))),
  '1506': screen(() => settle().then((m) => ({ default: m.StatementPage }))),
  '1701': screen(() => wms().then((m) => ({ default: m.WmsLinkPage }))),
  '1711': screen(() => import('./wms/Stock').then((m) => ({ default: m.StockPage }))),
  '1712': screen(() => docs().then((m) => ({ default: m.ReceiptsPage }))),
  '1713': screen(() => docs().then((m) => ({ default: m.IssuesPage }))),
  '1714': screen(() => docs().then((m) => ({ default: m.TransfersPage }))),
  '1717': screen(() => import('./wms/Places').then((m) => ({ default: m.WhPlacesPage }))),
  '1718': screen(() => import('./wms/Items').then((m) => ({ default: m.WhItemsPage }))),
  '1719': screen(() => import('./wms/MapPage').then((m) => ({ default: m.WhMapPage }))),
  '2001': screen(() => import('./sales/Orders').then((m) => ({ default: m.SalesOrdersPage }))),
  '2002': screen(() => import('./sales/Debts').then((m) => ({ default: m.DebtsPage }))),
}
