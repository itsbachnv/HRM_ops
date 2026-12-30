import { Alert, App, Button, Upload } from 'antd'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import { useState, type ReactNode } from 'react'
import { api, download } from '../../../api/client'
import { Sheet } from '../../../components/Sheet'

type Err = { row: number; message: string }

/** Nhập từ Excel: tải file mẫu, chọn file, hiện từng dòng sai. Có dòng sai thì chưa ghi gì. */
export function ImportSheet<T extends { errors: Err[] }>({ title, path, sample, note, done, onClose }: { title: string; path: string; sample: string; note: ReactNode; done: (r: T) => string; onClose: () => void }) {
  const { message } = App.useApp()
  const [errs, setErrs] = useState<Err[]>([])
  const [busy, setBusy] = useState(false)
  const send = async (f: File) => {
    const fd = new FormData()
    fd.append('file', f)
    setBusy(true); setErrs([])
    try {
      const r = await api.post<T>(path, fd)
      if (r.errors.length) setErrs(r.errors)
      else { message.success(done(r)); onClose() }
    } catch (e: any) { message.error(e.message) } finally { setBusy(false) }
  }
  return (
    <Sheet title={title} onClose={onClose} footer={<Upload accept=".xlsx" showUploadList={false} beforeUpload={(f) => { send(f); return false }} className="wh-up"><Button type="primary" block icon={<UploadOutlined />} loading={busy}>Chọn file Excel</Button></Upload>}>
      <div style={{ marginBottom: 12 }}>{note}</div>
      <Button icon={<DownloadOutlined />} onClick={() => download(sample).catch((e) => message.error(e.message))}>Tải file mẫu</Button>
      {errs.length > 0 && <>
        <Alert type="error" showIcon style={{ margin: '14px 0 8px' }} message={`${errs.length} dòng chưa đúng, chưa ghi gì vào kho. Sửa file rồi chọn lại.`} />
        <ul className="wh-errs">{errs.slice(0, 100).map((e, i) => <li key={i}>{e.row > 0 && <b>Dòng {e.row}: </b>}{e.message}</li>)}</ul>
      </>}
    </Sheet>
  )
}
