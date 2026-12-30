import { Button, Checkbox, Empty, Spin, Table, type TableProps } from 'antd'
import { DownOutlined, RightOutlined, UpOutlined } from '@ant-design/icons'
import type { ColumnType, TableRef } from 'antd/es/table'
import { isValidElement, useRef, useState, type ReactNode } from 'react'
import { useMobile } from '../app/useMobile'
import { Fold, Keep, useRise } from '../app/motion'

/**
 * Vai trò của cột khi hiện dạng thẻ trên mobile:
 * title = dòng đậm · sub = dòng phụ · right = số chính góc phải · tag = nhãn dưới số chính · media = ảnh bên trái
 * wide = nhãn + giá trị hết chiều ngang · more = ẩn sau “Xem thêm” · action = nút ở cuối thẻ · hide = bỏ
 * Không khai báo = ô nhãn/giá trị trong lưới 2 cột.
 */
type Role = 'title' | 'sub' | 'right' | 'tag' | 'media' | 'wide' | 'more' | 'action' | 'hide'
export type DataColumn<T = any> = ColumnType<T> & { m?: Role; mRender?: (v: any, row: T, i: number) => ReactNode }

type Props<T> = Omit<TableProps<T>, 'columns'> & {
  columns: DataColumn<T>[]
  /** Dòng tổng trên mobile (desktop dùng `summary`). */
  mSummary?: [string, ReactNode][]
}

/** Nội dung rỗng (kể cả bọc trong <b>, <span>) thì không hiện nhãn cho đỡ rối. */
function isEmpty(n: ReactNode): boolean {
  if (n === null || n === undefined || n === '' || n === '—' || typeof n === 'boolean') return true
  if (Array.isArray(n)) return n.every(isEmpty)
  if (isValidElement<{ children?: ReactNode }>(n) && typeof n.type === 'string' && n.type !== 'img' && n.type !== 'input') return isEmpty(n.props.children)
  return false
}

function resolveRoles<T>(columns: DataColumn<T>[]): { c: DataColumn<T>; role?: Role }[] {
  const out = columns.map((c) => ({ c, role: c.m ?? (!c.title || c.title === 'Thao tác' ? ('action' as Role) : undefined) }))
  if (!out.some((x) => x.role === 'title')) { const f = out.find((x) => !x.role); if (f) f.role = 'title' }
  if (!out.some((x) => x.role === 'right')) { const r = [...out].reverse().find((x) => !x.role && x.c.align === 'right'); if (r) r.role = 'right' }
  return out
}

/** Bảng dùng chung: desktop là bảng, mobile là danh sách thẻ — không phải kéo ngang. */
export function DataTable<T extends object = any>(props: Props<T>) {
  const mobile = useMobile()
  if (mobile) return <CardList {...props} />
  return <WideTable {...props} />
}

function WideTable<T extends object>({ mSummary: _, ...rest }: Props<T>) {
  const ref = useRef<TableRef>(null)
  useRise(() => ref.current?.nativeElement.querySelector('.ant-table-tbody'), (rest.dataSource?.length ?? 0) > 0)
  return <Table<T> ref={ref} {...rest} />
}

