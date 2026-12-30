import type { Tool } from './FloorMap'
import type { ZoneKind } from './map'
import { RACK_KIND } from './wh'

const ICON: Record<string, string> = {
  PALLET: 'M3 3v18M21 3v18M3 11h18M3 20h18M6 6h5v5H6zM13 6h5v5h-5zM6 15h5v5H6z', SHELF: 'M4 3v18M20 3v18M4 7h16M4 13h16M4 19h16', CASSETTE: 'M3 3v18M21 3v18M3 5v5h18V5M3 14v5h18v-5',
  CANTILEVER: 'M12 3v18M5 21h14M4 8h16M4 15h16', FLOOR: 'M2 21h20M4 13h7v7H4zM4 5h7v7H4zM13 13h7v7h-7z', AREA: 'M4 6h16v12H4zM8 10h8M8 14h5',
  ROOM: 'M4 4h16v16H4zM4 14h6', ZONE: 'M4 4h4M11 4h3M17 4h3v3M20 10v4M20 17v3h-3M14 20h-4M7 20H4v-3M4 14v-4M4 7V4', GROUND: 'M3 8l9-4 9 4-9 4zM3 8v7l9 5 9-5V8', DOCK: 'M3 20V6h18v14M7 20v-9h10v9M7 15h10',
}
/** Bộ công cụ bên trái khi sửa sơ đồ: bấm một loại rồi kéo trên sơ đồ. Bấm lại lần nữa để thôi. */
export function Palette({ tool, setTool, racks, zones, busy }: { tool: Tool; setTool: (t: Tool) => void; /** Có quyền thêm vị trí ở 1717 */ racks: boolean; zones: Record<ZoneKind, [string, string]>; busy: boolean }) {
  const item = (id: string, label: string, t: Tool) => {
    const on = typeof tool === 'object' && ('put' in tool ? tool.put : tool.draw) === id
    return <button key={id} type="button" className={on ? 'on' : ''} aria-pressed={on} disabled={busy} data-testid={'wm-t-' + id} onClick={() => setTool(on ? 'select' : t)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[id]} /></svg>{label}</button>
  }
  return (
    <div className="wm-pal" role="toolbar" aria-label="Công cụ vẽ" aria-orientation="vertical">
      <h4>Vẽ kệ, khu</h4>
      {racks ? <>{Object.entries(RACK_KIND).map(([k, l]) => item(k, l, { put: k }))}{item('AREA', 'Khu chứa hàng', { put: 'AREA' })}</> : <p>Cần quyền thêm ở màn 1717</p>}
      <h4>Vẽ mặt bằng</h4>
      {(Object.keys(zones) as ZoneKind[]).map((k) => item(k, zones[k][0], { draw: k }))}
    </div>
  )
}
