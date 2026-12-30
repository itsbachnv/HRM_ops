import { App, Button, Image } from 'antd'
import { CameraOutlined, DeleteOutlined, PictureOutlined } from '@ant-design/icons'
import { useRef, useState } from 'react'
import { api, fileUrl } from '../api/client'

const SIDE = 1000

/** Thu nhỏ ảnh ngay trên máy và đổi sang JPEG để máy nào cũng xem được. */
async function shrink(f: File): Promise<File> {
  let bmp: ImageBitmap
  try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }) } catch { throw new Error('Không đọc được ảnh này. Hãy chọn ảnh JPG, PNG hoặc WebP.') }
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

/** Ảnh nhỏ bấm để đổi, dùng cho từng dòng biến thể. */
export function PhotoPick({ value, shared, label, onChange, onBusy }: { value: number | null; shared?: number | null; label: string; onChange: (id: number | null) => void; onBusy?: (b: boolean) => void }) {
  const { message } = App.useApp()
  const pick = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const send = async (f?: File) => { if (!f) return; setBusy(true); onBusy?.(true); try { onChange(await put(f)) } catch (e: any) { message.error(e.message) } finally { setBusy(false); onBusy?.(false) } }
  return <span className={'ph-k' + (busy ? ' busy' : '')}><button type="button" aria-label={`Ảnh ${label}`} title="Chọn ảnh" disabled={busy} onClick={() => pick.current?.click()}><Thumb id={value ?? shared} /></button>
    {value && !busy && <button type="button" className="x" aria-label={`Bỏ ảnh ${label}`} onClick={() => onChange(null)}>×</button>}
    <input ref={pick} type="file" hidden accept="image/*" data-testid="sku-photo" onChange={(e) => { send(e.target.files?.[0]); e.target.value = '' }} /></span>
}

/** Ô ảnh trong biểu mẫu. `shared`: ảnh mượn từ mặt hàng hoặc sản phẩm đang nối, hiện khi chưa có ảnh riêng. */
export function PhotoInput({ value, shared, onChange, onBusy, disabled }: { value: number | null; shared?: number | null; onChange: (id: number | null) => void; onBusy?: (b: boolean) => void; disabled?: boolean }) {
  const { message } = App.useApp()
  const pick = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const show = value ?? shared ?? null
  const send = async (f?: File) => {
    if (!f) return
    setBusy(true); onBusy?.(true)
    try { onChange(await put(f)) } catch (e: any) { message.error(e.message) } finally { setBusy(false); onBusy?.(false) }
  }
  if (disabled && !show) return null
  return (
    <div className="ph-in">
      {show ? <Image src={fileUrl(show)} alt="Ảnh hàng" width={84} height={84} data-testid="photo-img" /> : <span className="ph-t big"><PictureOutlined /></span>}
      {!disabled && <div>
        <Button icon={<CameraOutlined />} loading={busy} onClick={() => pick.current?.click()}>{show ? 'Đổi ảnh' : 'Thêm ảnh'}</Button>
        {value && <Button type="text" danger icon={<DeleteOutlined />} disabled={busy} onClick={() => onChange(null)}>Bỏ ảnh</Button>}
        <div className="small muted">{!value && shared ? 'Đang dùng chung ảnh của biến thể hoặc mặt hàng kho.' : 'Chụp hoặc chọn ảnh có sẵn.'}</div>
        <input ref={pick} type="file" hidden accept="image/*" data-testid="photo-file" onChange={(e) => { send(e.target.files?.[0]); e.target.value = '' }} />
      </div>}
    </div>
  )
}
