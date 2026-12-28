import { Alert, App, Button, Switch, Tag } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { PageHeader } from '../../components/PageHeader'

type Mod = {
  code: string; name: string; group_code: string; group_name: string
  enabled: boolean; running: boolean; requires: string[]; features: string[]; shared: string[]
}

/** 1008 Bật / tắt phân hệ: theo cả khối (HRM, Kho) hoặc từng phân hệ. */
export function ModulesPage() {
  const { message, modal } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['modules'], queryFn: () => api.get<Mod[]>('/admin/modules') })
  const mods = q.data ?? []
  const editable = can('1008', 'E')
  const save = useMutation({
    mutationFn: (v: Record<string, boolean>) => api.put('/admin/modules', v),
    onSuccess: () => { message.success('Đã cập nhật phân hệ'); qc.invalidateQueries() },
    onError: (e: any) => message.error(e.message),
  })
  const nameOf = (c: string) => { const m = mods.find((x) => x.code === c); return m ? `${m.code} ${m.name}` : c }

  const set = (list: Mod[], on: boolean) => {
    const change = list.filter((m) => m.enabled !== on)
    if (!change.length) return
    const body = Object.fromEntries(change.map((m) => [m.code, on]))
    if (on) return save.mutate(body)
    const off = change.map((m) => m.code)
    const dragged = mods.filter((m) => m.running && !off.includes(m.code) && m.requires.some((r) => off.includes(r)))
    modal.confirm({
      title: `Tắt ${change.map((m) => nameOf(m.code)).join(', ')}?`,
      content: (
        <>
          <p>Mọi người dùng sẽ không thấy và không mở được các màn này. Dữ liệu và phân quyền được giữ nguyên, bật lại là dùng tiếp.</p>
          {dragged.length > 0 && <p><b>Dừng theo:</b> {dragged.map((m) => nameOf(m.code)).join(', ')} (cần phân hệ vừa tắt).</p>}
        </>
      ),
      okText: 'Tắt', okButtonProps: { danger: true }, cancelText: 'Thôi',
      onOk: () => save.mutateAsync(body).catch(() => {}),
    })
  }

  const groups = [...new Set(mods.map((m) => m.group_code))].map((code) => {
    const items = mods.filter((m) => m.group_code === code)
    return { code, name: items[0].group_name, items }
  })
  return (
    <div>
      <PageHeader code="1008" title="Bật / tắt phân hệ" desc="Tắt phân hệ chỉ ẩn màn và chặn truy cập, không xóa dữ liệu." />
      {q.error && <Alert type="error" message={(q.error as any).message} style={{ marginBottom: 12 }} />}
      {groups.map((g) => {
        const n = g.items.filter((m) => m.enabled).length
        const sys = g.code === 'SYS'
        return (
          <div key={g.code} className="card" style={{ marginBottom: 16 }} data-testid={`group-${g.code}`}>
            <div className="filters" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span><b style={{ fontSize: 16 }}>{g.name}</b> <span className="muted">{sys ? 'luôn bật' : `đang bật ${n}/${g.items.length}`}</span></span>
              {!sys && editable && (
                <span style={{ display: 'flex', gap: 8 }}>
                  <Button size="small" disabled={n === g.items.length || save.isPending} onClick={() => set(g.items, true)} data-testid={`group-on-${g.code}`}>Bật cả khối</Button>
                  <Button size="small" danger disabled={n === 0 || save.isPending} onClick={() => set(g.items, false)} data-testid={`group-off-${g.code}`}>Tắt cả khối</Button>
                </span>
              )}
            </div>
            {g.items.map((m) => (
              <div key={m.code} style={{ display: 'flex', gap: 14, alignItems: 'flex-start', padding: '12px 16px', borderTop: '1px solid var(--line)' }}>
                <Switch checked={m.enabled} disabled={sys || !editable || save.isPending} onChange={(on) => set([m], on)}
                  aria-label={`${m.code} ${m.name}`} data-testid={`mod-${m.code}`} />
                <div style={{ minWidth: 0 }}>
                  <div><b className="mono">{m.code}</b> <b>{m.name}</b> {m.enabled && !m.running && <Tag color="orange">Tạm dừng: cần bật {m.requires.map(nameOf).join(', ')}</Tag>}</div>
                  <div className="small muted">{m.features.join(' · ')}</div>
                  {m.shared.length > 0 && <div className="small">Vẫn mở vì phân hệ khác đang dùng: {m.shared.join(' · ')}</div>}
                </div>
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
