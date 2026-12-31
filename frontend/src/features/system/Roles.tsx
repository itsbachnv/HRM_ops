import { Alert, App, Button, Checkbox, Empty, Input, Popconfirm, Segmented, Select, Space, Spin, Table, Tag } from 'antd'
import { Modal } from '../../components/Modal'
import { PlusOutlined, SaveOutlined, TeamOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { PageHeader } from '../../components/PageHeader'
import { Sheet } from '../../components/Sheet'
import { Dock, Keep } from '../../app/motion'
import { has } from '../kho/wms/text'
import { change, diff, merge, onlyAll, OPS, type Op, type Own, type PermRow } from './perm'

type Role = { id: number; code: string; name: string; user_count: number }
type Person = { id: number; username: string; name: string; dept: string; active: boolean; groups: string[]; admin: boolean; own: number }
const SCOPE = [['SELF', 'Của mình'], ['DEPT', 'Phòng'], ['ALL', 'Tất cả']].map(([value, label]) => ({ value, label }))
const scopes = (r: PermRow) => (onlyAll(r.feature_code) ? SCOPE.slice(2) : SCOPE)
const find = (kw: string, o: any) => has(kw, String(o?.label ?? ''))

/** 1002 Phân quyền: theo nhóm (vai trò), hoặc riêng từng người đè lên quyền của nhóm. */
export function RolesPage() {
  const { message, modal } = App.useApp()
  const { me, can, refreshMe } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const [tab, setTab] = useState<'role' | 'user'>('role')
  const [mod, setMod] = useState('')
  const [rid, setRid] = useState<number | null>(null)
  const [uid, setUid] = useState<number | null>(null)
  const [rows, setRows] = useState<PermRow[]>([])
  const [add, setAdd] = useState(false)
  const [who, setWho] = useState(false)
  const [only, setOnly] = useState(false)
  const [kw, setKw] = useState('')
  const [nr, setNr] = useState({ code: '', name: '' })
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api.get<Role[]>('/admin/roles') })
  const people = useQuery({ queryKey: ['perm-people'], queryFn: () => api.get<Person[]>('/admin/perm-people') })
  useEffect(() => { if (!rid && roles.data?.length) setRid(roles.data[0].id) }, [roles.data])

  const byUser = tab === 'user', id = byUser ? uid : rid
  const perms = useQuery({
    queryKey: ['perms', tab, id], enabled: !!id,
    queryFn: async () => {
      if (!byUser) { const g = await api.get<PermRow[]>(`/admin/roles/${id}/perms`); return { group: g, now: g } }
      const r = await api.get<{ group: PermRow[]; own: Own[] }>(`/admin/users/${id}/perms`), own = new Map(r.own.map((o) => [o.feature_code, o]))
      return { group: r.group, now: r.group.map((g) => merge(g, own.get(g.feature_code))) }
    },
  })
  useEffect(() => { setRows(perms.data?.now ?? []) }, [perms.data])
  const group = useMemo(() => new Map((perms.data?.group ?? []).map((g) => [g.feature_code, g])), [perms.data])
  const dirty = !!perms.data && rows.length > 0 && JSON.stringify(rows) !== JSON.stringify(perms.data.now)
  const reload = () => { perms.refetch(); qc.invalidateQueries({ queryKey: ['roles'] }); qc.invalidateQueries({ queryKey: ['perm-people'] }); refreshMe() }
  const save = useMutation({
    mutationFn: () => byUser ? api.put(`/admin/users/${id}/perms`, rows.map((r) => diff(group.get(r.feature_code)!, r)).filter(Boolean)) : api.put(`/admin/roles/${id}/perms`, rows),
    onSuccess: () => { message.success('Đã lưu phân quyền'); reload() },
    onError: (e: any) => { message.error(e.message) },
  })
  const create = useMutation({
    mutationFn: () => api.post('/admin/roles', nr),
    onSuccess: (r: any) => { setAdd(false); setNr({ code: '', name: '' }); roles.refetch().then(() => setRid(r.id)) },
    onError: (e: any) => { message.error(e.message) },
  })
  const del = useMutation({
    mutationFn: (x: number) => api.del(`/admin/roles/${x}`),
    onSuccess: () => { message.success('Đã xóa nhóm quyền'); setRid(null); roles.refetch() },
    onError: (e: any) => { message.error(e.message) },
  })
  const role = roles.data?.find((r) => r.id === rid), person = people.data?.find((x) => x.id === uid)
  const boss = !!me?.roles.includes('ADMIN')
  const lock = byUser ? (person?.admin ? 'Người này thuộc nhóm ADMIN nên luôn có toàn quyền.' : uid === me?.user_id ? 'Không tự sửa quyền riêng của mình được.' : '')
    : role?.code === 'ADMIN' ? 'Nhóm ADMIN luôn có toàn quyền, không chỉnh ở đây.' : role && !boss && me?.roles.includes(role.code) ? 'Bạn đang ở nhóm này nên không tự sửa được, nhờ quản trị hệ thống.' : ''
  const editable = can('1002', 'E') && !!id && !lock && !perms.isFetching
  const upd = (code: string, patch: Partial<PermRow>) => setRows((rs) => rs.map((r) => (r.feature_code === code ? change(r, patch) : r)))
  const back = (code: string) => setRows((rs) => rs.map((r) => (r.feature_code === code ? { ...group.get(code)! } : r)))
  const leave = (go: () => void) => { if (!dirty) go(); else modal.confirm({ title: 'Bỏ thay đổi chưa lưu?', okText: 'Bỏ thay đổi', cancelText: 'Ở lại', onOk: go }) }
  // Khác quyền nhóm: 'more' cấp thêm, 'less' chặn
  const mark = (r: PermRow, k: Op) => { const g = group.get(r.feature_code); return !byUser || !g || g[k] === r[k] ? '' : r[k] ? 'more' : 'less' }
  const own = (r: PermRow) => byUser && !!group.get(r.feature_code) && !!diff(group.get(r.feature_code)!, r)
  const count = byUser ? rows.filter(own).length : 0
  const mods = [...new Map(rows.map((r) => [r.module_code, r.module_name]))]
  const curMod = mods.some(([c]) => c === mod) ? mod : ''
  const shown = rows.filter((r) => (!curMod || r.module_code === curMod) && (!kw || has(kw, r.feature_code, r.name)) && (!only || !byUser || own(r)))
  const undo = (r: PermRow) => own(r) && editable && <Button size="small" type="link" onClick={() => back(r.feature_code)} data-testid={`perm-back-${r.feature_code}`}>Theo nhóm</Button>
  const foot = <><Button onClick={() => setRows(perms.data?.now ?? [])}>Bỏ thay đổi</Button><Button type="primary" icon={<SaveOutlined />} loading={save.isPending} onClick={() => save.mutate()} data-testid="perm-save">Lưu</Button></>
  return (
    <div>
      <PageHeader code="1002" title="Phân quyền" desc="Mỗi người có quyền của các nhóm mình thuộc về. Cần khác nhóm thì cấp thêm hoặc chặn ở tab Từng người." actions={<>
        {!byUser && can('1002', 'A') && <Button icon={<PlusOutlined />} onClick={() => setAdd(true)}>Nhóm mới</Button>}
        {editable && !mobile && <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()} data-testid="perm-save">Lưu</Button>}
      </>} />
      <Segmented block value={tab} onChange={(v) => leave(() => { setRows([]); setTab(v as 'role') })} style={{ marginBottom: 12, maxWidth: 420 }} options={[{ value: 'role', label: 'Theo nhóm' }, { value: 'user', label: 'Từng người' }]} data-testid="perm-tab" />
      {byUser ? <>
        <Select size="large" showSearch style={{ width: '100%', maxWidth: 420, marginBottom: 10 }} value={uid ?? undefined} onChange={(v) => leave(() => setUid(v))} placeholder="Chọn người cần phân quyền" filterOption={find} loading={people.isLoading} data-testid="perm-user"
          options={(people.data ?? []).map((x) => ({ value: x.id, label: [x.name || x.username, x.name && x.username, x.dept, !x.active && 'đã khóa', x.own > 0 && `${x.own} màn quyền riêng`].filter(Boolean).join(' · ') }))} />
        {person && <p className="small muted pq-in">Đang ở nhóm: {person.groups.length ? person.groups.map((g) => <Tag key={g}>{g}</Tag>) : 'chưa có nhóm nào'}</p>}
      </> : <Space wrap style={{ marginBottom: 12 }}>
        {mobile ? <Select size="large" style={{ width: 'calc(100vw - 24px)' }} value={rid ?? undefined} onChange={(v) => leave(() => setRid(v))} aria-label="Nhóm quyền" options={(roles.data ?? []).map((r) => ({ value: r.id, label: `${r.code} · ${r.name} (${r.user_count})` }))} />
          : (roles.data ?? []).map((r) => (
          <Button key={r.id} type={r.id === rid ? 'primary' : 'default'} onClick={() => leave(() => setRid(r.id))}>
            {r.code} · {r.name} <Tag style={{ marginLeft: 6 }}>{r.user_count}</Tag>
          </Button>
        ))}
        {role && <Button icon={<TeamOutlined />} onClick={() => setWho(true)} data-testid="perm-members">Thành viên</Button>}
        {role && role.code !== 'ADMIN' && can('1002', 'D') && <Popconfirm title={`Xóa nhóm ${role.name}?`} description={role.user_count ? `${role.user_count} người sẽ mất quyền của nhóm này.` : undefined} okText="Xóa" cancelText="Không" onConfirm={() => del.mutate(role.id)}><Button danger type="text">Xóa nhóm</Button></Popconfirm>}
      </Space>}
      {id && lock && <Alert type="info" showIcon message={lock} style={{ marginBottom: 10 }} />}
      {perms.error && <Alert type="error" showIcon message={(perms.error as any).message} style={{ marginBottom: 10 }} />}
      {id && <div className="pq-bar">
        <Select size={mobile ? 'large' : 'middle'} value={curMod} onChange={setMod} aria-label="Phân hệ" options={[{ value: '', label: 'Mọi phân hệ' }, ...mods.map(([c, n]) => ({ value: c, label: `${c} · ${n}` }))]} />
        <Input size={mobile ? 'large' : 'middle'} allowClear value={kw} onChange={(e) => setKw(e.target.value)} placeholder="Tìm màn theo mã, tên" data-testid="perm-find" />
        {byUser && !lock && <button type="button" className={'chip' + (only ? ' on' : '')} onClick={() => setOnly(!only)}>Chỉ quyền riêng ({count})</button>}
      </div>}
      {byUser && id && !lock && <p className="small muted pq-key"><i className="more" /> cấp thêm ngoài nhóm <i className="less" /> chặn dù nhóm có</p>}
      <div className="card">
        {!id ? <Empty description={byUser ? 'Chọn một người để xem và sửa quyền' : 'Chưa có nhóm quyền'} style={{ padding: 40 }} /> : mobile ? shown.map((r) => (
          <div key={r.feature_code} className="dt-card">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ flex: 1, minWidth: 0 }}><b className="mono">{r.feature_code}</b> <b>{r.name}</b>{r.off && <Tag style={{ marginLeft: 6 }}>đang tắt</Tag>}{undo(r)}</div>
              <Select disabled={!editable || !r.V} value={r.V ? r.scope : undefined} placeholder="–" onChange={(v) => upd(r.feature_code, { scope: v })} style={{ width: 118 }} aria-label="Phạm vi" options={scopes(r)} />
            </div>
            <div className="permg">
              {OPS.map(([k, t]) => <button key={k} type="button" aria-pressed={!!r[k]} disabled={!editable} className={`${r[k] ? 'on' : ''} ${mark(r, k)}`} data-testid={`perm-${r.feature_code}-${k}`}
                onClick={() => upd(r.feature_code, { [k]: !r[k] })}>{r[k] ? '✓ ' : mark(r, k) ? '✕ ' : ''}{t}</button>)}
            </div>
          </div>
        )) : (
          <Table rowKey="feature_code" size="small" loading={perms.isFetching} dataSource={shown} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: only ? 'Chưa có quyền riêng nào' : 'Không có màn nào khớp' }}
            columns={[
              { title: 'Mã', dataIndex: 'feature_code', width: 70, render: (v) => <b className="mono">{v}</b> },
              { title: 'Màn', render: (_, r) => <span>{r.name} <span className="small muted">· {r.module_name}</span>{r.off && <Tag style={{ marginLeft: 6 }}>phân hệ đang tắt</Tag>}{undo(r)}</span> },
              ...OPS.map(([k, t]) => ({
                title: t, width: 64, align: 'center' as const,
                render: (_: any, r: PermRow) => <span className={'pq-c ' + mark(r, k)} title={{ more: 'Cấp thêm ngoài nhóm', less: 'Chặn dù nhóm có', '': undefined }[mark(r, k)]}><Checkbox disabled={!editable} checked={!!r[k]} onChange={(e) => upd(r.feature_code, { [k]: e.target.checked })} aria-label={`${t} ${r.name}`} data-testid={`perm-${r.feature_code}-${k}`} /></span>,
              })),
              { title: 'Phạm vi', width: 130, render: (_, r) => <Select size="small" disabled={!editable || !r.V} value={r.V ? r.scope : undefined} placeholder="–" onChange={(v) => upd(r.feature_code, { scope: v })} style={{ width: 110 }} options={scopes(r)} aria-label={`Phạm vi ${r.name}`} data-testid={`perm-${r.feature_code}-scope`} /> },
            ]} />
        )}
      </div>
      {mobile && editable && dirty && <><div style={{ height: 76 }} /><Dock><div className="m-bar">{foot}</div></Dock></>}
      <Keep>{who && role && <Members role={role} people={people.data ?? []} edit={can('1002', 'E') && (boss || !me?.roles.includes(role.code))} onClose={() => setWho(false)} onSaved={() => { setWho(false); reload() }} />}</Keep>
      <Modal open={add} title="Nhóm quyền mới" okText="Tạo" cancelText="Đóng" onCancel={() => setAdd(false)} onOk={() => create.mutate()} okButtonProps={{ disabled: !nr.name.trim(), loading: create.isPending }}>
        <Space direction="vertical" style={{ width: '100%' }}>
          <Input placeholder="Tên nhóm, ví dụ: Pha chế" value={nr.name} onChange={(e) => setNr({ ...nr, name: e.target.value })} data-testid="perm-new-name" />
          <Input placeholder="Mã, bỏ trống để tự sinh" value={nr.code} onChange={(e) => setNr({ ...nr, code: e.target.value.toUpperCase() })} />
        </Space>
      </Modal>
    </div>
  )
}

