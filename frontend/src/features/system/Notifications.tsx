import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Empty, List, Tag } from 'antd'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { PageHeader } from '../../components/PageHeader'

type Notification = {
  id: number
  type: string
  severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'DANGER'
  title: string
  body: string
  link: string
  created_at: string
}

const colors: Record<Notification['severity'], string> = {
  INFO: 'blue',
  SUCCESS: 'green',
  WARNING: 'orange',
  DANGER: 'red',
}

export function NotificationsPage() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => api.get<Notification[]>('/notifications') })
  const read = useMutation({
    mutationFn: (id: number) => api.post(`/notifications/${id}/read`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] })
      qc.invalidateQueries({ queryKey: ['badges'] })
    },
  })
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all', {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notifications'] })
      qc.invalidateQueries({ queryKey: ['badges'] })
    },
  })
  const open = (item: Notification) => {
    read.mutate(item.id)
    if (item.link) nav(item.link)
  }

  return (
    <div>
      <PageHeader title="Trung tâm thông báo" desc="Thông báo dành riêng cho tài khoản của bạn." actions={
        <Button disabled={!q.data?.length} loading={readAll.isPending} onClick={() => readAll.mutate()}>Đánh dấu tất cả đã đọc</Button>
      } />
      {!q.data?.length ? <Empty description="Không có thông báo mới" /> : (
        <div className="card pad">
          <List dataSource={q.data} renderItem={(item) => (
            <List.Item
              data-testid={`notification-${item.id}`}
              onClick={() => open(item)}
              style={{ cursor: item.link ? 'pointer' : 'default' }}
            >
              <List.Item.Meta
                title={<><Tag color={colors[item.severity]}>{item.type}</Tag><b>{item.title}</b></>}
                description={item.body}
              />
              <span className="small muted">{item.created_at}</span>
            </List.Item>
          )} />
        </div>
      )}
    </div>
  )
}
