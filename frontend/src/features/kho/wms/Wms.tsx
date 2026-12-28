import { Button, Empty, Result } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { api } from '../../../api/client'
import { PageHeader } from '../../../components/PageHeader'

/** 1701 Mở WMS */
export function WmsLinkPage() {
  const q = useQuery({ queryKey: ['wms-link'], queryFn: () => api.get<{ url: string }>('/wms/link') })
  const url = q.data?.url
  return (
    <div>
      <PageHeader code="1701" title="Mở WMS" />
      {url ? (
        <Result status="info" title="Hệ thống quản lý kho (WMS)" subTitle={url} extra={<Button type="primary" href={url} target="_blank" rel="noreferrer">Mở WMS trong tab mới</Button>} />
      ) : !q.isLoading && <Empty description="Chưa cấu hình WMS_URL (tham số 1005)" />}
    </div>
  )
}

/** 1702 Đồng bộ WMS (giai đoạn sau) */
export function WmsSyncPage() {
  return (
    <div>
      <PageHeader code="1702" title="Đồng bộ WMS" />
      <Result status="warning" title="Chưa triển khai" subTitle="Đồng bộ chứng từ nhập/xuất với WMS sẽ làm ở giai đoạn sau. Hiện tại có thể ghi số chứng từ WMS trên chuyến bốc xếp / phiếu cân." />
    </div>
  )
}
