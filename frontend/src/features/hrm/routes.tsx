import { screen } from '../../app/screen'
import type { Screens } from '../../app/routes'

// Khối HRM: 11 Chấm công · 12 Nhân sự (Meta CRUD) · 13 Lịch & công việc · 16 Lương.
// Mỗi màn là một gói JS riêng, chỉ chạy khi mở màn đó.
const attendance = () => import('./attendance/Daily')
const adjust = () => import('./attendance/Adjust')
const timesheet = () => import('./attendance/Timesheet')
const tasks = () => import('./tasks/Tasks')
const payroll = () => import('./payroll/Payroll')

export const HRM_SCREENS: Screens = {
  '1101': screen(() => attendance().then((m) => ({ default: m.AttendancePage }))),
  '1102': screen(() => adjust().then((m) => ({ default: m.AdjustRequestPage }))),
  '1103': screen(() => adjust().then((m) => ({ default: m.AdjustApprovePage }))),
  '1104': screen(() => timesheet().then((m) => ({ default: m.TimesheetPage }))),
  '1106': screen(() => timesheet().then((m) => ({ default: m.PeriodLockPage }))),
  '1108': screen(() => import('./seasonal/SeasonalDaily').then((m) => ({ default: m.SeasonalDailyPage }))),
  '1201': screen(() => import('./people/Employees').then((m) => ({ default: m.EmployeesPage }))),
  '1301': screen(() => import('./schedule/Calendar').then((m) => ({ default: m.CalendarPage }))),
  '1302': screen(() => tasks().then((m) => ({ default: m.AssignTasksPage }))),
  '1303': screen(() => tasks().then((m) => ({ default: m.MyTasksPage }))),
  '1304': screen(() => import('./schedule/ScheduleBoard').then((m) => ({ default: m.ScheduleBoardPage }))),
  '1603': screen(() => payroll().then((m) => ({ default: m.PayrollPage }))),
  '1604': screen(() => payroll().then((m) => ({ default: m.PayslipPage }))),
  '1605': screen(() => import('./seasonal/SeasonalPay').then((m) => ({ default: m.SeasonalPayPage }))),
}
