import { describe, expect, it } from 'vitest'
import { change, diff, merge, type PermRow } from './perm'

const g: PermRow = { feature_code: '2004', module_code: '20', module_name: 'Bán hàng', name: 'Bán tại quầy', screen_type: 'CUSTOM', off: false, V: true, A: true, E: false, D: false, P: false, X: false, scope: 'SELF' }
describe('quyền riêng từng người', () => {
  it('giống nhóm thì không ghi gì', () => expect(diff(g, { ...g })).toBeNull())
  it('chỉ ghi chỗ khác nhóm, áp lại ra đúng như đã chọn', () => {
    const n = change(change(g, { P: true, scope: 'ALL' }), { A: false }), o = diff(g, n)!
    expect(o).toEqual({ feature_code: '2004', V: null, A: false, E: null, D: null, P: true, X: null, scope: 'ALL' })
    expect(merge(g, o)).toEqual(n)
  })
  it('bỏ Xem thì mất hết thao tác', () => {
    const n = change(g, { V: false })
    expect([n.V, n.A]).toEqual([false, false]); expect(merge(g, diff(g, n)!)).toEqual(n)
  })
  it('màn kho bật lên thì phạm vi là Tất cả', () => expect(change({ ...g, feature_code: '1718', V: false, A: false }, { V: true }).scope).toBe('ALL'))
  it('bật Duyệt ở màn nhóm không có thì tự có Xem', () => {
    const none = { ...g, V: false, A: false }
    expect(diff(none, change(none, { P: true }))).toMatchObject({ V: true, P: true, A: null })
  })
})
