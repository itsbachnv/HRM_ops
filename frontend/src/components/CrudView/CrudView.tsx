import { App, Button, Col, Empty, Form, Input, Popconfirm, Row, Space, Spin, Table, Tabs, Tag, Upload } from 'antd'
import { Modal } from '../Modal'
import { DeleteOutlined, DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons'
import { Popup, SideDrawer } from '../Popup'
import { SheetHead } from '../Sheet'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { api, download } from '../../api/client'
import { useMobile } from '../../app/useMobile'
import { PageHeader } from '../PageHeader'
import { buildQuery, FieldInput, FilterInput, renderValue, textValue, type Meta, type MetaField } from './fields'
import { Dock, Keep, Swap } from '../../app/motion'

type ListRes = { rows: any[]; total: number; page: number; size: number }

/** Màn Meta CRUD dùng chung: đọc khai báo SEARCH/SEARCHFLD và tự dựng lọc, lưới, form. */
export type CrudExt = {
  /** Nút thêm cạnh các nút chuẩn */
  extraActions?: React.ReactNode
  /** Phản hồi của API khi thêm mới / import xong (hook backend có thể trả thêm dữ liệu) */
  onCreated?: (res: any) => void
}

export function CrudView({ code, embedded, readOnly, extraActions, onCreated }: { code: string; embedded?: boolean; readOnly?: boolean } & CrudExt) {
  const mobile = useMobile()
  const { message } = App.useApp()
  const qc = useQueryClient()
  const metaQ = useQuery({ queryKey: ['meta', code], queryFn: () => api.get<Meta>(`/meta/${code}`) })
  const meta = metaQ.data
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [applied, setApplied] = useState<Record<string, string>>({})
  const [kw, setKw] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(50)
  const [sort, setSort] = useState('')
  const [editing, setEditing] = useState<{ id: string | null } | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  useEffect(() => { if (meta) setSize(meta.page_size) }, [meta])
  const query = buildQuery(applied, { page, size, sort, q: kw })
  const listQ = useQuery({
    queryKey: ['crud', code, query],
    queryFn: () => api.get<ListRes>(`/crud/${code}${query}`),
    enabled: !!meta,
    placeholderData: (p) => p,
  })
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/crud/${code}/${id}`),
    onSuccess: () => { message.success('Đã xóa'); qc.invalidateQueries({ queryKey: ['crud', code] }) },
    onError: (e: any) => message.error(e.message),
  })

  const fieldMap = useMemo(() => Object.fromEntries((meta?.fields ?? []).map((f) => [f.field_name, f])), [meta])
  if (metaQ.isLoading) return <Spin />
  if (metaQ.error) return <Empty description={(metaQ.error as any).message} />
  if (!meta) return null
  const canAdd = meta.allow_add && !readOnly
  const canEdit = meta.allow_edit && !readOnly
  const pk = meta.pk_field
  const filterFields = meta.fields.filter((f) => f.filter_show)
  const listFields = meta.fields.filter((f) => f.list_show && f.ctrl_type !== 'PASSWORD')

  const apply = () => { setApplied(filters); setPage(1) }
  const exportX = () => download(`/crud/${code}/export${buildQuery(applied, { sort, q: kw })}`).catch((e) => message.error(e.message))

  const actions = (
    <>
      {extraActions}
      {meta.allow_export && <Button icon={<DownloadOutlined />} onClick={exportX}>Xuất Excel</Button>}
      {meta.allow_import && !readOnly && <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>Import</Button>}
      {canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ id: null })} data-testid="crud-add">Thêm</Button>}
    </>
  )

  const form = <Keep>{editing && (
    <CrudForm meta={meta} id={editing.id} readOnly={!canEdit && editing.id !== null} onClose={() => setEditing(null)}
      onSaved={(res) => { if (editing.id === null) onCreated?.(res); setEditing(null); qc.invalidateQueries({ queryKey: ['crud', code] }); qc.invalidateQueries({ queryKey: ['lookup'] }) }} />
  )}</Keep>

  if (mobile) {
    const titleF = meta.m_title_field ?? listFields[0]?.field_name
    const subs = (meta.m_sub_fields ?? '').split(',').filter(Boolean)
    const right = meta.m_right_field
    const chipField = filterFields.find((f) => f.ctrl_type === 'SELECT' && (f.options_json?.length ?? 0) <= 6)
    return (
      <div>
        <Input size="large" prefix={<SearchOutlined />} allowClear placeholder="Tìm…" value={kw} onChange={(e) => { setKw(e.target.value); setPage(1) }} style={{ marginBottom: 8, borderRadius: 12 }} />
        {chipField && (
          <div className="chips">
            <button className={'chip' + (!applied[chipField.field_name] ? ' on' : '')} onClick={() => { setApplied({ ...applied, [chipField.field_name]: '' }); setPage(1) }}>Tất cả</button>
            {chipField.options_json!.map((o) => (
              <button key={o.v} className={'chip' + (applied[chipField.field_name] === o.v ? ' on' : '')}
                onClick={() => { setApplied({ ...applied, [chipField.field_name]: o.v }); setPage(1) }}>{o.t}</button>
            ))}
          </div>
        )}
        {extraActions && <div style={{ marginBottom: 8 }}>{extraActions}</div>}
        <div className="small muted" style={{ margin: '0 4px 6px' }}>{listQ.data?.total ?? 0} bản ghi</div>
        <Swap k={JSON.stringify(applied)} i={chipField && 1 + chipField.options_json!.findIndex((o) => o.v === applied[chipField.field_name])} busy={listQ.isPlaceholderData}><div className="m-card">
          {(listQ.data?.rows ?? []).map((r) => (
            <button key={r[pk]} className="m-row" onClick={() => setEditing({ id: String(r[pk]) })}>
              <div className="av">{String(textValue(fieldMap[titleF], r[titleF]) || '?').trim().split(' ').pop()?.slice(0, 2).toUpperCase()}</div>
              <div className="mid">
                <div className="tt">{textValue(fieldMap[titleF], r[titleF])}</div>
                <div className="st">{subs.map((s) => textValue(fieldMap[s], r[s])).filter(Boolean).join(' · ')}</div>
              </div>
              {right && <div className="rt">{renderValue(fieldMap[right], r[right])}</div>}
            </button>
          ))}
          {listQ.data && listQ.data.rows.length === 0 && <Empty style={{ padding: 24 }} description="Không có dữ liệu" />}
        </div></Swap>
        {listQ.data && listQ.data.total > page * size && (
          <Button block onClick={() => { setSize(size + meta.page_size) }}>Xem thêm</Button>
        )}
        {canAdd && <Dock><button className="m-fab" aria-label="Thêm" onClick={() => setEditing({ id: null })}><PlusOutlined /></button></Dock>}
        {form}
        <ImportModal code={code} open={importOpen} onClose={() => setImportOpen(false)} onDone={onCreated} />
      </div>
    )
  }

  return (
    <div>
      {!embedded && <PageHeader code={meta.feature_code} title={meta.title} desc={<span className="meta-badge">Meta CRUD · SEARCH {meta.code}</span>} actions={actions} />}
      {embedded && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 12 }}>{actions}</div>}
      <div className="card">
        {filterFields.length > 0 && (
          <div className="filters">
            {filterFields.map((f) => (
              <div className="fi" key={f.field_name}>
                {f.label}
                <FilterInput code={code} f={f} value={filters[f.field_name]} onChange={(v) => setFilters({ ...filters, [f.field_name]: v })} />
              </div>
            ))}
            <Space>
              <Button type="primary" icon={<SearchOutlined />} onClick={apply} data-testid="crud-filter">Lọc</Button>
              <Button icon={<ReloadOutlined />} onClick={() => { setFilters({}); setApplied({}); setPage(1) }}>Xóa lọc</Button>
            </Space>
          </div>
        )}
        <Table
          rowKey={pk}
          size="middle"
          loading={listQ.isFetching}
          dataSource={listQ.data?.rows ?? []}
          scroll={{ x: 'max-content' }}
          onRow={(r) => ({ onClick: () => setEditing({ id: String(r[pk]) }), style: { cursor: 'pointer' } })}
          onChange={(p, _f, s: any) => {
            setPage(p.current ?? 1)
            setSize(p.pageSize ?? size)
            setSort(s?.order ? (s.order === 'descend' ? '-' : '') + s.field : '')
          }}
          pagination={{ current: page, pageSize: size, total: listQ.data?.total ?? 0, showSizeChanger: true, showTotal: (t) => `${t} bản ghi` }}
          columns={[
            ...listFields.map((f: MetaField) => ({
              title: f.label,
              dataIndex: f.field_name,
              width: f.list_width ?? undefined,
              sorter: f.list_sortable,
              align: (f.data_type === 'DECIMAL' || f.data_type === 'INT') && f.ctrl_type !== 'LOOKUP' ? ('right' as const) : undefined,
              render: (v: any) => renderValue(f, v),
            })),
            ...(meta.allow_delete && !readOnly
              ? [{
                  title: '',
                  width: 56,
                  render: (_: any, r: any) => (
                    <Popconfirm title="Xóa bản ghi này?" onConfirm={(e) => { e?.stopPropagation(); del.mutate(String(r[pk])) }} onCancel={(e) => e?.stopPropagation()}>
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={(e) => e.stopPropagation()} aria-label="Xóa" />
                    </Popconfirm>
                  ),
                }]
              : []),
          ]}
        />
      </div>
      {form}
      <ImportModal code={code} open={importOpen} onClose={() => setImportOpen(false)} onDone={onCreated} />
    </div>
  )
}

function toFormValue(f: MetaField, v: any) {
  if (f.ctrl_type === 'LOOKUP' && v !== null && v !== undefined) return String(v)
  if (f.ctrl_type === 'MLOOKUP') return v ? String(v).split(',').filter(Boolean) : []
  return v
}

export function CrudForm({ meta, id, onClose, onSaved, readOnly }: { meta: Meta; id: string | null; onClose: () => void; onSaved: (res: any) => void; readOnly?: boolean }) {
  const mobile = useMobile()
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const isNew = id === null
  const recQ = useQuery({ queryKey: ['crud-rec', meta.code, id], queryFn: () => api.get(`/crud/${meta.code}/${id}`), enabled: !isNew, gcTime: 0 })
  const formFields = meta.fields.filter((f) => f.form_show)
  useEffect(() => {
    if (isNew) {
      const init: Record<string, any> = {}
      formFields.forEach((f) => {
        if (f.default_value && !f.default_value.startsWith('@')) {
          init[f.field_name] = f.data_type === 'BOOL' ? f.default_value === 'true' : f.data_type === 'INT' || f.data_type === 'DECIMAL' ? Number(f.default_value) : f.default_value
        }
      })
      form.setFieldsValue(init)
    } else if (recQ.data) {
      const v: Record<string, any> = {}
      formFields.forEach((f) => (v[f.field_name] = toFormValue(f, recQ.data[f.field_name])))
      form.setFieldsValue(v)
    }
  }, [recQ.data, isNew])
  const save = useMutation({
    mutationFn: (vals: any) => (isNew ? api.post(`/crud/${meta.code}`, vals) : api.put(`/crud/${meta.code}/${id}`, vals)),
    onSuccess: (res: any) => { message.success(isNew ? 'Đã thêm' : 'Đã lưu'); onSaved(res) },
    onError: (e: any) => message.error(e.message),
  })
  const groups: { name: string; fields: MetaField[] }[] = []
  formFields.forEach((f) => {
    const g = f.group_name ?? ''
    let grp = groups.find((x) => x.name === g)
    if (!grp) groups.push((grp = { name: g, fields: [] }))
    grp.fields.push(f)
  })
  const body = recQ.isLoading ? <Spin /> : (
    <Form form={form} layout="vertical" disabled={readOnly} onFinish={(v) => save.mutate(v)} requiredMark="optional" data-testid="crud-form">
      {groups.map((g) => (
        <div key={g.name}>
          {g.name && <div className="sg" style={{ fontWeight: 600, margin: '8px 0 10px', paddingBottom: 6, borderBottom: '1px solid var(--line)' }}>{g.name}</div>}
          <Row gutter={14}>
            {g.fields.map((f) => {
              const ro = f.form_readonly || !f.db_column && f.ctrl_type !== 'PASSWORD' && f.ctrl_type !== 'MLOOKUP' || (!isNew && f.field_name === meta.pk_field)
              const rules: any[] = []
              if (f.form_required && !ro) rules.push({ required: true, message: `Nhập ${f.label}` })
              if (f.validate_regex && !ro) rules.push({ pattern: new RegExp(f.validate_regex), message: `${f.label} không đúng định dạng` })
              return (
                <Col key={f.field_name} xs={24} sm={mobile ? 24 : Math.max(6, Math.min(24, f.col_span || 12))}>
                  <Form.Item name={f.field_name} label={<span>{f.label}{f.is_sensitive && <Tag color="gold" style={{ marginLeft: 6 }}>nhạy cảm</Tag>}</span>} rules={rules}
                    valuePropName={f.ctrl_type === 'CHECKBOX' ? 'checked' : 'value'}>
                    {f.ctrl_type === 'CHECKBOX' ? <SwitchBridge f={f} code={meta.code} disabled={ro} /> : <FieldInput code={meta.code} f={f} disabled={ro} placeholder={isNew && f.default_value?.startsWith('@CODE:') ? 'Bỏ trống để tự sinh' : undefined} />}
                  </Form.Item>
                </Col>
              )
            })}
          </Row>
        </div>
      ))}
    </Form>
  )
  const title = `${isNew ? 'Thêm' : readOnly ? 'Xem' : 'Sửa'} · ${meta.title}`
  const footer = !readOnly && (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
      <Button onClick={onClose} style={mobile ? { flex: 1, height: 48 } : undefined}>Hủy</Button>
      <Button type="primary" loading={save.isPending} onClick={() => form.submit()} style={mobile ? { flex: 1, height: 48 } : undefined} data-testid="crud-save">Lưu</Button>
    </div>
  )
  if (mobile) {
    return (
      <Popup onMaskClick={onClose} className="m-sheet" bodyStyle={{ height: '94vh', display: 'flex', flexDirection: 'column' }}>
        <SheetHead title={title} onClose={onClose} />
        <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>{body}</div>
        <div style={{ padding: '10px 16px calc(10px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--line)' }}>{footer || <Button block onClick={onClose}>Đóng</Button>}</div>
      </Popup>
    )
  }
  return <SideDrawer width={620} title={title} onClose={onClose} footer={footer} destroyOnClose>{body}</SideDrawer>
}

function SwitchBridge({ code, f, checked, onChange, disabled }: any) {
  return <FieldInput code={code} f={f} value={checked} onChange={onChange} disabled={disabled} />
}

function ImportModal({ code, open, onClose, onDone }: { code: string; open: boolean; onClose: () => void; onDone?: (res: any) => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [res, setRes] = useState<{ valid_rows: number; errors: { row: number; message: string }[]; committed: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!open) { setFile(null); setRes(null) } }, [open])
  const run = async (commit: boolean) => {
    if (!file) return
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api.post(`/crud/${code}/import?commit=${commit}`, fd)
      setRes(r)
      if (r.committed) {
        message.success(`Đã nhập ${r.valid_rows} dòng`)
        qc.invalidateQueries({ queryKey: ['crud', code] })
        onDone?.(r)
        onClose()
      }
    } catch (e: any) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={open} onCancel={onClose} title="Import Excel" footer={[
      <Button key="t" icon={<DownloadOutlined />} onClick={() => download(`/crud/${code}/template`)}>Tải file mẫu</Button>,
      <Button key="c" onClick={() => run(false)} disabled={!file} loading={busy}>Kiểm tra</Button>,
      <Button key="o" type="primary" onClick={() => run(true)} disabled={!file || !res || res.errors.length > 0 || res.valid_rows === 0} loading={busy}>Ghi dữ liệu</Button>,
    ]}>
      <p className="muted">Bước 1: tải file mẫu, điền dữ liệu. Bước 2: chọn file → <b>Kiểm tra</b> (báo lỗi theo dòng, chưa ghi). Bước 3: không còn lỗi → <b>Ghi dữ liệu</b>.</p>
      <Upload beforeUpload={(f) => { setFile(f); setRes(null); return false }} maxCount={1} accept=".xlsx" onRemove={() => setFile(null)}>
        <Button icon={<UploadOutlined />}>Chọn file .xlsx</Button>
      </Upload>
      {res && (
        <div style={{ marginTop: 12 }}>
          <div>Dòng hợp lệ: <b>{res.valid_rows}</b> · Lỗi: <b style={{ color: res.errors.length ? 'var(--bad)' : undefined }}>{res.errors.length}</b></div>
          {res.errors.length > 0 && (
            <Table size="small" rowKey="row" pagination={false} style={{ marginTop: 8 }} dataSource={res.errors}
              columns={[{ title: 'Dòng', dataIndex: 'row', width: 70 }, { title: 'Lỗi', dataIndex: 'message' }]} />
          )}
        </div>
      )}
    </Modal>
  )
}

/** Trang cho tính năng Meta CRUD: nếu tính năng có nhiều SEARCH thì hiện dạng tab. */
export function CrudPage({ feature, title }: { feature: string; title: string }) {
  const q = useQuery({ queryKey: ['meta-feature', feature], queryFn: () => api.get<{ code: string; title: string }[]>(`/meta/feature/${feature}`) })
  if (q.isLoading) return <Spin />
  const list = q.data ?? []
  if (list.length === 0) return <Empty description="Chưa có khai báo SEARCH cho tính năng này (khai ở 1004)" />
  if (list.length === 1) return <CrudView code={list[0].code} />
  return (
    <div>
      <PageHeader code={feature} title={title} desc={<span className="meta-badge">Meta CRUD · {list.length} SEARCH</span>} />
      <Tabs items={list.map((s) => ({ key: s.code, label: s.title, children: <CrudView code={s.code} embedded /> }))} />
    </div>
  )
}
