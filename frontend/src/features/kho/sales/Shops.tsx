import { Alert, App, Button, Input, Select, Switch, Tag } from 'antd'
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Fold, Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { Money, Sheet } from '../../../components/Sheet'
import { useShops, type Shop, type Site } from './sell'

type F = [code: string, name: string, desc: string, need?: string]
const GROUPS: [string, F[]][] = [
  ['Hàng hóa', [['donvi', 'Nhiều đơn vị bán', 'Bao, tấn, lốc, thùng quy đổi về đơn vị gốc'], ['bienthe', 'Biến thể (màu, cỡ)', 'Mỗi cỡ, màu có mã vạch và tồn riêng'], ['tuychon', 'Tùy chọn món', 'Cỡ ly, đường, đá, topping cộng tiền'], ['combo', 'Combo', 'Bán theo bộ, kho trừ từng món']]],
  ['Kho', [['kho', 'Trừ kho khi bán', 'Chọn kho lấy hàng ở dưới'], ['lo', 'Theo lô, hạn dùng', 'Xuất đúng thứ tự lô của mặt hàng', 'kho'], ['seri', 'Số seri, bảo hành', 'Chọn seri khi bán, tra hạn bảo hành ở 2011', 'kho'], ['dinhluong', 'Định lượng', 'Bán một ly thì trừ nguyên liệu', 'kho'], ['banam', 'Cho bán khi kho báo hết', 'Bán được dù thiếu tồn, phần thiếu không trừ kho', 'kho']]],
  ['Bán theo đơn', [['baogia', 'Báo giá', 'Lưu báo giá, khách đồng ý thì chốt đơn'], ['giao', 'Giao nhiều đợt', 'Một đơn giao nhiều lần, công nợ ghi theo từng đợt']]],
  ['Bán tại quầy', [['quay', 'Bán tại quầy', 'Mở màn 2004, 2006'], ['ca', 'Ca bán, đếm tiền', 'Mở ca, đóng ca, so tiền thực đếm', 'quay'], ['ban', 'Bàn', 'Sơ đồ bàn, chuyển và gộp bàn', 'quay'], ['bep', 'Gửi pha chế', 'Món gọi hiện ở màn 2007', 'quay'], ['doitra', 'Đổi trả', 'Nhận lại hàng, hoàn tiền hoặc trừ nợ']]],
  ['Khách và giá', [['bangia', 'Bảng giá', 'Giá theo nhóm khách, theo khách, theo số lượng'], ['km', 'Khuyến mãi', 'Giảm phần trăm hoặc số tiền theo thời gian'], ['diem', 'Tích điểm', 'Khách tích điểm và dùng điểm để giảm tiền'], ['congno', 'Bán nợ, hạn mức nợ', 'Vượt hạn mức thì chờ duyệt'], ['hddt', 'Ghi số hóa đơn điện tử', 'Chép số hóa đơn đã phát hành ở phần mềm khác. Chưa tự phát hành.']]],
]
const ALL = GROUPS.flatMap(([, f]) => f)
export const PRESETS: Record<string, { t: string; d: string; f: string[] }> = {
  hat: { t: 'Hạt nhựa, bán sỉ', d: 'Báo giá, giao nhiều đợt, công nợ', f: ['donvi', 'lo', 'kho', 'baogia', 'giao', 'bangia', 'congno', 'doitra'] },
  nuoc: { t: 'Nước, tạp hóa', d: 'Quét mã vạch, chai lốc thùng, hạn dùng', f: ['donvi', 'lo', 'kho', 'quay', 'ca', 'km', 'bangia', 'congno', 'doitra', 'combo'] },
  cafe: { t: 'Quán cà phê', d: 'Bàn, pha chế, định lượng', f: ['tuychon', 'dinhluong', 'kho', 'quay', 'ban', 'bep', 'ca', 'km', 'diem', 'combo'] },
  ao: { t: 'Quần áo', d: 'Cỡ, màu, đổi trả, tích điểm', f: ['bienthe', 'kho', 'quay', 'ca', 'km', 'diem', 'doitra'] },
  tu: { t: 'Tự chọn', d: 'Bật từng tính năng theo ý', f: [] },
}

