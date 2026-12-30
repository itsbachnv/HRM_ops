import {
  AppstoreOutlined, AuditOutlined, BellOutlined, BankOutlined, CalendarOutlined, CarOutlined, CheckSquareOutlined, ClockCircleOutlined, ContactsOutlined, DatabaseOutlined,
  DiffOutlined, DollarOutlined, EnvironmentOutlined, FileDoneOutlined, FileSearchOutlined, FormOutlined, FileTextOutlined, FundOutlined, InboxOutlined, LoginOutlined, LogoutOutlined, MessageOutlined, ShopOutlined, ScheduleOutlined, SettingOutlined, ShoppingCartOutlined,
  ShoppingOutlined, SwapOutlined, TableOutlined, TagsOutlined, TeamOutlined, UsergroupAddOutlined, WalletOutlined,
  CarryOutOutlined, ScanOutlined, HeatMapOutlined, CreditCardOutlined, PercentageOutlined, RollbackOutlined, CoffeeOutlined, BarChartOutlined, SolutionOutlined, SafetyCertificateOutlined,
} from '@ant-design/icons'
import type { ComponentType } from 'react'

/** Biểu tượng theo mã tính năng; mã chưa khai báo thì lấy theo phân hệ (2 số đầu). */
const ICONS: Record<string, ComponentType> = {
  10: SettingOutlined, 11: ClockCircleOutlined, 12: TeamOutlined, 13: CalendarOutlined, 14: SwapOutlined, 15: CarOutlined,
  16: DollarOutlined, 17: DatabaseOutlined, 18: ContactsOutlined, 19: ShoppingCartOutlined, 20: ShoppingOutlined, 21: MessageOutlined,
  1009: BellOutlined, 1102: FormOutlined, 1103: TableOutlined, 1108: UsergroupAddOutlined, 1302: CheckSquareOutlined, 1303: CheckSquareOutlined, 1304: ScheduleOutlined, 1404: WalletOutlined,
  1502: FileSearchOutlined, 1505: AuditOutlined, 1506: BankOutlined, 1603: DollarOutlined, 1605: WalletOutlined, 1604: FileDoneOutlined, 1712: LoginOutlined, 1713: LogoutOutlined, 1714: SwapOutlined, 1715: CarryOutOutlined, 1716: ScanOutlined, 1717: EnvironmentOutlined, 1718: TagsOutlined, 1719: HeatMapOutlined, 1802: FundOutlined, 1902: InboxOutlined, 1903: DiffOutlined, 1904: ShopOutlined, 1905: FileTextOutlined, 2002: WalletOutlined, 2003: TagsOutlined, 2004: CreditCardOutlined, 2005: PercentageOutlined, 2006: RollbackOutlined, 2007: CoffeeOutlined, 2008: BarChartOutlined, 2009: ShopOutlined, 2010: SolutionOutlined, 2011: SafetyCertificateOutlined, 2102: TeamOutlined,
}

export function FeatureIcon({ code }: { code: string }) {
  const I = ICONS[code] ?? ICONS[code.slice(0, 2)] ?? AppstoreOutlined
  return <I />
}
