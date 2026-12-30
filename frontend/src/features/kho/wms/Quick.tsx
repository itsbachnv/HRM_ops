import { Button, Empty } from 'antd'
import { EnvironmentOutlined } from '@ant-design/icons'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { PageHeader } from '../../../components/PageHeader'
import { LotTable } from './LotTable'
import { ScanBar } from './Scan'
import { docCode, docPath, q4, type Lot } from './wh'

type Seen = { key: number; title: string; sub: string; code: string; site?: number; lots: Lot[] }

/** 1716 Quét nhanh: một ô quét cho mọi loại mã. Phiếu thì mở luôn; hàng, lô, serial, vị trí thì hiện đang có gì, ở đâu. */
export function QuickPage() {
  const nav = useNavigate()
  const { can } = useAuth()
  const [seen, setSeen] = useState<Seen[]>([])
  const put = (s: Omit<Seen, 'key'>) => setSeen((o) => [{ ...s, key: Date.now() + Math.random() }, ...o.filter((x) => x.title !== s.title)].slice(0, 20))
  const scan = async (code: string) => {
    const r = await api.get<{ kind: string; data: any; serial: string }>('/wh/scan' + qs({ code })), d = r.data
    if (r.kind === 'doc') {
      if (!can(docCode(d.kind))) throw new Error(`Không có quyền xem phiếu ${d.code}`)
      nav(docPath(d)); return `Mở ${d.code}`
    }
    if (r.kind === 'unit') {
      const lots = await api.get<Lot[]>('/wh/lots' + qs({ unit_id: d.id }))
      put({ title: `Vị trí ${d.code}`, sub: `${d.site} · ${lots.length ? `${lots.length} lô hàng` : 'đang trống'}`, code: `HRMWH:U:${d.id}`, lots })
      return `Vị trí ${d.code}`
    }
    const lots: Lot[] = r.kind === 'lots' ? d : await api.get<Lot[]>('/wh/lots' + qs({ item_id: d.item_id })), it = r.kind === 'lots' ? d[0] : d
    const no = r.kind === 'lots' ? (r.serial ? ` · serial ${r.serial}` : it.lot_no ? ` · lô ${it.lot_no}` : '') : ''
    put({ title: `${it.code}${no}`, sub: `${it.name} · ${lots.length ? `còn ${q4(lots.reduce((a, l) => a + l.total, 0), it.unit)} ở ${new Set(lots.map((l) => l.unit_id)).size} chỗ` : 'không còn trong kho'}`, code, lots })
    return `${it.code}${no}`
  }
  return (
    <div>
      <PageHeader code="1716" title="Quét nhanh" desc="Quét mã phiếu, mặt hàng, lô, serial hoặc vị trí để mở ngay." />
      <ScanBar say once onScan={scan} placeholder="Quét hoặc gõ mã bất kỳ" autoFocus />
      {!seen.length && <div className="card pad" style={{ marginTop: 12 }}><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa quét mã nào. Phiếu nhập, xuất, chuyển, kiểm kê sẽ mở thẳng." /></div>}
      {seen.map((s, i) => (
        <section key={s.key} className="card pad qs" style={{ marginTop: 12 }} data-testid="qs-hit">
          <div className="qs-h"><div><b>{s.title}</b><span className="small muted">{s.sub}</span></div>{can('1719') && (s.lots.length > 0 || s.code.startsWith('HRMWH')) && <Button type={i ? 'default' : 'primary'} icon={<EnvironmentOutlined />} onClick={() => nav('/f/1719' + qs({ m: '3d', q: s.code }))} data-testid="qs-map">Xem trên sơ đồ</Button>}</div>
          {i === 0 && s.lots.length > 0 && <LotTable lots={s.lots} showSite />}
        </section>))}
    </div>
  )
}
