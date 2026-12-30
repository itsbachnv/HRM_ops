import { App, Button, Checkbox, Col, Input, InputNumber, Popconfirm, Row, Select, Space, Switch, Tag } from 'antd'
import { DataTable } from '../../components/DataTable'
import { PlusOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'
import { fdatetime } from '../../utils/format'
import { SideDrawer } from '../../components/Popup'
import { Keep } from '../../app/motion'

const CTRL = ['TEXT', 'TEXTAREA', 'NUMBER', 'DATE', 'DATETIME', 'SELECT', 'LOOKUP', 'MLOOKUP', 'CHECKBOX', 'FILE', 'PASSWORD']
const DTYPE = ['TEXT', 'INT', 'DECIMAL', 'DATE', 'DATETIME', 'BOOL']
const OPS = ['EQ', 'LIKE', 'RANGE', 'IN']

function guess(pgType: string): { data_type: string; ctrl_type: string } {
  const t = pgType.toLowerCase()
  if (/int|serial/.test(t)) return { data_type: 'INT', ctrl_type: 'NUMBER' }
  if (/numeric|decimal|double|real|float/.test(t)) return { data_type: 'DECIMAL', ctrl_type: 'NUMBER' }
  if (t === 'date') return { data_type: 'DATE', ctrl_type: 'DATE' }
  if (/timestamp/.test(t)) return { data_type: 'DATETIME', ctrl_type: 'DATETIME' }
  if (/bool/.test(t)) return { data_type: 'BOOL', ctrl_type: 'CHECKBOX' }
  return { data_type: 'TEXT', ctrl_type: 'TEXT' }
}

function Editor({ code, onClose }: { code: string | null; onClose: () => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['admin-search', code], queryFn: () => api.get<any>(`/admin/search/${code}`), enabled: !!code, gcTime: 0 })
  const [s, setS] = useState<any>(null)
  useEffect(() => {
    if (!code) setS({ code: '', feature_code: '', title: '', sql_text: 'SELECT ...', base_table: '', pk_field: 'id', default_order: '', page_size: 50, allow_add: true, allow_edit: true, allow_delete: true, soft_delete: false, seq: 1, fields: [] })
    else if (q.data) setS({ ...q.data, fields: q.data.fields ?? [] })
  }, [q.data, code])
  const save = useMutation({
    mutationFn: () => api.put(`/admin/search/${s.code}`, { ...s, base_table: s.base_table || null, default_order: s.default_order || null, scope_emp_field: s.scope_emp_field || null, scope_dept_field: s.scope_dept_field || null, fields: s.fields.map((f: any, i: number) => ({ ...f, seq: i + 1 })) }),
    onSuccess: () => { message.success('Đã lưu khai báo — màn Meta CRUD cập nhật ngay'); qc.invalidateQueries({ queryKey: ['admin-search'] }); qc.invalidateQueries({ queryKey: ['meta'] }); onClose() },
    onError: (e: any) => message.error(e.message),
  })
  const cols = useMutation({
    mutationFn: () => api.post<any[]>(`/admin/search/${s.code || 'NEW'}/columns`, { sql_text: s.sql_text }),
    onSuccess: (cs) => {
      const have = new Set(s.fields.map((f: any) => f.field_name))
      const add = cs.filter((c) => !have.has(c.name)).map((c) => ({
        field_name: c.name, label: c.name, ...guess(c.data_type), col_span: 12, list_show: true, list_sortable: true, filter_show: false, filter_op: 'EQ',
        form_show: c.name !== s.pk_field, form_required: false, form_readonly: false, db_column: s.base_table ? c.name : null, is_sensitive: false,
      }))
      setS({ ...s, fields: [...s.fields, ...add] })
      message.info(`Đã thêm ${add.length} trường từ SQL`)
    },
    onError: (e: any) => message.error(e.message),
  })
  if (!s) return null
  const up = (i: number, p: any) => setS({ ...s, fields: s.fields.map((f: any, j: number) => (j === i ? { ...f, ...p } : f)) })
  const editable = can('1004', 'E') || can('1004', 'A')
  return (
    <SideDrawer width="min(1400px, 100vw)" onClose={onClose} title={code ? `Khai báo SEARCH ${code}` : 'SEARCH mới'} destroyOnClose
      footer={editable && <Space style={{ float: 'right' }}><Button onClick={onClose}>Hủy</Button><Button type="primary" loading={save.isPending} onClick={() => save.mutate()} data-testid="search-save">Lưu</Button></Space>}>
      <Row gutter={[12, 10]}>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Mã SEARCH</div><Input value={s.code} disabled={!!code} onChange={(e) => setS({ ...s, code: e.target.value.toUpperCase() })} /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Mã tính năng</div><Input value={s.feature_code} onChange={(e) => setS({ ...s, feature_code: e.target.value })} /></Col>
        <Col xs={24} md={16} xl={8}><div className="small muted">Tiêu đề</div><Input value={s.title} onChange={(e) => setS({ ...s, title: e.target.value })} /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Bảng gốc (ghi)</div><Input value={s.base_table ?? ''} onChange={(e) => setS({ ...s, base_table: e.target.value })} placeholder="trống = chỉ đọc" /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Cột khóa</div><Input value={s.pk_field} onChange={(e) => setS({ ...s, pk_field: e.target.value })} /></Col>
      </Row>
      <div className="small muted" style={{ marginTop: 10 }}>SQL (chỉ SELECT, chạy bằng tài khoản chỉ đọc, giới hạn 5 giây)</div>
      <Input.TextArea className="mono" rows={6} value={s.sql_text} onChange={(e) => setS({ ...s, sql_text: e.target.value })} data-testid="search-sql" />
      <Row gutter={[12, 10]} style={{ marginTop: 10 }}>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Sắp xếp mặc định</div><Input value={s.default_order ?? ''} onChange={(e) => setS({ ...s, default_order: e.target.value })} placeholder="-id" /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Số dòng/trang</div><InputNumber style={{ width: '100%' }} value={s.page_size} onChange={(v) => setS({ ...s, page_size: v })} /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Cột NV (phạm vi)</div><Input value={s.scope_emp_field ?? ''} onChange={(e) => setS({ ...s, scope_emp_field: e.target.value })} /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Cột phòng (phạm vi)</div><Input value={s.scope_dept_field ?? ''} onChange={(e) => setS({ ...s, scope_dept_field: e.target.value })} /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Mobile: tiêu đề</div><Input value={s.m_title_field ?? ''} onChange={(e) => setS({ ...s, m_title_field: e.target.value })} /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Mobile: dòng phụ</div><Input value={s.m_sub_fields ?? ''} onChange={(e) => setS({ ...s, m_sub_fields: e.target.value })} placeholder="a,b" /></Col>
        <Col xs={24} sm={12} md={8} xl={4}><div className="small muted">Mobile: góc phải</div><Input value={s.m_right_field ?? ''} onChange={(e) => setS({ ...s, m_right_field: e.target.value })} /></Col>
      </Row>
      <Space style={{ margin: '12px 0' }} wrap>
        {(['allow_add', 'allow_edit', 'allow_delete', 'soft_delete'] as const).map((k) => (
          <Checkbox key={k} checked={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.checked })}>{{ allow_add: 'Cho thêm', allow_edit: 'Cho sửa', allow_delete: 'Cho xóa', soft_delete: 'Xóa mềm' }[k]}</Checkbox>
        ))}
        <Button icon={<ThunderboltOutlined />} onClick={() => cols.mutate()} loading={cols.isPending}>Lấy cột từ SQL</Button>
        <Button icon={<PlusOutlined />} onClick={() => setS({ ...s, fields: [...s.fields, { field_name: '', label: '', data_type: 'TEXT', ctrl_type: 'TEXT', col_span: 12, list_show: true, filter_op: 'EQ', form_show: true }] })}>Thêm trường</Button>
      </Space>
      <DataTable rowKey={(_, i) => String(i)} size="small" pagination={false} dataSource={s.fields} scroll={{ x: 'max-content' }}
        columns={[
          { m: 'title', mRender: (_, f, i) => `${i + 1}. ${f.label || f.field_name || 'Trường mới'}`, title: '#', width: 40, render: (_, __, i) => i + 1 },
          { title: 'Trường', render: (_, f, i) => <Input size="small" value={f.field_name} onChange={(e) => up(i, { field_name: e.target.value })} style={{ width: 130 }} /> },
          { title: 'Nhãn', render: (_, f, i) => <Input size="small" value={f.label} onChange={(e) => up(i, { label: e.target.value })} style={{ width: 150 }} /> },
          { title: 'Kiểu DL', render: (_, f, i) => <Select size="small" value={f.data_type} onChange={(v) => up(i, { data_type: v })} options={DTYPE.map((x) => ({ value: x, label: x }))} style={{ width: 100 }} /> },
          { title: 'Điều khiển', render: (_, f, i) => <Select size="small" value={f.ctrl_type} onChange={(v) => up(i, { ctrl_type: v })} options={CTRL.map((x) => ({ value: x, label: x }))} style={{ width: 110 }} /> },
          { title: 'Lưới', render: (_, f, i) => <Switch size="small" checked={f.list_show} onChange={(v) => up(i, { list_show: v })} /> },
          { m: 'wide', title: 'Lọc', render: (_, f, i) => <Space size={2}><Switch size="small" checked={f.filter_show} onChange={(v) => up(i, { filter_show: v })} /><Select size="small" value={f.filter_op} onChange={(v) => up(i, { filter_op: v })} options={OPS.map((x) => ({ value: x, label: x }))} style={{ width: 80 }} /></Space> },
          { title: 'Form', render: (_, f, i) => <Switch size="small" checked={f.form_show} onChange={(v) => up(i, { form_show: v })} /> },
          { title: 'Bắt buộc', render: (_, f, i) => <Switch size="small" checked={f.form_required} onChange={(v) => up(i, { form_required: v })} /> },
          { title: 'Chỉ đọc', render: (_, f, i) => <Switch size="small" checked={f.form_readonly} onChange={(v) => up(i, { form_readonly: v })} /> },
          { title: 'Cột DB', render: (_, f, i) => <Input size="small" value={f.db_column ?? ''} onChange={(e) => up(i, { db_column: e.target.value || null })} style={{ width: 120 }} /> },
          { title: 'Nhóm', render: (_, f, i) => <Input size="small" value={f.group_name ?? ''} onChange={(e) => up(i, { group_name: e.target.value || null })} style={{ width: 110 }} /> },
          { title: 'Rộng/24', render: (_, f, i) => <InputNumber size="small" min={6} max={24} value={f.col_span} onChange={(v) => up(i, { col_span: v })} style={{ width: 72 }} /> },
          { title: 'Mặc định', render: (_, f, i) => <Input size="small" value={f.default_value ?? ''} onChange={(e) => up(i, { default_value: e.target.value || null })} style={{ width: 100 }} placeholder="@TODAY" /> },
          { m: 'wide', title: 'Lookup (SEARCH/giá trị/hiển thị)', render: (_, f, i) => f.ctrl_type.includes('LOOKUP') && <Space size={2}>
            <Input size="small" value={f.lookup_search ?? ''} onChange={(e) => up(i, { lookup_search: e.target.value || null })} style={{ width: 70 }} />
            <Input size="small" value={f.lookup_value ?? ''} onChange={(e) => up(i, { lookup_value: e.target.value || null })} style={{ width: 70 }} />
            <Input size="small" value={f.lookup_text ?? ''} onChange={(e) => up(i, { lookup_text: e.target.value || null })} style={{ width: 90 }} /></Space> },
          { m: 'wide', title: 'Lựa chọn (JSON)', render: (_, f, i) => f.ctrl_type === 'SELECT' && <Input size="small" className="mono" defaultValue={f.options_json ? JSON.stringify(f.options_json) : ''} onBlur={(e) => { try { up(i, { options_json: e.target.value ? JSON.parse(e.target.value) : null }) } catch { message.error('JSON lựa chọn không hợp lệ') } }} style={{ width: 200 }} placeholder='[{"v":"A","t":"Nhãn"}]' /> },
          { m: 'wide', title: 'Regex', render: (_, f, i) => <Input size="small" className="mono" value={f.validate_regex ?? ''} onChange={(e) => up(i, { validate_regex: e.target.value || null })} style={{ width: 110 }} /> },
          { title: 'Gợi ý', render: (_, f, i) => <Select size="small" value={f.suggest === true ? 'Y' : f.suggest === false ? 'N' : 'AUTO'} style={{ width: 96 }}
            onChange={(v) => up(i, { suggest: v === 'Y' ? true : v === 'N' ? false : null })}
            options={[{ value: 'AUTO', label: 'Tự động' }, { value: 'Y', label: 'Có' }, { value: 'N', label: 'Không' }]} /> },
          { title: 'Nhạy cảm', render: (_, f, i) => <Switch size="small" checked={f.is_sensitive} onChange={(v) => up(i, { is_sensitive: v })} /> },
          { title: '', render: (_, __, i) => <Space size={0}>
            <Button size="small" type="text" disabled={i === 0} onClick={() => { const fs = [...s.fields]; [fs[i - 1], fs[i]] = [fs[i], fs[i - 1]]; setS({ ...s, fields: fs }) }}>↑</Button>
            <Button size="small" type="text" danger onClick={() => setS({ ...s, fields: s.fields.filter((_: any, j: number) => j !== i) })}>×</Button></Space> },
        ]} />
    </SideDrawer>
  )
}

