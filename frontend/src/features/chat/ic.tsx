/** Bộ biểu tượng nét mảnh dùng riêng cho phần tin nhắn. */
const P = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  pen: '<path d="M12 20h9M16.500 3.500a2.100 2.100 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  img: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.500"/><path d="m4 18 5-4 3 2 4-4 5 4"/>',
  send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  truck: '<path d="M2 6h12v11H2zM14 10h4l4 4v3h-8"/><circle cx="7" cy="18" r="2"/><circle cx="17.500" cy="18" r="2"/>',
  money: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.500c0-3-6-3-6 0s6 2 6 5-6 3-6 0"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.5-2.500 5.500-2.500 6 0M15 10h3M15 14h3"/>',
  box: '<path d="m12 3 8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9"/>',
  help: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="6" rx="1.500"/><rect x="17" y="13" width="4" height="6" rx="1.500"/>',
  all: '<path d="M4 21V5l8-2v18M12 9l8 2v10M2 21h20M7 8h2M7 12h2M7 16h2M15 14h2M15 17h2"/>',
  scale: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  task: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.500 12 2.500 2.500 4.500-5"/>',
  file: '<path d="M6 3h8l5 5v13H6zM14 3v5h5"/>',
  reply: '<path d="m9 6-6 6 6 6M3 12h10c5 0 8 2 8 7"/>',
  fwd: '<path d="m15 6 6 6-6 6M21 12H11c-5 0-8 2-8 7"/>',
  pin: '<path d="M9 3h6l-1 7 4 4H6l4-4zM12 14v7"/>',
  down: '<path d="M12 4v12M6 11l6 6 6-6M5 20h14"/>',
  chk: '<path d="m5 12 5 5 9-10"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  mute: '<path d="M6 17v-6a6 6 0 0 1 9-5M18 11v6l2 1H8M10 21h4M3 3l18 18"/>',
  undo: '<path d="m8 5-5 5 5 5M3 10h11a6 6 0 0 1 0 11H9"/>',
  bell: '<path d="M6 17v-6a6 6 0 0 1 12 0v6l2 1H4zM10 21h4"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-5 3-7 7-7s7 2 7 7M16 4.500a4 4 0 0 1 0 7M18 14.500c3 1 4 3 4 6.500"/>',
  bold: '<path d="M7 4h6a4 4 0 0 1 0 8H7zM7 12h7a4 4 0 0 1 0 8H7z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.500 6v.01M4.500 12v.01M4.500 18v.01"/>',
  text: '<path d="M4 18 9 6l5 12M6 14h6M16 18v-6M20 18v-6M16 14.500h4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  dots: '<path d="M5 12v.01M12 12v.01M19 12v.01"/>',
  tool: '<path d="M14 7a4 4 0 0 1 5-4l-2.500 2.500 2 2L21 5a4 4 0 0 1-5.500 5L8 17.500A2.100 2.100 0 0 1 5 14.500L12.500 7"/>',
  shop: '<path d="M4 10v10h16V10M3 10l2-6h14l2 6zM10 20v-6h4v6"/>',
}
export type IcName = keyof typeof P

export function Ic({ n, s = 24, w = 1.8 }: { n: IcName; s?: number; w?: number }) {
  return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: P[n] }} />
}