/** Ai thuộc nhóm: từng người, hoặc cả phòng ban (gồm phòng con). */
function Members({ role, people, edit, onClose, onSaved }: { role: Role; people: Person[]; edit: boolean; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp()
  const q = useQuery({ queryKey: ['role-members', role.id], queryFn: () => api.get<{ users: number[]; depts: number[] }>(`/admin/roles/${role.id}/members`), staleTime: 0, gcTime: 0 })
  const depts = useQuery({ queryKey: ['dept-options'], queryFn: () => api.get<any[]>('/departments/options?feature=1002') })
  const [v, setV] = useState<{ users: number[]; depts: number[] } | null>(null)
  const now = v ?? q.data
  const save = useMutation({ mutationFn: () => api.put(`/admin/roles/${role.id}/members`, now), onSuccess: () => { message.success('Đã lưu thành viên'); onSaved() }, onError: (e: any) => { message.error(e.message) } })
  return <Sheet title={`Thành viên: ${role.name}`} onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button>{edit && <Button type="primary" disabled={!v} loading={save.isPending} onClick={() => save.mutate()} data-testid="perm-members-save">Lưu</Button>}</>}>
    {!now ? q.error ? <Alert type="error" message={(q.error as any).message} /> : <Spin /> : <>
      {role.code !== 'ADMIN' && <div className="tv-l">Cả phòng ban<Select mode="multiple" size="large" disabled={!edit} style={{ width: '100%', marginTop: 4 }} value={now.depts} onChange={(x) => setV({ ...now, depts: x })} filterOption={find} placeholder="Chưa gán phòng ban nào" data-testid="perm-depts"
        options={(depts.data ?? []).map((d) => ({ value: d.id ?? d.value, label: d.name ?? d.label }))} /><span className="small muted">Người vào phòng tự có quyền của nhóm, chuyển đi thì tự mất. Gồm cả phòng con.</span></div>}
      <div className="tv-l">Từng người<Select mode="multiple" size="large" disabled={!edit} style={{ width: '100%', marginTop: 4 }} value={now.users} onChange={(x) => setV({ ...now, users: x })} filterOption={find} placeholder="Chưa có ai" data-testid="perm-users"
        options={people.map((x) => ({ value: x.id, label: [x.name || x.username, x.name && x.username, x.dept].filter(Boolean).join(' · ') }))} /></div>
    </>}
  </Sheet>
}
