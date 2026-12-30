import { Checkbox, Empty, Segmented, Spin } from 'antd'
import { AppstoreOutlined, UnorderedListOutlined } from '@ant-design/icons'
import { useEffect, useState, type ReactNode } from 'react'
import { fileUrl } from '../api/client'
import { PictureOutlined } from '@ant-design/icons'

/** Kiểu xem lưới ảnh hay danh sách, nhớ theo từng màn trên máy này. Lần đầu là lưới. */
export function useView(code: string) {
  const key = 'view-' + code
  const [v, setV] = useState(() => (localStorage.getItem(key) === 'list' ? 'list' : 'grid'))
  return [v, (x: string) => { localStorage.setItem(key, x); setV(x) }] as const
}
export const ViewSwitch = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Segmented className="pg-v" value={value} onChange={(v) => onChange(String(v))} aria-label="Kiểu xem" options={[{ value: 'grid', icon: <AppstoreOutlined />, title: 'Lưới ảnh' }, { value: 'list', icon: <UnorderedListOutlined />, title: 'Danh sách' }]} data-testid="view" />
)

export type Tile = { id: number; pic: number | null; name: string; sub: ReactNode; main: ReactNode; foot?: ReactNode; tag?: { t: string; c: 'low' | 'out' | 'off' } | null }
export const TileTag = ({ tag }: { tag?: Tile['tag'] }) => (tag ? <span className={'pg-tag ' + tag.c}>{tag.t}</span> : null)
const STEP = 60

/** Lưới ảnh kiểu trang mua hàng: bấm để mở chi tiết, đánh dấu để làm hàng loạt. */
export function Tiles({ rows, loading, onOpen, keys, setKeys }: { rows: Tile[]; loading?: boolean; onOpen: (id: number) => void; keys?: number[]; setKeys?: (k: number[]) => void }) {
  const [n, setN] = useState(STEP)
  useEffect(() => setN(STEP), [rows.length])
  if (!rows.length) return <div className="card pad">{loading ? <Spin style={{ display: 'block', margin: 30 }} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có hàng nào khớp" />}</div>
  return <>
    <div className="pg" data-testid="tiles">{rows.slice(0, n).map((r) => {
      const on = keys?.includes(r.id)
      return <article key={r.id} className={'pg-c' + (on ? ' on' : '')}>
        <button type="button" className="pg-b" onClick={() => onOpen(r.id)}>
          <span className="pg-i">{r.pic ? <img src={fileUrl(r.pic)} alt="" loading="lazy" /> : <span className="pg-0"><PictureOutlined />Chưa có ảnh</span>}</span>
          <span className="pg-t"><b>{r.name}</b><small>{r.sub}</small><span className="pg-m"><span>{r.main}</span><TileTag tag={r.tag} /></span>{r.foot && <small>{r.foot}</small>}</span>
        </button>
        {setKeys && <label className="pg-k"><Checkbox checked={on} aria-label={`Chọn ${r.name}`} onChange={() => setKeys(on ? keys!.filter((k) => k !== r.id) : [...(keys ?? []), r.id])} /></label>}
      </article>
    })}</div>
    {rows.length > n && <button type="button" className="pg-more" onClick={() => setN(n + STEP)}>Xem thêm ({rows.length - n})</button>}
  </>
}

/** Khung ảnh lớn ở màn chi tiết, kèm dải ảnh nhỏ khi các biến thể có ảnh khác nhau. */
export function BigPhoto({ pic, more, onPick }: { pic: number | null; more?: { id: number; pic: number; name: string }[]; onPick?: (id: number) => void }) {
  return <div className="pd-i"><div className="pd-p">{pic ? <img src={fileUrl(pic)} alt="Ảnh hàng" data-testid="big-photo" /> : <span className="pg-0"><PictureOutlined />Chưa có ảnh</span>}</div>
    {more && more.length > 1 && <div className="pd-s">{more.map((x) => <button key={x.pic} type="button" className={x.pic === pic ? 'on' : ''} aria-label={`Ảnh ${x.name}`} onClick={() => onPick?.(x.id)}><img src={fileUrl(x.pic)} alt="" /></button>)}</div>}</div>
}
export const Specs = ({ rows }: { rows: (readonly [string, ReactNode] | false | null | undefined | '' | 0)[] }) => <dl className="pd-d">{rows.filter((r): r is readonly [string, ReactNode] => !!r && r[1] !== null && r[1] !== undefined && r[1] !== '').map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
