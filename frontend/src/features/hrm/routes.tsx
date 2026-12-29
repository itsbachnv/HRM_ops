import { lazy } from 'react'
import type { Screens } from '../../app/routes'

// Khối HRM: 11 Chấm công · 12 Nhân sự (Meta CRUD) · 13 Lịch & công việc · 16 Lương.
// Mỗi màn là một gói JS riêng, chỉ chạy khi mở màn đó.
const attendance = () => import('./attendance/Daily')
const adjust = () => import('./attendance/Adjust')
const timesheet = () => import('./attendance/Timesheet')
const tasks = () => import('./tasks/Tasks')
const payroll = () => import('./payroll/Payroll')

export const HRM_SCREENS: Screens = {
  '1101': lazy(() => attendance().then((m) => ({ default: m.AttendancePage }))),
  '1102': lazy(() => adjust().then((m) => ({ default: m.AdjustRequestPage }))),
  '1103': lazy(() => adjust().then((m) => ({ default: m.AdjustApprovePage }))),
  '1104': lazy(() => timesheet().then((m) => ({ default: m.TimesheetPage }))),
  '1106': lazy(() => timesheet().then((m) => ({ default: m.PeriodLockPage }))),
  '1108': lazy(() => import('./seasonal/SeasonalDaily').then((m) => ({ default: m.SeasonalDailyPage }))),
  '1201': lazy(() => import('./people/Employees').then((m) => ({ default: m.EmployeesPage }))),
  '1301': lazy(() => import('./schedule/Calendar').then((m) => ({ default: m.CalendarPage }))),
  '1302': lazy(() => tasks().then((m) => ({ default: m.AssignTasksPage }))),
  '1303': lazy(() => tasks().then((m) => ({ default: m.MyTasksPage }))),
  '1304': lazy(() => import('./schedule/ScheduleBoard').then((m) => ({ default: m.ScheduleBoardPage }))),
  '1603': lazy(() => payroll().then((m) => ({ default: m.PayrollPage }))),
  '1604': lazy(() => payroll().then((m) => ({ default: m.PayslipPage }))),
  '1605': lazy(() => import('./seasonal/SeasonalPay').then((m) => ({ default: m.SeasonalPayPage }))),
}
