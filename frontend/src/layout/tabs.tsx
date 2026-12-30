import { CarFilled, CheckSquareFilled, ClockCircleFilled, MessageFilled } from '@ant-design/icons'
import type { ReactNode } from 'react'
import { useAuth, type Feature } from '../app/auth'
import { FeatureIcon } from './icons'
import { pickTabs } from './pickTabs'

/** Tên ngắn cho vừa một dòng; màn chưa khai thì dùng tên đầy đủ, dài quá tự cắt. */
const SHORT: Record<string, string> = {
  1009: 'Thông báo', 1101: 'Chấm công', 1102: 'Chấm bù', 1103: 'Duyệt bù', 1104: 'Bảng công', 1108: 'Thời vụ', 1201: 'Nhân sự', 1301: 'Lịch', 1303: 'Công việc',
  1401: 'Chuyến', 1404: 'Chi trả', 1501: 'Xe hàng', 1502: 'Soát phiếu', 1503: 'DS xe', 1504: 'Báo cáo xe', 1505: 'Duyệt phiếu', 1506: 'Bảng kê', 1603: 'Bảng lương', 1605: 'Lương TV',
  1701: 'WMS', 1711: 'Tồn kho', 1712: 'Nhập kho', 1713: 'Xuất kho', 1714: 'Chuyển kho', 1715: 'Kiểm kê', 1716: 'Quét mã', 1717: 'Vị trí', 1718: 'Mặt hàng', 1719: 'Sơ đồ', 1802: 'Cơ hội', 1901: 'Mua hàng', 1902: 'Đơn đặt', 1903: 'Báo giá', 1904: 'Nhà CC', 1905: 'Hóa đơn', 2001: 'Xuất bán', 2002: 'Công nợ', 2003: 'Sản phẩm', 2004: 'Quầy', 2005: 'Bảng giá', 2006: 'Đổi trả', 2007: 'Pha chế', 2008: 'Báo cáo', 2009: 'Điểm bán', 2010: 'Đơn bán', 2011: 'Bảo hành',
}
const FILLED: Record<string, ReactNode> = { 2101: <MessageFilled />, 1303: <CheckSquareFilled />, 1302: <CheckSquareFilled />, 1101: <ClockCircleFilled />, 1501: <CarFilled /> }

export const tabTitle = (f: Pick<Feature, 'code' | 'name'>) => SHORT[f.code] ?? f.name
export const tabIcon = (code: string, on: boolean) => (on && FILLED[code]) || <FeatureIcon code={code} />

export function useMobileTabs() {
  const { me, features } = useAuth()
  return pickTabs(me?.mobile_tabs, features)
}
