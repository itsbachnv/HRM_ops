import type { ReactNode } from 'react'
import { AttendancePage } from '../features/attendance/Daily'
import { AdjustApprovePage, AdjustRequestPage } from '../features/attendance/Adjust'
import { PeriodLockPage, TimesheetPage } from '../features/attendance/Timesheet'
import { CalendarPage } from '../features/schedule/Calendar'
import { ScheduleBoardPage } from '../features/schedule/ScheduleBoard'
import { AssignTasksPage, MyTasksPage } from '../features/tasks/Tasks'
import { LoadingPayPage, LoadingSummaryPage, TripsPage } from '../features/loading/Loading'
import { ReviewPage, UploadPage, VehicleReportPage } from '../features/vehicle/Vehicle'
import { DailyApprovePage, StatementPage } from '../features/vehicle/Settle'
import { PayrollPage, PayslipPage } from '../features/payroll/Payroll'
import { RolesPage } from '../features/system/Roles'
import { SearchAdminPage } from '../features/system/SearchAdmin'
import { WmsLinkPage, WmsSyncPage } from '../features/wms/Wms'

/** Màn riêng (CUSTOM/LINK). Tính năng META dùng CrudPage. */
export const CUSTOM_SCREENS: Record<string, () => ReactNode> = {
  '1002': () => <RolesPage />,
  '1004': () => <SearchAdminPage />,
  '1101': () => <AttendancePage />,
  '1102': () => <AdjustRequestPage />,
  '1103': () => <AdjustApprovePage />,
  '1104': () => <TimesheetPage />,
  '1106': () => <PeriodLockPage />,
  '1301': () => <CalendarPage />,
  '1302': () => <AssignTasksPage />,
  '1303': () => <MyTasksPage />,
  '1304': () => <ScheduleBoardPage />,
  '1401': () => <TripsPage />,
  '1403': () => <LoadingSummaryPage />,
  '1404': () => <LoadingPayPage />,
  '1501': () => <UploadPage />,
  '1502': () => <ReviewPage />,
  '1504': () => <VehicleReportPage />,
  '1505': () => <DailyApprovePage />,
  '1506': () => <StatementPage />,
  '1603': () => <PayrollPage />,
  '1604': () => <PayslipPage />,
  '1701': () => <WmsLinkPage />,
  '1702': () => <WmsSyncPage />,
}