function CardList<T extends object>({ columns, dataSource, rowKey, loading, onRow, rowClassName, rowSelection, expandable, pagination, mSummary }: Props<T>) {
  const step = Math.max(20, (pagination && pagination.pageSize) || 20)
  const [limit, setLimit] = useState(step)
  const all = dataSource ?? []
  const rows = pagination === false ? all : all.slice(0, limit)
  const cols = resolveRoles(columns)
  const keyOf = (r: T, i: number) => (typeof rowKey === 'function' ? rowKey(r, i) : (r as any)[(rowKey as string) ?? 'key'])
  const box = useRef<HTMLDivElement>(null)
  useRise(() => box.current, all.length > 0)
  return (
    <Spin spinning={!!loading}>
      <div className="dt" ref={box}>
        {rows.map((r, i) => {
          const k = keyOf(r, i)
          return <Card key={k} k={k} row={r} i={i} cols={cols} onClick={onRow?.(r, i)?.onClick as any} rowSelection={rowSelection}
            className={typeof rowClassName === 'function' ? rowClassName(r, i, 0) : rowClassName}
            detail={expandable?.expandedRowRender ? (open) => expandable.expandedRowRender!(r, i, 0, open) : undefined} />
        })}
        {all.length === 0 && !loading && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có dữ liệu" />}
        {all.length === 0 && !!loading && <div style={{ height: 90 }} />}
        {rows.length < all.length && <div className="dt-foot"><Button block onClick={() => setLimit(limit + step)}>Xem thêm ({all.length - rows.length})</Button></div>}
        {mSummary && all.length > 0 && <div className="dt-sum">{mSummary.map(([l, v]) => <div key={l}><span>{l}</span><b>{v}</b></div>)}</div>}
      </div>
    </Spin>
  )
}

function Card<T extends object>({ k, row, i, cols, onClick, className, rowSelection, detail }: {
  k: any; row: T; i: number; cols: { c: DataColumn<T>; role?: Role }[]; onClick?: (e: any) => void; className?: string
  rowSelection?: TableProps<T>['rowSelection']; detail?: (open: boolean) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const items = cols.filter((x) => x.role !== 'hide').map(({ c, role }, n) => {
    const v = c.dataIndex === undefined ? undefined : (row as any)[c.dataIndex as string]
    const node = (c.mRender ? c.mRender(v, row, i) : c.render ? c.render(v, row, i) : v) as ReactNode
    return { n, role, label: c.title as ReactNode, node }
  }).filter((x) => !isEmpty(x.node))
  const of = (role?: Role) => items.filter((x) => x.role === role)
  const field = (x: (typeof items)[number]) => <div key={x.n} className={'dt-f' + (x.role === 'wide' ? ' wide' : '')}><span className="k">{x.label}</span><div className="v">{x.node}</div></div>
  const fields = items.filter((x) => !x.role || x.role === 'wide')
  const more = of('more'), subs = of('sub'), right = of('right'), tags = of('tag'), acts = of('action'), media = of('media')
  // Bấm vào nút / ô chọn / hộp xác nhận không được mở dòng
  const stop = { onClick: (e: any) => e.stopPropagation() }
  const keys = rowSelection?.selectedRowKeys ?? []
  const box = rowSelection?.getCheckboxProps?.(row)
  return (
    <div className={'dt-card ' + (className ?? '') + (onClick ? ' tap' : '')} data-row-key={k} onClick={onClick} tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick && ((e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onClick(e) })}>
      <div className="dt-h">
        {rowSelection && <span className="dt-ck" {...stop}><Checkbox {...(box as any)} checked={keys.includes(k)} aria-label="Chọn dòng"
          onChange={(e) => { const next = e.target.checked ? [...keys, k] : keys.filter((x) => x !== k); rowSelection.onChange?.(next, [], { type: 'single' }) }} /></span>}
        {media.map((x) => <span key={x.n} {...stop}>{x.node}</span>)}
        <div className="dt-t">
          {of('title').map((x) => <div key={x.n} className="tt">{x.node}</div>)}
          {subs.length > 0 && <div className="st">{subs.map((x, n) => <span key={x.n}>{n > 0 && ' · '}{x.node}</span>)}</div>}
        </div>
        {(right.length > 0 || tags.length > 0) && <div className="dt-r">
          {right.map((x) => <div key={x.n}><div className="k">{x.label}</div><div className="num1">{x.node}</div></div>)}
          {tags.map((x) => <div key={x.n}>{x.node}</div>)}
        </div>}
        {onClick && <RightOutlined className="dt-go" />}
      </div>
      {(fields.length > 0 || (open && more.length > 0)) && <div className="dt-g">{fields.map(field)}{open && more.map(field)}</div>}
      <Keep>{open && detail && <Fold><div className="dt-d" {...stop}>{detail(true)}</div></Fold>}</Keep>
      {(acts.length > 0 || more.length > 0 || detail) && (
        <div className="dt-a" {...stop}>
          {(more.length > 0 || detail) && <Button size="small" type="text" icon={open ? <UpOutlined /> : <DownOutlined />} onClick={() => setOpen(!open)}>{open ? 'Thu gọn' : detail ? 'Chi tiết' : 'Xem thêm'}</Button>}
          <span style={{ flex: 1 }} />
          {acts.map((x) => <span key={x.n}>{x.node}</span>)}
        </div>
      )}
    </div>
  )
}
