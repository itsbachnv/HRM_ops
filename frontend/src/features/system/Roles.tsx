import { App, Button, Checkbox, Empty, Input, Modal, Popconfirm, Select, Space, Table, Tag } from 'antd'
import { PlusOutlined, SaveOutlined } from '@ant-design/icons'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type PermRow = { feature_code: string; module_code: string; module_name: string; name: string; screen_type: string; off: boolean; V: boolean; A: boolean; E: boolean; D: boolean; P: boolean; X: boolean; scope: string }
const OPS: [keyof PermRow, string][] = [['V', 'Xem'], ['A', 'Thêm'], ['E', 'Sửa'], ['D', 'Xóa'], ['P', 'Duyệt'], ['X', 'Xuất']]

/** 1002 Phân quyền: ma trận vai trò × tính năng × thao tác + phạm vi. */
export function RolesPage() {
  const { message } = App.useApp()
  const { can, refreshMe } = useAuth()
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<any[]>('/admin/roles') })
  const [rid, setRid] = useState<number | null>(null)
  const [rows, setRows] = useState<PermRow[]>([])
  const [dirty, setDirty] = useState(false)
  const [add, setAdd] = useState(false)
  const [nr, setNr] = useState({ code: '', name: '' })
  useEffect(() => { if (!rid && roles.data?.length) setRid(roles.data[0].id) }, [roles.data])
  const perms = useQuery({ queryKey: ['role-perms', rid], queryFn: () => api.get<PermRow[]>(`/admin/roles/${rid}/perms`), enabled: !!rid })
  useEffect(() => { if (perms.data) { setRows(perms.data); setDirty(false) } }, [perms.data])
  const save = useMutation({
    mutationFn: () => api.put(`/admin/roles/${rid}/perms`, rows),
    onSuccess: () => { message.success('Đã lưu phân quyền'); setDirty(false); perms.refetch(); refreshMe() },
    onError: (e: any) => message.error(e.message),
  })
  const create = useMutation({
    mutationFn: () => api.post('/admin/roles', nr),
    onSuccess: (r: any) => { setAdd(false); setNr({ code: '', name: '' }); roles.refetch().then(() => setRid(r.id)) },
    onError: (e: any) => message.error(e.message),
  })
  const del = useMutation({
    mutationFn: (id: number) => api.del(`/admin/roles/${id}`),
    onSuccess: () => { message.success('Đã xóa vai trò'); setRid(null); roles.refetch() },
    onError: (e: any) => message.error(e.message),
  })
  const upd = (code: string, patch: Partial<PermRow>) => {
    setRows((rs) => rs.map((r) => {
      if (r.feature_code !== code) return r
      const n = { ...r, ...patch }
      if (patch.V === false) Object.assign(n, { A: false, E: false, D: false, P: false, X: false })
      if (OPS.some(([k]) => k !== 'V' && (patch as any)[k])) n.V = true
      return n
    }))
    setDirty(true)
  }
  const role = roles.data?.find((r) => r.id === rid)
  const editable = can('1002', 'E') && role?.code !== 'ADMIN'
  const data = useMemo(() => rows, [rows])
  return (
    <div>
      <PageHeader code="1002" title="Phân quyền" desc="Quyền của người dùng = hợp các vai trò. Phạm vi: SELF = của mình, DEPT = phòng mình quản lý (gồm phòng con), ALL = tất cả." actions={<>
        {can('1002', 'A') && <Button icon={<PlusOutlined />} onClick={() => setAdd(true)}>Vai trò mới</Button>}
        {editable && <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()} data-testid="perm-save">Lưu</Button>}
      </>} />
      <Space wrap style={{ marginBottom: 12 }}>
        {(roles.data ?? []).map((r) => (
          <Button key={r.id} type={r.id === rid ? 'primary' : 'default'} onClick={() => { if (!dirty || confirm('Bỏ thay đổi chưa lưu?')) setRid(r.id) }}>
            {r.code} · {r.name} <Tag style={{ marginLeft: 6 }}>{r.user_count}</Tag>
          </Button>
        ))}
        {role && role.code !== 'ADMIN' && can('1002', 'D') && <Popconfirm title={`Xóa vai trò ${role.code}?`} onConfirm={() => del.mutate(role.id)}><Button danger type="text">Xóa vai trò</Button></Popconfirm>}
      </Space>
      {role?.code === 'ADMIN' && <div className="small muted" style={{ marginBottom: 8 }}>Vai trò ADMIN luôn có toàn quyền — không chỉnh ở đây.</div>}
      <div className="card">
        {!rid ? <Empty /> : (
          <Table rowKey="feature_code" size="small" loading={perms.isFetching} dataSource={data} pagination={false} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Mã', dataIndex: 'feature_code', width: 70, render: (v) => <b className="mono">{v}</b> },
              { title: 'Tính năng', render: (_, r) => <span>{r.name} <span className="small muted">· {r.module_name}</span>{r.off && <Tag style={{ marginLeft: 6 }}>phân hệ đang tắt</Tag>}</span> },
              ...OPS.map(([k, t]) => ({
                title: t, width: 64, align: 'center' as const,
                render: (_: any, r: PermRow) => <Checkbox disabled={!editable} checked={!!r[k]} onChange={(e) => upd(r.feature_code, { [k]: e.target.checked } as any)} data-testid={`perm-${r.feature_code}-${k}`} />,
              })),
              { title: 'Phạm vi', width: 120, render: (_, r) => <Select size="small" disabled={!editable || !r.V} value={r.scope} onChange={(v) => upd(r.feature_code, { scope: v })} style={{ width: 100 }} options={['SELF', 'DEPT', 'ALL'].map((x) => ({ value: x, label: x }))} /> },
            ]} />
        )}
      </div>
      <Modal open={add} title="Vai trò mới" onCancel={() => setAdd(false)} onOk={() => create.mutate()} okButtonProps={{ disabled: !nr.code || !nr.name }}>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input placeholder="Mã (VD: KHO)" value={nr.code} onChange={(e) => setNr({ ...nr, code: e.target.value.toUpperCase() })} />
          <Input placeholder="Tên vai trò" value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} />
        </Space>
      </Modal>
    </div>
  )
}
