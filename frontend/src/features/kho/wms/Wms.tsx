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
      ) : !q.isLoading && <Empty description="Màn này để mở phần mềm kho bên ngoài và chưa khai địa chỉ. Kho trong app nằm ở các màn 1711 đến 1719." />}
    </div>
  )
}
