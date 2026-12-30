import { Alert, App, Button } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { PageHeader } from '../../../components/PageHeader'
import { q3, ShopSelect, useShop } from './sell'

type Dish = { id: number; name: string; qty: number; unit: string; options: { name: string }[]; note: string; sent_at: string; made_at: string | null; sale_id: number; code: string; place: string; bill_note: string }

/** 2007 Pha chế: món chờ làm, chạm để báo xong. Tự tải lại vài giây một lần. */
export function KitchenPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const sh = useShop('bep')
  const [tab, setTab] = useState<'wait' | 'made'>('wait')
  const q = useQuery({ queryKey: ['sl', 'kitchen', sh.shop?.id], enabled: !!sh.shop, queryFn: () => api.get<Dish[]>('/sales/kitchen' + qs({ shop_id: sh.shop!.id })), refetchInterval: 4000, staleTime: 0 })
  const mark = useMutation({ mutationFn: (v: { ids: number[]; undo: boolean }) => api.post('/sales/kitchen', v), onSuccess: () => { q.refetch(); qc.invalidateQueries({ queryKey: ['badges'] }) }, onError: (e: any) => { message.error(e.message) } })
  const all = q.data ?? [], rows = all.filter((d) => (tab === 'wait' ? !d.made_at : d.made_at))
  const groups = [...rows.reduce((m, d) => { const k = `${d.sale_id}|${d.sent_at}`; m.set(k, [...(m.get(k) ?? []), d]); return m }, new Map<string, Dish[]>()).entries()]
  const edit = can('2007', 'E')
  return (
    <div>
      <PageHeader code="2007" title="Pha chế" desc="Món gửi từ quầy, món vào trước nằm trước. Chạm vào món khi làm xong." actions={<ShopSelect list={sh.list} value={sh.shop?.id} onChange={sh.choose} />} />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="chips">{([['wait', `Chờ pha (${all.filter((d) => !d.made_at).length})`], ['made', 'Vừa xong']] as const).map(([k, t]) => <button key={k} className={'chip' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{t}</button>)}</div>
      {!sh.shop && !sh.q.isLoading && <Alert type="info" showIcon message="Chưa có điểm bán nào bật Gửi pha chế (2009)" />}
      {!rows.length && q.data && <p className="muted" style={{ textAlign: 'center', padding: 40 }}>{tab === 'wait' ? 'Không có món nào đang chờ' : 'Chưa có món nào xong trong 20 phút qua'}</p>}
      <div className="ps-kit">{groups.map(([k, ds]) => { const m = Math.max(0, dayjs().diff(dayjs(ds[0].sent_at), 'minute')); return <section key={k} className={'card' + (tab === 'wait' && m >= 10 ? ' late' : '')}>
        <header><b>{ds[0].place || ds[0].code}</b><span>{tab === 'wait' ? `${m} phút` : 'xong ' + dayjs(ds[0].made_at).format('HH:mm')}</span></header>
        {ds.map((d) => <button key={d.id} disabled={!edit || mark.isPending} onClick={() => mark.mutate({ ids: [d.id], undo: tab === 'made' })} data-testid="ps-dish"><b>{q3(d.qty)} × {d.name}</b>{d.options.length > 0 && <span>{d.options.map((o) => o.name).join(', ')}</span>}{d.note && <em>{d.note}</em>}</button>)}
        {ds[0].bill_note && <p className="small muted">Ghi chú đơn: {ds[0].bill_note}</p>}
        {edit && <Button block type={tab === 'wait' ? 'primary' : 'default'} loading={mark.isPending && mark.variables?.ids.length === ds.length} onClick={() => mark.mutate({ ids: ds.map((d) => d.id), undo: tab === 'made' })}>{tab === 'wait' ? 'Xong cả đơn' : 'Làm lại'}</Button>}</section> })}</div>
    </div>
  )
}
