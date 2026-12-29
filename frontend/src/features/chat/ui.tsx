import dayjs from 'dayjs'
import { initials } from '../../layout/DesktopShell'
import { Ic, type IcName } from './ic'

export const TEAM_ICONS: Record<string, { i: IcName; t: string; c: string }> = {
  users: { i: 'users', t: 'Nhóm', c: '#0f45b0' }, truck: { i: 'truck', t: 'Xe', c: '#1457d9' }, money: { i: 'money', t: 'Tiền', c: '#0c7c70' }, people: { i: 'id', t: 'Nhân sự', c: '#7a4bd0' },
  box: { i: 'box', t: 'Kho', c: '#a8500a' }, admin: { i: 'help', t: 'Hỗ trợ', c: '#3d5a80' }, tool: { i: 'tool', t: 'Sửa chữa', c: '#b83256' }, shop: { i: 'shop', t: 'Bán hàng', c: '#8a5a00' },
}

export function TeamIcon({ icon, size = 54 }: { icon?: string | null; size?: number }) {
  const x = TEAM_ICONS[icon ?? ''] ?? TEAM_ICONS.users
  return <span className="ch-av sq" style={{ width: size, height: size, background: x.c }} aria-hidden><Ic n={x.i} s={size * 0.5} /></span>
}

export function Avatar({ id, name, size = 54, online }: { id: number; name: string; size?: number; online?: boolean }) {
  return <span className={`ch-av c${id % 6}`} style={{ width: size, height: size, fontSize: size * 0.36 }} aria-hidden>{initials(name)}{online && size > 34 && <i />}</span>
}

export function when(s: string | null) {
  if (!s) return ''
  const d = dayjs(s), n = dayjs()
  if (d.isSame(n, 'day')) return d.format('HH:mm')
  if (d.isSame(n.subtract(1, 'day'), 'day')) return 'Hôm qua'
  return d.format(d.isSame(n, 'year') ? 'DD/MM' : 'DD/MM/YY')
}

export function dayName(s: string) {
  const d = dayjs(s), n = dayjs()
  if (d.isSame(n, 'day')) return 'Hôm nay'
  if (d.isSame(n.subtract(1, 'day'), 'day')) return 'Hôm qua'
  return d.format('dddd, DD/MM/YYYY').replace(/^./, (c) => c.toUpperCase())
}
