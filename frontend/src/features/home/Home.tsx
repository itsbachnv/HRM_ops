import { useLook } from '../../app/look'
import { Mai, TetLine } from '../../components/Tet'
import { useQuery } from '@tanstack/react-query'
import { ClockCircleOutlined, EditOutlined } from '@ant-design/icons'
import { Button, Empty, List, Tag } from 'antd'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api/client'
import { useAuth } from '../../app/auth'
import { useMobile } from '../../app/useMobile'
import { PageHeader } from '../../components/PageHeader'
import { FeatureIcon } from '../../layout/icons'
import { useMobileTabs } from '../../layout/tabs'
import { useBadges } from '../../layout/DesktopShell'
import { MAX_QUICK, QuickEditor } from './QuickEditor'
import { ATT_STATUS, fdate, money, num, PRIORITY } from '../../utils/format'
import { Keep } from '../../app/motion'

/** Ô mở nhanh mặc định trên điện thoại (khi người dùng chưa tự chọn): việc hay làm nhất trước, bỏ những màn đã có ở thanh dưới. */
const QUICK = ['1301', '1108', '1505', '2004', '2010', '2001', '2007', '1401', '1502', '1102', '1604', '1302', '1603', '1605', '2002', '1404', '1009', '1506', '1103', '1304', '1201', '1901', '1802']

function MobileTop({ d }: { d: any }) {
  const { me, can, moduleOn, features } = useAuth()
  const nav = useNavigate()
  const badges = useBadges().data ?? {}
  const att = d.today_att
  const [shift, ...hours] = d.today_shift ? String(d.today_shift).split(' ') : []
  const showShift = !!me?.employee_id && (moduleOn('11') || moduleOn('13'))
  const [edit, setEdit] = useState(false)
  const tabCodes = useMobileTabs().map((t) => t.code)
  const all = features.filter((f) => f.screen_type !== 'PERM')
  const rank = (c: string) => { const i = QUICK.indexOf(c); return i < 0 ? QUICK.length : i }
  // Bỏ ô không còn quyền hoặc phân hệ đã tắt; không còn ô nào thì về mặc định
  const mine = (me?.home_quick ?? []).flatMap((c) => all.find((f) => f.code === c) ?? [])
  const quick = mine.length ? mine : all.filter((f) => !tabCodes.includes(f.code)).sort((a, b) => rank(a.code) - rank(b.code)).slice(0, MAX_QUICK)
  return (
    <>
      <section className={'mh' + (showShift ? '' : ' bare')}>
        <Mai />
        <p>{dayjs().format('dddd, DD/MM/YYYY').replace(/^./, (c) => c.toUpperCase())}</p>
        <h1>Xin chào, {me?.employee_name || me?.username}</h1>
        <TetLine />
      </section>
      {showShift && (
        <section className="mh-shift">
          <div className="r">
            <div>
              <div className="small muted">Ca hôm nay</div>
              {moduleOn('13') && <div className="v">{shift ?? 'Nghỉ'}</div>}
              {moduleOn('13') && <div className="small muted">{shift ? hours.join(' ') : 'Không có lịch ca'}</div>}
            </div>
            {moduleOn('11') && (att?.status ? <span className={'pill ' + ({ PRESENT: 'p-ok', HALF: 'p-warn', ABSENT: 'p-bad', LEAVE: 'p-leave' } as Record<string, string>)[att.status]}>{ATT_STATUS[att.status]?.t}{att.check_in ? ` · vào ${att.check_in}` : ''}</span> : <span className="pill p-mute">Chưa chấm công</span>)}
          </div>
          {moduleOn('11') && can('1101') && <Button type="primary" icon={<ClockCircleOutlined />} onClick={() => nav('/f/1101')}>{att?.check_in ? 'Xem chấm công' : 'Đi tới chấm công'}</Button>}
        </section>
      )}
      {all.length > 0 && (
        <div className="mq-box">
        <div className="mq-h"><b>Mở nhanh</b><button onClick={() => setEdit(true)}><EditOutlined /> Tùy chỉnh</button></div>
        <nav className="mq" aria-label="Mở nhanh">
          {quick.map((f) => (
            <button key={f.code} onClick={() => nav(f.route || `/f/${f.code}`)}>
              <span className="ic"><FeatureIcon code={f.code} /></span>
              <span className="tx">{f.name}</span>
              {badges[f.code] ? <span className="n">{badges[f.code]}</span> : null}
            </button>
          ))}
        </nav>
        </div>
      )}
      <Keep>{edit && <QuickEditor all={all} current={quick.map((f) => f.code)} onClose={() => setEdit(false)} />}</Keep>
    </>
  )
}

