import { Checkbox, DatePicker, Input, InputNumber, Select, Switch, Tag } from 'antd'
import { NumInput } from '../NumInput'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { api, qs } from '../../api/client'
import { FileInput } from '../common'
import { sg, SuggestInput } from '../Suggest'
import { fdate, fdatetime, money, num } from '../../utils/format'

export type MetaField = {
  field_name: string
  label: string
  data_type: 'TEXT' | 'INT' | 'DECIMAL' | 'DATE' | 'DATETIME' | 'BOOL'
  ctrl_type: string
  seq: number
  group_name: string | null
  col_span: number
  list_show: boolean
  list_width: number | null
  list_sortable: boolean
  filter_show: boolean
  filter_op: 'EQ' | 'LIKE' | 'RANGE' | 'IN'
  form_show: boolean
  form_required: boolean
  form_readonly: boolean
  db_column: string | null
  default_value: string | null
  options_json: { v: string; t: string }[] | null
  lookup_search: string | null
  lookup_value: string | null
  lookup_text: string | null
  validate_regex: string | null
  is_sensitive: boolean
  /** Backend tính sẵn: ô chữ tự do có gợi ý nội dung đã nhập */
  suggest?: boolean | null
}

export type Meta = {
  code: string
  feature_code: string
  title: string
  pk_field: string
  page_size: number
  base_table: string | null
  m_title_field: string | null
  m_sub_fields: string | null
  m_right_field: string | null
  allow_add: boolean
  allow_edit: boolean
  allow_delete: boolean
  allow_export: boolean
  allow_import: boolean
  fields: MetaField[]
  perm: { ops: string; scope: string }
}

export function useLookup(code: string, f: MetaField, enabled = true) {
  return useQuery({
    queryKey: ['lookup', code, f.field_name],
    queryFn: () => api.get<{ value: string; label: string }[]>(`/meta/${code}/lookup/${f.field_name}`),
    enabled: enabled && (f.ctrl_type === 'LOOKUP' || f.ctrl_type === 'MLOOKUP'),
    staleTime: 60_000,
  })
}

/** Số tiền / khối lượng: hiển thị nhóm nghìn kiểu VN. Tọa độ (lat/lng) giữ nguyên dạng máy. */
const vnFmt = (f: MetaField) => f.data_type === 'DECIMAL' && !/^(lat|lng|latitude|longitude)$/.test(f.field_name)
const isNum = (f: MetaField) => f.data_type === 'INT' || f.data_type === 'DECIMAL'

/** Ô nhập theo ctrl_type. */
export function FieldInput({ code, f, value, onChange, disabled, placeholder }: { code: string; f: MetaField; value?: any; onChange?: (v: any) => void; disabled?: boolean; placeholder?: string }) {
  const lk = useLookup(code, f)
  const common = { disabled, 'data-testid': `fld-${f.field_name}` } as any
  switch (f.ctrl_type) {
    case 'TEXTAREA':
      return <SuggestInput textarea source={f.suggest ? sg.meta(code, f.field_name) : null} data-testid={`fld-${f.field_name}`} disabled={disabled} value={value} onChange={onChange} />
    case 'PASSWORD':
      return <Input.Password {...common} autoComplete="new-password" value={value} onChange={(e) => onChange?.(e.target.value)} />
    case 'NUMBER':
      return (
        vnFmt(f) ? <NumInput {...common} style={{ width: '100%' }} value={value} onChange={onChange} money={/salary|price|amount|debt/.test(f.field_name)} />
          : <InputNumber {...common} style={{ width: '100%' }} value={value} onChange={onChange} inputMode="decimal" />
      )
    case 'DATE':
      return <DatePicker {...common} style={{ width: '100%' }} format="DD/MM/YYYY" value={value ? dayjs(value) : null}
        onChange={(d) => onChange?.(d ? d.format('YYYY-MM-DD') : null)} />
    case 'DATETIME':
      return <DatePicker {...common} showTime style={{ width: '100%' }} format="DD/MM/YYYY HH:mm" value={value ? dayjs(value) : null}
        onChange={(d) => onChange?.(d ? d.format() : null)} />
    case 'SELECT':
      return <Select {...common} allowClear value={value ?? undefined} onChange={onChange} options={(f.options_json ?? []).map((o) => ({ value: o.v, label: o.t }))} />
    case 'LOOKUP':
      return <Select {...common} allowClear showSearch optionFilterProp="label" loading={lk.isLoading} value={value === null || value === undefined ? undefined : String(value)}
        onChange={onChange} options={lk.data ?? []} />
    case 'MLOOKUP': {
      const arr = Array.isArray(value) ? value : value ? String(value).split(',').filter(Boolean) : []
      return <Select {...common} mode="multiple" allowClear optionFilterProp="label" loading={lk.isLoading} value={arr} onChange={(v) => onChange?.(v)} options={lk.data ?? []} />
    }
    case 'CHECKBOX':
      return <Switch {...common} checked={value === true || value === 'true'} onChange={onChange} />
    case 'FILE':
      return <FileInput value={value} onChange={onChange} />
    default:
      if (f.suggest && f.data_type === 'TEXT') return <SuggestInput source={sg.meta(code, f.field_name)} data-testid={`fld-${f.field_name}`} disabled={disabled} value={value} onChange={onChange} />
      return <Input {...common} placeholder={placeholder} value={value} onChange={(e) => onChange?.(e.target.value)} inputMode={isNum(f) ? 'decimal' : undefined} />
  }
}

