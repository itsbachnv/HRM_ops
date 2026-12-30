import { expect, it } from 'vitest'

const src = import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

it('khung trượt nào cũng có nút X', () => {
  const used = Object.entries(src).flatMap(([f, s]) => s.split(/<Popup\b/).slice(1).map((x) => ({ f, x: x.split('</Popup>')[0] })))
  expect(used.length).toBeGreaterThan(5)
  // Modal / Drawer có sẵn X: không được tắt đi, trừ ô tìm tính năng (tự vẽ X)
  expect(Object.entries(src).filter(([, s]) => /closable=\{false\}|closeIcon=\{(null|false)\}/.test(s) && !s.includes('data-testid="sheet-x"')).map(([f]) => f)).toEqual([])
  expect(used.filter((u) => !/<SheetHead|aria-label="Đóng"/.test(u.x)).map((u) => u.f)).toEqual([])
})

it('khung mở theo điều kiện đều bọc trong Keep để đóng có hiệu ứng', () => {
  const bare = Object.entries(src).flatMap(([f, s]) => [...s.matchAll(/(.{0,6})\{[^{}\n]*&& (?:\(\s*)?<[A-Z]\w+\b[^>]*?\bonClose=/g)].filter((m) => !m[1].endsWith('<Keep>')).map((m) => `${f}: ${m[0].slice(0, 80)}`))
  expect(bare).toEqual([])
})
