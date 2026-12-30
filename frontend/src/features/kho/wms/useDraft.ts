import { useEffect, useMemo, useState } from 'react'
import type { Drawing } from './map'

type Draft = { rev: number; now: Drawing; past: Drawing[]; next: Drawing[]; fresh: boolean }
// Bản đang sửa giữ ngoài màn hình: lỡ chuyển màn rồi quay lại vẫn còn, tải lại trang mới mất (trình duyệt có hỏi).
const drafts = new Map<number, Draft>()

/** Bản vẽ đang sửa của một sơ đồ: hoàn tác 100 bước, giữ lại khi rời màn. */
export function useDraft(scope: number | undefined) {
  const [, tick] = useState(0)
  const d = scope ? drafts.get(scope) : undefined
  const put = (v: Draft | null) => { if (!scope) return; if (v) drafts.set(scope, v); else drafts.delete(scope); tick((n) => n + 1) }
  const dirty = !!d && (d.fresh || d.past.length > 0)
  useEffect(() => {
    if (!dirty) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [dirty])
  return useMemo(() => ({
    draft: d?.now, rev: d?.rev ?? 0, dirty, steps: d?.past.length ?? 0, canUndo: !!d?.past.length, canRedo: !!d?.next.length,
    /** fresh: sơ đồ tự xếp chưa lưu lần nào, nên bấm Lưu được ngay */
    start: (now: Drawing, rev: number, fresh: boolean) => put({ now, rev, past: [], next: [], fresh }),
    change: (now: Drawing) => { const c = drafts.get(scope!); if (c) put({ ...c, now, past: [...c.past, c.now].slice(-100), next: [] }) },
    undo: () => { const c = drafts.get(scope!); if (c?.past.length) put({ ...c, now: c.past[c.past.length - 1], past: c.past.slice(0, -1), next: [c.now, ...c.next] }) },
    redo: () => { const c = drafts.get(scope!); if (c?.next.length) put({ ...c, now: c.next[0], next: c.next.slice(1), past: [...c.past, c.now] }) },
    stop: () => put(null),
  }), [d, scope, dirty])
}
