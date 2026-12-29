import { api } from '../../api/client'
import type { FileRef } from './types'

const MAX_SIDE = 1920

/** Thu nhỏ ảnh ngay trên máy cho nhẹ mạng; ảnh không đọc được (vd HEIC trên Android) thì gửi nguyên bản. */
async function shrink(f: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 400_000) return f
  try {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' })
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * k)
    c.height = Math.round(bmp.height * k)
    const g = c.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(bmp, 0, 0, c.width, c.height)
    bmp.close()
    const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85))
    return b && b.size < f.size ? new File([b], f.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : f
  } catch {
    return f
  }
}

export async function uploadFiles(files: File[]): Promise<FileRef[]> {
  const out: FileRef[] = []
  for (const f of files) { // lần lượt để giữ thứ tự
    const fd = new FormData()
    const s = await shrink(f)
    fd.append('file', s, s.name)
    out.push(...await api.post<FileRef[]>('/files', fd))
  }
  return out
}
