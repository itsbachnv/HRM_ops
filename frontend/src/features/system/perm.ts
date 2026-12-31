// Tính quyền ở màn 1002 (tách riêng để kiểm thử).
export type Op = 'V' | 'A' | 'E' | 'D' | 'P' | 'X'
export type PermRow = { feature_code: string; module_code: string; module_name: string; name: string; screen_type: string; off: boolean; scope: string } & Record<Op, boolean>
export type Own = { feature_code: string; scope: string | null } & Record<Op, boolean | null>
export const OPS: [Op, string][] = [['V', 'Xem'], ['A', 'Thêm'], ['E', 'Sửa'], ['D', 'Xóa'], ['P', 'Duyệt'], ['X', 'Xuất']]

/** Màn dữ liệu chung (kho, nhà cung cấp, công nợ khách): máy chủ chỉ cho vào khi phạm vi là Tất cả. */
export const onlyAll = (code: string) => code.startsWith('17') || code === '1904' || code === '2002'

/** Bật thao tác bất kỳ thì phải xem được; bỏ Xem thì bỏ hết. */
export const change = (r: PermRow, patch: Partial<PermRow>): PermRow => {
  const n = { ...r, ...patch }
  if (patch.V === false) Object.assign(n, { A: false, E: false, D: false, P: false, X: false })
  if (OPS.some(([k]) => k !== 'V' && patch[k])) n.V = true
  if (n.V && !r.V && onlyAll(r.feature_code)) n.scope = 'ALL'
  return n
}
/** Quyền nhóm + quyền riêng = quyền có hiệu lực. */
export const merge = (g: PermRow, o?: Own): PermRow => {
  const n = { ...g, scope: o?.scope ?? g.scope }
  for (const [k] of OPS) n[k] = o?.[k] ?? g[k]
  if (!n.V) for (const [k] of OPS) n[k] = false
  return n
}
/** Chỗ nào khác quyền nhóm mới là quyền riêng, còn lại để trống (theo nhóm). */
export const diff = (g: PermRow, n: PermRow): Own | null => {
  const o = { feature_code: g.feature_code, scope: n.V && n.scope !== g.scope ? n.scope : null } as Own
  for (const [k] of OPS) o[k] = n[k] === g[k] ? null : n[k]
  return o.scope || OPS.some(([k]) => o[k] !== null) ? o : null
}