/** 2009 Thiết lập bán hàng: điểm bán, mẫu ngành, công tắc tính năng, bàn. */
export function ShopsPage() {
  const { can } = useAuth()
  const mobile = useMobile()
  const q = useShops()
  const [form, setForm] = useState<{ shop: Shop | null } | null>(null)
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      <PageHeader code="2009" title="Thiết lập bán hàng" desc="Mỗi điểm bán chọn mẫu ngành rồi bật, tắt tính năng riêng. Sản phẩm, khách, kho và công nợ dùng chung." actions={!mobile && can('2009', 'A') && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ shop: null })} data-testid="sl-shop-add">Thêm điểm bán</Button>} />
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      <div className="ps-shops">{(q.data?.shops ?? []).map((s) => <button key={s.id} className="card ps-shop" onClick={() => setForm({ shop: s })}>
        <span><b>{s.name}</b>{!s.is_active && <Tag>Ngừng dùng</Tag>}</span><span className="muted">{PRESETS[s.preset]?.t ?? 'Tự chọn'}{s.tables.length > 0 && ` · ${s.tables.length} bàn`}{s.features.includes('kho') && ` · ${s.site_ids.length ? 'kho ' + s.site_ids.map((i) => q.data?.sites.find((x) => x.id === i)?.code ?? '?').join(', ') : 'chưa chọn kho'}`}</span>
        <span className="tags">{ALL.filter(([c]) => s.features.includes(c)).map(([c, t]) => <i key={c}>{t}</i>)}</span></button>)}</div>
      {mobile && can('2009', 'A') && <Dock><button className="m-fab" aria-label="Thêm điểm bán" onClick={() => setForm({ shop: null })}><PlusOutlined /></button></Dock>}
      <Keep>{form && <ShopForm shop={form.shop} sites={q.data?.sites ?? []} groups={(q.data?.groups ?? []).map((g) => g.name)} onClose={() => setForm(null)} />}</Keep>
    </div>
  )
}

const NEW: Omit<Shop, 'id'> = { name: '', preset: 'tu', features: [], site_ids: [], categories: [], address: '', phone: '', footer: '', vat_percent: 0, earn_per: 10000, point_value: 100, is_active: true, tables: [] }

