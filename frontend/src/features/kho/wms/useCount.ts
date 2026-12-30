import { App } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { markKey, withMarks, type CountData, type Mark } from './count'

type Marks = Record<string, Mark>
const box = (id: number) => `wh.count.${id}`
const load = (id: number): Marks => { try { return JSON.parse(localStorage.getItem(box(id)) ?? '{}') } catch { return {} } }

/**
 * Một phiếu kiểm kê đang mở. Số đếm ghi vào máy trước rồi mới gửi: mất mạng vẫn đếm tiếp được, có mạng lại thì tự gửi,
 * kèm khoảng thời gian đã trôi qua để máy chủ biết đúng lúc đếm.
 */
export function useCount(id: number) {
  const { message } = App.useApp()
  const qc = useQueryClient()
  const key = ['wh', 'count', id]
  const q = useQuery({ queryKey: key, queryFn: () => api.get<CountData>(`/wh/counts/${id}`), refetchInterval: (x) => (x.state.data?.count.status === 'DRAFT' ? 20_000 : false) })
  const [marks, setMarks] = useState<Marks>(() => load(id))
  const [offline, setOffline] = useState(false)
  const live = useRef({ marks, busy: false, off: false, timer: undefined as ReturnType<typeof setTimeout> | undefined })
  const keep = (m: Marks) => { live.current.marks = m; if (Object.keys(m).length) localStorage.setItem(box(id), JSON.stringify(m)); else localStorage.removeItem(box(id)); if (!live.current.off) setMarks(m) }
  const send = async (ms: Mark[]) => {
    const r = await api.post<CountData>(`/wh/counts/${id}/marks`, { marks: ms.map(({ t, ...m }) => ({ ...m, age: Math.max(0, (Date.now() - t) / 1000) })) })
    const m = { ...live.current.marks }
    ms.forEach((x) => { if (m[markKey(x)]?.t === x.t) delete m[markKey(x)] })
    qc.setQueryData(key, r); keep(m)
  }
  /** Máy chủ từ chối hẳn (không phải lỗi mạng): giữ lại cũng không gửi được. */
  const refused = (e: any) => e?.status >= 400 && e.status < 500 && ![401, 408, 429].includes(e.status)
  const flush = async (): Promise<boolean> => {
    const s = live.current, ms = Object.values(s.marks)
    clearTimeout(s.timer)
    if (s.busy) { s.timer = setTimeout(flush, 300); return false }
    if (!ms.length) return true
    s.busy = true
    try {
      try { await send(ms) } catch (e: any) {
        if (!refused(e)) throw e
        let why = e.message // một số đếm hỏng không được kéo theo các số còn lại
        for (const m of ms) try { await send([m]) } catch (x: any) { if (!refused(x)) throw x; why = x.message; const left = { ...s.marks }; delete left[markKey(m)]; keep(left) }
        message.error(why); q.refetch()
      }
      setOffline(false)
    } catch { if (!s.off) setOffline(true) } finally { s.busy = false }
    const left = Object.keys(s.marks).length
    if (left && !s.off) s.timer = setTimeout(flush, navigator.onLine ? 4000 : 15_000)
    return !left
  }
  const put = (...ms: Omit<Mark, 't'>[]) => {
    const t = Date.now(), m = { ...live.current.marks }
    ms.forEach((x) => { const k = { ...x, t }; m[markKey(k)] = k })
    keep(m); clearTimeout(live.current.timer); live.current.timer = setTimeout(flush, 700)
  }
  useEffect(() => {
    const s = live.current
    s.off = false; flush()
    window.addEventListener('online', flush)
    return () => { s.off = true; window.removeEventListener('online', flush); flush() }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Các việc khác trên phiếu: gửi hết số đếm trước đã. */
  const act = useMutation({
    mutationFn: async (f: () => Promise<CountData>) => { await flush(); return f() },
    onSuccess: (r) => { qc.setQueryData(key, r) }, onError: (e: any) => { message.error(e.message, 5); q.refetch() },
  })
  const data = useMemo(() => q.data && withMarks(q.data, marks), [q.data, marks])
  return { q, data, put, flush, act, waiting: Object.keys(marks).length, offline }
}
