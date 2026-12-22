import type { ReactNode } from 'react'
import { useMobile } from '../app/useMobile'

export function PageHeader({ code, title, desc, actions }: { code?: string; title: ReactNode; desc?: ReactNode; actions?: ReactNode }) {
  const mobile = useMobile()
  if (mobile) {
    return actions ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>{actions}</div> : null
  }
  return (
    <div className="ph">
      <div>
        <h1>
          {code && <span className="code">{code}</span>}
          {title}
        </h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="acts">{actions}</div>}
    </div>
  )
}