function ShopForm({ shop, sites, groups, onClose }: { shop: Shop | null; sites: Site[]; groups: string[]; onClose: () => void }) {
  const { message } = App.useApp()
  const { can } = useAuth()
  const qc = useQueryClient()
  const [v, setV] = useState<Omit<Shop, 'id'>>(shop ?? NEW)
  const [bulk, setBulk] = useState({ area: '', name: 'Bàn', n: 10 as number | null })
  const up = (x: Partial<Shop>) => setV((o) => ({ ...o, ...x }))
  const on = (f: string) => v.features.includes(f)
  const flip = (f: string, yes: boolean) => {
    const parent = ALL.find((x) => x[0] === f)?.[3]
    if (yes) return up({ features: [...new Set([...v.features, f, ...(parent ? [parent] : [])])] })
    up({ features: v.features.filter((x) => x !== f && ALL.find((y) => y[0] === x)?.[3] !== f) })
  }
  const edit = can('2009', shop ? 'E' : 'A')
  const save = useMutation({
    mutationFn: () => api.post('/sales/shops' + (shop ? `?id=${shop.id}` : ''), { ...v, tables: on('ban') ? v.tables : [] }),
    onSuccess: () => { message.success('Đã lưu điểm bán'); qc.invalidateQueries({ queryKey: ['sl'] }); qc.invalidateQueries({ queryKey: ['me'] }); qc.invalidateQueries({ queryKey: ['features'] }); onClose() },
    onError: (e: any) => { message.error(e.message) },
  })
  return (
    <Sheet wide title={shop ? shop.name : 'Điểm bán mới'} onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button>{edit && <Button type="primary" disabled={!v.name.trim()} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-shop-save">Lưu</Button>}</>}>
      <label className="tv-l">Tên điểm bán<Input size="large" value={v.name} onChange={(e) => up({ name: e.target.value })} placeholder="VD: Quán cà phê số 1" data-testid="sl-shop-name" /></label>
      <div className="tv-l">Mẫu ngành <span className="small muted">Chọn mẫu sẽ đặt lại các công tắc bên dưới; sau đó vẫn bật, tắt từng cái được.</span>
        <div className="ps-pre">{Object.entries(PRESETS).map(([k, x]) => <button key={k} type="button" className={v.preset === k ? 'on' : ''} onClick={() => up({ preset: k, features: k === 'tu' ? v.features : x.f })} data-testid={`sl-pre-${k}`}><b>{x.t}</b><span>{x.d}</span></button>)}</div></div>
      {GROUPS.map(([g, fs]) => <div key={g} style={{ marginBottom: 14 }}><h3 style={{ margin: '6px 0 2px', fontSize: 15 }}>{g}</h3>
        {fs.map(([c, t, d]) => <label key={c} className="tv-sw"><span>{t}<div className="small muted">{d}</div></span><Switch checked={on(c)} onChange={(x) => flip(c, x)} aria-label={t} data-testid={`sl-f-${c}`} /></label>)}</div>)}
      <div className="tv-l">Nhóm hàng bán ở đây<Select mode="multiple" size="large" style={{ width: '100%', marginTop: 4 }} value={v.categories} onChange={(x) => up({ categories: x })} options={groups.map((g) => ({ value: g, label: g }))} placeholder={groups.length ? 'Mọi nhóm hàng' : 'Mọi nhóm hàng (nhóm khai ở 2003)'} data-testid="sl-shop-groups" /><span className="small muted">Chọn nhóm để quán cà phê không thấy hạt nhựa. Hàng chưa có nhóm chỉ hiện ở điểm bán để trống mục này.</span></div>
      <Fold>{on('kho') && <div className="tv-l">Kho lấy hàng<Select mode="multiple" size="large" style={{ width: '100%', marginTop: 4 }} value={v.site_ids.filter((i) => sites.some((s) => s.id === i))} onChange={(x) => up({ site_ids: x })} options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} optionFilterProp="label" placeholder={sites.length ? 'Chọn kho, kho đứng trước lấy trước' : 'Chưa có kho, tạo ở màn 1717'} data-testid="sl-shop-sites" />
        {!v.site_ids.length && <span className="small" style={{ color: 'var(--warn)' }}>Chưa chọn kho thì bán hàng không trừ tồn.</span>}</div>}</Fold>
      <Fold>{on('ban') && <div className="tv-l">Bàn ({v.tables.length})
        <div className="ps-tbs">{v.tables.map((t, i) => <span key={i}><Input value={t.area} placeholder="Khu vực" aria-label="Khu vực" onChange={(e) => up({ tables: v.tables.map((x, j) => (j === i ? { ...x, area: e.target.value } : x)) })} /><Input value={t.name} placeholder="Tên bàn" aria-label="Tên bàn" onChange={(e) => up({ tables: v.tables.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
          <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Bỏ ${t.name}`} onClick={() => up({ tables: v.tables.filter((_, j) => j !== i) })} /></span>)}</div>
        <div className="ps-bulk"><Input value={bulk.area} onChange={(e) => setBulk({ ...bulk, area: e.target.value })} placeholder="Khu vực (tầng 1, sân…)" /><Input value={bulk.name} onChange={(e) => setBulk({ ...bulk, name: e.target.value })} placeholder="Tên" /><NumInput min={1} max={100} precision={0} value={bulk.n} onChange={(n) => setBulk({ ...bulk, n })} style={{ width: 70 }} />
          <Button icon={<PlusOutlined />} disabled={!bulk.n || !bulk.name.trim()} data-testid="sl-tables-add" onClick={() => { const from = v.tables.filter((t) => t.area === bulk.area).length; up({ tables: [...v.tables, ...Array.from({ length: bulk.n! }, (_, i) => ({ id: 0, area: bulk.area.trim(), name: `${bulk.name.trim()} ${from + i + 1}` }))] }) }}>Thêm {bulk.n ?? ''} bàn</Button></div></div>}</Fold>
      <Fold>{on('diem') && <div className="sl-2"><label className="tv-l">Mua bao nhiêu được 1 điểm<Money value={v.earn_per} onChange={(x) => up({ earn_per: x ?? 0 })} /></label><label className="tv-l">1 điểm giảm được<Money value={v.point_value} onChange={(x) => up({ point_value: x ?? 0 })} /></label></div>}</Fold>
      <div className="sl-2"><label className="tv-l">Địa chỉ in trên hóa đơn<Input size="large" value={v.address} onChange={(e) => up({ address: e.target.value })} /></label><label className="tv-l">Điện thoại<Input size="large" value={v.phone} onChange={(e) => up({ phone: e.target.value })} /></label>
        <label className="tv-l">Lời cuối hóa đơn<Input size="large" value={v.footer} onChange={(e) => up({ footer: e.target.value })} placeholder="Cảm ơn quý khách!" /></label><label className="tv-l">VAT mặc định<NumInput size="large" min={0} max={100} value={v.vat_percent} onChange={(x) => up({ vat_percent: x ?? 0 })} addonAfter="%" style={{ width: '100%' }} /></label></div>
      {shop && <label className="tv-sw"><span>Đang dùng</span><Switch checked={v.is_active} onChange={(x) => up({ is_active: x })} /></label>}
    </Sheet>
  )
}
