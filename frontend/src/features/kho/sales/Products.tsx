import { Alert, App, AutoComplete, Button, Input, Popconfirm, Segmented, Select, Switch, Tag } from 'antd'
import { DatabaseOutlined, DeleteOutlined, PlusOutlined, PrinterOutlined, UploadOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../../../api/client'
import { useAuth } from '../../../app/auth'
import { Dock, Keep } from '../../../app/motion'
import { useMobile } from '../../../app/useMobile'
import { DataTable } from '../../../components/DataTable'
import { NumInput } from '../../../components/NumInput'
import { PageHeader } from '../../../components/PageHeader'
import { PhotoInput, PhotoPick, Thumb } from '../../../components/Photo'
import { Money, Sheet } from '../../../components/Sheet'
import { Tiles, useView, ViewSwitch } from '../../../components/Tiles'
import { money, num } from '../../../utils/format'
import { ImportSheet } from '../wms/Excel'
import { LabelSheet } from '../wms/Print'
import { has, ITEM_KIND, optionsOf, searchLabel, TRACKING } from '../wms/wh'
import type { Product } from './calc'
import { noPrice, priceText, ProductDetail, productTag, stockOf } from './ProductDetail'
import { KIND, q3, useShops } from './sell'
import { combos } from './variant'
import { useSubs } from '../../../app/history'

type StockItem = { id: number; code: string; name: string; unit: string; kind: string; tracking: string; used: boolean }
type Data = { products: Product[]; items: StockItem[] }
export const useProducts = () => useQuery({ queryKey: ['sl', 'products'], queryFn: () => api.get<Data>('/sales/products') })

/** 2003 Sản phẩm. */
export function ProductsPage() {
  const { can, moduleOn } = useAuth()
  const mobile = useMobile()
  const qc = useQueryClient()
  const q = useProducts()
  const [kw, setKw] = useState('')
  const [kind, setKind] = useState('')
  const [form, setForm] = useState<{ p: Product | null } | null>(null)
  const [sheet, setSheet] = useState<'excel' | 'stock' | 'print' | null>(null)
  const [keys, setKeys] = useState<number[]>([])
  const [view, setView] = useView('2003')
  const [sp] = useSearchParams(), steps = useSubs()
  const all = q.data?.products ?? []
  const rows = useMemo(() => all.filter((p) => (!kind || (kind === 'OFF' ? !p.is_active : p.kind === kind && p.is_active)) && (!kw || has(kw, p.code, p.name, p.category, ...p.skus.flatMap((s) => [s.code, s.barcode])))), [all, kind, kw])
  const fresh = (q.data?.items ?? []).filter((i) => !i.used)
  const add = can('2003', 'A')
  const open = (n: number) => { steps.open({ id: String(n) }); window.scrollTo(0, 0) }, back = () => steps.close()
  const at = all.find((p) => p.id === Number(sp.get('id'))), marked = at ? [at.id] : keys
  return (
    <div style={{ paddingBottom: mobile ? 76 : 0 }}>
      {at ? <ProductDetail key={at.id} p={at} onBack={back} onEdit={can('2003', 'E') ? () => setForm({ p: at }) : undefined} onPrint={() => setSheet('print')} /> : <>
      <PageHeader code="2003" title="Sản phẩm" desc="Mọi thứ đem bán: hàng hóa, món pha chế, combo, dịch vụ. Mỗi sản phẩm nối với mặt hàng trong kho để trừ tồn." actions={<>
        <Input.Search allowClear placeholder="Tìm mã, tên, mã vạch" value={kw} onChange={(e) => setKw(e.target.value)} style={{ width: mobile ? 'calc(100% - 92px)' : 240 }} />
        <ViewSwitch value={view} onChange={setView} />
        {keys.length > 0 && <Button icon={<PrinterOutlined />} onClick={() => setSheet('print')}>In tem ({keys.length})</Button>}
        {add && moduleOn('17') && fresh.length > 0 && <Button icon={<DatabaseOutlined />} onClick={() => setSheet('stock')} data-testid="sl-from-stock">Lấy từ kho ({fresh.length})</Button>}
        {add && <Button icon={<UploadOutlined />} onClick={() => setSheet('excel')}>Nhập Excel</Button>}
        {!mobile && add && <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ p: null })} data-testid="sl-p-add">Thêm sản phẩm</Button>}
      </>} />
      <div className="chips">{[['', 'Tất cả'], ...Object.entries(KIND), ['OFF', 'Ngừng bán']].map(([k, t]) => <button key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{t}</button>)}</div>
      {q.error && <Alert type="error" showIcon message={(q.error as any).message} style={{ marginBottom: 10 }} />}
      {view === 'grid' ? <Tiles rows={rows.map((p) => { const t = stockOf(p); return { id: p.id, pic: p.pic, name: p.name, sub: [p.code, p.skus.length > 1 ? `${p.skus.length} biến thể` : KIND[p.kind], p.category].filter(Boolean).join(' · '), main: <><b className="pr">{priceText(p)}</b>{(p.price > 0 || !p.edit_price) && ` / ${p.unit}`}</>, foot: t === null ? (p.skus.length > 1 ? '' : 'Không theo dõi tồn') : `Còn ${q3(t)} ${p.unit}`, tag: productTag(p) } })} loading={q.isFetching} onOpen={open} keys={keys} setKeys={setKeys} />
        : <div className="card"><DataTable<Product> rowKey="id" loading={q.isFetching} dataSource={rows} pagination={{ pageSize: 50, showSizeChanger: false }} rowSelection={{ selectedRowKeys: keys, onChange: (k) => setKeys(k as number[]) }}
        onRow={(r) => ({ onClick: () => open(r.id), style: { cursor: 'pointer' } })} columns={[
          { title: 'Mã', dataIndex: 'code', m: 'sub', render: (v) => <b>{v}</b> },
          { title: 'Tên', dataIndex: 'name', m: 'title', render: (v, r) => <span className="ph-n"><Thumb id={r.pic} /><span>{v}{!r.is_active && <Tag style={{ marginLeft: 6 }}>Ngừng bán</Tag>}{noPrice(r) && <Tag color="gold" style={{ marginLeft: 6 }}>Chưa có giá</Tag>}</span></span> },
          { title: 'Loại', dataIndex: 'kind', m: 'sub', render: (v) => KIND[v] },
          { title: 'Nhóm', dataIndex: 'category' },
          { title: 'Biến thể', render: (_, r) => (r.skus.length > 1 ? `${r.skus.length} SKU` : '') },
          { title: 'Đơn vị', render: (_, r) => [r.unit, ...r.units.map((u) => `${u.name} ${num(u.factor, 4)}`)].join(' · ') },
          { title: 'Tồn kho', align: 'right', render: (_, r) => { const t = stockOf(r); return t === null ? '' : q3(t) } },
          { title: 'Giá bán', dataIndex: 'price', align: 'right', m: 'right', render: (_, r) => <b>{priceText(r)}</b> },
        ]} /></div>}
      {mobile && add && <Dock><button className="m-fab" aria-label="Thêm sản phẩm" onClick={() => setForm({ p: null })}><PlusOutlined /></button></Dock>}
      </>}
      <Keep>{form && q.data && <ProductForm p={form.p} data={q.data} onClose={() => setForm(null)} onDeleted={back} />}</Keep>
      <Keep>{sheet === 'stock' && <FromStock items={fresh} onClose={() => setSheet(null)} />}</Keep>
      <Keep>{sheet === 'print' && <LabelSheet title="In tem giá" onClose={() => setSheet(null)} labels={all.filter((p) => marked.includes(p.id)).flatMap((p) => p.skus.map((s) => ({ key: String(s.id), qr: s.barcode || s.code, bar: s.barcode || s.code, title: `${money(s.price ?? p.price)} đ/${p.unit}`, sub: p.name + (s.name ? ', ' + s.name : ''), note: s.code })))} />}</Keep>
      <Keep>{sheet === 'excel' && <ImportSheet<{ added: number; errors: any[] }> title="Nhập sản phẩm từ Excel" path="/sales/products/import" sample="/sales/products/template" onClose={() => { setSheet(null); qc.invalidateQueries({ queryKey: ['sl'] }); qc.invalidateQueries({ queryKey: ['wh'] }) }}
        done={(r) => `Đã thêm ${r.added} sản phẩm`} note="Các dòng cùng mã hàng là các cỡ, màu của một sản phẩm. Mã đã có trong danh mục thì báo lỗi, không ghi đè. Mặt hàng kho được tạo kèm." />}</Keep>
    </div>
  )
}

