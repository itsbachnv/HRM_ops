import { Alert, Button, DatePicker, Input, Segmented, Select } from 'antd'
import { AppstoreOutlined, BarsOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { Dayjs } from 'dayjs'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { PageHeader } from '../../../components/PageHeader'
import { fdate, iso } from '../../../utils/format'
import { DocForm } from './DocForm'
import { ImportSheet } from './Excel'
import { FROM, NEXT, useMay, useSteps, type Step } from './steps'
import { CODE, DOC_NAME, has, REF, STATUS, StatusOf, useSites, type DocHead, type Kind, type Status } from './wh'
import { useSubs } from '../../../app/history'

const DESC: Record<Kind, string> = {
  IN: 'Hàng vào kho: nháp, gửi duyệt, duyệt, hoàn tất. Tồn kho chỉ tăng khi phiếu hoàn tất.',
  OUT: 'Hàng ra khỏi kho. Phiếu được duyệt thì giữ hàng, hoàn tất thì trừ tồn.',
  MOVE: 'Chuyển hàng giữa các vị trí hoặc giữa các kho.',
}
const order: Status[] = ['DRAFT', 'PENDING', 'READY', 'DONE']

function DocsPage({ kind }: { kind: Kind }) {
  const { can } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const code = CODE[kind]
  const may = useMay(kind)
  const steps = useSteps(kind)
  const [sp] = useSearchParams(), subs = useSubs()
  const [site, setSite] = useState<number | undefined>()
  const [status, setStatus] = useState<Status | ''>('')
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null)
  const [kw, setKw] = useState('')
  const [view, setView] = useState(() => localStorage.getItem('wh.view') ?? 'list')
  const [keys, setKeys] = useState<number[]>([])
  const [excel, setExcel] = useState(false)
  const [drag, setDrag] = useState<DocHead | null>(null)
  const p = { kind, site_id: site, from: range && iso(range[0]), to: range && iso(range[1]) }
  const q = useQuery({ queryKey: ['wh', 'docs', p], queryFn: () => api.get<DocHead[]>('/wh/docs' + qs(p)) })
  const all = (q.data ?? []).filter((d) => !kw || has(kw, d.code, d.partner, d.ref_no, d.items, d.note, d.person))
  const rows = all.filter((d) => !status || d.status === status)
  const count = (s: Status) => all.filter((d) => d.status === s).length
  // Phiếu đang mở nằm trên đường dẫn: mở từ mã quét, từ sổ kho, và bấm quay lại là đóng
  const at = sp.get('doc')
  const open = (id: number | 'new' | null, replace = false) => { const n = new URLSearchParams(sp); if (id) { n.set('doc', String(id)); subs.open(n, { replace }) } else { n.delete('doc'); subs.close(n) } }
  const picked = all.filter((d) => keys.includes(d.id))
  const go = (step: Step, docs: DocHead[]) => steps.mutate({ step, docs }, { onSuccess: (r) => { if (r) setKeys([]) } })
  const board = view === 'board' && !mobile
  /** Kéo thẻ sang cột kế bên: tiến một bước, hoặc lùi một bước. */
  const dropStep = (d: DocHead | null, to: Status): Step | null => {
    if (!d) return null
    const a = order.indexOf(d.status), b = order.indexOf(to)
    const s: Step | undefined = b === a + 1 ? NEXT[d.status]?.step : b === a - 1 && d.status !== 'DONE' ? 'back' : undefined
    return s && may(s) ? s : null
  }
  const sub = (d: DocHead) => (kind === 'MOVE' ? `${d.site_code} → ${d.to_site_code}` : [d.site_code, REF[kind][d.ref_type ?? '']].filter(Boolean).join(' · '))
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code={code} title={`${DOC_NAME[kind]} kho`} desc={DESC[kind]} actions={<>
        {kind === 'IN' && can(code, 'A') && <Button icon={<UploadOutlined />} onClick={() => setExcel(true)}>Nhập tồn đầu kỳ</Button>}
        {!mobile && can(code, 'A') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')} data-testid="wh-new">{kind === 'IN' ? 'Nhập hàng' : kind === 'OUT' ? 'Xuất hàng' : 'Chuyển hàng'}</Button>}
      </>} />
      <div className="wh-filter">
        <Input.Search allowClear placeholder="Tìm mã phiếu, hàng, đối tác" value={kw} onChange={(e) => setKw(e.target.value)} />
        <Select allowClear placeholder="Tất cả kho" value={site} onChange={setSite} options={(useSites().data ?? []).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
        <DatePicker.RangePicker value={range} onChange={(r) => setRange(r as [Dayjs, Dayjs] | null)} format="DD/MM/YYYY" inputReadOnly placeholder={['Từ ngày', 'Đến ngày']} />
        {!mobile && <Segmented value={view} onChange={(x) => { setView(String(x)); localStorage.setItem('wh.view', String(x)) }} options={[{ value: 'list', icon: <BarsOutlined />, label: 'Danh sách' }, { value: 'board', icon: <AppstoreOutlined />, label: 'Bảng' }]} />}
      </div>
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      {(q.data?.length ?? 0) >= 1000 && <Alert type="info" showIcon message="Chỉ hiện 1.000 phiếu mới nhất. Chọn khoảng ngày để xem phiếu cũ hơn." style={{ marginBottom: 10 }} />}
      {board ? (
        <div className="wh-board">{order.map((s) => {
          const st = dropStep(drag, s)
          return (
            <section key={s} className={drag ? (st ? 'can' : drag.status === s ? '' : 'no') : ''} onDragOver={(e) => { if (st) e.preventDefault() }} onDrop={(e) => { e.preventDefault(); if (drag && st) go(st, [drag]); setDrag(null) }} data-testid={`wh-col-${s}`}>
              <h3>{STATUS[s].t}<span>{count(s)}</span></h3>
              {all.filter((d) => d.status === s).slice(0, 100).map((d) => (
                <button key={d.id} type="button" className="wh-card" draggable={s !== 'DONE'} onDragStart={(e) => { e.dataTransfer.setData('text/plain', d.code); e.dataTransfer.effectAllowed = 'move'; setDrag(d) }} onDragEnd={() => setDrag(null)} onClick={() => open(d.id)}>
                  <b>{d.code}</b><span className="small muted">{fdate(d.doc_date)}</span><span>{sub(d)}</span>{d.partner && <span>{d.partner}</span>}<span className="small muted">{d.lines} dòng · {d.items}</span>
                </button>))}
              {count(s) > 100 && <div className="small muted">còn {count(s) - 100} phiếu, xem ở dạng danh sách</div>}
            </section>
          )
        })}</div>
      ) : <>
        <div className="chips"><button className={'chip' + (!status ? ' on' : '')} onClick={() => setStatus('')}>Tất cả {all.length}</button>{order.map((s) => <button key={s} className={'chip' + (status === s ? ' on' : '')} onClick={() => setStatus(s)}>{STATUS[s].t} {count(s)}</button>)}</div>
        {picked.length > 0 && <div className="wh-batch"><b>Đã chọn {picked.length}</b>
          {(['submit', 'approve', 'finish', 'back'] as Step[]).map((s) => { const n = picked.filter((d) => FROM[s].includes(d.status)).length; return n > 0 && may(s) && <Button key={s} size="small" type={s === 'back' ? 'default' : 'primary'} loading={steps.isPending} onClick={() => go(s, picked)}>{{ submit: 'Gửi duyệt', approve: 'Duyệt', finish: 'Hoàn tất', back: 'Trả về' }[s]} ({n})</Button> })}
          <Button size="small" type="text" onClick={() => setKeys([])}>Bỏ chọn</Button></div>}
        <div className="card">
          <DataTable<DocHead> rowKey="id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 30, showSizeChanger: false }} rowSelection={{ selectedRowKeys: keys, onChange: (k) => setKeys(k as number[]), getCheckboxProps: (d) => ({ disabled: d.status === 'DONE' }) }}
            onRow={(d) => ({ onClick: () => open(d.id), style: { cursor: 'pointer' } })} columns={[
              { title: 'Mã phiếu', dataIndex: 'code', m: 'title', render: (x) => <b>{x}</b> },
              { title: 'Ngày', dataIndex: 'doc_date', m: 'sub', render: fdate },
              { title: kind === 'MOVE' ? 'Từ kho → đến kho' : 'Kho', m: 'sub', render: (_, d) => sub(d) },
              ...(kind === 'MOVE' ? [] : [{ title: kind === 'IN' ? 'Nhà cung cấp' : 'Nơi nhận', dataIndex: 'partner' }]),
              { title: 'Hàng', dataIndex: 'items', m: 'wide' as const, ellipsis: true, render: (x: string, d: DocHead) => `${d.lines} dòng · ${x}` },
              { title: 'Số tham chiếu', dataIndex: 'ref_no', m: 'more' },
              { title: 'Người lập', dataIndex: 'created_by', m: 'more' },
              { title: 'Trạng thái', dataIndex: 'status', m: 'right', width: 110, render: (x) => <StatusOf v={x} /> },
            ]} />
        </div>
      </>}
      {mobile && can(code, 'A') && <Dock><button className="m-fab" aria-label={`Lập ${DOC_NAME[kind].toLowerCase()}`} onClick={() => open('new')} data-testid="wh-new"><PlusOutlined /></button></Dock>}
      <Keep>{at && <DocForm key={at} kind={kind} id={Number(at) || null} onClose={() => open(null)} onOpen={(id) => open(id, true)} />}</Keep>
      <Keep>{excel && <ImportSheet<{ docs: { id: number; code: string }[]; errors: any[] }> title="Nhập tồn đầu kỳ từ Excel" path="/wh/stock/import" sample="/wh/stock/template" onClose={() => { setExcel(false); qc.invalidateQueries({ queryKey: ['wh'] }) }}
        done={(r) => `Đã tạo ${r.docs.map((d) => d.code).join(', ')}, còn ở trạng thái nháp`} note="Mỗi kho trong file thành một phiếu nhập nháp. Tồn kho chỉ tăng sau khi phiếu được duyệt và hoàn tất. Khai kho, vị trí và mặt hàng trước khi nhập." />}</Keep>
    </div>
  )
}

/** 1712 / 1713 / 1714 */
export const ReceiptsPage = () => <DocsPage kind="IN" />
export const IssuesPage = () => <DocsPage kind="OUT" />
export const TransfersPage = () => <DocsPage kind="MOVE" />
