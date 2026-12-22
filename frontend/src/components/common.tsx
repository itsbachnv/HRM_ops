import { Select, Tag, Upload, Button, message } from 'antd'
import { UploadOutlined, PaperClipOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import { api, fileUrl, qs } from '../api/client'

export function StatusTag({ map, v }: { map: Record<string, { t: string; c: string }>; v?: string | null }) {
  if (!v) return null
  const m = map[v]
  return <Tag color={m?.c}>{m?.t ?? v}</Tag>
}

export type EmpOption = { id: number; emp_code: string; full_name: string; emp_type: string; dept_id: number | null; dept_name: string; label: string }

export function useEmployees(feature: string, params: Record<string, any> = {}) {
  return useQuery({
    queryKey: ['emp-options', feature, params],
    queryFn: () => api.get<EmpOption[]>('/employees/options' + qs({ feature, ...params })),
    staleTime: 60_000,
  })
}

export function EmployeeSelect({ feature, value, onChange, multiple, type, placeholder, style, testId }: {
  feature: string; value?: any; onChange?: (v: any) => void; multiple?: boolean; type?: string; placeholder?: string; style?: any; testId?: string
}) {
  const q = useEmployees(feature, type ? { type } : {})
  return (
    <Select data-testid={testId} mode={multiple ? 'multiple' : undefined} showSearch allowClear value={value} onChange={onChange} style={{ minWidth: 220, ...style }}
      placeholder={placeholder ?? 'Chọn nhân viên'} loading={q.isLoading} optionFilterProp="label"
      options={(q.data ?? []).map((e) => ({ value: e.id, label: e.label }))} />
  )
}

export function useDepartments(feature: string) {
  return useQuery({
    queryKey: ['dept-options', feature],
    queryFn: () => api.get<{ id: number; code: string; name: string }[]>('/departments/options' + qs({ feature })),
    staleTime: 60_000,
  })
}

export function DeptSelect({ feature, value, onChange, style }: { feature: string; value?: any; onChange?: (v: any) => void; style?: any }) {
  const q = useDepartments(feature)
  return (
    <Select allowClear showSearch optionFilterProp="label" value={value} onChange={onChange} placeholder="Tất cả phòng ban" style={{ minWidth: 200, ...style }}
      options={(q.data ?? []).map((d) => ({ value: d.id, label: d.name }))} />
  )
}

export function useShifts() {
  return useQuery({ queryKey: ['shifts'], queryFn: () => api.get<any[]>('/shifts'), staleTime: 300_000 })
}

export function useCargoTypes() {
  return useQuery({ queryKey: ['cargo-types'], queryFn: () => api.get<any[]>('/cargo-types'), staleTime: 300_000 })
}

/** Ô chọn 1 file, giá trị là file_id. */
export function FileInput({ value, onChange, accept }: { value?: number | null; onChange?: (v: number | null) => void; accept?: string }) {
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <Upload accept={accept} showUploadList={false} customRequest={async ({ file, onSuccess, onError }) => {
        try {
          const fd = new FormData()
          fd.append('file', file as File)
          const r = await api.post<any[]>('/files', fd)
          onChange?.(r[0].id)
          onSuccess?.(r)
        } catch (e: any) {
          message.error(e.message)
          onError?.(e)
        }
      }}>
        <Button icon={<UploadOutlined />}>{value ? 'Đổi file' : 'Chọn file'}</Button>
      </Upload>
      {value ? (
        <>
          <a href={fileUrl(value)} target="_blank" rel="noreferrer"><PaperClipOutlined /> File #{value}</a>
          <Button size="small" type="text" danger onClick={() => onChange?.(null)}>Bỏ</Button>
        </>
      ) : null}
    </div>
  )
}

export function errMsg(e: any) {
  return e?.message ?? String(e)
}
