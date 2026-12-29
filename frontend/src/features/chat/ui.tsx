import { CarOutlined, CustomerServiceOutlined, DollarOutlined, InboxOutlined, ShopOutlined, SolutionOutlined, TeamOutlined, ToolOutlined } from '@ant-design/icons'
import type { ComponentType } from 'react'
import dayjs from 'dayjs'
import { initials } from '../../layout/DesktopShell'

export const TEAM_ICONS: Record<string, { i: ComponentType; t: string }> = {
  users: { i: TeamOutlined, t: 'Nhóm' }, truck: { i: CarOutlined, t: 'Xe' }, money: { i: DollarOutlined, t: 'Tiền' }, people: { i: SolutionOutlined, t: 'Nhân sự' },
  box: { i: InboxOutlined, t: 'Kho' }, admin: { i: CustomerServiceOutlined, t: 'Hỗ trợ' }, tool: { i: ToolOutlined, t: 'Sửa chữa' }, shop: { i: ShopOutlined, t: 'Bán hàng' },
}

export function TeamIcon({ icon, solid, size = 46 }: { icon?: string | null; solid?: boolean; size?: number }) {
  const I = (TEAM_ICONS[icon ?? ''] ?? TEAM_ICONS.users).i
  return <span className={'ch-tic' + (solid ? ' solid' : '')} style={{ width: size, height: size, fontSize: size * 0.48 }} aria-hidden><I /></span>
}

export function Avatar({ id, name, size = 46, online }: { id: number; name: string; size?: number; online?: boolean }) {
  return <span className={`ch-av c${id % 6}`} style={{ width: size, height: size, fontSize: size * 0.35 }} aria-hidden>{initials(name)}{online && <i />}</span>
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