function FromStock({ items, onClose }: { items: StockItem[]; onClose: () => void }) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const [ids, setIds] = useState<number[]>([])
  const [kw, setKw] = useState('')
  const rows = items.filter((i) => !kw || has(kw, i.code, i.name))
  const save = useMutation({
    mutationFn: () => api.post<{ count: number }>('/sales/products/from-items', { ids }),
    onSuccess: (r) => { message.success(`Đã tạo ${r.count} sản phẩm. Giá đang để 0, người bán gõ giá khi bán hoặc bạn điền giá ở đây.`); qc.invalidateQueries({ queryKey: ['sl'] }); onClose() },
    onError: (e: any) => { message.error(e.message) },
  })
  return <Sheet title="Lấy từ kho" onClose={onClose} footer={<><Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button><Button type="primary" disabled={!ids.length} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-from-ok">Tạo {ids.length} sản phẩm</Button></>}>
    <Input.Search allowClear placeholder="Tìm mặt hàng" value={kw} onChange={(e) => setKw(e.target.value)} style={{ marginBottom: 8 }} />
    <DataTable<StockItem> rowKey="id" size="small" dataSource={rows} pagination={{ pageSize: 50, showSizeChanger: false }} rowSelection={{ selectedRowKeys: ids, onChange: (k) => setIds(k as number[]) }} columns={[{ title: 'Mã', dataIndex: 'code', m: 'sub' }, { title: 'Tên', dataIndex: 'name', m: 'title' }, { title: 'Loại', dataIndex: 'kind', m: 'sub', render: (v) => ITEM_KIND[v] }, { title: 'Đơn vị', dataIndex: 'unit', m: 'right' }]} />
  </Sheet>
}

