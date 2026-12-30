import { Alert, Input, Tag } from 'antd'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { fdate } from '../../../utils/format'

type W = { line_id: number; name: string; serial: string; warranty_months: number; sold_on: string; until: string; sale_id: number; kind: string; code: string; customer: string | null; phone: string | null; returned: boolean }

/** 2011 Tra bảo hành theo số seri, số hóa đơn, tên hoặc điện thoại khách. */
export function WarrantyPage() {
  const nav = useNavigate()
  const { can } = useAuth()
  const [kw, setKw] = useState('')
  const q = useQuery({ queryKey: ['sl', 'warranty', kw], enabled: kw.length >= 3, queryFn: () => api.get<W[]>('/sales/warranty' + qs({ q: kw })) })
  return (
    <div>
      <PageHeader code="2011" title="Tra bảo hành" desc="Hàng có số seri đã bán: bán ngày nào, cho ai, còn bảo hành đến khi nào." />
      <Input.Search size="large" autoFocus allowClear placeholder="Quét hoặc gõ số seri, số hóa đơn, tên, điện thoại khách" onSearch={(v) => setKw(v.trim())} enterButton="Tra" style={{ marginBottom: 12 }} data-testid="sl-w-q" />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      {kw.length >= 3 ? <div className="card"><DataTable<W> rowKey={(r) => r.line_id + r.serial} loading={q.isFetching} dataSource={q.data ?? []} pagination={false} onRow={(r) => { const code = r.kind === 'POS' ? '2006' : '2010'; return can(code, 'V') ? { onClick: () => nav(`/f/${code}?id=${r.sale_id}`), style: { cursor: 'pointer' } } : {} }} columns={[
        { title: 'Số seri', dataIndex: 'serial', m: 'sub', render: (v) => <b>{v}</b> }, { title: 'Hàng', dataIndex: 'name', m: 'title' }, { title: 'Khách', m: 'wide', render: (_, r) => [r.customer, r.phone].filter(Boolean).join(' · ') || 'Khách lẻ' }, { title: 'Ngày bán', dataIndex: 'sold_on', render: fdate }, { title: 'Chứng từ', dataIndex: 'code' }, { title: 'Hết hạn', render: (_, r) => (r.warranty_months ? fdate(r.until) : '') },
        { title: '', m: 'right', render: (_, r) => (r.returned ? <Tag>Đã trả lại</Tag> : !r.warranty_months ? <Tag>Không bảo hành</Tag> : dayjs(r.until).isBefore(dayjs(), 'day') ? <Tag color="red">Hết bảo hành</Tag> : <Tag color="green">Còn bảo hành</Tag>) }]} /></div>
        : <p className="muted">Gõ ít nhất 3 ký tự rồi bấm Tra.</p>}
    </div>
  )
}
