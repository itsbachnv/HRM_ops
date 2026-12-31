import { Alert, App, Button, Checkbox, Progress, Segmented, Tag, Upload } from 'antd'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useEffect, useMemo, useState } from 'react'
import { api, download } from '../../api/client'
import { useAuth } from '../../app/auth'
import { DataTable } from '../../components/DataTable'
import { PageHeader } from '../../components/PageHeader'

type State = 'READY' | 'OLD' | 'DUP' | 'SKIP' | 'ERROR' | 'DONE'
type Row = { sheet: string; row: number; text: string; date?: string; no?: string; state: State; msg?: string; ref?: string; group: string; hard?: boolean }
type Job = { id: number; file: string; desk: string; status: 'CHECKED' | 'RUNNING' | 'DONE'; total: number; done: number; rows: Row[] | null; created_at: string; user: string; stuck: boolean }

const SHEET: Record<string, string> = { SALE: 'Bán hàng', STOCK: 'Nhập xuất kho', ATT: 'Chấm công', TRIP: 'Bốc xếp', CASH: 'Thu chi' }
const STATE: Record<State, [string, string]> = {
  DUP: ['Nghi trùng', 'gold'], ERROR: ['Lỗi', 'red'], READY: ['Sẽ nạp', 'blue'], DONE: ['Đã nạp', 'green'], OLD: ['Đã nạp trước đó', 'default'], SKIP: ['Bỏ qua', 'default'],
}
const rank = (r: Row) => ({ DUP: 0, ERROR: 1 } as Record<string, number>)[r.state] ?? 2
const at = (s: string) => dayjs(s).format('HH:mm DD/MM/YYYY')