type SkuF = { id: number; code: string; name: string; barcode: string; price: number | null; item_id: number | null; photo_id: number | null; pic?: number | null }
const split = (s: string) => [...new Set(s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))]

function ProductForm({ p, data, onClose, onDeleted }: { onDeleted?: () => void; p: Product | null; data: Data; onClose: () => void }) {
  const { message } = App.useApp()
  const { can, moduleOn } = useAuth()
  const qc = useQueryClient()
  const feats = new Set((useShops().data?.shops ?? []).filter((s) => s.is_active).flatMap((s) => s.features))
  const wh = moduleOn('17')
  const [v, setV] = useState({ code: p?.code ?? '', name: p?.name ?? '', kind: p?.kind ?? 'GOODS', category: p?.category ?? '', unit: p?.unit ?? '', price: p ? p.price : null as number | null, edit_price: p?.edit_price ?? false, warranty_months: p?.warranty_months ?? 0, note: p?.note ?? '', is_active: p?.is_active ?? true, tracking: 'NONE', stock_kind: 'FG' })
  const [mode, setMode] = useState(!wh || (p && !p.skus.some((s) => s.item_id)) ? 'none' : 'new')
  const [skus, setSkus] = useState<SkuF[]>(p?.skus.length ? p.skus : [{ id: 0, code: '', name: '', barcode: '', price: null, item_id: null, photo_id: null }])
  const [units, setUnits] = useState(p?.units.map((u) => ({ ...u, barcode: u.barcode ?? '' })) ?? [])
  const [opts, setOpts] = useState(p?.options.map(({ grp, multi, name, price }) => ({ grp, multi, name, price: price as number | null })) ?? [])
  const [parts, setParts] = useState(p?.parts.map((x) => ({ item_id: x.item_id, sku_id: x.sku_id, qty: x.qty as number | null })) ?? [])
  const [gen, setGen] = useState((p?.attrs.length ? p.attrs : ['Màu', 'Cỡ']).map((name) => ({ name, vals: '' })))
  const [attrs, setAttrs] = useState(p?.attrs ?? [])
  const [open, setOpen] = useState(false)
  const [photo, setPhoto] = useState(p?.photo_id ?? null)
  const [busy, setBusy] = useState(false)
  const up = (x: Partial<typeof v>) => setV((o) => ({ ...o, ...x }))
  const at = <T,>(set: (f: (o: T[]) => T[]) => void, i: number, x: Partial<T>) => set((o) => o.map((y, j) => (j === i ? { ...y, ...x } : y)))
  const goods = v.kind === 'GOODS', many = skus.length > 1 || !!skus[0]?.name
  const linked = !!p?.skus.some((s) => s.item_id)
  const sellable = data.products.filter((x) => x.kind !== 'COMBO' && x.is_active && x.id !== p?.id).flatMap((x) => x.skus.map((s) => ({ value: s.id, label: x.name + (s.name ? ', ' + s.name : ''), unit: x.unit, price: s.price ?? x.price })))
  const sum = parts.reduce((a, x) => a + (x.qty ?? 0) * (sellable.find((y) => y.value === x.sku_id)?.price ?? 0), 0)
  const make = () => {
    const used = gen.filter((g) => split(g.vals).length), old = skus.filter((s) => s.name), first = skus.find((s) => !s.name && (s.id || s.item_id))
    const fresh: SkuF[] = combos(used.map((g) => split(g.vals))).filter((n) => !old.some((s) => s.name.toLowerCase() === n.toLowerCase())).map((name) => ({ id: 0, code: '', name, barcode: '', price: null, item_id: null, photo_id: null }))
    if (old.length + fresh.length > 300) { message.error('Một sản phẩm tối đa 300 biến thể'); return }
    if (first && fresh[0]) { fresh[0] = { ...first, name: fresh[0].name }; message.info(`Mã và tồn hiện có được tính cho ${fresh[0].name}`, 6) } // không bỏ rơi tồn của hàng một loại
    setSkus([...old, ...fresh])
    if (!old.length || !attrs.length) setAttrs(used.map((g) => g.name.trim() || 'Loại'))
    setGen(gen.map((g) => ({ ...g, vals: '' })))
  }
  const edit = can('2003', p ? 'E' : 'A')
  const save = useMutation({
    mutationFn: () => api.post('/sales/products' + (p ? `?id=${p.id}` : ''), { ...v, photo_id: photo ?? 0, attrs: many ? attrs : [], price: v.price ?? 0, stock: goods && mode !== 'none', skus: (goods ? skus : skus.slice(0, 1)).map((s) => ({ ...s, photo_id: s.photo_id ?? 0 })), units, options: opts.map((o) => ({ ...o, price: o.price ?? 0 })), parts: parts.map((x) => ({ ...x, qty: x.qty ?? 0 })) }),
    onSuccess: () => { message.success('Đã lưu sản phẩm'); qc.invalidateQueries({ queryKey: ['sl'] }); qc.invalidateQueries({ queryKey: ['wh'] }); onClose() },
    onError: (e: any) => { message.error(e.message) },
  })
  const del = useMutation({ mutationFn: () => api.del(`/sales/products/${p!.id}`), onSuccess: () => { message.success('Đã xóa sản phẩm'); qc.invalidateQueries({ queryKey: ['sl'] }); onClose(); onDeleted?.() }, onError: (e: any) => { message.error(e.message) } })
  const item = (id: number | null) => data.items.find((i) => i.id === id)
  const itemOpts = data.items.map((i) => ({ value: i.id, label: `${i.code} · ${i.name} (${i.unit})` }))
  return (
    <Sheet wide title={p ? p.name : 'Sản phẩm mới'} onClose={onClose} footer={<>
      {p && can('2003', 'D') && <Popconfirm title="Xóa sản phẩm này?" description="Đã bán rồi thì không xóa được, chỉ ngừng bán." okText="Xóa" cancelText="Không" onConfirm={() => del.mutate()}><Button danger icon={<DeleteOutlined />} aria-label="Xóa sản phẩm" style={{ flex: '0 0 56px' }} /></Popconfirm>}
      <Button onClick={onClose} style={{ flex: '0 0 84px' }}>Đóng</Button>{edit && <Button type="primary" disabled={!v.name.trim() || busy} loading={save.isPending} onClick={() => save.mutate()} data-testid="sl-p-save">Lưu</Button>}</>}>
      <div className="ps-opts" style={{ marginBottom: 12 }}>{Object.entries(KIND).map(([k, t]) => <button key={k} type="button" disabled={!!p && k !== v.kind} className={'chip' + (k === v.kind ? ' on' : '')} data-testid={`sl-kind-${k}`} onClick={() => up({ kind: k as Product['kind'], unit: v.unit || { RECIPE: 'ly', COMBO: 'bộ', SERVICE: 'lần' }[k] || '' })}>{t}</button>)}</div>
      <PhotoInput value={photo} shared={p && !p.photo_id ? p.pic : null} disabled={!edit} onBusy={setBusy} onChange={setPhoto} />
      <label className="tv-l">Tên<Input size="large" autoFocus={!p} value={v.name} onChange={(e) => up({ name: e.target.value })} data-testid="sl-p-name" /></label>
      <div className="sl-2">
        <label className="tv-l">Giá bán<Money value={v.price} onChange={(x) => up({ price: x })} testId="sl-p-price" /></label>
        <label className="tv-l">Đơn vị gốc<AutoComplete size="large" style={{ width: '100%' }} value={v.unit} onChange={(x) => up({ unit: x ?? '' })} options={['cái', 'kg', 'chai', 'ly', 'hộp', 'bộ', 'lần'].map((x) => ({ value: x }))} placeholder="cái" data-testid="sl-p-unit" /></label>
        <label className="tv-l">Mã hàng<Input size="large" value={v.code} onChange={(e) => up({ code: e.target.value })} placeholder="Để trống thì tự đặt mã" data-testid="sl-p-code" /></label>
        <label className="tv-l">Nhóm hàng<AutoComplete size="large" style={{ width: '100%' }} value={v.category} onChange={(x) => up({ category: x ?? '' })} options={[...new Set(data.products.map((x) => x.category).filter(Boolean))].map((x) => ({ value: x }))} filterOption={(k, o) => has(k, String(o?.value))} /></label>
      </div>

      {goods && wh && <div className="sl-box"><b>Tồn kho</b>
        {linked && !many ? <div className="muted" style={{ marginTop: 6 }}>Đang nối với mặt hàng kho {item(skus[0].item_id)?.code}. Nhập hàng ở màn 1712.</div> : linked ? <div className="muted" style={{ marginTop: 6 }}>Mỗi biến thể nối một mặt hàng kho riêng. Biến thể thêm mới sẽ được tạo kèm.</div>
          : <><Segmented block style={{ margin: '8px 0 10px' }} value={mode} onChange={(x) => setMode(String(x))} options={[{ value: 'new', label: 'Tạo mặt hàng kho mới' }, { value: 'link', label: 'Nối hàng có sẵn' }, { value: 'none', label: 'Không theo dõi tồn' }]} />
            {mode === 'new' && <div className="sl-2"><label className="tv-l">Theo dõi<Select size="large" style={{ width: '100%' }} value={v.tracking} onChange={(x) => up({ tracking: x })} options={optionsOf(TRACKING)} data-testid="sl-p-track" /></label><label className="tv-l">Loại kho cất hàng<Select size="large" style={{ width: '100%' }} value={v.stock_kind} onChange={(x) => up({ stock_kind: x })} options={optionsOf(ITEM_KIND)} data-testid="sl-p-stockkind" /></label></div>}
            {mode === 'link' && !many && <Select showSearch size="large" style={{ width: '100%' }} value={skus[0].item_id} onChange={(x) => { at(setSkus, 0, { item_id: x }); const i = item(x); if (i) up({ unit: i.unit, name: v.name || i.name }) }} options={itemOpts} filterOption={searchLabel} placeholder="Chọn mặt hàng kho" />}</>}
      </div>}
      {goods && !many && <label className="tv-l">Mã vạch<Input size="large" value={skus[0].barcode} onChange={(e) => at(setSkus, 0, { barcode: e.target.value })} placeholder="Quét hoặc gõ" data-testid="sl-p-barcode" /></label>}

      {goods && !(feats.has('bienthe') || many || open) && <Button block type="dashed" icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => setOpen(true)} data-testid="sl-var">Thêm biến thể (màu, cỡ, quy cách…)</Button>}
      {goods && (feats.has('bienthe') || many || open) && <div className="sl-box"><b>Biến thể</b>{many && <span className="muted"> · {skus.length} SKU</span>}
        {gen.map((g, i) => <div key={i} className="ps-at"><Input value={g.name} maxLength={40} disabled={attrs.length > 0 && many} onChange={(e) => setGen(gen.map((x, j) => (j === i ? { ...x, name: e.target.value.replace(',', '') } : x)))} placeholder="Thuộc tính" aria-label={`Tên thuộc tính ${i + 1}`} /><Input value={g.vals} onChange={(e) => setGen(gen.map((x, j) => (j === i ? { ...x, vals: e.target.value } : x)))} placeholder={({ Màu: 'Trắng, Đen', Cỡ: 'S, M, L' } as Record<string, string>)[g.name] ?? '1 kg, 5 kg'} aria-label={`Các ${g.name}`} data-testid={`sl-gen-${'abcde'[i]}`} /></div>)}
        <div className="ps-atb">{gen.length < 5 && !(attrs.length > 0 && many) && <Button type="text" icon={<PlusOutlined />} onClick={() => setGen([...gen, { name: gen.length === 2 ? 'Quy cách' : '', vals: '' }])}>Thêm thuộc tính</Button>}<Button type="primary" ghost disabled={!gen.some((g) => split(g.vals).length)} onClick={make} data-testid="sl-gen">Tạo biến thể</Button></div>
        {many && skus.map((s, i) => <div key={i} className="ps-sku"><b className="ph-n"><PhotoPick value={s.photo_id} shared={s.pic !== s.photo_id ? s.pic : null} label={s.name} onBusy={setBusy} onChange={(photo_id) => at(setSkus, i, { photo_id, ...(photo_id ? {} : { pic: null }) })} />{s.name}</b><Input value={s.code} onChange={(e) => at(setSkus, i, { code: e.target.value })} placeholder="SKU (tự đặt)" aria-label={`SKU ${s.name}`} /><Input value={s.barcode} onChange={(e) => at(setSkus, i, { barcode: e.target.value })} placeholder="Mã vạch" aria-label={`Mã vạch ${s.name}`} />
          <NumInput money min={0} value={s.price} onChange={(x) => at(setSkus, i, { price: x })} placeholder={v.price ? money(v.price) : 'Giá riêng'} style={{ width: '100%' }} aria-label={`Giá ${s.name}`} /><Button type="text" danger icon={<DeleteOutlined />} aria-label={`Bỏ ${s.name}`} onClick={() => setSkus(skus.length === 1 ? [{ ...s, name: '' }] : skus.filter((_, j) => j !== i))} />
          {mode === 'link' && !s.item_id && <Select showSearch className="lk" placeholder="Nối mặt hàng kho" value={s.item_id} onChange={(x) => at(setSkus, i, { item_id: x })} options={itemOpts} filterOption={searchLabel} />}</div>)}
        {!many && <div className="small muted">Ghi các giá trị cách nhau bằng dấu phẩy rồi bấm Tạo biến thể. Để trống nếu hàng chỉ có một loại.</div>}</div>}

      {goods && (feats.has('donvi') || units.length > 0) && <div className="sl-box"><b>Đơn vị bán khác</b>
        {units.map((u, i) => <div key={i} className="ps-unit"><Input value={u.name} onChange={(e) => at(setUnits, i, { name: e.target.value })} placeholder="bao, thùng…" aria-label="Tên đơn vị" data-testid={`sl-u-name-${i}`} /><NumInput min={0} value={u.factor || null} onChange={(x) => at(setUnits, i, { factor: x ?? 0 })} addonBefore="=" addonAfter={v.unit || 'cái'} style={{ width: '100%' }} aria-label="Quy đổi" data-testid={`sl-u-f-${i}`} />
          <NumInput money min={0} value={u.price} onChange={(x) => at(setUnits, i, { price: x })} placeholder={v.price && u.factor ? money(v.price * u.factor) : 'Giá'} style={{ width: '100%' }} aria-label="Giá đơn vị" /><Input value={u.barcode} onChange={(e) => at(setUnits, i, { barcode: e.target.value })} placeholder="Mã vạch" aria-label="Mã vạch đơn vị" /><Button type="text" danger icon={<DeleteOutlined />} aria-label="Bỏ đơn vị" onClick={() => setUnits(units.filter((_, j) => j !== i))} /></div>)}
        <Button type="dashed" block icon={<PlusOutlined />} style={{ marginTop: 8 }} onClick={() => setUnits([...units, { name: '', factor: 0, price: null, barcode: '' }])} data-testid="sl-u-add">Thêm đơn vị</Button></div>}

      {v.kind === 'RECIPE' && <div className="sl-box"><b>Định lượng cho một {v.unit || 'ly'}</b><div className="small muted">Bán một {v.unit || 'ly'} thì kho trừ từng này nguyên liệu.</div>
        {parts.map((x, i) => <div key={i} className="ps-part"><Select showSearch value={x.item_id} onChange={(y) => at(setParts, i, { item_id: y })} options={itemOpts} filterOption={searchLabel} placeholder="Nguyên liệu trong kho" data-testid={`sl-pt-${i}`} /><NumInput min={0} value={x.qty} onChange={(y) => at(setParts, i, { qty: y })} addonAfter={item(x.item_id)?.unit ?? ''} style={{ width: '100%' }} aria-label="Lượng dùng" data-testid={`sl-pq-${i}`} /><Button type="text" danger icon={<DeleteOutlined />} aria-label="Bỏ nguyên liệu" onClick={() => setParts(parts.filter((_, j) => j !== i))} /></div>)}
        <Button type="dashed" block icon={<PlusOutlined />} style={{ marginTop: 8 }} onClick={() => setParts([...parts, { item_id: null, sku_id: null, qty: null }])} data-testid="sl-pt-add">Thêm nguyên liệu</Button></div>}
      {v.kind === 'RECIPE' && <div className="sl-box"><b>Tùy chọn</b><div className="small muted">Cùng tên nhóm thì gộp thành một nhóm. Nhóm chọn một (cỡ ly) hoặc chọn nhiều (topping).</div>
        {opts.map((o, i) => <div key={i} className="ps-opt"><AutoComplete value={o.grp} onChange={(x) => at(setOpts, i, { grp: x ?? '' })} options={[...new Set(['Cỡ', 'Đường', 'Đá', 'Topping', ...opts.map((y) => y.grp)])].filter(Boolean).map((x) => ({ value: x }))} placeholder="Nhóm" aria-label="Nhóm tùy chọn" /><Input value={o.name} onChange={(e) => at(setOpts, i, { name: e.target.value })} placeholder="Tên" aria-label="Tên tùy chọn" /><NumInput money min={0} value={o.price} onChange={(x) => at(setOpts, i, { price: x })} addonBefore="+" placeholder="0" style={{ width: '100%' }} aria-label="Cộng tiền" />
          <Select value={o.multi} onChange={(m) => setOpts(opts.map((y) => (y.grp === o.grp ? { ...y, multi: m } : y)))} options={[{ value: false, label: 'Chọn một' }, { value: true, label: 'Chọn nhiều' }]} aria-label="Cách chọn" /><Button type="text" danger icon={<DeleteOutlined />} aria-label="Bỏ tùy chọn" onClick={() => setOpts(opts.filter((_, j) => j !== i))} /></div>)}
        <Button type="dashed" block icon={<PlusOutlined />} style={{ marginTop: 8 }} onClick={() => setOpts([...opts, { grp: opts[opts.length - 1]?.grp ?? 'Cỡ', multi: opts[opts.length - 1]?.multi ?? false, name: '', price: null }])} data-testid="sl-op-add">Thêm tùy chọn</Button></div>}
      {v.kind === 'COMBO' && <div className="sl-box"><b>Các món trong combo</b>
        {parts.map((x, i) => <div key={i} className="ps-part"><Select showSearch value={x.sku_id} onChange={(y) => at(setParts, i, { sku_id: y })} options={sellable} filterOption={searchLabel} placeholder="Chọn món" data-testid={`sl-pt-${i}`} /><NumInput min={0} value={x.qty} onChange={(y) => at(setParts, i, { qty: y })} addonAfter={sellable.find((y) => y.value === x.sku_id)?.unit ?? ''} style={{ width: '100%' }} aria-label="Số lượng" data-testid={`sl-pq-${i}`} /><Button type="text" danger icon={<DeleteOutlined />} aria-label="Bỏ món" onClick={() => setParts(parts.filter((_, j) => j !== i))} /></div>)}
        <Button type="dashed" block icon={<PlusOutlined />} style={{ marginTop: 8 }} onClick={() => setParts([...parts, { item_id: null, sku_id: null, qty: 1 }])} data-testid="sl-pt-add">Thêm món</Button>
        {sum > 0 && <div className="sl-calc" style={{ marginTop: 8 }}><span>Mua lẻ từng món</span><b>{money(sum)} đ</b></div>}</div>}

      {goods && <label className="tv-l">Bảo hành<NumInput size="large" min={0} max={240} precision={0} value={v.warranty_months} onChange={(x) => up({ warranty_months: x ?? 0 })} addonAfter="tháng" style={{ width: '100%' }} /></label>}
      <label className="tv-sw"><span>Cho người bán sửa giá<div className="small muted">Tắt thì chỉ người có quyền Duyệt mới sửa được giá lúc bán</div></span><Switch checked={v.edit_price} onChange={(x) => up({ edit_price: x })} /></label>
      {p && <label className="tv-sw"><span>Đang bán</span><Switch checked={v.is_active} onChange={(x) => up({ is_active: x })} /></label>}
      <label className="tv-l" style={{ marginTop: 8 }}>Ghi chú<Input.TextArea autoSize={{ minRows: 1 }} maxLength={500} value={v.note} onChange={(e) => up({ note: e.target.value })} /></label>
    </Sheet>
  )
}
