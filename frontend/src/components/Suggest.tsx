import { App, AutoComplete, Input } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../api/client'
import { useAuth } from '../app/auth'

/**
 * Nguồn gợi ý:
 *  - sg.key('adj.reason')        → GET /api/suggest/adj.reason       (màn tự viết, khai báo ở backend internal/suggest)
 *  - sg.meta('1201', 'note')     → GET /api/suggest/meta/1201/note   (màn Meta CRUD, theo phạm vi dữ liệu)
 * Mẫu nội dung của từng ô sửa ở màn 1007 (khóa 'adj.reason' / 'meta:1201.note').
 */
export const sg = {
  key: (k: string) => `/suggest/${k}`,
  meta: (code: string, field: string) => `/suggest/meta/${code}/${field}`,
}

/** Đường dẫn nguồn → khóa mẫu ở 1007. */
export function templateKey(source: string) {
  const m = source.match(/^\/suggest\/meta\/([^/]+)\/([^/]+)$/)
  return m ? `meta:${m[1]}.${m[2]}` : source.replace(/^\/suggest\//, '')
}

type Item = { value: string; kind: 'T' | 'H' }

function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = useState(v)
  useEffect(() => {
    const t = setTimeout(() => setD(v), ms)
    return () => clearTimeout(t)
  }, [v, ms])
  return d
}

type Props = {
  /** Đường dẫn nguồn gợi ý (dùng sg.key / sg.meta). Không có → ô nhập thường. */
  source?: string | null
  value?: string | null
  onChange?: (v: string) => void
  textarea?: boolean
  rows?: number
  placeholder?: string
  disabled?: boolean
  maxLength?: number
  style?: CSSProperties
  size?: 'small' | 'middle' | 'large'
  autoFocus?: boolean
  'data-testid'?: string
  onPressEnter?: () => void
}

/**
 * Ô chữ có gợi ý: mẫu nội dung (màn 1007) + các nội dung đã từng nhập (dùng nhiều nhất trước).
 * Bấm vào ô là hiện gợi ý; gõ để lọc (không phân biệt dấu). Chọn gợi ý = điền cả câu, vẫn sửa tiếp được.
 */
export function SuggestInput({ source, value, onChange, textarea, rows = 3, placeholder, disabled, maxLength, style, size, autoFocus, onPressEnter, ...rest }: Props) {
  const [focused, setFocused] = useState(false)
  const { can } = useAuth()
  const { message } = App.useApp()
  const nav = useNavigate()
  const qc = useQueryClient()
  const text = value ?? ''
  const q = useDebounced(text.length > 60 ? '' : text) // câu dài: không lọc nữa, chỉ hiện gợi ý phổ biến
  const sug = useQuery({
    queryKey: ['suggest', source, q],
    queryFn: () => api.get<Item[]>(source + qs({ q })),
    enabled: !!source && focused && !disabled,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })
  const testId = rest['data-testid']
  const input = textarea
    ? <Input.TextArea rows={rows} placeholder={placeholder} maxLength={maxLength} data-testid={testId} autoFocus={autoFocus} size={size} />
    : <Input placeholder={placeholder} maxLength={maxLength} data-testid={testId} autoFocus={autoFocus} size={size}
        onPressEnter={onPressEnter ? () => onPressEnter() : undefined} />
  if (!source || disabled) {
    return textarea
      ? <Input.TextArea rows={rows} placeholder={placeholder} maxLength={maxLength} data-testid={testId} disabled={disabled} value={text} onChange={(e) => onChange?.(e.target.value)} style={style} size={size} />
      : <Input placeholder={placeholder} maxLength={maxLength} data-testid={testId} disabled={disabled} value={text} onChange={(e) => onChange?.(e.target.value)} style={style} size={size} />
  }
  const items = (sug.data ?? []).filter((s) => s.value !== text)
  const opt = (s: Item) => ({ value: s.value, label: <span className="sg-opt" title={s.value}>{s.value}</span> })
  const tpl = items.filter((s) => s.kind === 'T')
  const his = items.filter((s) => s.kind === 'H')
  const options = [
    ...(tpl.length ? [{ label: <span className="sg-grp">Mẫu</span>, options: tpl.map(opt) }] : []),
    ...(his.length ? [{ label: <span className="sg-grp">Đã dùng gần đây</span>, options: his.map(opt) }] : []),
  ]
  const canTpl = can('1007', 'A')
  const isTpl = (sug.data ?? []).some((s) => s.kind === 'T' && s.value.trim().toLowerCase() === text.trim().toLowerCase())
  const saveTpl = async () => {
    try {
      await api.post('/suggest/templates', { key: templateKey(source), content: text })
      message.success('Đã lưu làm mẫu — sửa / sắp xếp ở màn 1007')
      qc.invalidateQueries({ queryKey: ['suggest', source] }); qc.invalidateQueries({ queryKey: ['crud', '1007'] })
    } catch (e: any) {
      message.error(e.message)
    }
  }
  const footer = (canTpl || can('1007', 'V')) && (
    <div className="sg-foot" onMouseDown={(e) => e.preventDefault()}>
      {canTpl && text.trim() && !isTpl && <a onClick={saveTpl} data-testid="sg-save-template">+ Lưu nội dung này làm mẫu</a>}
      <a className="muted" onClick={() => nav('/f/1007')}>Quản lý mẫu</a>
    </div>
  )
  return (
    <AutoComplete
      value={text}
      onChange={(v) => onChange?.(v)}
      options={options}
      style={{ width: '100%', ...style }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      defaultActiveFirstOption={false} // Enter = xuống dòng / gửi, không tự chọn gợi ý
      popupClassName="sg-pop"
      dropdownRender={(menu) => <>{menu}{footer}</>}
      notFoundContent={footer ? <span className="small muted">Chưa có gợi ý</span> : null}
    >
      {input}
    </AutoComplete>
  )
}