export function HomePage() {
  const look = useLook()
  const { me, can, moduleOn, features } = useAuth()
  const nav = useNavigate()
  const mobile = useMobile()
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<any>('/dashboard') })
  const tq = useQuery({ queryKey: ['tasks', 'mine-open'], queryFn: () => api.get<any[]>('/tasks?view=mine&status=NEW,DOING'), enabled: !!me?.employee_id && (can('1303') || can('1302')) })
  const d = q.data ?? {}
  const att = d.today_att
  const shift = d.today_shift
  return (
    <div>
      {mobile && <MobileTop d={d} />}
      {!mobile && look === 'tet' ? <section className="tet-ban"><Mai /><h1>Xin chào, {me?.employee_name || me?.username}</h1><p>Hôm nay {fdate(new Date())}. Gõ Ctrl+K rồi nhập mã tính năng để mở nhanh.</p><TetLine /></section> : <PageHeader title={`Xin chào, ${me?.employee_name || me?.username}`} desc={`Hôm nay ${fdate(new Date())}. Gõ Ctrl+K rồi nhập mã tính năng để mở nhanh.`} />}
      <div className="grid-stats" style={{ marginBottom: 18 }}>
        {!mobile && me?.employee_id && (moduleOn('11') || moduleOn('13')) && (
          <div className="stat" onClick={() => nav(moduleOn('11') ? '/f/1101' : '/f/1301')} style={{ cursor: 'pointer' }}>
            <div className="l">Ca hôm nay</div>
            {moduleOn('13') && <><div className="v">{shift ? String(shift).split(' ')[0] : 'Nghỉ'}</div>
            <div className="small muted">{shift ? String(shift).split(' ').slice(1).join(' ') : 'Không có lịch ca'}</div></>}
            {moduleOn('11') && <div style={{ marginTop: 6 }}>{att?.status ? <Tag color={ATT_STATUS[att.status]?.c}>{ATT_STATUS[att.status]?.t}{att.check_in ? ` · vào ${att.check_in}` : ''}</Tag> : <Tag>Chưa chấm công</Tag>}</div>}
          </div>
        )}
        {d.att_today && (
          <div className="stat" onClick={() => nav('/f/1102')} style={{ cursor: 'pointer' }}>
            <div className="l">Chấm công hôm nay (phạm vi của bạn)</div>
            <div className="v">{d.att_today.present}/{d.att_today.total}</div>
            <div className="small muted">vắng {d.att_today.absent} · chưa chấm {d.att_today.not_yet}</div>
          </div>
        )}
        {d.vehicles_today && (
          <div className="stat" onClick={() => nav('/f/1504')} style={{ cursor: 'pointer' }}>
            <div className="l">Xe hàng hôm nay</div>
            <div className="v">{d.vehicles_today.count} xe</div>
            <div className="small muted">{num(d.vehicles_today.tons, 2)} tấn · {money(d.vehicles_today.amount)} đ</div>
          </div>
        )}
        {me?.employee_id && moduleOn('13') && (
          <div className="stat" onClick={() => nav('/f/1303')} style={{ cursor: 'pointer' }}>
            <div className="l">Việc của tôi</div>
            <div className="v">{d.tasks_today ?? 0}</div>
            <div className="small" style={{ color: (d.tasks_overdue ?? 0) > 0 ? 'var(--bad)' : 'var(--muted)' }}>{d.tasks_overdue ?? 0} việc quá hạn</div>
          </div>
        )}
      </div>
      <div className="grid2">
        {moduleOn('13') && <div className="card pad">
          <h3 style={{ marginTop: 0 }}>Việc cần làm</h3>
          {(tq.data ?? []).length === 0 ? <Empty description="Không có việc đang mở" /> : (
            <List dataSource={(tq.data ?? []).slice(0, 8)} renderItem={(t: any) => (
              <List.Item style={{ cursor: 'pointer' }} onClick={() => nav(`/f/1303?task=${t.id}`)}>
                <List.Item.Meta title={<span>{t.title} {t.overdue && <Tag color="red">Quá hạn</Tag>}</span>} description={`${t.task_no} · hạn ${fdate(t.due_date)}`} />
                <Tag color={PRIORITY[t.priority]?.c}>{PRIORITY[t.priority]?.t}</Tag>
              </List.Item>
            )} />
          )}
        </div>}
        {(moduleOn('12') || !mobile) && <div className="card pad">
          {moduleOn('12') && <h3 style={{ marginTop: 0 }}>Cảnh báo nhân sự</h3>}
          {!moduleOn('12') ? null : !d.hr_alerts ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không có cảnh báo" /> : d.hr_alerts.map((g: any) => (
            <div key={g.kind} style={{ marginBottom: 10 }} data-testid={`alert-${g.kind}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <b>{({ CONTRACT: '📄', DOCUMENT: '🪪', BIRTHDAY: '🎂' } as Record<string, string>)[g.kind]} {g.title} <span className="muted">({g.items.length})</span></b>
                <Button size="small" type="link" onClick={() => nav(`/f/${g.feature}`)}>Mở {g.feature}</Button>
              </div>
              <List size="small" dataSource={g.items.slice(0, 5)} renderItem={(x: any) => (
                <List.Item>
                  <span style={{ minWidth: 0 }}>{x.employee}{x.info && <span className="small muted"> · {x.info}</span>}</span>
                  <Tag color={g.kind === 'BIRTHDAY' ? 'magenta' : x.days_left < 0 ? 'red' : x.days_left <= 7 ? 'orange' : 'gold'}>
                    {g.kind === 'BIRTHDAY' ? (x.days_left === 0 ? 'Hôm nay' : fdate(x.date).slice(0, 5)) : x.days_left < 0 ? `quá ${-x.days_left} ngày` : x.days_left === 0 ? 'hôm nay' : `còn ${x.days_left} ngày`}
                  </Tag>
                </List.Item>
              )} />
            </div>
          ))}
          {!mobile && (
            <>
              <h3 style={moduleOn('12') ? undefined : { marginTop: 0 }}>Mở nhanh</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {features.filter((f) => f.screen_type !== 'PERM').slice(0, 14).map((f) => (
                  <Button key={f.code} size="small" onClick={() => nav(f.route || `/f/${f.code}`)}><span className="mono" style={{ fontWeight: 700 }}>{f.code}</span>&nbsp;{f.name}</Button>
                ))}
              </div>
            </>
          )}
        </div>}
      </div>
      {!can('1101') && !me?.employee_id && <p className="muted" style={{ marginTop: 16 }}>Tài khoản chưa gắn nhân viên — một số màn “của tôi” sẽ trống.</p>}
    </div>
  )
}
