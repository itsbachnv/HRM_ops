/** Biểu tượng HRM-Ops: chữ H với thanh ngang là dấu tích (người + việc đã xong). Bản tĩnh: public/favicon.svg. */
export function LogoMark({ size = 32, inverse = false }: { size?: number; inverse?: boolean }) {
  const bg = inverse ? '#fff' : 'var(--logo,#1457d9)'
  const post = inverse ? 'var(--logo,#1457d9)' : '#fff'
  const tick = inverse ? 'var(--logo-2,#5b9bff)' : 'var(--logo-3,#9cc6ff)'
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" style={{ flex: 'none', display: 'block' }}>
      <rect width="64" height="64" rx="16" style={{ fill: bg }} />
      <path d="M20 30.5l10 5.5 14-9" fill="none" style={{ stroke: tick }} strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18.5 17v30M45.5 17v30" style={{ stroke: post }} strokeWidth="9" strokeLinecap="round" />
    </svg>
  )
}

export function Logo({ size = 32, inverse = false }: { size?: number; inverse?: boolean }) {
  return <span className={'logo' + (inverse ? ' inverse' : '')} style={{ fontSize: size * 0.62 }}><LogoMark size={size} inverse={inverse} /><b>HRM-<em>Ops</em></b></span>
}