/** Hiển thị giá trị trên lưới / thẻ. */
export function renderValue(f: MetaField | undefined, v: any, lookupLabel?: string) {
  if (v === null || v === undefined || v === '') return ''
  if (!f) return String(v)
  if (f.ctrl_type === 'SELECT') {
    const o = f.options_json?.find((x) => x.v === String(v))
    return o ? <Tag>{o.t}</Tag> : String(v)
  }
  if (f.ctrl_type === 'MLOOKUP') return String(v).split(',').map((x) => <Tag key={x}>{x}</Tag>)
  if (f.data_type === 'BOOL') return v === true || v === 'true' ? '✓' : '—'
  if (f.data_type === 'DATE') return fdate(v)
  if (f.data_type === 'DATETIME') return fdatetime(v)
  if (f.data_type === 'DECIMAL') return Number.isInteger(Number(v)) ? money(v) : num(v)
  if (lookupLabel) return lookupLabel
  return String(v)
}

export function textValue(f: MetaField | undefined, v: any): string {
  if (v === null || v === undefined) return ''
  if (f?.ctrl_type === 'SELECT') return f.options_json?.find((x) => x.v === String(v))?.t ?? String(v)
  if (f?.data_type === 'DATE') return fdate(v)
  if (f?.data_type === 'DATETIME') return fdatetime(v)
  if (f?.data_type === 'DECIMAL') return money(v)
  if (f?.data_type === 'BOOL') return v ? 'Có' : 'Không'
  return String(v)
}

/** Ô lọc theo filter_op. Giá trị là chuỗi gửi lên server (f.xxx). */
export function FilterInput({ code, f, value, onChange }: { code: string; f: MetaField; value?: string; onChange: (v: string) => void }) {
  const lk = useLookup(code, f, f.filter_show)
  const tid = { 'data-testid': `flt-${f.field_name}` } as any
  const opts = f.ctrl_type === 'SELECT' ? (f.options_json ?? []).map((o) => ({ value: o.v, label: o.t })) : f.ctrl_type === 'LOOKUP' ? lk.data ?? [] : null
  if (f.data_type === 'BOOL')
    return <Select {...tid} allowClear value={value || undefined} onChange={(v) => onChange(v ?? '')} options={[{ value: 'true', label: 'Có' }, { value: 'false', label: 'Không' }]} placeholder="Tất cả" />
  if (f.filter_op === 'IN' && opts)
    return <Select {...tid} mode="multiple" allowClear maxTagCount="responsive" value={value ? value.split(',') : []} onChange={(v: string[]) => onChange(v.join(','))} options={opts} placeholder="Tất cả" />
  if (opts)
    return <Select {...tid} allowClear showSearch optionFilterProp="label" value={value || undefined} onChange={(v) => onChange(v ?? '')} options={opts} placeholder="Tất cả" />
  if (f.filter_op === 'RANGE' && (f.data_type === 'DATE' || f.data_type === 'DATETIME')) {
    const [a, b] = (value ?? '').split('..')
    return <DatePicker.RangePicker {...tid} format="DD/MM/YYYY" value={[a ? dayjs(a) : null, b ? dayjs(b) : null] as any}
      onChange={(r) => onChange(r ? `${r[0]?.format('YYYY-MM-DD') ?? ''}..${r[1]?.format('YYYY-MM-DD') ?? ''}` : '')} />
  }
  if (f.filter_op === 'RANGE') {
    const [a, b] = (value ?? '').split('..')
    return (
      <div style={{ display: 'flex', gap: 4 }}>
        <InputNumber placeholder="Từ" value={a ? Number(a) : null} onChange={(x) => onChange(`${x ?? ''}..${b ?? ''}`)} />
        <InputNumber placeholder="Đến" value={b ? Number(b) : null} onChange={(x) => onChange(`${a ?? ''}..${x ?? ''}`)} />
      </div>
    )
  }
  return <Input {...tid} allowClear value={value} onChange={(e) => onChange(e.target.value)} placeholder={f.filter_op === 'LIKE' ? 'Chứa…' : ''} />
}

export { Checkbox }
export const buildQuery = (filters: Record<string, string>, extra: Record<string, any>) => {
  const p: Record<string, any> = { ...extra }
  Object.entries(filters).forEach(([k, v]) => { if (v) p['f.' + k] = v })
  return qs(p)
}
