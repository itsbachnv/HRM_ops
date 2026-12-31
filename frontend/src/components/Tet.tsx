import { useLook } from '../app/look'
import { tetLine } from '../app/tet'

const P5 = [0, 72, 144, 216, 288]
const Bloom = ({ x, y, r, t = 0 }: { x: number; y: number; r: number; t?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${t}) scale(${r / 20})`}>
    {P5.map((a) => <path key={a} d="M0 0C-11 -6 -11 -20 0 -20C11 -20 11 -6 0 0Z" fill="#ffd23f" stroke="#f2a900" strokeWidth="1.2" transform={`rotate(${a})`} />)}
    {P5.map((a) => <path key={a} d="M0 0V-8" stroke="#a8321a" strokeWidth="1.4" strokeLinecap="round" transform={`rotate(${a + 36})`} />)}
    <circle r="2.6" fill="#a8321a" />
  </g>
)

/** Cành mai trang trí, chỉ hiện ở giao diện Tết. */
export function Mai() {
  if (useLook() !== 'tet') return null
  return (
    <svg className="mai" viewBox="0 0 240 120" aria-hidden="true">
      <g fill="none" stroke="#5a1a12" strokeLinecap="round"><path d="M240 -6C196 24 176 40 128 46C96 50 70 62 48 86" strokeWidth="6" /><path d="M176 34C166 58 160 74 164 98" strokeWidth="4" /><path d="M128 46C112 34 98 26 78 24" strokeWidth="3.500" /><path d="M208 14C214 40 216 54 210 76" strokeWidth="3" /></g>
      <Bloom x={176} y={36} r={21} t={10} /><Bloom x={126} y={48} r={17} t={40} /><Bloom x={164} y={100} r={15} /><Bloom x={76} y={24} r={13} t={20} /><Bloom x={50} y={86} r={14} t={60} /><Bloom x={212} y={78} r={13} t={30} /><Bloom x={222} y={10} r={15} />
      {[[98, 56, 4.5], [150, 66, 4], [190, 58, 4], [100, 30, 3.5], [62, 68, 3.5]].map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} fill="#ffd23f" />)}
    </svg>
  )
}

export function TetLine() {
  const on = useLook() === 'tet', s = on ? tetLine(new Date()) : ''
  return s ? <span className="tet-ln" data-testid="tet-line">{s}</span> : null
}