/** 1010 Sổ Excel dự phòng: tải sổ kèm danh mục, ghi khi web ngừng, nạp lại theo lô. */
export function BookPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const [id, setId] = useState<number>()
  const [tab, setTab] = useState<State | ''>('')
  const [force, setForce] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const list = useQuery({ queryKey: ['book', 'jobs'], queryFn: () => api.get<{ jobs: Job[]; last_download: string | null }>('/admin/book/jobs') })
  const q = useQuery({ queryKey: ['book', id], enabled: !!id, queryFn: () => api.get<Job>(`/admin/book/jobs/${id}`), refetchInterval: (x) => (x.state.data?.status === 'RUNNING' ? 1000 : false) })
  const job = q.data
  const rows = useMemo(() => [...(job?.rows ?? [])].sort((a, b) => rank(a) - rank(b)), [job?.rows]) // dòng cần xem lên trước
  const running = job?.status === 'RUNNING' && !job.stuck
  useEffect(() => { if (job?.status === 'DONE') qc.invalidateQueries({ queryKey: ['book', 'jobs'] }) }, [job?.status, qc])

  const act = async (name: string, f: () => Promise<unknown>) => {
    setBusy(name)
    try { await f() } catch (e: any) { message.error(e.message) } finally { setBusy('') }
  }
  const open = (n: number) => { setId(n); setTab(''); setForce([]) }
  const send = (f: File) => act('up', async () => {
    const b = new FormData(); b.append('file', f)
    const j = await api.post<Job>('/admin/book/jobs', b)
    qc.setQueryData(['book', j.id], j); open(j.id)
  })
  const run = () => act('run', async () => { await api.post(`/admin/book/jobs/${id}/run`, { force }); setForce([]); setTab(''); await q.refetch() })
  const get = () => act('down', async () => { await download('/admin/book', 'so-du-phong.xlsx'); list.refetch() })

  const n = (s: State) => rows.filter((r) => r.state === s).length
  const dups = [...new Set(rows.filter((r) => r.state === 'DUP' && !r.hard).map((r) => r.group))]
  const ready = new Set(rows.filter((r) => r.state === 'READY').map((r) => r.group)).size + force.length
  const old = list.data && (!list.data.last_download || dayjs().diff(list.data.last_download, 'hour') >= 24)
  const pick = (g: string, on: boolean) => setForce((v) => (on ? [...v, g] : v.filter((x) => x !== g)))

  return (
    <div>
      <PageHeader code="1010" title="Sổ Excel dự phòng" desc="Ghi tạm vào Excel khi web ngừng, web chạy lại thì nạp lên." />
      <div className="card" style={{ marginBottom: 16, padding: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <Button icon={<DownloadOutlined />} type={id ? 'default' : 'primary'} loading={busy === 'down'} onClick={get} data-testid="book-down">Tải sổ mới</Button>
          {can('1010', 'A') && <Upload accept=".xlsx" showUploadList={false} disabled={!!busy || running} beforeUpload={(f) => { send(f); return false }}>
            <Button icon={<UploadOutlined />} loading={busy === 'up'} disabled={running} data-testid="book-up">Chọn sổ để nạp</Button></Upload>}
          <span className="muted">{list.data?.last_download ? `Tải gần nhất ${at(list.data.last_download)}` : 'Chưa ai tải sổ'}</span>
        </div>
        {old && <Alert type="warning" showIcon style={{ marginTop: 12 }} message="Nên tải sổ mới mỗi ngày và cất trên máy ở quầy. Web đã ngừng thì không tải được nữa." />}
      </div>

      {job && <div className="card" style={{ marginBottom: 16 }} data-testid="book-job">
        <div style={{ padding: 16 }}>
          <div><b style={{ overflowWrap: 'anywhere' }}>{job.file}</b> <span className="muted">{job.desk ? `Quầy ${job.desk}` : 'Chưa ghi tên quầy'}</span></div>
          {running && <Progress percent={job.total ? Math.floor((job.done / job.total) * 100) : 0} format={() => `${job.done}/${job.total}`} />}
          {job.stuck && <Alert type="warning" showIcon style={{ marginTop: 12 }} message="Lượt nạp bị ngắt giữa chừng. Bấm Nạp tiếp, phần đã nạp không bị ghi lại." />}
          {job.status === 'DONE' && <Alert type={n('ERROR') + n('DUP') ? 'warning' : 'success'} showIcon style={{ marginTop: 12 }} data-testid="book-done"
            message={`Đã nạp ${n('DONE')} dòng.${n('ERROR') ? ` ${n('ERROR')} dòng lỗi, sửa trong sổ rồi nạp lại.` : ''}${n('DUP') ? ` ${n('DUP')} dòng nghi trùng, chưa nạp.` : ''}`} />}
          {!running && dups.length > 0 && can('1010', 'A') && <Alert type="warning" showIcon style={{ marginTop: 12 }}
            message={`${dups.length} chứng từ giống dữ liệu đã có. Máy sẽ không nạp, trừ khi bạn chọn vẫn nạp.`}
            action={<Button size="small" onClick={() => setForce(force.length === dups.length ? [] : dups)}>{force.length === dups.length ? 'Bỏ chọn' : 'Vẫn nạp tất cả'}</Button>} />}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 12, justifyContent: 'space-between' }}>
            <div style={{ maxWidth: '100%', overflowX: 'auto' }}><Segmented value={tab} onChange={(v) => setTab(v as State | '')} data-testid="book-tab"
              options={[{ value: '', label: `Tất cả ${rows.length}` }, ...(Object.keys(STATE) as State[]).filter((s) => n(s)).map((s) => ({ value: s, label: `${STATE[s][0]} ${n(s)}` }))]} /></div>
            {can('1010', 'A') && !running && (job.status !== 'DONE' || force.length > 0) && <Button type="primary" disabled={!ready && !job.stuck} loading={busy === 'run'} onClick={run} data-testid="book-run">{job.stuck ? 'Nạp tiếp' : `Nạp ${ready} chứng từ`}</Button>}
          </div>
        </div>
        <DataTable<Row> rowKey={(r) => `${r.sheet}${r.row}`} size="small" pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} dataSource={rows.filter((r) => !tab || r.state === tab)}
          columns={[
            { title: 'Dòng', width: 150, m: 'sub', render: (_, r) => `${SHEET[r.sheet]} ${r.row}` },
            { title: 'Ngày', width: 90, render: (_, r) => (r.date ? dayjs(r.date).format('DD/MM') : '') },
            { title: 'Số', width: 90, dataIndex: 'no' },
            { title: 'Nội dung', m: 'title', dataIndex: 'text' },
            { title: 'Kết quả', m: 'wide', render: (_, r) => <><Tag color={STATE[r.state][1]}>{STATE[r.state][0]}</Tag>{r.ref && r.state !== 'DUP' && <b>{r.ref} </b>}{r.msg}</> },
            { title: '', width: 120, m: 'action', render: (_, r) => r.state === 'DUP' && !r.hard && !running && can('1010', 'A') ? <Checkbox checked={force.includes(r.group)} onChange={(e) => pick(r.group, e.target.checked)}>Vẫn nạp</Checkbox> : null },
          ]} />
      </div>}

      {!!list.data?.jobs.length && <div className="card">
        <div style={{ padding: '14px 16px' }}><b>Các lần nạp</b></div>
        <DataTable<Job> rowKey="id" size="small" pagination={false} dataSource={list.data.jobs} columns={[
          { title: 'Lúc', width: 160, m: 'sub', render: (_, j) => at(j.created_at) },
          { title: 'File', m: 'title', dataIndex: 'file' },
          { title: 'Quầy', dataIndex: 'desk' },
          { title: 'Người nạp', dataIndex: 'user' },
          { title: 'Chứng từ', align: 'right', render: (_, j) => `${j.done}/${j.total}` },
          { title: '', width: 90, m: 'action', render: (_, j) => <Button size="small" onClick={() => open(j.id)}>Xem</Button> },
        ]} />
      </div>}
    </div>
  )
}
