import { Button } from 'antd'
import { useEffect, useState } from 'react'

// App được trình duyệt giữ sẵn để mở nhanh, nên sau khi cập nhật, lần tải đầu tiên vẫn là bản cũ.
// Bản mới tải xong thì báo ở đây: vừa mở trang, chưa thao tác gì thì tự tải lại; đang làm dở thì để người dùng tự bấm.
const born = Date.now()
let touched = false
for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, () => { touched = true }, { once: true, capture: true })

export function UpdateNotice() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    let had = !!sw.controller // lần cài đầu tiên không phải là cập nhật
    const change = () => { if (!had) { had = true; return } if (!touched && Date.now() - born < 20_000) location.reload(); else setReady(true) }
    const look = () => { if (document.visibilityState === 'visible') sw.getRegistration().then((r) => r?.update()).catch(() => {}) } // mất mạng thì thôi, lần sau hỏi lại
    sw.addEventListener('controllerchange', change)
    document.addEventListener('visibilitychange', look)
    const t = setInterval(look, 10 * 60_000)
    return () => { sw.removeEventListener('controllerchange', change); document.removeEventListener('visibilitychange', look); clearInterval(t) }
  }, [])
  if (!ready) return null
  return <div className="upd" role="status"><span><b>Có bản mới.</b> Lưu việc đang làm rồi tải lại.</span><Button size="small" type="primary" onClick={() => location.reload()}>Tải lại</Button><Button size="small" type="text" onClick={() => setReady(false)}>Để sau</Button></div>
}
