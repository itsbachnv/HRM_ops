import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { App, Button, Checkbox, Input, Select, Spin, Switch, Tag } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'
import { Sheet } from '../../components/Sheet'
import type { Person } from './types'
import { Avatar, TEAM_ICONS, TeamIcon } from './ui'
import { Keep } from '../../app/motion'

type Team = { id: number; name: string; icon: string; everyone: boolean; auto_role_id: number | null; auto_dept_id: number | null; accept_ask: boolean; lead_only: boolean; members: number; is_lead: boolean }
type Data = { teams: Team[]; roles: { id: number; name: string }[]; depts: { id: number; name: string }[] }
const useTeams = () => useQuery({ queryKey: ['chat', 'teams'], queryFn: () => api.get<Data>('/chat/teams') })
const BLANK: Team = { id: 0, name: '', icon: 'users', everyone: false, auto_role_id: null, auto_dept_id: null, accept_ask: true, lead_only: false, members: 0, is_lead: false }

/** 2102: danh sách đội. Chỉ là cài đặt, không mở được nội dung chat của đội. */
export function TeamsPage() {
  const { can } = useAuth()
  const q = useTeams()
  const [edit, setEdit] = useState<number | null>(null)
  const d = q.data
  const from = (t: Team) => t.everyone ? 'Mọi tài khoản' : [d!.roles.find((r) => r.id === t.auto_role_id)?.name, d!.depts.find((x) => x.id === t.auto_dept_id)?.name].filter(Boolean).join(' + ') || 'Thêm tay'
  return (
    <div>
      <PageHeader code="2102" title="Đội trong tin nhắn" desc="Đội nào có hộp thư chung, ai là thành viên. Quản trị không đọc được tin của đội mình không thuộc về." actions={can('2102', 'A') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit(0)} data-testid="team-add">Thêm đội</Button>} />
      {!d ? <Spin /> : <div className="ch-teams">{d.teams.map((t) => (
        <button className="card" key={t.id} onClick={() => setEdit(t.id)} data-testid="team-card">
          <TeamIcon icon={t.icon} size={48} /><span><b>{t.name}</b><small>{t.members} người · {from(t)}</small><small>{t.lead_only ? 'Chỉ trưởng đội gửi' : t.accept_ask ? 'Có hộp thư chung' : 'Chỉ chat nội bộ'}</small></span>
        </button>
      ))}</div>}
      <Keep>{edit != null && <TeamEditor id={edit} onClose={() => setEdit(null)} />}</Keep>
    </div>
  )
}

