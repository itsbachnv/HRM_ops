import { DesktopOutlined } from '@ant-design/icons'
import { setLook, usePick, type Look } from '../app/look'

const LOOKS: [Look, string][] = [['light', 'Sáng'], ['dark', 'Tối'], ['tet', 'Tết']]

/** Chọn giao diện, đặt trong menu tài khoản. */
export function LookPicker() {
  const pick = usePick()
  return (
    <div className="lk-box" role="group" aria-label="Giao diện">
      <b>Giao diện</b>
      <div className="lk-row">{LOOKS.map(([k, t]) => <button key={k} type="button" aria-pressed={pick === k} onClick={() => setLook(k)} data-testid={`look-${k}`}><span className={'lk-pic ' + k} aria-hidden="true"><i /><i /><i /></span>{t}</button>)}</div>
      <button type="button" className="lk-auto" aria-pressed={pick === 'auto'} onClick={() => setLook('auto')} data-testid="look-auto"><DesktopOutlined /><span>Theo máy<small>Tự sáng, tối theo cài đặt của máy</small></span></button>
    </div>
  )
}
