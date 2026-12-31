import { App, Button, Image } from 'antd'
import { CameraOutlined, DeleteOutlined, PictureOutlined, ScissorOutlined } from '@ant-design/icons'
import { useRef, useState } from 'react'
import { api, fileUrl } from '../api/client'
import { Keep } from '../app/motion'
import { Editor } from '../features/chat/Editor'

const SIDE = 1000

async function decode(f: File): Promise<ImageBitmap> {
  try { return await createImageBitmap(f, { imageOrientation: 'from-image' }) } catch { throw new Error('Không đọc được ảnh này. Hãy chọn ảnh JPG, PNG hoặc WebP.') }
}

/** Thu nhỏ ảnh ngay trên máy và đổi sang JPEG để máy nào cũng xem được. */
async function shrink(f: File): Promise<File> {
  const bmp = await decode(f)
  const k = Math.min(1, SIDE / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k))
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close()
  const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85))
  if (!b) throw new Error('Không xử lý được ảnh này')
  return new File([b], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
}

/** Ảnh nhỏ trong danh sách; chưa có ảnh thì để ô trống cùng cỡ cho thẳng hàng. */
export const Thumb = ({ id }: { id?: number | null }) => <span className="ph-t">{id ? <img src={fileUrl(id)} alt="" loading="lazy" /> : <PictureOutlined />}</span>

/** Tải một ảnh lên, trả mã tệp. */
async function put(f: File): Promise<number> {
  const fd = new FormData(), s = await shrink(f)
  fd.append('file', s, s.name)
  return (await api.post<{ id: number }[]>('/files', fd))[0].id
}

/** Chọn ảnh hoặc lấy ảnh đang có, mở khung cắt sửa, xong thì tải lên. */
function usePhoto(onChange: (id: number) => void, onBusy?: (b: boolean) => void) {
  const { message } = App.useApp()
  const pick = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [files, setFiles] = useState<File[] | null>(null)
  const run = async (fn: () => Promise<void>) => { setBusy(true); onBusy?.(true); try { await fn() } catch (e: any) { message.error(e.message) } finally { setBusy(false); onBusy?.(false) } }
  const start = (f?: File) => { if (f) run(async () => { (await decode(f)).close(); setFiles([f]) }) } // tệp hỏng thì báo ngay, không mở khung sửa
  const edit = (id: number) => run(async () => {
    const r = await fetch(fileUrl(id)).catch(() => null)
    if (!r?.ok) throw new Error('Chưa mở được ảnh này để sửa')
    const b = await r.blob()
    setFiles([new File([b], 'anh.jpg', { type: b.type })])
  })
  const node = (testId: string) => <>
    <input ref={pick} type="file" hidden accept="image/*" data-testid={testId} onChange={(e) => { start(e.target.files?.[0]); e.target.value = '' }} />
    <Keep>{files && <Editor goods files={files} onClose={() => setFiles(null)} onSend={([f]) => { setFiles(null); run(async () => onChange(await put(f))) }} />}</Keep>
  </>
  return { busy, choose: () => pick.current?.click(), edit, node }
}

/** Ảnh nhỏ bấm để đổi, dùng cho từng dòng biến thể. */
export function PhotoPick({ value, shared, label, onChange, onBusy }: { value: number | null; shared?: number | null; label: string; onChange: (id: number | null) => void; onBusy?: (b: boolean) => void }) {
  const { busy, choose, node } = usePhoto(onChange, onBusy)
  return <span className={'ph-k' + (busy ? ' busy' : '')}><button type="button" aria-label={`Ảnh ${label}`} title="Chọn ảnh" disabled={busy} onClick={choose}><Thumb id={value ?? shared} /></button>
    {value && !busy && <button type="button" className="x" aria-label={`Bỏ ảnh ${label}`} onClick={() => onChange(null)}>×</button>}
    {node('sku-photo')}</span>
}

/** Ô ảnh trong biểu mẫu. `shared`: ảnh mượn từ mặt hàng hoặc sản phẩm đang nối, hiện khi chưa có ảnh riêng. */
export function PhotoInput({ value, shared, onChange, onBusy, disabled }: { value: number | null; shared?: number | null; onChange: (id: number | null) => void; onBusy?: (b: boolean) => void; disabled?: boolean }) {
  const { busy, choose, edit, node } = usePhoto(onChange, onBusy)
  const show = value ?? shared ?? null
  if (disabled && !show) return null
  return (
    <div className="ph-in">
      {show ? <Image src={fileUrl(show)} alt="Ảnh hàng" width={84} height={84} data-testid="photo-img" /> : <span className="ph-t big"><PictureOutlined /></span>}
      {!disabled && <div>
        <Button icon={<CameraOutlined />} loading={busy} onClick={choose}>{show ? 'Đổi ảnh' : 'Thêm ảnh'}</Button>
        {show && <Button type="text" icon={<ScissorOutlined />} disabled={busy} onClick={() => edit(show)} data-testid="photo-edit">Cắt, sửa</Button>}
        {value && <Button type="text" danger icon={<DeleteOutlined />} disabled={busy} onClick={() => onChange(null)}>Bỏ ảnh</Button>}
        <div className="small muted">{!value && shared ? 'Đang dùng chung ảnh của biến thể hoặc mặt hàng kho.' : 'Chụp hoặc chọn ảnh có sẵn, cắt sửa được trước khi lưu.'}</div>
        {node('photo-file')}
      </div>}
    </div>
  )
}
