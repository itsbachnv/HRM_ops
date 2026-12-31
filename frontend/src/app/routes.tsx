import type { ComponentType } from 'react'
import { screen } from './screen'
import { HRM_SCREENS } from '../features/hrm/routes'
import { KHO_SCREENS } from '../features/kho/routes'
import { ModulesPage } from '../features/system/Modules'
import { BookPage } from '../features/system/Book'
import { RolesPage } from '../features/system/Roles'
import { ParamsPage } from '../features/system/Params'
import { SearchAdminPage } from '../features/system/SearchAdmin'
import { NotificationsPage } from '../features/system/Notifications'

export type Screens = Record<string, ComponentType>

/** Màn riêng (CUSTOM/LINK), mỗi khối tự khai báo. Tính năng META dùng CrudPage. */
export const CUSTOM_SCREENS: Screens = {
  '1002': RolesPage,
  '1004': SearchAdminPage,
  '1005': ParamsPage,
  '1008': ModulesPage,
  '1009': NotificationsPage,
  '1010': BookPage,
  '1801': screen(() => import('../features/crm/CRM').then((m) => ({ default: m.CustomersPage }))),
  '1802': screen(() => import('../features/crm/CRM').then((m) => ({ default: m.SalesPipelinePage }))),
  '1901': screen(() => import('../features/procurement/Requests').then((m) => ({ default: m.PurchaseRequestsPage }))),
  '1902': screen(() => import('../features/procurement/Orders').then((m) => ({ default: m.PurchaseOrdersPage }))),
  '1903': screen(() => import('../features/procurement/Quotes').then((m) => ({ default: m.SupplierQuotesPage }))),
  '1904': screen(() => import('../features/procurement/Suppliers').then((m) => ({ default: m.SuppliersPage }))),
  '1905': screen(() => import('../features/procurement/Invoices').then((m) => ({ default: m.SupplierInvoicesPage }))),
  '2101': screen(() => import('../features/chat/Chat').then((m) => ({ default: m.ChatPage }))),
  '2102': screen(() => import('../features/chat/Teams').then((m) => ({ default: m.TeamsPage }))),
  ...HRM_SCREENS,
  ...KHO_SCREENS,
}
