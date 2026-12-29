import type { Feature } from '../app/auth'

/** Thanh dưới có Trang chủ và Thêm cố định, còn lại tối đa 4 màn. */
export const SHOWN_TABS = 4
/** Được chọn dư để người thiếu quyền màn đầu có màn sau thay vào (khớp maxMobileTabs ở backend). */
export const MAX_TABS = 8
export const DEFAULT_TABS = ['2101', '1303', '1101', '1501']

/** Màn của người này trên thanh dưới: theo thứ tự ở 1005, bỏ màn không có quyền hoặc phân hệ đã tắt. */
export function pickTabs(order: string[] | undefined, features: Feature[]) {
  return (order?.length ? order : DEFAULT_TABS)
    .flatMap((c) => features.find((f) => f.code === c && f.screen_type !== 'PERM') ?? [])
    .slice(0, SHOWN_TABS)
}