/** 1004 Khai báo Meta CRUD (SEARCH) */
export function SearchAdminPage() {
  const { message } = App.useApp()
  const { can } = useAuth()
  const q = useQuery({ queryKey: ['admin-search'], queryFn: () => api.get<any[]>('/admin/search') })
  const [open, setOpen] = useState<{ code: string | null } | null>(null)
  const del = useMutation({ mutationFn: (c: string) => api.del(`/admin/search/${c}`), onSuccess: () => { message.success('Đã xóa'); q.refetch() }, onError: (e: any) => message.error(e.message) })
  return (
    <div>
      <PageHeader code="1004" title="Khai báo màn hình (SEARCH)" desc="Mỗi SEARCH = 1 câu SQL + danh sách trường → màn danh mục dùng chung. Sửa xong có hiệu lực ngay, không cần build lại." actions={
        can('1004', 'A') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen({ code: null })}>SEARCH mới</Button>
      } />
      <div className="card">
        <DataTable rowKey="code" size="middle" dataSource={q.data ?? []} loading={q.isFetching} pagination={false} onRow={(r) => ({ onClick: () => setOpen({ code: r.code }), style: { cursor: 'pointer' } })} columns={[
          { m: 'sub', title: 'SEARCH', dataIndex: 'code', render: (v) => <b className="mono">{v}</b> },
          { m: 'tag', title: 'Tính năng', dataIndex: 'feature_code', render: (v) => <Tag>{v}</Tag> },
          { m: 'title', title: 'Tiêu đề', dataIndex: 'title' },
          { title: 'Bảng gốc', dataIndex: 'base_table', render: (v) => v ?? <span className="muted">chỉ đọc</span> },
          { m: undefined, title: 'Số trường', dataIndex: 'field_count', align: 'right' },
          { m: undefined, title: 'Cập nhật', dataIndex: 'updated_at', render: fdatetime },
          { title: '', render: (_, r) => can('1004', 'D') && <Popconfirm title={`Xóa SEARCH ${r.code}?`} onConfirm={(e) => { e?.stopPropagation(); del.mutate(r.code) }}><Button size="small" danger type="text" onClick={(e) => e.stopPropagation()}>Xóa</Button></Popconfirm> },
        ]} />
      </div>
      <Keep>{open && <Editor code={open.code} onClose={() => { setOpen(null); q.refetch() }} />}</Keep>
    </div>
  )
}
