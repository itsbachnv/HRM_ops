import { lazy, type ComponentType } from 'react'
import { HRM_SCREENS } from '../features/hrm/routes'
import { KHO_SCREENS } from '../features/kho/routes'
import { ModulesPage } from '../features/system/Modules'
import { RolesPage } from '../features/system/Roles'
import { SearchAdminPage } from '../features/system/SearchAdmin'
import { NotificationsPage } from '../features/system/Notifications'

export type Screens = Record<string, ComponentType>

/** Màn riêng (CUSTOM/LINK), mỗi khối tự khai báo. Tính năng META dùng CrudPage. */
export const CUSTOM_SCREENS: Screens = {
  '1002': RolesPage,
  '1004': SearchAdminPage,
  '1008': ModulesPage,
  '1009': NotificationsPage,
  ...HRM_SCREENS,
  ...KHO_SCREENS,
}