/** Dùng ở 2102 và ở phần thông tin phòng (trưởng đội chỉ sửa thành viên). */
export function TeamEditor({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useAuth()
  const { message, modal } = App.useApp()
  const qc = useQueryClient()
  const q = useTeams()
  const [cur, setCur] = useState(id)
  const [v, setV] = useState<Team | null>(id ? null : BLANK)
  const [busy, setBusy] = useState(false)
  const src = q.data?.teams.find((t) => t.id === cur)
  useEffect(() => { if (src) setV((x) => x ?? src) }, [src])
  const members = useQuery({ queryKey: ['chat', 'team-members', cur], queryFn: () => api.get<(Person & { is_lead: boolean; auto: boolean })[]>(`/chat/teams/${cur}/members`), enabled: cur > 0 })
  const people = useQuery({ queryKey: ['chat', 'people'], queryFn: () => api.get<Person[]>('/chat/people'), staleTime: 60_000 })
  const full = can('2102', cur ? 'E' : 'A')
  const run = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true)
    try { const r = await fn(); message.success(ok); await qc.invalidateQueries({ queryKey: ['chat'] }); return r } catch (e: any) { message.error(e.message) } finally { setBusy(false) }
  }
  const save = async () => {
    const r = await run(() => (cur ? api.put(`/chat/teams/${cur}`, v) : api.post('/chat/teams', v)), 'Đã lưu đội')
    if (r) { if (cur) onClose(); else setCur(r.id) }
  }
  const ids = new Set((members.data ?? []).map((m) => m.id))
  return (
    <Sheet title={cur ? src?.name ?? 'Đội' : 'Thêm đội'} onClose={onClose} footer={<><Button onClick={onClose}>Đóng</Button>{full && <Button type="primary" loading={busy} disabled={!v?.name.trim()} onClick={save} data-testid="team-save">Lưu</Button>}</>}>
      {!v ? <Spin /> : <div className="ch-form">
        {full && <>
          <label>Tên đội<Input size="large" maxLength={60} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="team-name" /></label>
          <div role="radiogroup" aria-label="Biểu tượng" className="ics">{Object.entries(TEAM_ICONS).map(([k, x]) => <button key={k} role="radio" aria-checked={v.icon === k} aria-label={x.t} onClick={() => setV({ ...v, icon: k })}><TeamIcon icon={k} size={44} /></button>)}</div>
          {!v.everyone && <>
            <label>Tự lấy người theo phòng ban<Select size="large" allowClear placeholder="Không" value={v.auto_dept_id} onChange={(x) => setV({ ...v, auto_dept_id: x ?? null })} options={q.data?.depts.map((d) => ({ value: d.id, label: d.name }))} data-testid="team-dept" /></label>
            <label>Tự lấy người theo vai trò<Select size="large" allowClear placeholder="Không" value={v.auto_role_id} onChange={(x) => setV({ ...v, auto_role_id: x ?? null })} options={q.data?.roles.map((d) => ({ value: d.id, label: d.name }))} /></label>
            <p className="small muted">Người mới vào phòng ban hoặc có vai trò này là vào đội luôn, và xem được cả tin cũ của đội.</p>
            <label className="sw"><span>Người ngoài đội nhắn vào được<small>Tin vào hộp thư chung, cả đội cùng thấy.</small></span><Switch checked={v.accept_ask} onChange={(x) => setV({ ...v, accept_ask: x })} aria-label="Người ngoài đội nhắn vào được" /></label>
          </>}
          <label className="sw"><span>Chỉ trưởng đội được gửi<small>Dùng cho kênh thông báo. Quản trị có quyền sửa đội cũng gửi được.</small></span><Switch checked={v.lead_only} onChange={(x) => setV({ ...v, lead_only: x })} aria-label="Chỉ trưởng đội được gửi" /></label>
        </>}
        {cur > 0 && <>
          <h3>{members.data?.length ?? 0} thành viên</h3>
          <Select size="large" showSearch value={null} optionFilterProp="label" placeholder="Thêm người vào đội" aria-label="Thêm người vào đội" data-testid="team-member-add"
            options={(people.data ?? []).filter((p) => !ids.has(p.id)).map((p) => ({ value: p.id, label: p.name + (p.dept ? ` (${p.dept})` : '') }))}
            onChange={(uid: any) => uid && run(() => api.post(`/chat/teams/${cur}/members`, { user_id: uid, is_lead: false }), 'Đã thêm vào đội')} />
          <div className="mem">{(members.data ?? []).map((m) => (
            <div key={m.id} data-testid="team-member"><Avatar id={m.id} name={m.name} size={38} /><span><b>{m.name}</b><small>{m.dept || ' '}</small></span>
              <Checkbox checked={m.is_lead} disabled={busy} onChange={(e) => run(() => api.post(`/chat/teams/${cur}/members`, { user_id: m.id, is_lead: e.target.checked }), 'Đã lưu')}>Trưởng</Checkbox>
              {m.auto ? <Tag>Tự động</Tag> : <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Gỡ ${m.name}`} onClick={() => modal.confirm({ title: `Gỡ ${m.name} khỏi đội?`, content: 'Người này không xem được tin của đội nữa.', okText: 'Gỡ', okButtonProps: { danger: true }, cancelText: 'Giữ lại', onOk: () => run(() => api.del(`/chat/teams/${cur}/members/${m.id}`), 'Đã gỡ khỏi đội') })} />}
            </div>
          ))}</div>
          {can('2102', 'D') && !v.everyone && <Button danger block onClick={() => modal.confirm({ title: `Giải tán ${v.name}?`, content: 'Đội biến mất khỏi danh sách, thành viên không mở lại được chat nội bộ. Tin nhắn vẫn được giữ trong dữ liệu.', okText: 'Giải tán', okButtonProps: { danger: true }, cancelText: 'Giữ lại', onOk: async () => { if (await run(() => api.del(`/chat/teams/${cur}`), 'Đã giải tán đội')) onClose() } })}>Giải tán đội</Button>}
        </>}
      </div>}
    </Sheet>
  )
}
